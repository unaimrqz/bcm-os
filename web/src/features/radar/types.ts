import type {
  RadarFuente,
  RadarFuenteTipo,
  RadarItem,
  RadarItemCategoria,
  RadarItemStatus,
  Tema,
} from '../../lib/database.types';

export type RadarSubTab = 'feed' | 'fuentes';
export type RadarReadFilter = 'todos' | 'sin_leer';
export type RadarCategoriaFilter = 'todas' | RadarItemCategoria;

export const RADAR_CATEGORIAS: readonly RadarItemCategoria[] = [
  'alerta_convocatoria',
  'reforma_normativa',
  'pregunta_extraida',
  'tecnica_mnemotecnia',
  'idea_ux_plataforma',
] as const;

export const RADAR_CATEGORIA_META: Record<
  RadarItemCategoria,
  { label: string; shortLabel: string }
> = {
  alerta_convocatoria: {
    label: 'Alerta de convocatoria',
    shortLabel: 'Convocatoria',
  },
  reforma_normativa: {
    label: 'Reforma normativa',
    shortLabel: 'Normativa',
  },
  pregunta_extraida: {
    label: 'Pregunta extraída',
    shortLabel: 'Pregunta',
  },
  tecnica_mnemotecnia: {
    label: 'Técnica / mnemotecnia',
    shortLabel: 'Mnemotecnia',
  },
  idea_ux_plataforma: {
    label: 'Idea UX plataforma',
    shortLabel: 'Idea UX',
  },
};

export const RADAR_FUENTE_TIPOS: readonly RadarFuenteTipo[] = [
  'web_oficial',
  'bocm',
  'youtube_channel',
] as const;

export const RADAR_FUENTE_TIPO_META: Record<
  RadarFuenteTipo,
  {
    label: string;
    shortLabel: string;
    placeholder: string;
    hint: string;
  }
> = {
  web_oficial: {
    label: 'Web oficial (Sede CAM / ASEM 112)',
    shortLabel: 'Web oficial',
    placeholder: 'https://sede.comunidad.madrid/...',
    hint: 'URL completa de la página oficial a monitorizar por hash.',
  },
  bocm: {
    label: 'BOCM (Boletín Oficial)',
    shortLabel: 'BOCM',
    placeholder: 'https://www.bocm.es/...',
    hint: 'URL del índice o búsqueda oficial del BOCM.',
  },
  youtube_channel: {
    label: 'Canal de YouTube (Academia)',
    shortLabel: 'YouTube',
    placeholder: 'UCxxxxxxxxxxxxxxxxxxxxxx o https://www.youtube.com/...',
    hint: 'Channel ID (UC...) para RSS o URL del canal.',
  },
};

export interface RadarEnrichedItem {
  item: RadarItem;
  fuente: RadarFuente | null;
  tema: Tema | null;
  isOfficial: boolean;
  effectiveDate: string | null;
}

export interface RadarWorkspaceData {
  items: RadarEnrichedItem[];
  fuentes: RadarFuente[];
  temas: Tema[];
}

export function isOfficialSourceTipo(
  tipo: RadarFuenteTipo | null | undefined
): boolean {
  return tipo === 'web_oficial' || tipo === 'bocm';
}

/**
 * Determina si un registro del Radar corresponde a una Alerta Oficial
 * (Sede CAM / ASEM 112 / BOCM) frente a un análisis de Academia / YouTube.
 */
export function isOfficialRadarItem(
  item: Pick<RadarItem, 'categoria' | 'prioridad'>,
  fuente: Pick<RadarFuente, 'tipo'> | null
): boolean {
  if (fuente) {
    return isOfficialSourceTipo(fuente.tipo);
  }
  return (
    item.prioridad === 1 ||
    item.categoria === 'alerta_convocatoria' ||
    item.categoria === 'reforma_normativa'
  );
}

export function getEffectiveDate(
  item: Pick<RadarItem, 'published_at' | 'created_at'>
): string | null {
  return item.published_at ?? item.created_at ?? null;
}

function parseTimestamp(iso: string | null): number {
  if (!iso) return 0;
  const ms = new Date(iso).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

export function compareRadarItemsByDateDesc(a: RadarItem, b: RadarItem): number {
  const diff =
    parseTimestamp(getEffectiveDate(b)) - parseTimestamp(getEffectiveDate(a));
  if (diff !== 0) return diff;
  return parseTimestamp(b.created_at) - parseTimestamp(a.created_at);
}

export function compareRadarFuentes(a: RadarFuente, b: RadarFuente): number {
  const rank = (tipo: RadarFuenteTipo): number => {
    if (tipo === 'web_oficial') return 0;
    if (tipo === 'bocm') return 1;
    return 2;
  };
  const rankDiff = rank(a.tipo) - rank(b.tipo);
  if (rankDiff !== 0) return rankDiff;
  return a.nombre.localeCompare(b.nombre, 'es');
}

export function isUnreadStatus(status: RadarItemStatus): boolean {
  return status === 'pending';
}

export function formatRadarDate(iso: string | null): string {
  if (!iso) return 'Sin fecha';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Sin fecha';

  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yyyy = date.getFullYear();
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');

  return `${dd}/${mm}/${yyyy} · ${hh}:${min}`;
}

/**
 * Formatea la etiqueta de fecha de un ítem del Radar distinguiendo fecha de
 * publicación oficial (`published_at`) frente a fecha de detección (`created_at`).
 */
export function formatRadarItemDateLabel(
  item: Pick<RadarItem, 'published_at' | 'created_at'>
): string {
  if (item.published_at !== null) {
    return formatRadarDate(item.published_at);
  }
  const detected = formatRadarDate(item.created_at);
  return detected === 'Sin fecha' ? detected : `Detectado el ${detected}`;
}

export function formatTemaCode(temaId: number): string {
  return `T${String(temaId).padStart(2, '0')}`;
}

/**
 * Permite únicamente URLs http/https válidas para enlaces externos seguros.
 */
export function sanitizeExternalUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function resolveSourceExternalUrl(fuente: RadarFuente): string | null {
  const direct = sanitizeExternalUrl(fuente.url_o_channel_id);
  if (direct) return direct;

  if (fuente.tipo === 'youtube_channel') {
    const clean = fuente.url_o_channel_id.trim();
    if (/^UC[a-zA-Z0-9_-]{10,}$/.test(clean)) {
      return `https://www.youtube.com/channel/${clean}`;
    }
    if (clean.startsWith('@') && clean.length > 1) {
      return `https://www.youtube.com/${clean}`;
    }
  }

  return null;
}
