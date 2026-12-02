import type {
  RadarFuente,
  RadarFuenteTipo,
  RadarItem,
  RadarItemStatus,
  TablesInsert,
  Tema,
} from '../../lib/database.types';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import {
  compareRadarFuentes,
  compareRadarItemsByDateDesc,
  getEffectiveDate,
  isOfficialRadarItem,
  type RadarEnrichedItem,
  type RadarWorkspaceData,
} from './types';

const MAX_RADAR_ITEMS = 500;

export async function fetchRadarWorkspaceData(): Promise<RadarWorkspaceData> {
  if (!isSupabaseConfigured) {
    throw new Error('Supabase no está configurado en el entorno.');
  }

  const [itemsRes, fuentesRes, temasRes] = await Promise.all([
    supabase
      .from('radar_items')
      .select('*')
      .order('published_at', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false })
      .limit(MAX_RADAR_ITEMS),
    supabase.from('radar_fuentes').select('*').order('nombre', { ascending: true }),
    supabase.from('temas').select('*').order('id', { ascending: true }),
  ]);

  if (itemsRes.error) {
    throw new Error(itemsRes.error.message);
  }
  if (fuentesRes.error) {
    throw new Error(fuentesRes.error.message);
  }
  if (temasRes.error) {
    throw new Error(temasRes.error.message);
  }

  const fuentes = ((fuentesRes.data ?? []) as RadarFuente[]).sort(
    compareRadarFuentes
  );
  const temas = (temasRes.data ?? []) as Tema[];
  const rawItems = ((itemsRes.data ?? []) as RadarItem[]).sort(
    compareRadarItemsByDateDesc
  );

  const fuentesById = new Map<string, RadarFuente>(
    fuentes.map((f) => [f.id, f])
  );
  const temasById = new Map<number, Tema>(temas.map((t) => [t.id, t]));

  const items: RadarEnrichedItem[] = rawItems.map((item) => {
    const fuente = item.fuente_id ? (fuentesById.get(item.fuente_id) ?? null) : null;
    const tema =
      item.tema_sugerido_id !== null
        ? (temasById.get(item.tema_sugerido_id) ?? null)
        : null;
    return {
      item,
      fuente,
      tema,
      isOfficial: isOfficialRadarItem(item, fuente),
      effectiveDate: getEffectiveDate(item),
    };
  });

  return { items, fuentes, temas };
}

/**
 * Consulta ligera del número de alertas oficiales sin leer (`status = 'pending'`)
 * para el badge discreto de navegación en `App.tsx`.
 */
export async function fetchUnreadOfficialRadarCount(): Promise<number> {
  if (!isSupabaseConfigured) return 0;

  const [pendingRes, fuentesRes] = await Promise.all([
    supabase
      .from('radar_items')
      .select('id, fuente_id, categoria, prioridad')
      .eq('status', 'pending'),
    supabase.from('radar_fuentes').select('id, tipo'),
  ]);

  if (pendingRes.error) {
    throw new Error(pendingRes.error.message);
  }
  if (fuentesRes.error) {
    throw new Error(fuentesRes.error.message);
  }

  const fuentesById = new Map<string, Pick<RadarFuente, 'tipo'>>(
    ((fuentesRes.data ?? []) as Pick<RadarFuente, 'id' | 'tipo'>[]).map((f) => [
      f.id,
      { tipo: f.tipo },
    ])
  );

  let count = 0;
  for (const row of (pendingRes.data ?? []) as Pick<
    RadarItem,
    'id' | 'fuente_id' | 'categoria' | 'prioridad'
  >[]) {
    const fuente = row.fuente_id ? (fuentesById.get(row.fuente_id) ?? null) : null;
    if (isOfficialRadarItem(row, fuente)) {
      count += 1;
    }
  }

  return count;
}

export async function updateRadarItemStatus(
  itemId: string,
  status: RadarItemStatus
): Promise<RadarItem> {
  if (!isSupabaseConfigured) {
    throw new Error('Supabase no está configurado en el entorno.');
  }

  const { data, error } = await supabase
    .from('radar_items')
    .update({ status })
    .eq('id', itemId)
    .select('*')
    .single();

  if (error || !data) {
    throw new Error(
      error?.message ?? 'No se pudo actualizar el estado del aviso en Supabase.'
    );
  }

  return data as RadarItem;
}

export async function toggleRadarFuenteActivo(
  fuenteId: string,
  activo: boolean
): Promise<RadarFuente> {
  if (!isSupabaseConfigured) {
    throw new Error('Supabase no está configurado en el entorno.');
  }

  const { data, error } = await supabase
    .from('radar_fuentes')
    .update({ activo })
    .eq('id', fuenteId)
    .select('*')
    .single();

  if (error || !data) {
    throw new Error(
      error?.message ?? 'No se pudo actualizar el estado de la fuente.'
    );
  }

  return data as RadarFuente;
}

export interface CreateRadarFuenteInput {
  nombre: string;
  tipo: RadarFuenteTipo;
  url_o_channel_id: string;
}

export async function createRadarFuente(
  input: CreateRadarFuenteInput
): Promise<RadarFuente> {
  if (!isSupabaseConfigured) {
    throw new Error('Supabase no está configurado en el entorno.');
  }

  const payload: TablesInsert<'radar_fuentes'> = {
    nombre: input.nombre.trim(),
    tipo: input.tipo,
    url_o_channel_id: input.url_o_channel_id.trim(),
    activo: true,
  };

  const { data, error } = await supabase
    .from('radar_fuentes')
    .insert(payload)
    .select('*')
    .single();

  if (error || !data) {
    if (error?.code === '23505') {
      throw new Error('Ya existe una fuente monitorizada con esa URL o canal.');
    }
    throw new Error(
      error?.message ?? 'No se pudo añadir la fuente en Supabase.'
    );
  }

  return data as RadarFuente;
}
