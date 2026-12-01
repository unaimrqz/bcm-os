/**
 * Tipos TypeScript alineados 1:1 con `docs/DATABASE.sql`.
 * Compatibles con `@supabase/supabase-js` (`createClient<Database>`).
 */

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type TemaBloque = 'legislacion' | 'tecnico' | 'operativo';

export type OpcionRespuesta = 'A' | 'B' | 'C' | 'D';

export type PreguntaOrigen =
  | 'oficial_tribunal'
  | 'ia_trampa'
  | 'radar_academia'
  | 'propia';

export type PreguntaDificultad = 1 | 2 | 3 | 4 | 5;

export type PreguntaEstado = 'activa' | 'borrador' | 'anulada';

export type SesionTestModo =
  | 'tema'
  | 'simulacro_cam'
  | 'fallos'
  | 'trampas'
  | 'mixto';

export type FsrsCardTipo = 'pregunta' | 'flashcard_cloze';

/** 0: New, 1: Learning, 2: Review, 3: Relearning (compatible 1:1 con ts-fsrs State) */
export type FsrsCardState = 0 | 1 | 2 | 3;

export type RadarFuenteTipo = 'web_oficial' | 'bocm' | 'youtube_channel';

export type RadarItemCategoria =
  | 'alerta_convocatoria'
  | 'pregunta_extraida'
  | 'tecnica_mnemotecnia'
  | 'reforma_normativa'
  | 'idea_ux_plataforma';

/** 1: Crítica (OEP/Tribunal), 2: Media, 3: Baja */
export type RadarPrioridad = 1 | 2 | 3;

export type RadarItemStatus = 'pending' | 'approved' | 'archived';

export interface Database {
  public: {
    Tables: {
      temas: {
        Row: {
          id: number;
          bloque: TemaBloque;
          titulo: string;
          version_pdf: string | null;
          peso_examen_estimado: number | null;
          updated_at: string | null;
        };
        Insert: {
          id: number;
          bloque: TemaBloque;
          titulo: string;
          version_pdf?: string | null;
          peso_examen_estimado?: number | null;
          updated_at?: string | null;
        };
        Update: {
          id?: number;
          bloque?: TemaBloque;
          titulo?: string;
          version_pdf?: string | null;
          peso_examen_estimado?: number | null;
          updated_at?: string | null;
        };
        Relationships: [];
      };
      epigrafes: {
        Row: {
          id: string;
          tema_id: number;
          orden: number;
          codigo_jerarquico: string;
          titulo: string;
          contenido_md: string;
          pagina_pdf: number | null;
          correccion_oficial: string | null;
          notas_personales: string | null;
          mnemotecnia: string | null;
          embedding: string | null;
          updated_at: string | null;
        };
        Insert: {
          id?: string;
          tema_id: number;
          orden: number;
          codigo_jerarquico: string;
          titulo: string;
          contenido_md: string;
          pagina_pdf?: number | null;
          correccion_oficial?: string | null;
          notas_personales?: string | null;
          mnemotecnia?: string | null;
          embedding?: string | number[] | null;
          updated_at?: string | null;
        };
        Update: {
          id?: string;
          tema_id?: number;
          orden?: number;
          codigo_jerarquico?: string;
          titulo?: string;
          contenido_md?: string;
          pagina_pdf?: number | null;
          correccion_oficial?: string | null;
          notas_personales?: string | null;
          mnemotecnia?: string | null;
          embedding?: string | number[] | null;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'epigrafes_tema_id_fkey';
            columns: ['tema_id'];
            isOneToOne: false;
            referencedRelation: 'temas';
            referencedColumns: ['id'];
          },
        ];
      };
      preguntas: {
        Row: {
          id: string;
          tema_id: number;
          epigrafe_id: string | null;
          enunciado: string;
          opcion_a: string;
          opcion_b: string;
          opcion_c: string;
          opcion_d: string;
          correcta: OpcionRespuesta;
          explicacion: string;
          cita_literal: string | null;
          origen: PreguntaOrigen;
          es_trampa_literal: boolean | null;
          dificultad: PreguntaDificultad | null;
          estado: PreguntaEstado;
          hash_dedup: string | null;
          created_at: string | null;
        };
        Insert: {
          id?: string;
          tema_id: number;
          epigrafe_id?: string | null;
          enunciado: string;
          opcion_a: string;
          opcion_b: string;
          opcion_c: string;
          opcion_d: string;
          correcta: OpcionRespuesta;
          explicacion: string;
          cita_literal?: string | null;
          origen: PreguntaOrigen;
          es_trampa_literal?: boolean | null;
          dificultad?: PreguntaDificultad | null;
          estado?: PreguntaEstado;
          hash_dedup?: string | null;
          created_at?: string | null;
        };
        Update: {
          id?: string;
          tema_id?: number;
          epigrafe_id?: string | null;
          enunciado?: string;
          opcion_a?: string;
          opcion_b?: string;
          opcion_c?: string;
          opcion_d?: string;
          correcta?: OpcionRespuesta;
          explicacion?: string;
          cita_literal?: string | null;
          origen?: PreguntaOrigen;
          es_trampa_literal?: boolean | null;
          dificultad?: PreguntaDificultad | null;
          estado?: PreguntaEstado;
          hash_dedup?: string | null;
          created_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'preguntas_tema_id_fkey';
            columns: ['tema_id'];
            isOneToOne: false;
            referencedRelation: 'temas';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'preguntas_epigrafe_id_fkey';
            columns: ['epigrafe_id'];
            isOneToOne: false;
            referencedRelation: 'epigrafes';
            referencedColumns: ['id'];
          },
        ];
      };
      sesiones_test: {
        Row: {
          id: string;
          modo: SesionTestModo;
          temas_incluidos: number[] | null;
          total_preguntas: number;
          aciertos: number | null;
          fallos: number | null;
          blancos: number | null;
          penalizacion_factor: number | null;
          nota_sobre_10: number | null;
          duracion_segundos: number | null;
          created_at: string | null;
          finished_at: string | null;
        };
        Insert: {
          id?: string;
          modo: SesionTestModo;
          temas_incluidos?: number[] | null;
          total_preguntas: number;
          aciertos?: number | null;
          fallos?: number | null;
          blancos?: number | null;
          penalizacion_factor?: number | null;
          nota_sobre_10?: number | null;
          duracion_segundos?: number | null;
          created_at?: string | null;
          finished_at?: string | null;
        };
        Update: {
          id?: string;
          modo?: SesionTestModo;
          temas_incluidos?: number[] | null;
          total_preguntas?: number;
          aciertos?: number | null;
          fallos?: number | null;
          blancos?: number | null;
          penalizacion_factor?: number | null;
          nota_sobre_10?: number | null;
          duracion_segundos?: number | null;
          created_at?: string | null;
          finished_at?: string | null;
        };
        Relationships: [];
      };
      respuestas_usuario: {
        Row: {
          id: string;
          sesion_id: string;
          pregunta_id: string;
          respuesta_dada: OpcionRespuesta | null;
          es_correcta: boolean | null;
          marcada_dudosa: boolean | null;
          tiempo_ms: number | null;
          created_at: string | null;
        };
        Insert: {
          id?: string;
          sesion_id: string;
          pregunta_id: string;
          respuesta_dada?: OpcionRespuesta | null;
          es_correcta?: boolean | null;
          marcada_dudosa?: boolean | null;
          tiempo_ms?: number | null;
          created_at?: string | null;
        };
        Update: {
          id?: string;
          sesion_id?: string;
          pregunta_id?: string;
          respuesta_dada?: OpcionRespuesta | null;
          es_correcta?: boolean | null;
          marcada_dudosa?: boolean | null;
          tiempo_ms?: number | null;
          created_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'respuestas_usuario_sesion_id_fkey';
            columns: ['sesion_id'];
            isOneToOne: false;
            referencedRelation: 'sesiones_test';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'respuestas_usuario_pregunta_id_fkey';
            columns: ['pregunta_id'];
            isOneToOne: false;
            referencedRelation: 'preguntas';
            referencedColumns: ['id'];
          },
        ];
      };
      fsrs_cards: {
        Row: {
          id: string;
          tipo: FsrsCardTipo;
          pregunta_id: string | null;
          epigrafe_id: string | null;
          anverso: string | null;
          reverso: string | null;
          due: string;
          stability: number;
          difficulty: number;
          elapsed_days: number;
          scheduled_days: number;
          reps: number;
          lapses: number;
          state: FsrsCardState;
          last_review: string | null;
          created_at: string | null;
        };
        Insert: {
          id?: string;
          tipo: FsrsCardTipo;
          pregunta_id?: string | null;
          epigrafe_id?: string | null;
          anverso?: string | null;
          reverso?: string | null;
          due?: string;
          stability?: number;
          difficulty?: number;
          elapsed_days?: number;
          scheduled_days?: number;
          reps?: number;
          lapses?: number;
          state?: FsrsCardState;
          last_review?: string | null;
          created_at?: string | null;
        };
        Update: {
          id?: string;
          tipo?: FsrsCardTipo;
          pregunta_id?: string | null;
          epigrafe_id?: string | null;
          anverso?: string | null;
          reverso?: string | null;
          due?: string;
          stability?: number;
          difficulty?: number;
          elapsed_days?: number;
          scheduled_days?: number;
          reps?: number;
          lapses?: number;
          state?: FsrsCardState;
          last_review?: string | null;
          created_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'fsrs_cards_pregunta_id_fkey';
            columns: ['pregunta_id'];
            isOneToOne: true;
            referencedRelation: 'preguntas';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'fsrs_cards_epigrafe_id_fkey';
            columns: ['epigrafe_id'];
            isOneToOne: false;
            referencedRelation: 'epigrafes';
            referencedColumns: ['id'];
          },
        ];
      };
      radar_fuentes: {
        Row: {
          id: string;
          nombre: string;
          tipo: RadarFuenteTipo;
          url_o_channel_id: string;
          activo: boolean | null;
          ultimo_hash_o_id: string | null;
          ultima_revision: string | null;
        };
        Insert: {
          id?: string;
          nombre: string;
          tipo: RadarFuenteTipo;
          url_o_channel_id: string;
          activo?: boolean | null;
          ultimo_hash_o_id?: string | null;
          ultima_revision?: string | null;
        };
        Update: {
          id?: string;
          nombre?: string;
          tipo?: RadarFuenteTipo;
          url_o_channel_id?: string;
          activo?: boolean | null;
          ultimo_hash_o_id?: string | null;
          ultima_revision?: string | null;
        };
        Relationships: [];
      };
      radar_items: {
        Row: {
          id: string;
          fuente_id: string | null;
          external_id: string | null;
          categoria: RadarItemCategoria;
          titulo: string;
          url_origen: string | null;
          resumen_md: string;
          payload_json: Json | null;
          tema_sugerido_id: number | null;
          prioridad: RadarPrioridad | null;
          status: RadarItemStatus;
          published_at: string | null;
          created_at: string | null;
        };
        Insert: {
          id?: string;
          fuente_id?: string | null;
          external_id?: string | null;
          categoria: RadarItemCategoria;
          titulo: string;
          url_origen?: string | null;
          resumen_md: string;
          payload_json?: Json | null;
          tema_sugerido_id?: number | null;
          prioridad?: RadarPrioridad | null;
          status?: RadarItemStatus;
          published_at?: string | null;
          created_at?: string | null;
        };
        Update: {
          id?: string;
          fuente_id?: string | null;
          external_id?: string | null;
          categoria?: RadarItemCategoria;
          titulo?: string;
          url_origen?: string | null;
          resumen_md?: string;
          payload_json?: Json | null;
          tema_sugerido_id?: number | null;
          prioridad?: RadarPrioridad | null;
          status?: RadarItemStatus;
          published_at?: string | null;
          created_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'radar_items_fuente_id_fkey';
            columns: ['fuente_id'];
            isOneToOne: false;
            referencedRelation: 'radar_fuentes';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'radar_items_tema_sugerido_id_fkey';
            columns: ['tema_sugerido_id'];
            isOneToOne: false;
            referencedRelation: 'temas';
            referencedColumns: ['id'];
          },
        ];
      };
    };
    Views: Record<string, never>;
    Functions: Record<string, never>;
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
}

export type PublicSchema = Database['public'];
export type TableName = keyof PublicSchema['Tables'];

export type Tables<T extends TableName> = PublicSchema['Tables'][T]['Row'];
export type TablesInsert<T extends TableName> =
  PublicSchema['Tables'][T]['Insert'];
export type TablesUpdate<T extends TableName> =
  PublicSchema['Tables'][T]['Update'];

// Alias ergonómicos de dominio
export type Tema = Tables<'temas'>;
export type Epigrafe = Tables<'epigrafes'>;
export type Pregunta = Tables<'preguntas'>;
export type SesionTest = Tables<'sesiones_test'>;
export type RespuestaUsuario = Tables<'respuestas_usuario'>;
export type FsrsCardRow = Tables<'fsrs_cards'>;
export type RadarFuente = Tables<'radar_fuentes'>;
export type RadarItem = Tables<'radar_items'>;
