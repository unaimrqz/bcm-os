import type { Epigrafe, Tema, TemaBloque } from '../../lib/database.types';

export type BloqueFilter = 'todos' | TemaBloque;

export type EpigrafeReaderRow = Omit<Epigrafe, 'embedding'>;

export interface EpigrafeIndexItem {
  id: string;
  tema_id: number;
  orden: number;
  codigo_jerarquico: string;
  titulo: string;
}

export interface TemaSearchResult {
  tema: Tema;
  matchedEpigrafes: EpigrafeIndexItem[];
}

export interface GlobalContentSearchResult {
  id: string;
  tema_id: number;
  codigo_jerarquico: string;
  titulo: string;
  pagina_pdf: number | null;
  snippet: string;
}

export type SaveStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'error';

export interface SaveNotesResult {
  ok: boolean;
  error?: string;
}

export interface EpigrafeTestTarget {
  epigrafeId: string;
  temaId: number;
  codigoJerarquico: string;
  titulo: string;
}

export interface TemarioNavigationTarget {
  temaId: number;
  epigrafeId: string;
  nonce: number;
}
