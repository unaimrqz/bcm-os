"""Subida a Supabase Storage (`temario-assets`) e inyección idempotente en `epigrafes.contenido_md`."""

from __future__ import annotations

import os
import re
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import Iterable

from supabase import Client, create_client

from .models import EpigrafeTarget, ExtractedFigure

BUCKET_NAME = "temario-assets"
CACHE_CONTROL = "public, max-age=31536000"
START_MARKER = "<!-- bcm-figures:start -->"
END_MARKER = "<!-- bcm-figures:end -->"

# Elimina un bloque bcm-figures al final de contenido_md (con o sin doble salto de línea separador)
_FIGURES_BLOCK_WITH_SEP_RE = re.compile(
    r"\n\n<!-- bcm-figures:start -->.*?<!-- bcm-figures:end -->\Z",
    re.DOTALL,
)
_FIGURES_BLOCK_ONLY_RE = re.compile(
    r"<!-- bcm-figures:start -->.*?<!-- bcm-figures:end -->\Z",
    re.DOTALL,
)
_FIGURES_BLOCK_ANY_RE = re.compile(
    r"(?:\n\n)?<!-- bcm-figures:start -->.*?<!-- bcm-figures:end -->",
    re.DOTALL,
)


def get_supabase_credentials() -> tuple[str, str]:
    """Lee credenciales exclusivamente desde variables de entorno (sin crear `.env`)."""
    url = os.environ.get("SUPABASE_URL", "").strip()
    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not url or not key:
        raise RuntimeError(
            "Faltan variables de entorno `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY`."
        )
    return url, key


def build_supabase_client() -> tuple[Client, str]:
    url, key = get_supabase_credentials()
    return create_client(url, key), url.rstrip("/")


def fetch_epigrafes_by_tema(
    client: Client,
    tema_ids: Iterable[int],
) -> dict[int, list[EpigrafeTarget]]:
    """Descarga todos los epígrafes de los temas indicados desde Supabase."""
    wanted = sorted(set(tema_ids))
    grouped: dict[int, list[EpigrafeTarget]] = defaultdict(list)
    if not wanted:
        return grouped

    offset = 0
    page_size = 1000
    while True:
        resp = (
            client.table("epigrafes")
            .select("id,tema_id,orden,codigo_jerarquico,titulo,pagina_pdf,contenido_md")
            .in_("tema_id", wanted)
            .order("tema_id")
            .order("orden")
            .range(offset, offset + page_size - 1)
            .execute()
        )
        batch = resp.data or []
        for row in batch:
            grouped[int(row["tema_id"])].append(
                EpigrafeTarget(
                    id=str(row["id"]),
                    tema_id=int(row["tema_id"]),
                    orden=int(row["orden"]),
                    codigo_jerarquico=str(row["codigo_jerarquico"]),
                    titulo=str(row["titulo"]),
                    pagina_pdf=int(row["pagina_pdf"] or 1),
                    contenido_md=str(row.get("contenido_md") or ""),
                )
            )
        if len(batch) < page_size:
            break
        offset += page_size

    return grouped


def ensure_public_bucket(client: Client, bucket_name: str = BUCKET_NAME) -> None:
    """Crea el bucket público en Supabase Storage si no existe."""
    buckets = client.storage.list_buckets()
    for b in buckets:
        if getattr(b, "name", None) == bucket_name or getattr(b, "id", None) == bucket_name:
            if not getattr(b, "public", True):
                client.storage.update_bucket(bucket_name, options={"public": True})
            return
    client.storage.create_bucket(bucket_name, options={"public": True})


def sanitize_markdown_alt(alt: str) -> str:
    """Limpia el texto alternativo para que nunca rompa la sintaxis `![alt](url)`."""
    cleaned = re.sub(r"\s+", " ", alt).strip()
    cleaned = cleaned.replace("[", "(").replace("]", ")")
    cleaned = cleaned.replace("\r", "").replace("\n", " ")
    return cleaned or "Figura oficial CBCM"


def strip_figures_block(md: str) -> str:
    """Elimina el bloque delimitado `<!-- bcm-figures:start -->...<!-- bcm-figures:end -->` sin tocar el texto original."""
    if START_MARKER not in md:
        return md
    if _FIGURES_BLOCK_WITH_SEP_RE.search(md):
        return _FIGURES_BLOCK_WITH_SEP_RE.sub("", md)
    if _FIGURES_BLOCK_ONLY_RE.search(md):
        return _FIGURES_BLOCK_ONLY_RE.sub("", md)
    return _FIGURES_BLOCK_ANY_RE.sub("", md)


def inject_figures_block(original_md: str, figures: list[ExtractedFigure]) -> str:
    """Inyecta de forma idempotente las referencias Markdown al final de `contenido_md`.

    INVARIANTE CRÍTICO: valida con `assert` que eliminar el bloque delimitado devuelve
    exactamente el 100 % byte-a-byte del `contenido_md` original.
    """
    base_md = strip_figures_block(original_md)
    if not figures:
        assert strip_figures_block(base_md) == base_md
        return base_md

    ordered = sorted(
        figures,
        key=lambda f: (f.page_num, round(f.bbox[1], 1), round(f.bbox[0], 1), f.fig_idx),
    )
    img_lines = [
        f"![{sanitize_markdown_alt(f.alt_text)}]({f.public_url})"
        for f in ordered
        if f.public_url
    ]
    if not img_lines:
        assert strip_figures_block(base_md) == base_md
        return base_md

    block = f"{START_MARKER}\n\n" + "\n\n".join(img_lines) + f"\n\n{END_MARKER}"
    updated_md = f"{base_md}\n\n{block}" if base_md != "" else block

    # INVARIANTE CRÍTICO DE INTEGRIDAD DEL TEXTO OFICIAL
    restored = strip_figures_block(updated_md)
    assert restored == base_md, (
        "INTEGRITY ERROR: eliminar el bloque bcm-figures no devolvió el 100% exacto "
        f"del contenido_md original (len original={len(base_md)}, len restaurado={len(restored)})."
    )
    return updated_md


def upload_figures_to_storage(
    client: Client,
    supabase_url: str,
    figures: list[ExtractedFigure],
    bucket_name: str = BUCKET_NAME,
    max_workers: int = 6,
) -> int:
    """Sube todas las figuras a Supabase Storage vía HTTP/1.1 thread-safe con `upsert=true` y cache inmutable."""
    if not figures:
        return 0

    import threading
    import time
    import requests

    _, service_key = get_supabase_credentials()
    base_api = f"{supabase_url.rstrip('/')}/storage/v1/object/{bucket_name}"
    base_public = f"{supabase_url.rstrip('/')}/storage/v1/object/public/{bucket_name}"
    tls = threading.local()

    def _get_session() -> requests.Session:
        sess = getattr(tls, "session", None)
        if sess is None:
            sess = requests.Session()
            sess.headers.update(
                {
                    "Authorization": f"Bearer {service_key}",
                    "apikey": service_key,
                }
            )
            tls.session = sess
        return sess

    def _upload_with_retry(fig: ExtractedFigure) -> None:
        storage_path = fig.storage_path
        url = f"{base_api}/{storage_path}"
        headers = {
            "Content-Type": fig.mime_type,
            "Cache-Control": CACHE_CONTROL,
            "x-upsert": "true",
        }
        last_exc: Exception | None = None
        for attempt in range(4):
            try:
                sess = _get_session()
                resp = sess.post(url, data=fig.data, headers=headers, timeout=60)
                if resp.status_code in (200, 201):
                    fig.public_url = f"{base_public}/{storage_path}"
                    return
                raise RuntimeError(
                    f"Storage upload HTTP {resp.status_code} para {storage_path}: {resp.text[:200]}"
                )
            except Exception as exc:
                last_exc = exc
                # Reiniciar sesión en este hilo ante cortes de socket
                tls.session = None
                if attempt < 3:
                    time.sleep(0.6 * (2**attempt))
        assert last_exc is not None
        raise last_exc

    with ThreadPoolExecutor(max_workers=min(max_workers, len(figures))) as pool:
        list(pool.map(_upload_with_retry, figures))

    return len(figures)


def update_epigrafes_with_figures(
    client: Client,
    epigrafes: list[EpigrafeTarget],
    figures: list[ExtractedFigure],
) -> int:
    """Actualiza `epigrafes.contenido_md` validando el invariante de integridad antes de escribir."""
    import time

    figs_by_ep: dict[str, list[ExtractedFigure]] = defaultdict(list)
    for fig in figures:
        if fig.epigrafe_id and fig.public_url:
            figs_by_ep[fig.epigrafe_id].append(fig)

    now_iso = datetime.now(timezone.utc).isoformat()
    updated_count = 0

    for ep in epigrafes:
        ep_figs = figs_by_ep.get(ep.id, [])
        original_md = ep.contenido_md
        base_md = strip_figures_block(original_md)
        new_md = inject_figures_block(original_md, ep_figs)

        # Doble verificación explícita antes de tocar Supabase
        assert strip_figures_block(new_md) == base_md, (
            f"INTEGRITY ERROR en epígrafe {ep.id} (Tema {ep.tema_id} {ep.codigo_jerarquico})"
        )

        if new_md == original_md:
            continue

        last_exc: Exception | None = None
        for attempt in range(3):
            try:
                client.table("epigrafes").update(
                    {
                        "contenido_md": new_md,
                        "updated_at": now_iso,
                    }
                ).eq("id", ep.id).execute()
                last_exc = None
                break
            except Exception as exc:
                last_exc = exc
                if attempt < 2:
                    time.sleep(0.5 * (2**attempt))
        if last_exc is not None:
            raise last_exc

        ep.contenido_md = new_md
        updated_count += 1

    return updated_count
