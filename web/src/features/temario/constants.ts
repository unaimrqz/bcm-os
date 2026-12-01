import type { TemaBloque } from '../../lib/database.types';

export const BLOQUE_ORDER: TemaBloque[] = [
  'legislacion',
  'tecnico',
  'operativo',
];

export const BLOQUE_META: Record<
  TemaBloque,
  { codigo: string; titulo: string; corto: string }
> = {
  legislacion: {
    codigo: 'Bloque I',
    titulo: 'Legislación',
    corto: 'Legislación',
  },
  tecnico: {
    codigo: 'Bloque II',
    titulo: 'Técnico',
    corto: 'Técnico',
  },
  operativo: {
    codigo: 'Bloque III',
    titulo: 'Operativo',
    corto: 'Operativo',
  },
};

export const AUTOSAVE_DEBOUNCE_MS = 800;

export function formatTemaNumber(id: number): string {
  return String(id).padStart(2, '0');
}

export function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}
