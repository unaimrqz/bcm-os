import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Tema } from '../../lib/database.types';
import {
  fetchLearningAnalyticsSnapshot,
  subscribeLearningAnalyticsInvalidation,
  type LearningAnalyticsSnapshot,
} from '../../lib/learningEngine';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import type {
  EpigrafeIndexItem,
  EpigrafeReaderRow,
  SaveNotesResult,
} from './types';

const LAST_TEMA_STORAGE_KEY = 'bcm-os-temario-last-tema';
const EPIGRAFES_PAGE_SIZE = 1000;

const EPIGRAFE_READER_COLUMNS =
  'id, tema_id, orden, codigo_jerarquico, titulo, contenido_md, pagina_pdf, correccion_oficial, notas_personales, mnemotecnia, updated_at';

async function fetchAllEpigrafeIndex(): Promise<EpigrafeIndexItem[]> {
  const allRows: EpigrafeIndexItem[] = [];
  let from = 0;

  while (true) {
    const to = from + EPIGRAFES_PAGE_SIZE - 1;
    const { data, error } = await supabase
      .from('epigrafes')
      .select('id, tema_id, orden, codigo_jerarquico, titulo')
      .order('tema_id', { ascending: true })
      .order('orden', { ascending: true })
      .range(from, to);

    if (error) {
      break;
    }

    const batch = (data ?? []) as EpigrafeIndexItem[];
    allRows.push(...batch);

    if (batch.length < EPIGRAFES_PAGE_SIZE) {
      break;
    }

    from += EPIGRAFES_PAGE_SIZE;
  }

  return allRows;
}

function readStoredTemaId(): number | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(LAST_TEMA_STORAGE_KEY);
    if (!raw) return null;
    const parsed = Number.parseInt(raw, 10);
    return Number.isInteger(parsed) && parsed >= 1 && parsed <= 35
      ? parsed
      : null;
  } catch {
    return null;
  }
}

function storeTemaId(temaId: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LAST_TEMA_STORAGE_KEY, String(temaId));
  } catch {
    // Ignorar en entornos con almacenamiento restringido
  }
}

export type CatalogState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; temas: Tema[]; epigrafeIndex: EpigrafeIndexItem[] };

export type TemaDetailState =
  | { status: 'idle' }
  | { status: 'loading'; temaId: number }
  | { status: 'error'; temaId: number; message: string }
  | {
      status: 'ready';
      temaId: number;
      epigrafes: EpigrafeReaderRow[];
      questionCountsByEpigrafe: Record<string, number>;
      totalActiveQuestions: number;
    };

export function useTemario() {
  const [catalog, setCatalog] = useState<CatalogState>({ status: 'loading' });
  const [selectedTemaId, setSelectedTemaIdState] = useState<number | null>(
    readStoredTemaId
  );
  const [detail, setDetail] = useState<TemaDetailState>({ status: 'idle' });
  const [learningAnalytics, setLearningAnalytics] =
    useState<LearningAnalyticsSnapshot | null>(null);
  const detailRequestSeq = useRef(0);

  const selectTema = useCallback((temaId: number) => {
    setSelectedTemaIdState(temaId);
    storeTemaId(temaId);
  }, []);

  const refreshAnalytics = useCallback(async (force = false) => {
    if (!isSupabaseConfigured) return;
    try {
      const snap = await fetchLearningAnalyticsSnapshot({ force });
      setLearningAnalytics(snap);
    } catch {
      // Silencioso para no bloquear la lectura del temario si falla la analítica auxiliar
    }
  }, []);

  const fetchCatalog = useCallback(async () => {
    if (!isSupabaseConfigured) {
      setCatalog({
        status: 'error',
        message: 'Supabase no está configurado en el entorno.',
      });
      return;
    }

    setCatalog({ status: 'loading' });

    const [temasRes, epigrafeIndex] = await Promise.all([
      supabase.from('temas').select('*').order('id', { ascending: true }),
      fetchAllEpigrafeIndex(),
    ]);

    if (temasRes.error) {
      setCatalog({ status: 'error', message: temasRes.error.message });
      return;
    }

    const temas = temasRes.data ?? [];

    setCatalog({ status: 'ready', temas, epigrafeIndex });

    if (temas.length > 0) {
      setSelectedTemaIdState((current) => {
        if (current !== null && temas.some((t) => t.id === current)) {
          return current;
        }
        const firstId = temas[0].id;
        storeTemaId(firstId);
        return firstId;
      });
    }
  }, []);

  const fetchTemaDetail = useCallback(async (temaId: number) => {
    if (!isSupabaseConfigured) return;

    const seq = ++detailRequestSeq.current;
    setDetail({ status: 'loading', temaId });

    const [epigrafesRes, preguntasRes] = await Promise.all([
      supabase
        .from('epigrafes')
        .select(EPIGRAFE_READER_COLUMNS)
        .eq('tema_id', temaId)
        .order('orden', { ascending: true }),
      supabase
        .from('preguntas')
        .select('epigrafe_id')
        .eq('tema_id', temaId)
        .eq('estado', 'activa'),
    ]);

    if (seq !== detailRequestSeq.current) return;

    if (epigrafesRes.error) {
      setDetail({
        status: 'error',
        temaId,
        message: epigrafesRes.error.message,
      });
      return;
    }

    const epigrafes = (epigrafesRes.data ?? []) as EpigrafeReaderRow[];
    const questionCountsByEpigrafe: Record<string, number> = {};
    let totalActiveQuestions = 0;

    if (!preguntasRes.error && preguntasRes.data) {
      totalActiveQuestions = preguntasRes.data.length;
      for (const row of preguntasRes.data) {
        if (row.epigrafe_id) {
          questionCountsByEpigrafe[row.epigrafe_id] =
            (questionCountsByEpigrafe[row.epigrafe_id] ?? 0) + 1;
        }
      }
    }

    setDetail({
      status: 'ready',
      temaId,
      epigrafes,
      questionCountsByEpigrafe,
      totalActiveQuestions,
    });

    setCatalog((prev) => {
      if (prev.status !== 'ready') return prev;
      const nextForTema: EpigrafeIndexItem[] = epigrafes.map((ep) => ({
        id: ep.id,
        tema_id: ep.tema_id,
        orden: ep.orden,
        codigo_jerarquico: ep.codigo_jerarquico,
        titulo: ep.titulo,
      }));
      const otherItems = prev.epigrafeIndex.filter(
        (item) => item.tema_id !== temaId
      );
      return {
        ...prev,
        epigrafeIndex: [...otherItems, ...nextForTema],
      };
    });
  }, []);

  useEffect(() => {
    void fetchCatalog();
    void refreshAnalytics(false);
  }, [fetchCatalog, refreshAnalytics]);

  useEffect(() => {
    return subscribeLearningAnalyticsInvalidation(() => {
      void refreshAnalytics(true);
    });
  }, [refreshAnalytics]);

  useEffect(() => {
    if (catalog.status !== 'ready' || selectedTemaId === null) return;
    void fetchTemaDetail(selectedTemaId);
  }, [catalog.status, selectedTemaId, fetchTemaDetail]);

  const saveEpigrafeNotes = useCallback(
    async (
      epigrafeId: string,
      notasPersonales: string | null,
      mnemotecnia: string | null
    ): Promise<SaveNotesResult> => {
      if (!isSupabaseConfigured) {
        return { ok: false, error: 'Supabase no está configurado.' };
      }

      const updatedAt = new Date().toISOString();
      const { error } = await supabase
        .from('epigrafes')
        .update({
          notas_personales: notasPersonales,
          mnemotecnia,
          updated_at: updatedAt,
        })
        .eq('id', epigrafeId);

      if (error) {
        return { ok: false, error: error.message };
      }

      setDetail((prev) => {
        if (prev.status !== 'ready') return prev;
        return {
          ...prev,
          epigrafes: prev.epigrafes.map((ep) =>
            ep.id === epigrafeId
              ? {
                  ...ep,
                  notas_personales: notasPersonales,
                  mnemotecnia,
                  updated_at: updatedAt,
                }
              : ep
          ),
        };
      });

      return { ok: true };
    },
    []
  );

  const selectedTema = useMemo(() => {
    if (catalog.status !== 'ready' || selectedTemaId === null) return null;
    return catalog.temas.find((t) => t.id === selectedTemaId) ?? null;
  }, [catalog, selectedTemaId]);

  const epigrafesCountByTema = useMemo(() => {
    const counts: Record<number, number> = {};
    if (catalog.status !== 'ready') return counts;
    for (const item of catalog.epigrafeIndex) {
      counts[item.tema_id] = (counts[item.tema_id] ?? 0) + 1;
    }
    return counts;
  }, [catalog]);

  return {
    catalog,
    detail,
    learningAnalytics,
    selectedTemaId,
    selectedTema,
    epigrafesCountByTema,
    selectTema,
    refreshCatalog: fetchCatalog,
    refreshTemaDetail: fetchTemaDetail,
    refreshAnalytics,
    saveEpigrafeNotes,
  } as const;
}
