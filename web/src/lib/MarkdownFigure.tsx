import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { ImageOff, X, ZoomIn } from 'lucide-react';

const ZOOM_LEVELS = [1, 1.5, 2, 3] as const;
type ZoomLevel = (typeof ZOOM_LEVELS)[number];

interface MarkdownFigureProps {
  src?: string;
  alt?: string;
  title?: string;
}

interface Dimensions {
  width: number;
  height: number;
}

interface FigureLightboxProps {
  src: string;
  caption: string;
  onClose: () => void;
}

function FigureLightbox({ src, caption, onClose }: FigureLightboxProps) {
  const [zoom, setZoom] = useState<ZoomLevel>(1);
  const [naturalSize, setNaturalSize] = useState<Dimensions | null>(null);
  const [viewportSize, setViewportSize] = useState<Dimensions | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    active: boolean;
    pointerId: number;
    startX: number;
    startY: number;
    scrollLeft: number;
    scrollTop: number;
  } | null>(null);

  // Medir el contenedor visible para calcular la escala 1x sin recortes ni deformación
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    const updateSize = () => {
      setViewportSize({
        width: el.clientWidth,
        height: el.clientHeight,
      });
    };

    updateSize();

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(updateSize);
      observer.observe(el);
      return () => observer.disconnect();
    }

    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, []);

  // Bloqueo de scroll del documento y atajos de teclado (Escape con captura para no cerrar drawers subyacentes)
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        onClose();
        return;
      }

      if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        setZoom((prev) => {
          const idx = ZOOM_LEVELS.indexOf(prev);
          return idx < ZOOM_LEVELS.length - 1 ? ZOOM_LEVELS[idx + 1] : prev;
        });
        return;
      }

      if (event.key === '-') {
        event.preventDefault();
        setZoom((prev) => {
          const idx = ZOOM_LEVELS.indexOf(prev);
          return idx > 0 ? ZOOM_LEVELS[idx - 1] : prev;
        });
        return;
      }

      if (event.key === '0') {
        event.preventDefault();
        setZoom(1);
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [onClose]);

  const handleSelectZoom = useCallback((nextZoom: ZoomLevel) => {
    const container = scrollContainerRef.current;
    if (!container) {
      setZoom(nextZoom);
      return;
    }

    const prevRatioX =
      container.scrollWidth > 0
        ? (container.scrollLeft + container.clientWidth / 2) /
          container.scrollWidth
        : 0.5;
    const prevRatioY =
      container.scrollHeight > 0
        ? (container.scrollTop + container.clientHeight / 2) /
          container.scrollHeight
        : 0.5;

    setZoom(nextZoom);

    window.requestAnimationFrame(() => {
      if (!scrollContainerRef.current) return;
      const el = scrollContainerRef.current;
      if (nextZoom === 1) {
        el.scrollTo({ left: 0, top: 0, behavior: 'auto' });
      } else {
        el.scrollLeft = Math.max(
          0,
          prevRatioX * el.scrollWidth - el.clientWidth / 2
        );
        el.scrollTop = Math.max(
          0,
          prevRatioY * el.scrollHeight - el.clientHeight / 2
        );
      }
    });
  }, []);

  // Arrastre con ratón en escritorio cuando hay zoom activo (en móvil se usa scroll/pan táctil nativo)
  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'mouse' || zoom === 1) return;
    const el = scrollContainerRef.current;
    if (!el) return;

    event.preventDefault();
    el.setPointerCapture(event.pointerId);
    dragStateRef.current = {
      active: true,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      scrollLeft: el.scrollLeft,
      scrollTop: el.scrollTop,
    };
    setIsDragging(true);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = dragStateRef.current;
    const el = scrollContainerRef.current;
    if (!state?.active || !el) return;

    const dx = event.clientX - state.startX;
    const dy = event.clientY - state.startY;
    el.scrollLeft = state.scrollLeft - dx;
    el.scrollTop = state.scrollTop - dy;
  };

  const handlePointerUpOrCancel = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = dragStateRef.current;
    const el = scrollContainerRef.current;
    if (!state?.active) return;
    if (el && el.hasPointerCapture(event.pointerId)) {
      el.releasePointerCapture(event.pointerId);
    }
    dragStateRef.current = null;
    setIsDragging(false);
  };

  // Cálculo de dimensiones reales para que 1x encaje íntegro y 1.5x–3x habiliten scroll/pan en ambos ejes
  let imageStyle: { width?: string; height?: string; maxWidth?: string; maxHeight?: string } = {
    maxWidth: '100%',
    maxHeight: '100%',
  };

  if (naturalSize && viewportSize) {
    const availW = Math.max(120, viewportSize.width - 32);
    const availH = Math.max(120, viewportSize.height - 32);
    const fitScale = Math.min(
      availW / naturalSize.width,
      availH / naturalSize.height
    );
    const targetW = Math.round(naturalSize.width * fitScale * zoom);
    const targetH = Math.round(naturalSize.height * fitScale * zoom);

    imageStyle = {
      width: `${targetW}px`,
      height: `${targetH}px`,
      maxWidth: 'none',
      maxHeight: 'none',
    };
  }

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Visor ampliado: ${caption}`}
      className="fixed inset-0 z-[60] flex flex-col bg-canvas pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
    >
      {/* Barra superior opaca con niveles de zoom y cierre */}
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-edge bg-surface px-3 py-2 sm:px-4">
        <div
          role="group"
          aria-label="Nivel de zoom"
          className="flex items-center gap-1"
        >
          {ZOOM_LEVELS.map((level) => {
            const active = zoom === level;
            return (
              <button
                key={level}
                type="button"
                onClick={() => handleSelectZoom(level)}
                aria-pressed={active}
                className={`inline-flex min-h-10 min-w-10 items-center justify-center rounded-md border px-2.5 font-mono text-xs font-medium tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                  active
                    ? 'border-ink bg-ink text-canvas'
                    : 'border-edge bg-canvas text-ink-secondary hover:border-edge-strong hover:bg-subtle hover:text-ink'
                }`}
              >
                {level}x
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar visor de imagen"
          title="Cerrar (Escape)"
          className="inline-flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-md border border-edge bg-canvas text-ink-secondary transition-colors hover:border-edge-strong hover:bg-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <X className="h-4 w-4" strokeWidth={1.75} />
        </button>
      </header>

      {/* Lienzo desplazable/táctil opaco */}
      <div
        ref={scrollContainerRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUpOrCancel}
        onPointerCancel={handlePointerUpOrCancel}
        className={`min-h-0 flex-1 overflow-auto overscroll-contain bg-subtle touch-pan-x touch-pan-y ${
          zoom > 1
            ? isDragging
              ? 'cursor-grabbing select-none'
              : 'cursor-grab'
            : ''
        }`}
      >
        <div className="flex min-h-full min-w-full p-4">
          <img
            src={src}
            alt={caption}
            draggable={false}
            onLoad={(event) => {
              const img = event.currentTarget;
              if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                setNaturalSize({
                  width: img.naturalWidth,
                  height: img.naturalHeight,
                });
              }
            }}
            style={imageStyle}
            className="m-auto block shrink-0 rounded-sm border border-edge bg-white object-contain"
          />
        </div>
      </div>

      {/* Pie técnico de figura */}
      <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-edge bg-surface px-4 py-2.5">
        <p className="min-w-0 font-mono text-xs leading-snug text-ink-secondary">
          {caption}
        </p>
        <span className="shrink-0 font-mono text-[11px] text-ink-muted tabular-nums">
          {zoom > 1
            ? `Zoom ${zoom}x · Desplaza para explorar`
            : 'Zoom 1x · Pulsa 1.5x–3x para ampliar'}
        </span>
      </footer>
    </div>,
    document.body
  );
}

/**
 * Renderizador editorial reutilizable para etiquetas `img` en react-markdown.
 * Usa `span[role=figure]` para ser válido incluso cuando Markdown envuelve imágenes dentro de `<p>`.
 */
export function MarkdownFigure({ src, alt, title }: MarkdownFigureProps) {
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);

  const caption =
    alt?.trim() || title?.trim() || 'Figura / diagrama técnico del temario';

  if (!src) return null;

  if (loadFailed) {
    return (
      <span
        role="figure"
        aria-label={caption}
        className="my-4 block overflow-hidden rounded-lg border border-edge bg-surface"
      >
        <span className="flex items-center gap-2.5 bg-subtle px-4 py-6 text-xs text-ink-muted">
          <ImageOff className="h-4 w-4 shrink-0" strokeWidth={1.75} />
          <span className="font-mono">Imagen no disponible</span>
        </span>
        <span className="block border-t border-edge px-3 py-2 font-mono text-xs leading-snug text-ink-secondary">
          {caption}
        </span>
      </span>
    );
  }

  return (
    <>
      <span
        role="figure"
        aria-label={caption}
        className="my-4 block overflow-hidden rounded-lg border border-edge bg-surface"
      >
        <button
          type="button"
          onClick={() => setLightboxOpen(true)}
          aria-label={`Ampliar figura: ${caption}`}
          className="group block w-full text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset"
        >
          <span className="flex items-center justify-center bg-subtle p-3 sm:p-4">
            <img
              src={src}
              alt={caption}
              loading="lazy"
              decoding="async"
              onError={() => setLoadFailed(true)}
              className="mx-auto max-h-[28rem] h-auto w-auto max-w-full rounded-sm bg-white object-contain"
            />
          </span>

          <span className="flex items-center justify-between gap-3 border-t border-edge bg-surface px-3 py-2 transition-colors group-hover:bg-subtle/60">
            <span className="min-w-0 font-mono text-xs leading-snug text-ink-secondary">
              {caption}
            </span>
            <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] font-medium text-ink-muted transition-colors group-hover:text-ink">
              <ZoomIn className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Ampliar</span>
            </span>
          </span>
        </button>
      </span>

      {lightboxOpen && (
        <FigureLightbox
          src={src}
          caption={caption}
          onClose={() => setLightboxOpen(false)}
        />
      )}
    </>
  );
}
