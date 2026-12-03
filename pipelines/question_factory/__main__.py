"""Punto de entrada unificado (`python3 -m pipelines.question_factory <subcomando>`)."""

from __future__ import annotations

import sys

from . import generate, ingest_batch, validator


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    if not args or args[0] in ("-h", "--help"):
        print(
            "Uso: python3 -m pipelines.question_factory <subcomando> [opciones]\n\n"
            "Subcomandos disponibles:\n"
            "  validate   Valida un lote JSON contra los epígrafes reales (`validator.py`)\n"
            "  ingest     Valida y hace upsert idempotente en Supabase (`ingest_batch.py`)\n"
            "  generate   Descarga epígrafes o genera lotes con cascada Gemini (`generate.py`)"
        )
        return 0

    subcmd, rest = args[0], args[1:]
    if subcmd == "validate":
        return validator.main(rest)
    if subcmd == "ingest":
        return ingest_batch.main(rest)
    if subcmd == "generate":
        return generate.main(rest)

    print(f"Subcomando desconocido: '{subcmd}'. Usa `validate`, `ingest` o `generate`.", file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
