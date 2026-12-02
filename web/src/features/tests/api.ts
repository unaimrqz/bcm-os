import type {
  Pregunta,
  RespuestaUsuario,
  SesionTest,
  SesionTestModo,
  TablesInsert,
  Tema,
} from '../../lib/database.types';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import { computeEnunciadoHash, shuffleArray } from './scoring';
import {
  CAM_PENALTY_FACTOR,
  SIMULACRO_CAM_TOTAL,
  type EpigrafeFull,
  type EpigrafeMeta,
  type HistorySessionDetail,
  type PreguntaSummaryRow,
  type ReviewedQuestionItem,
  type TestCatalogData,
  type TestConfig,
  type ValidatedImportPregunta,
} from './types';

const PAGE_SIZE = 1000;
const IN_CHUNK_SIZE = 150;

function chunkArray<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

async function fetchAllActiveQuestionSummaries(): Promise<
  PreguntaSummaryRow[]
> {
  const rows: PreguntaSummaryRow[] = [];
  let from = 0;

  while (true) {
    const to = from + PAGE_SIZE - 1;
    const { data, error } = await supabase
      .from('preguntas')
      .select('id, tema_id, epigrafe_id, origen, es_trampa_literal')
      .eq('estado', 'activa')
      .order('id', { ascending: true })
      .range(from, to);

    if (error) {
      throw new Error(error.message);
    }

    const batch = (data ?? []) as PreguntaSummaryRow[];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  return rows;
}

async function fetchAllFailedQuestionIds(): Promise<string[]> {
  const seen = new Set<string>();
  const ordered: string[] = [];
  let from = 0;

  while (true) {
    const to = from + PAGE_SIZE - 1;
    const { data, error } = await supabase
      .from('respuestas_usuario')
      .select('pregunta_id')
      .eq('es_correcta', false)
      .order('created_at', { ascending: false })
      .range(from, to);

    if (error) {
      throw new Error(error.message);
    }

    const batch = data ?? [];
    for (const row of batch) {
      if (!seen.has(row.pregunta_id)) {
        seen.add(row.pregunta_id);
        ordered.push(row.pregunta_id);
      }
    }

    if (batch.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  return ordered;
}

export async function fetchEpigrafesMetaByIds(
  ids: readonly string[]
): Promise<Map<string, EpigrafeMeta>> {
  const map = new Map<string, EpigrafeMeta>();
  const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
  if (uniqueIds.length === 0) return map;

  for (const chunk of chunkArray(uniqueIds, IN_CHUNK_SIZE)) {
    const { data, error } = await supabase
      .from('epigrafes')
      .select('id, tema_id, codigo_jerarquico, titulo, pagina_pdf')
      .in('id', chunk);

    if (error) {
      continue;
    }

    for (const row of (data ?? []) as EpigrafeMeta[]) {
      map.set(row.id, row);
    }
  }

  return map;
}

export async function fetchTestCatalog(): Promise<TestCatalogData> {
  if (!isSupabaseConfigured) {
    throw new Error('Supabase no está configurado en el entorno.');
  }

  const [temasRes, activeQuestions, failedRawIds] = await Promise.all([
    supabase.from('temas').select('*').order('id', { ascending: true }),
    fetchAllActiveQuestionSummaries(),
    fetchAllFailedQuestionIds(),
  ]);

  if (temasRes.error) {
    throw new Error(temasRes.error.message);
  }

  const temas = (temasRes.data ?? []) as Tema[];
  const activeIdSet = new Set(activeQuestions.map((q) => q.id));
  const failedQuestionIds = failedRawIds.filter((id) => activeIdSet.has(id));

  const epigrafeIdsWithQuestions = Array.from(
    new Set(
      activeQuestions
        .map((q) => q.epigrafe_id)
        .filter((id): id is string => Boolean(id))
    )
  );
  const epMap = await fetchEpigrafesMetaByIds(epigrafeIdsWithQuestions);
  const epigrafesWithQuestions = Array.from(epMap.values()).sort((a, b) => {
    if (a.tema_id !== b.tema_id) return a.tema_id - b.tema_id;
    return a.codigo_jerarquico.localeCompare(b.codigo_jerarquico, 'es', {
      numeric: true,
    });
  });

  return {
    temas,
    activeQuestions,
    failedQuestionIds,
    epigrafesWithQuestions,
  };
}

export function getMatchingQuestionIds(
  config: TestConfig,
  catalog: TestCatalogData
): string[] {
  const failedSet = new Set(catalog.failedQuestionIds);
  const bloqueTemaIds = new Set(
    catalog.temas
      .filter((t) => t.bloque === config.selectedBloque)
      .map((t) => t.id)
  );
  const selectedTemaSet = new Set(config.selectedTemaIds);

  const filtered = catalog.activeQuestions.filter((q) => {
    if (config.origenFilter !== 'todos' && q.origen !== config.origenFilter) {
      return false;
    }

    switch (config.selectionMode) {
      case 'tema':
        return selectedTemaSet.has(q.tema_id);
      case 'bloque':
        return bloqueTemaIds.has(q.tema_id);
      case 'epigrafe':
        return Boolean(
          config.epigrafeTarget &&
            q.epigrafe_id === config.epigrafeTarget.epigrafeId
        );
      case 'fallos':
        return failedSet.has(q.id);
      case 'trampas':
        return Boolean(q.es_trampa_literal);
      case 'simulacro_cam':
        return true;
    }
  });

  if (config.selectionMode === 'fallos') {
    const allowedSet = new Set(filtered.map((q) => q.id));
    return catalog.failedQuestionIds.filter((id) => allowedSet.has(id));
  }

  return filtered.map((q) => q.id);
}

export async function fetchQuestionsByIds(
  ids: readonly string[]
): Promise<{
  questions: Pregunta[];
  epigrafesMap: Map<string, EpigrafeMeta>;
}> {
  if (ids.length === 0) {
    return { questions: [], epigrafesMap: new Map() };
  }

  const byId = new Map<string, Pregunta>();
  for (const chunk of chunkArray(ids, IN_CHUNK_SIZE)) {
    const { data, error } = await supabase
      .from('preguntas')
      .select('*')
      .in('id', chunk)
      .eq('estado', 'activa');

    if (error) {
      throw new Error(error.message);
    }

    for (const row of (data ?? []) as Pregunta[]) {
      byId.set(row.id, row);
    }
  }

  const questions = ids
    .map((id) => byId.get(id))
    .filter((q): q is Pregunta => Boolean(q));

  const epIds = questions
    .map((q) => q.epigrafe_id)
    .filter((id): id is string => Boolean(id));
  const epigrafesMap = await fetchEpigrafesMetaByIds(epIds);

  return { questions, epigrafesMap };
}

export async function loadQuestionsForSession(
  config: TestConfig,
  catalog: TestCatalogData
): Promise<{
  questions: Pregunta[];
  epigrafesMap: Map<string, EpigrafeMeta>;
}> {
  const matchingIds = getMatchingQuestionIds(config, catalog);
  if (matchingIds.length === 0) {
    return { questions: [], epigrafesMap: new Map() };
  }

  const limit =
    config.selectionMode === 'simulacro_cam'
      ? SIMULACRO_CAM_TOTAL
      : config.questionLimit === 'all'
        ? matchingIds.length
        : config.questionLimit;

  const selectedIds = shuffleArray(matchingIds).slice(0, limit);
  return fetchQuestionsByIds(selectedIds);
}

export interface SaveSessionPayload {
  modo: SesionTestModo;
  temasIncluidos: number[];
  totalPreguntas: number;
  aciertos: number;
  fallos: number;
  blancos: number;
  notaSobre10: number;
  duracionSegundos: number;
  createdAt: string;
  finishedAt: string;
  respuestas: Array<{
    pregunta_id: string;
    respuesta_dada: RespuestaUsuario['respuesta_dada'];
    es_correcta: boolean | null;
    marcada_dudosa: boolean;
    tiempo_ms: number;
  }>;
}

export async function saveCompletedSession(
  payload: SaveSessionPayload
): Promise<SesionTest> {
  if (!isSupabaseConfigured) {
    throw new Error('Supabase no está configurado en el entorno.');
  }

  const sessionInsert: TablesInsert<'sesiones_test'> = {
    modo: payload.modo,
    temas_incluidos:
      payload.temasIncluidos.length > 0 ? payload.temasIncluidos : null,
    total_preguntas: payload.totalPreguntas,
    aciertos: payload.aciertos,
    fallos: payload.fallos,
    blancos: payload.blancos,
    penalizacion_factor: CAM_PENALTY_FACTOR,
    nota_sobre_10: Number(payload.notaSobre10.toFixed(2)),
    duracion_segundos: Math.max(0, Math.round(payload.duracionSegundos)),
    created_at: payload.createdAt,
    finished_at: payload.finishedAt,
  };

  const { data: sessionRow, error: sessionErr } = await supabase
    .from('sesiones_test')
    .insert(sessionInsert)
    .select('*')
    .single();

  if (sessionErr || !sessionRow) {
    throw new Error(
      sessionErr?.message ?? 'No se pudo guardar la sesión en Supabase.'
    );
  }

  if (payload.respuestas.length > 0) {
    const answerRows: TablesInsert<'respuestas_usuario'>[] =
      payload.respuestas.map((r) => ({
        sesion_id: sessionRow.id,
        pregunta_id: r.pregunta_id,
        respuesta_dada: r.respuesta_dada,
        es_correcta: r.es_correcta,
        marcada_dudosa: r.marcada_dudosa,
        tiempo_ms: Math.max(0, Math.round(r.tiempo_ms)),
      }));

    for (const chunk of chunkArray(answerRows, 100)) {
      const { error: answersErr } = await supabase
        .from('respuestas_usuario')
        .insert(chunk);

      if (answersErr) {
        throw new Error(
          `Sesión creada, pero falló el guardado de respuestas: ${answersErr.message}`
        );
      }
    }
  }

  return sessionRow as SesionTest;
}

export async function fetchRecentSessions(limit = 30): Promise<SesionTest[]> {
  if (!isSupabaseConfigured) {
    throw new Error('Supabase no está configurado en el entorno.');
  }

  const { data, error } = await supabase
    .from('sesiones_test')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error) {
    throw new Error(error.message);
  }

  return (data ?? []) as SesionTest[];
}

export async function fetchHistorySessionDetail(
  sesion: SesionTest
): Promise<HistorySessionDetail> {
  if (!isSupabaseConfigured) {
    throw new Error('Supabase no está configurado en el entorno.');
  }

  const { data: respuestasData, error: respError } = await supabase
    .from('respuestas_usuario')
    .select('*')
    .eq('sesion_id', sesion.id)
    .order('created_at', { ascending: true });

  if (respError) {
    throw new Error(respError.message);
  }

  const respuestasRaw = (respuestasData ?? []) as RespuestaUsuario[];
  const preguntaIds = Array.from(
    new Set(respuestasRaw.map((r) => r.pregunta_id))
  );

  const preguntasById = new Map<string, Pregunta>();
  for (const chunk of chunkArray(preguntaIds, IN_CHUNK_SIZE)) {
    const { data: qData, error: qError } = await supabase
      .from('preguntas')
      .select('*')
      .in('id', chunk);

    if (qError) {
      throw new Error(qError.message);
    }

    for (const row of (qData ?? []) as Pregunta[]) {
      preguntasById.set(row.id, row);
    }
  }

  const epIds = Array.from(preguntasById.values())
    .map((q) => q.epigrafe_id)
    .filter((id): id is string => Boolean(id));
  const epigrafesMap = await fetchEpigrafesMetaByIds(epIds);

  const items: ReviewedQuestionItem[] = [];
  for (const resp of respuestasRaw) {
    const pregunta = preguntasById.get(resp.pregunta_id);
    if (!pregunta) continue;
    items.push({
      pregunta,
      epigrafe: pregunta.epigrafe_id
        ? (epigrafesMap.get(pregunta.epigrafe_id) ?? null)
        : null,
      respuestaDada: resp.respuesta_dada,
      esCorrecta: resp.es_correcta,
      marcadaDudosa: Boolean(resp.marcada_dudosa),
      tiempoMs: resp.tiempo_ms,
    });
  }

  return {
    sesion,
    items,
    respuestasRaw,
  };
}

export async function fetchEpigrafeFull(
  epigrafeId: string
): Promise<EpigrafeFull | null> {
  if (!isSupabaseConfigured) {
    throw new Error('Supabase no está configurado en el entorno.');
  }

  const { data, error } = await supabase
    .from('epigrafes')
    .select(
      'id, tema_id, codigo_jerarquico, titulo, contenido_md, pagina_pdf, correccion_oficial'
    )
    .eq('id', epigrafeId)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  return (data as EpigrafeFull | null) ?? null;
}

export async function insertValidatedPreguntas(
  items: readonly ValidatedImportPregunta[]
): Promise<{ inserted: number; skippedDuplicates: number }> {
  if (!isSupabaseConfigured) {
    throw new Error('Supabase no está configurado en el entorno.');
  }

  // Deduplicar dentro del propio lote por hash normalizado del enunciado
  const seenHashes = new Set<string>();
  const rowsToInsert: TablesInsert<'preguntas'>[] = [];
  let inBatchDuplicates = 0;

  for (const item of items) {
    const hash = await computeEnunciadoHash(item.enunciado);
    if (seenHashes.has(hash)) {
      inBatchDuplicates += 1;
      continue;
    }
    seenHashes.add(hash);

    rowsToInsert.push({
      tema_id: item.tema_id,
      epigrafe_id: item.epigrafe_id,
      enunciado: item.enunciado,
      opcion_a: item.opcion_a,
      opcion_b: item.opcion_b,
      opcion_c: item.opcion_c,
      opcion_d: item.opcion_d,
      correcta: item.correcta,
      explicacion: item.explicacion,
      cita_literal: item.cita_literal,
      origen: item.origen,
      es_trampa_literal: item.es_trampa_literal,
      dificultad: item.dificultad,
      estado: 'activa',
      hash_dedup: hash,
    });
  }

  let inserted = 0;

  for (const chunk of chunkArray(rowsToInsert, 50)) {
    const { data, error } = await supabase
      .from('preguntas')
      .upsert(chunk, {
        onConflict: 'hash_dedup',
        ignoreDuplicates: true,
      })
      .select('id');

    if (error) {
      throw new Error(error.message);
    }

    inserted += (data ?? []).length;
  }

  const skippedDuplicates =
    inBatchDuplicates + Math.max(0, rowsToInsert.length - inserted);

  return { inserted, skippedDuplicates };
}
