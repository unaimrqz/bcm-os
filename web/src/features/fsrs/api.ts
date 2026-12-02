import type {
  FsrsCardRow,
  Pregunta,
  TablesInsert,
  Tema,
} from '../../lib/database.types';
import {
  buildInitialFsrsFields,
  tsFsrsCardToDbUpdate,
  type Card,
} from '../../lib/fsrs';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import type {
  FsrsEnrichedCard,
  FsrsEpigrafeMeta,
  FsrsEpigrafeOption,
  ValidatedFlashcardImport,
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

async function fetchAllFsrsCards(): Promise<FsrsCardRow[]> {
  const rows: FsrsCardRow[] = [];
  let from = 0;

  while (true) {
    const to = from + PAGE_SIZE - 1;
    const { data, error } = await supabase
      .from('fsrs_cards')
      .select('*')
      .order('due', { ascending: true })
      .range(from, to);

    if (error) {
      throw new Error(error.message);
    }

    const batch = (data ?? []) as FsrsCardRow[];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  return rows;
}

async function fetchPreguntasByIds(
  ids: readonly string[]
): Promise<Map<string, Pregunta>> {
  const map = new Map<string, Pregunta>();
  const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
  if (uniqueIds.length === 0) return map;

  for (const chunk of chunkArray(uniqueIds, IN_CHUNK_SIZE)) {
    const { data, error } = await supabase
      .from('preguntas')
      .select('*')
      .in('id', chunk);

    if (error) {
      throw new Error(error.message);
    }

    for (const row of (data ?? []) as Pregunta[]) {
      map.set(row.id, row);
    }
  }

  return map;
}

async function fetchEpigrafesMetaByIds(
  ids: readonly string[]
): Promise<Map<string, FsrsEpigrafeMeta>> {
  const map = new Map<string, FsrsEpigrafeMeta>();
  const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
  if (uniqueIds.length === 0) return map;

  for (const chunk of chunkArray(uniqueIds, IN_CHUNK_SIZE)) {
    const { data, error } = await supabase
      .from('epigrafes')
      .select(
        'id, tema_id, codigo_jerarquico, titulo, pagina_pdf, mnemotecnia, correccion_oficial'
      )
      .in('id', chunk);

    if (error) {
      throw new Error(error.message);
    }

    for (const row of (data ?? []) as FsrsEpigrafeMeta[]) {
      map.set(row.id, row);
    }
  }

  return map;
}

export interface FsrsWorkspaceData {
  temas: Tema[];
  cards: FsrsEnrichedCard[];
}

export async function fetchFsrsWorkspaceData(): Promise<FsrsWorkspaceData> {
  if (!isSupabaseConfigured) {
    throw new Error('Supabase no está configurado en el entorno.');
  }

  const [temasRes, rawCards] = await Promise.all([
    supabase.from('temas').select('*').order('id', { ascending: true }),
    fetchAllFsrsCards(),
  ]);

  if (temasRes.error) {
    throw new Error(temasRes.error.message);
  }

  const temas = (temasRes.data ?? []) as Tema[];
  const temasById = new Map<number, Tema>(temas.map((t) => [t.id, t]));

  const preguntaIds = rawCards
    .map((c) => c.pregunta_id)
    .filter((id): id is string => Boolean(id));
  const preguntasById = await fetchPreguntasByIds(preguntaIds);

  const epigrafeIds: string[] = [];
  for (const c of rawCards) {
    if (c.epigrafe_id) epigrafeIds.push(c.epigrafe_id);
    if (c.pregunta_id) {
      const q = preguntasById.get(c.pregunta_id);
      if (q?.epigrafe_id) epigrafeIds.push(q.epigrafe_id);
    }
  }
  const epigrafesById = await fetchEpigrafesMetaByIds(epigrafeIds);

  const cards: FsrsEnrichedCard[] = rawCards.map((card) => {
    const pregunta = card.pregunta_id
      ? (preguntasById.get(card.pregunta_id) ?? null)
      : null;
    const effectiveEpigrafeId = card.epigrafe_id ?? pregunta?.epigrafe_id ?? null;
    const epigrafe = effectiveEpigrafeId
      ? (epigrafesById.get(effectiveEpigrafeId) ?? null)
      : null;
    const effectiveTemaId = pregunta?.tema_id ?? epigrafe?.tema_id ?? null;
    const tema =
      effectiveTemaId !== null ? (temasById.get(effectiveTemaId) ?? null) : null;

    return {
      card,
      pregunta,
      epigrafe,
      tema,
      bloque: tema?.bloque ?? null,
    };
  });

  return { temas, cards };
}

export async function fetchEpigrafesByTema(
  temaId: number
): Promise<FsrsEpigrafeOption[]> {
  if (!isSupabaseConfigured) {
    throw new Error('Supabase no está configurado en el entorno.');
  }

  const { data, error } = await supabase
    .from('epigrafes')
    .select('id, tema_id, codigo_jerarquico, titulo, orden')
    .eq('tema_id', temaId)
    .order('orden', { ascending: true });

  if (error) {
    throw new Error(error.message);
  }

  return (data ?? []) as FsrsEpigrafeOption[];
}

export async function persistFsrsCardReview(
  cardId: string,
  nextCard: Card
): Promise<FsrsCardRow> {
  if (!isSupabaseConfigured) {
    throw new Error('Supabase no está configurado en el entorno.');
  }

  const updatePayload = tsFsrsCardToDbUpdate(nextCard);
  const { data, error } = await supabase
    .from('fsrs_cards')
    .update(updatePayload)
    .eq('id', cardId)
    .select('*')
    .single();

  if (error || !data) {
    throw new Error(
      error?.message ?? 'No se pudo guardar la calificación FSRS en Supabase.'
    );
  }

  return data as FsrsCardRow;
}

export interface CreateFlashcardInput {
  anverso: string;
  reverso: string;
  epigrafeId: string | null;
}

export async function createManualFlashcard(
  input: CreateFlashcardInput
): Promise<FsrsCardRow> {
  if (!isSupabaseConfigured) {
    throw new Error('Supabase no está configurado en el entorno.');
  }

  const insertPayload: TablesInsert<'fsrs_cards'> = {
    tipo: 'flashcard_cloze',
    pregunta_id: null,
    epigrafe_id: input.epigrafeId,
    anverso: input.anverso.trim(),
    reverso: input.reverso.trim(),
    ...buildInitialFsrsFields(new Date()),
  };

  const { data, error } = await supabase
    .from('fsrs_cards')
    .insert(insertPayload)
    .select('*')
    .single();

  if (error || !data) {
    throw new Error(
      error?.message ?? 'No se pudo crear la flashcard en Supabase.'
    );
  }

  return data as FsrsCardRow;
}

function normalizeFlashcardKey(anverso: string, reverso: string): string {
  return `${anverso.trim().toLowerCase().replace(/\s+/g, ' ')}|||${reverso
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')}`;
}

export interface ImportFlashcardsResult {
  inserted: number;
  skippedDuplicates: number;
  unresolvedEpigrafes: number;
}

export async function importFlashcardsBatch(
  items: readonly ValidatedFlashcardImport[],
  existingCards: readonly FsrsEnrichedCard[]
): Promise<ImportFlashcardsResult> {
  if (!isSupabaseConfigured) {
    throw new Error('Supabase no está configurado en el entorno.');
  }

  // Resolver pares (tema_id, codigo_jerarquico) si vienen en el JSON
  const temaIdsToResolve = Array.from(
    new Set(
      items
        .filter((i) => !i.epigrafe_id && i.tema_id !== null && i.codigo_jerarquico)
        .map((i) => i.tema_id!)
    )
  );

  const epigrafeByTemaAndCode = new Map<string, string>();
  if (temaIdsToResolve.length > 0) {
    const { data, error } = await supabase
      .from('epigrafes')
      .select('id, tema_id, codigo_jerarquico')
      .in('tema_id', temaIdsToResolve);

    if (error) {
      throw new Error(error.message);
    }

    for (const row of data ?? []) {
      epigrafeByTemaAndCode.set(
        `${row.tema_id}:${row.codigo_jerarquico.trim()}`,
        row.id
      );
    }
  }

  const existingKeys = new Set<string>();
  for (const item of existingCards) {
    if (
      item.card.tipo === 'flashcard_cloze' &&
      item.card.anverso &&
      item.card.reverso
    ) {
      existingKeys.add(
        normalizeFlashcardKey(item.card.anverso, item.card.reverso)
      );
    }
  }

  const baseFields = buildInitialFsrsFields(new Date());
  const rowsToInsert: TablesInsert<'fsrs_cards'>[] = [];
  let skippedDuplicates = 0;
  let unresolvedEpigrafes = 0;

  for (const item of items) {
    const key = normalizeFlashcardKey(item.anverso, item.reverso);
    if (existingKeys.has(key)) {
      skippedDuplicates += 1;
      continue;
    }
    existingKeys.add(key);

    let epigrafeId = item.epigrafe_id;
    if (!epigrafeId && item.tema_id !== null && item.codigo_jerarquico) {
      const resolved = epigrafeByTemaAndCode.get(
        `${item.tema_id}:${item.codigo_jerarquico.trim()}`
      );
      if (resolved) {
        epigrafeId = resolved;
      } else {
        unresolvedEpigrafes += 1;
      }
    }

    rowsToInsert.push({
      tipo: 'flashcard_cloze',
      pregunta_id: null,
      epigrafe_id: epigrafeId,
      anverso: item.anverso.trim(),
      reverso: item.reverso.trim(),
      ...baseFields,
    });
  }

  let inserted = 0;
  for (const chunk of chunkArray(rowsToInsert, 100)) {
    const { data, error } = await supabase
      .from('fsrs_cards')
      .insert(chunk)
      .select('id');

    if (error) {
      throw new Error(error.message);
    }

    inserted += (data ?? []).length;
  }

  return {
    inserted,
    skippedDuplicates,
    unresolvedEpigrafes,
  };
}

export async function deleteFsrsCard(cardId: string): Promise<void> {
  if (!isSupabaseConfigured) {
    throw new Error('Supabase no está configurado en el entorno.');
  }

  const { error } = await supabase
    .from('fsrs_cards')
    .delete()
    .eq('id', cardId);

  if (error) {
    throw new Error(error.message);
  }
}
