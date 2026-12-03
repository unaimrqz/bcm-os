import {
  assertValidPsicoQuestion,
  buildVerifiedOptions,
  createRng,
} from '../prng.ts';
import type { PsicoQuestion } from '../types.ts';

interface VerbalBankEntry {
  key: string;
  subtipo:
    | 'sinonimo'
    | 'antonimo'
    | 'analogia'
    | 'termino_excluido'
    | 'ortografia_rae';
  subtipoLabel: string;
  enunciado: string;
  correct: string;
  distractors: [string, string, string];
  explicacion: string;
}

export const VERBAL_ORTOGRAFIA_BANK: readonly VerbalBankEntry[] = [
  // =========================================================================
  // 1. SINÓNIMOS CULTOS (20 ítems)
  // =========================================================================
  {
    key: 'sin-01',
    subtipo: 'sinonimo',
    subtipoLabel: 'Sinónimo culto',
    enunciado: 'Señala el sinónimo más preciso de «PROLIJO»:',
    correct: 'Minucioso',
    distractors: ['Escueto', 'Desaliñado', 'Efímero'],
    explicacion:
      '«Prolijo» significa largo, dilatado con exceso o excesivamente cuidadoso y minucioso (DLE). «Escueto» es su antónimo.',
  },
  {
    key: 'sin-02',
    subtipo: 'sinonimo',
    subtipoLabel: 'Sinónimo culto',
    enunciado: 'Señala el sinónimo más preciso de «ABÚLICO»:',
    correct: 'Apático',
    distractors: ['Vehemente', 'Pródigo', 'Sagaz'],
    explicacion:
      '«Abúlico» designa a quien padece abulia, es decir, falta de voluntad o energía; equivale a apático o desganado.',
  },
  {
    key: 'sin-03',
    subtipo: 'sinonimo',
    subtipoLabel: 'Sinónimo culto',
    enunciado: 'Señala el sinónimo más preciso de «CONTUMAZ»:',
    correct: 'Obstinado',
    distractors: ['Dócil', 'Ponderado', 'Fugaz'],
    explicacion:
      '«Contumaz» significa rebelde, porfiado y tenaz en mantener un error o una actitud; su sinónimo directo es «obstinado».',
  },
  {
    key: 'sin-04',
    subtipo: 'sinonimo',
    subtipoLabel: 'Sinónimo culto',
    enunciado: 'Señala el sinónimo más preciso de «PUSILÁNIME»:',
    correct: 'Apocado',
    distractors: ['Temerario', 'Magnánimo', 'Altanero'],
    explicacion:
      '«Pusilánime» describe a la persona falta de ánimo y valor para afrontar dificultades o riesgos; equivale a «apocado» o cobarde.',
  },
  {
    key: 'sin-05',
    subtipo: 'sinonimo',
    subtipoLabel: 'Sinónimo culto',
    enunciado: 'Señala el sinónimo más preciso de «VENAL»:',
    correct: 'Sobornable',
    distractors: ['Venerable', 'Vitalicio', 'Venenoso'],
    explicacion:
      '«Venal» (del lat. venalis, vendible) se aplica a quien se deja corromper o sobornar con dádivas. No confundir con «venial» (leve).',
  },
  {
    key: 'sin-06',
    subtipo: 'sinonimo',
    subtipoLabel: 'Sinónimo culto',
    enunciado: 'Señala el sinónimo más preciso de «CONSPICUO»:',
    correct: 'Ilustre',
    distractors: ['Anodino', 'Suspicaz', 'Contiguo'],
    explicacion:
      '«Conspicuo» significa ilustre, visible, sobresaliente o prestigioso en una materia o comunidad.',
  },
  {
    key: 'sin-07',
    subtipo: 'sinonimo',
    subtipoLabel: 'Sinónimo culto',
    enunciado: 'Señala el sinónimo más preciso de «INMARCESIBLE»:',
    correct: 'Inmarchitable',
    distractors: ['Imprescindible', 'Irremediable', 'Inexpugnable'],
    explicacion:
      '«Inmarcesible» significa literalmente que no se puede marchitar; en sentido figurado, imperecedero o inmarchitable.',
  },
  {
    key: 'sin-08',
    subtipo: 'sinonimo',
    subtipoLabel: 'Sinónimo culto',
    enunciado: 'Señala el sinónimo más preciso de «PERSPICAZ»:',
    correct: 'Sagaz',
    distractors: ['Pertinaz', 'Locuaz', 'Incapaz'],
    explicacion:
      '«Perspicaz» se refiere al ingenio agudo y penetrante que percibe detalles ocultos; equivale a «sagaz».',
  },
  {
    key: 'sin-09',
    subtipo: 'sinonimo',
    subtipoLabel: 'Sinónimo culto',
    enunciado: 'Señala el sinónimo más preciso de «ACENDRADO»:',
    correct: 'Puro',
    distractors: ['Acrecentado', 'Agriado', 'Taimado'],
    explicacion:
      '«Acendrado» (de acendrar, depurar metales) significa puro, sin mancha ni defecto.',
  },
  {
    key: 'sin-10',
    subtipo: 'sinonimo',
    subtipoLabel: 'Sinónimo culto',
    enunciado: 'Señala el sinónimo más preciso de «MELIFLUO»:',
    correct: 'Empalagoso',
    distractors: ['Áspero', 'Luctuoso', 'Escabroso'],
    explicacion:
      '«Melifluo» significa dulce, suave y delicado en el trato o al hablar, especialmente en grado excesivo o empalagoso.',
  },
  {
    key: 'sin-11',
    subtipo: 'sinonimo',
    subtipoLabel: 'Sinónimo culto',
    enunciado: 'Señala el sinónimo más preciso de «FALAZ»:',
    correct: 'Engañoso',
    distractors: ['Fugaz', 'Feraz', 'Audaz'],
    explicacion:
      '«Falaz» significa embustero, falso o engañoso, que atrae con falsas apariencias.',
  },
  {
    key: 'sin-12',
    subtipo: 'sinonimo',
    subtipoLabel: 'Sinónimo culto',
    enunciado: 'Señala el sinónimo más preciso de «UBICUO»:',
    correct: 'Omnipresente',
    distractors: ['Inicuo', 'Oblicuo', 'Inocuo'],
    explicacion:
      '«Ubicuo» significa que está presente a un mismo tiempo en todas partes; equivale a «omnipresente».',
  },
  {
    key: 'sin-13',
    subtipo: 'sinonimo',
    subtipoLabel: 'Sinónimo culto',
    enunciado: 'Señala el sinónimo más preciso de «LACÓNICO»:',
    correct: 'Conciso',
    distractors: ['Verboso', 'Melancólico', 'Irónico'],
    explicacion:
      '«Lacónico» significa breve, conciso y compendioso en la expresión.',
  },
  {
    key: 'sin-14',
    subtipo: 'sinonimo',
    subtipoLabel: 'Sinónimo culto',
    enunciado: 'Señala el sinónimo más preciso de «INCÓLUME»:',
    correct: 'Ileso',
    distractors: ['Indolente', 'Inerme', 'Insolente'],
    explicacion:
      '«Incólume» significa sano, sin lesión ni menoscabo; su sinónimo exacto es «ileso».',
  },
  {
    key: 'sin-15',
    subtipo: 'sinonimo',
    subtipoLabel: 'Sinónimo culto',
    enunciado: 'Señala el sinónimo más preciso de «DELEZNABLE»:',
    correct: 'Despreciable',
    distractors: ['Inquebrantable', 'Encomiable', 'Indeleble'],
    explicacion:
      '«Deleznable» significa despreciable, de poco valor o poco durable y fácil de deshacer.',
  },
  {
    key: 'sin-16',
    subtipo: 'sinonimo',
    subtipoLabel: 'Sinónimo culto',
    enunciado: 'Señala el sinónimo más preciso de «BALDÍO»:',
    correct: 'Estéril',
    distractors: ['Fecundo', 'Sombrío', 'Bravío'],
    explicacion:
      '«Baldío» se aplica a la tierra sin cultivar o, en sentido figurado, a un esfuerzo vano, infructuoso o estéril.',
  },
  {
    key: 'sin-17',
    subtipo: 'sinonimo',
    subtipoLabel: 'Sinónimo culto',
    enunciado: 'Señala el sinónimo más preciso de «PRÍSTINO»:',
    correct: 'Original',
    distractors: ['Vetusto', 'Adulterado', 'Tardío'],
    explicacion:
      '«Prístino» significa antiguo, primero, primitivo, original e inalterado.',
  },
  {
    key: 'sin-18',
    subtipo: 'sinonimo',
    subtipoLabel: 'Sinónimo culto',
    enunciado: 'Señala el sinónimo más preciso de «EXIGUO»:',
    correct: 'Escaso',
    distractors: ['Exigente', 'Contiguo', 'Cuantioso'],
    explicacion:
      '«Exiguo» significa insuficiente o escaso en cantidad o tamaño.',
  },
  {
    key: 'sin-19',
    subtipo: 'sinonimo',
    subtipoLabel: 'Sinónimo culto',
    enunciado: 'Señala el sinónimo más preciso de «INICUO»:',
    correct: 'Injusto',
    distractors: ['Inofensivo', 'Equitativo', 'Sinuoso'],
    explicacion:
      '«Inicuo» significa malvado o contrario a la equidad (injusto). No confundir con «inocuo» (que no hace daño).',
  },
  {
    key: 'sin-20',
    subtipo: 'sinonimo',
    subtipoLabel: 'Sinónimo culto',
    enunciado: 'Señala el sinónimo más preciso de «SOLÍCITO»:',
    correct: 'Diligente',
    distractors: ['Indiferente', 'Ilícito', 'Tácito'],
    explicacion:
      '«Solícito» significa diligente, cuidadoso y atento en atender o ejecutar algo.',
  },

  // =========================================================================
  // 2. ANTÓNIMOS CULTOS (20 ítems)
  // =========================================================================
  {
    key: 'ant-01',
    subtipo: 'antonimo',
    subtipoLabel: 'Antónimo culto',
    enunciado: 'Señala el antónimo más preciso de «LOCUAZ»:',
    correct: 'Taciturno',
    distractors: ['Elocuente', 'Gárrulo', 'Parlanchín'],
    explicacion:
      '«Locuaz» significa que habla mucho o demasiado; su antónimo es «taciturno» (callado, silencioso).',
  },
  {
    key: 'ant-02',
    subtipo: 'antonimo',
    subtipoLabel: 'Antónimo culto',
    enunciado: 'Señala el antónimo más preciso de «FRUGAL»:',
    correct: 'Copioso',
    distractors: ['Sobrio', 'Parco', 'Austero'],
    explicacion:
      '«Frugal» significa parco y moderado en comer y beber; su opuesto es «copioso» o abundante.',
  },
  {
    key: 'ant-03',
    subtipo: 'antonimo',
    subtipoLabel: 'Antónimo culto',
    enunciado: 'Señala el antónimo más preciso de «MAGNÁNIMO»:',
    correct: 'Mezquino',
    distractors: ['Generoso', 'Altruista', 'Benévolo'],
    explicacion:
      '«Magnánimo» designa a quien tiene grandeza de ánimo y generosidad; el antónimo directo es «mezquino».',
  },
  {
    key: 'ant-04',
    subtipo: 'antonimo',
    subtipoLabel: 'Antónimo culto',
    enunciado: 'Señala el antónimo más preciso de «ECUÁNIME»:',
    correct: 'Parcial',
    distractors: ['Imparcial', 'Sereno', 'Ponderado'],
    explicacion:
      '«Ecuánime» implica imparcialidad de juicio y serenidad de ánimo; su opuesto es «parcial» o apasionado.',
  },
  {
    key: 'ant-05',
    subtipo: 'antonimo',
    subtipoLabel: 'Antónimo culto',
    enunciado: 'Señala el antónimo más preciso de «DIÁFANO»:',
    correct: 'Opaco',
    distractors: ['Límpido', 'Traslúcido', 'Nítido'],
    explicacion:
      '«Diáfano» significa claro, limpio y que deja pasar la luz; su antónimo exacto es «opaco».',
  },
  {
    key: 'ant-06',
    subtipo: 'antonimo',
    subtipoLabel: 'Antónimo culto',
    enunciado: 'Señala el antónimo más preciso de «PROFUSO»:',
    correct: 'Parco',
    distractors: ['Abundante', 'Exuberante', 'Copioso'],
    explicacion:
      '«Profuso» significa muy abundante o excesivo; «parco» (corto, escaso, moderado) es su antónimo.',
  },
  {
    key: 'ant-07',
    subtipo: 'antonimo',
    subtipoLabel: 'Antónimo culto',
    enunciado: 'Señala el antónimo más preciso de «LÁNGUIDO»:',
    correct: 'Vigoroso',
    distractors: ['Extenuado', 'Abatido', 'Mustio'],
    explicacion:
      '«Lánguido» significa flaco, débil, falto de espíritu o vigor; su contrario es «vigoroso».',
  },
  {
    key: 'ant-08',
    subtipo: 'antonimo',
    subtipoLabel: 'Antónimo culto',
    enunciado: 'Señala el antónimo más preciso de «AFABLE»:',
    correct: 'Huraño',
    distractors: ['Cordial', 'Ameno', 'Benevolente'],
    explicacion:
      '«Afable» significa agradable, dulce y suave en el trato; su antónimo es «huraño» (esquivo, arisco).',
  },
  {
    key: 'ant-09',
    subtipo: 'antonimo',
    subtipoLabel: 'Antónimo culto',
    enunciado: 'Señala el antónimo más preciso de «ESPURIO»:',
    correct: 'Auténtico',
    distractors: ['Bastardo', 'Falsificado', 'Apócrifo'],
    explicacion:
      '«Espurio» significa falso, adulterado o ilegítimo; su opuesto exacto es «auténtico» (o genuino).',
  },
  {
    key: 'ant-10',
    subtipo: 'antonimo',
    subtipoLabel: 'Antónimo culto',
    enunciado: 'Señala el antónimo más preciso de «IGNARO»:',
    correct: 'Erudito',
    distractors: ['Iletrado', 'Lego', 'Inculto'],
    explicacion:
      '«Ignaro» significa que no tiene noticia de las cosas (ignorante); su antónimo es «erudito» o docto.',
  },
  {
    key: 'ant-11',
    subtipo: 'antonimo',
    subtipoLabel: 'Antónimo culto',
    enunciado: 'Señala el antónimo más preciso de «DÚCTIL»:',
    correct: 'Rígido',
    distractors: ['Maleable', 'Flexible', 'Acomodadizo'],
    explicacion:
      '«Dúctil» designa lo que admite deformación o se adapta fácilmente; su contrario es «rígido» o inflexible.',
  },
  {
    key: 'ant-12',
    subtipo: 'antonimo',
    subtipoLabel: 'Antónimo culto',
    enunciado: 'Señala el antónimo más preciso de «UFANO»:',
    correct: 'Humilde',
    distractors: ['Presuntuoso', 'Engreído', 'Jactancioso'],
    explicacion:
      '«Ufano» significa arrogante, presuntuoso o engreído; el antónimo más preciso es «humilde».',
  },
  {
    key: 'ant-13',
    subtipo: 'antonimo',
    subtipoLabel: 'Antónimo culto',
    enunciado: 'Señala el antónimo más preciso de «CÁNDIDO»:',
    correct: 'Astuto',
    distractors: ['Ingenuo', 'Sencillo', 'Inocente'],
    explicacion:
      '«Cándido» significa sencillo, sin malicia ni doblez; su antónimo es «astuto» o taimado.',
  },
  {
    key: 'ant-14',
    subtipo: 'antonimo',
    subtipoLabel: 'Antónimo culto',
    enunciado: 'Señala el antónimo más preciso de «EFÍMERO»:',
    correct: 'Perenne',
    distractors: ['Pasajero', 'Fugaz', 'Transitorio'],
    explicacion:
      '«Efímero» significa pasajero o de corta duración; su opuesto exacto es «perenne» (continuo, incesante).',
  },
  {
    key: 'ant-15',
    subtipo: 'antonimo',
    subtipoLabel: 'Antónimo culto',
    enunciado: 'Señala el antónimo más preciso de «INDOLENTE»:',
    correct: 'Diligente',
    distractors: ['Perezoso', 'Desidioso', 'Apático'],
    explicacion:
      '«Indolente» significa flojo, perezoso o insensible; su antónimo directo es «diligente».',
  },
  {
    key: 'ant-16',
    subtipo: 'antonimo',
    subtipoLabel: 'Antónimo culto',
    enunciado: 'Señala el antónimo más preciso de «ALTRUISTA»:',
    correct: 'Egoísta',
    distractors: ['Filántropo', 'Solidario', 'Desinteresado'],
    explicacion:
      '«Altruista» procura el bien ajeno aun a costa del propio; su antónimo es «egoísta».',
  },
  {
    key: 'ant-17',
    subtipo: 'antonimo',
    subtipoLabel: 'Antónimo culto',
    enunciado: 'Señala el antónimo más preciso de «PRODIGAR»:',
    correct: 'Escatimar',
    distractors: ['Derrochar', 'Malbaratar', 'Dispensar'],
    explicacion:
      '«Prodigar» significa dar o dispensar con profusión y abundancia; su contrario es «escatimar».',
  },
  {
    key: 'ant-18',
    subtipo: 'antonimo',
    subtipoLabel: 'Antónimo culto',
    enunciado: 'Señala el antónimo más preciso de «VERAZ»:',
    correct: 'Mendaz',
    distractors: ['Fidedigno', 'Sincero', 'Auténtico'],
    explicacion:
      '«Veraz» dice y profesa siempre la verdad; «mendaz» significa mentiroso o falaz.',
  },
  {
    key: 'ant-19',
    subtipo: 'antonimo',
    subtipoLabel: 'Antónimo culto',
    enunciado: 'Señala el antónimo más preciso de «PERTINAZ»:',
    correct: 'Voluble',
    distractors: ['Tenaz', 'Obstinado', 'Persistente'],
    explicacion:
      '«Pertinaz» significa obstinado, terco o muy duradero; su opuesto es «voluble» (inconstante, mudable).',
  },
  {
    key: 'ant-20',
    subtipo: 'antonimo',
    subtipoLabel: 'Antónimo culto',
    enunciado: 'Señala el antónimo más preciso de «ESTÓLIDO»:',
    correct: 'Inteligente',
    distractors: ['Necio', 'Obtuso', 'Lerdo'],
    explicacion:
      '«Estólido» significa falto de razón y discurso (necio, tonto); su antónimo es «inteligente» o lúcido.',
  },

  // =========================================================================
  // 3. ANALOGÍAS VERBALES (16 ítems)
  // =========================================================================
  {
    key: 'ana-01',
    subtipo: 'analogia',
    subtipoLabel: 'Analogía verbal',
    enunciado: 'BISTURÍ es a CIRUJANO como CINCEL es a:',
    correct: 'Escultor',
    distractors: ['Arquitecto', 'Pintor', 'Sastre'],
    explicacion:
      'Relación herramienta de precisión → profesional que la emplea: el bisturí es propio del cirujano, como el cincel del escultor.',
  },
  {
    key: 'ana-02',
    subtipo: 'analogia',
    subtipoLabel: 'Analogía verbal',
    enunciado: 'HEMATOLOGÍA es a SANGRE como MICOLOGÍA es a:',
    correct: 'Hongos',
    distractors: ['Músculos', 'Insectos', 'Tejidos'],
    explicacion:
      'Relación disciplina científica → objeto de estudio: la hematología estudia la sangre y la micología (gr. mykes) estudia los hongos.',
  },
  {
    key: 'ana-03',
    subtipo: 'analogia',
    subtipoLabel: 'Analogía verbal',
    enunciado: 'BARÓMETRO es a PRESIÓN como HIGRÓMETRO es a:',
    correct: 'Humedad',
    distractors: ['Velocidad del viento', 'Altitud', 'Radiación'],
    explicacion:
      'Relación instrumento de medida → magnitud física: el barómetro mide la presión atmosférica y el higrómetro mide la humedad.',
  },
  {
    key: 'ana-04',
    subtipo: 'analogia',
    subtipoLabel: 'Analogía verbal',
    enunciado: 'EXORDIO es a EPÍLOGO como PRÓLOGO es a:',
    correct: 'Colofón',
    distractors: ['Prefacio', 'Capítulo', 'Índice'],
    explicacion:
      'Relación inicio → cierre de una obra o discurso: el exordio abre y el epílogo cierra, igual que el prólogo y el colofón.',
  },
  {
    key: 'ana-05',
    subtipo: 'analogia',
    subtipoLabel: 'Analogía verbal',
    enunciado: 'CARDUMEN es a PEZ como PIARA es a:',
    correct: 'Cerdo',
    distractors: ['Perro', 'Abeja', 'Oveja'],
    explicacion:
      'Relación sustantivo colectivo → individuo: cardumen agrupa peces, piara agrupa cerdos (perros: jauría; ovejas: rebaño).',
  },
  {
    key: 'ana-06',
    subtipo: 'analogia',
    subtipoLabel: 'Analogía verbal',
    enunciado: 'ANEMÓMETRO es a VIENTO como PLUVIÓMETRO es a:',
    correct: 'Precipitación',
    distractors: ['Temperatura', 'Sismo', 'Caudal eléctrico'],
    explicacion:
      'El anemómetro mide la velocidad del viento y el pluviómetro mide la cantidad de lluvia o precipitación caída.',
  },
  {
    key: 'ana-07',
    subtipo: 'analogia',
    subtipoLabel: 'Analogía verbal',
    enunciado: 'HEMEROTECA es a PERIÓDICO como PINACOTECA es a:',
    correct: 'Cuadro',
    distractors: ['Mapa', 'Película', 'Escultura'],
    explicacion:
      'Relación depósito especializado → pieza custodiada: hemeroteca guarda prensa periódica; pinacoteca guarda pinturas o cuadros.',
  },
  {
    key: 'ana-08',
    subtipo: 'analogia',
    subtipoLabel: 'Analogía verbal',
    enunciado: 'COAGULAR es a SANGRE como FRAGUAR es a:',
    correct: 'Mortero',
    distractors: ['Acero', 'Madera', 'Combustible'],
    explicacion:
      'Relación proceso de endurecimiento → material: la sangre coagula y el mortero/hormigón fragua.',
  },
  {
    key: 'ana-09',
    subtipo: 'analogia',
    subtipoLabel: 'Analogía verbal',
    enunciado: 'CAUCE es a RÍO como CALZADA es a:',
    correct: 'Tráfico',
    distractors: ['Semáforo', 'Acera', 'Puente'],
    explicacion:
      'Relación vía de circulación → flujo que discurre por ella: el río discurre por el cauce, el tráfico rodado por la calzada.',
  },
  {
    key: 'ana-10',
    subtipo: 'analogia',
    subtipoLabel: 'Analogía verbal',
    enunciado: 'HIPOCENTRO es a TERREMOTO como FOCO es a:',
    correct: 'Incendio',
    distractors: ['Humo', 'Extintor', 'Ceniza'],
    explicacion:
      'Relación punto exacto de origen → fenómeno: el hipocentro origina el terremoto, el foco origina el incendio.',
  },
  {
    key: 'ana-11',
    subtipo: 'analogia',
    subtipoLabel: 'Analogía verbal',
    enunciado: 'SÍNTOMA es a ENFERMEDAD como INDICIO es a:',
    correct: 'Delito',
    distractors: ['Sentencia', 'Juez', 'Condena'],
    explicacion:
      'Relación señal observable → hecho subyacente que permite inferirlo: el síntoma apunta a la enfermedad, el indicio al delito.',
  },
  {
    key: 'ana-12',
    subtipo: 'analogia',
    subtipoLabel: 'Analogía verbal',
    enunciado: 'DEROGAR es a LEY como RESCINDIR es a:',
    correct: 'Contrato',
    distractors: ['Tribunal', 'Testigo', 'Delito'],
    explicacion:
      'Relación acción jurídica de dejar sin efecto → instrumento: se deroga una ley y se rescinde un contrato.',
  },
  {
    key: 'ana-13',
    subtipo: 'analogia',
    subtipoLabel: 'Analogía verbal',
    enunciado: 'PERÍMETRO es a POLÍGONO como CIRCUNFERENCIA es a:',
    correct: 'Círculo',
    distractors: ['Radio', 'Esfera', 'Diámetro'],
    explicacion:
      'Relación contorno → figura plana delimitada: el perímetro delimita al polígono, la circunferencia delimita al círculo.',
  },
  {
    key: 'ana-14',
    subtipo: 'analogia',
    subtipoLabel: 'Analogía verbal',
    enunciado: 'ARCHIPIÉLAGO es a ISLA como CORDILLERA es a:',
    correct: 'Montaña',
    distractors: ['Valle', 'Meseta', 'Río'],
    explicacion:
      'Relación conjunto geográfico → elemento individual: un archipiélago agrupa islas, una cordillera encadena montañas.',
  },
  {
    key: 'ana-15',
    subtipo: 'analogia',
    subtipoLabel: 'Analogía verbal',
    enunciado: 'OFTALMÓLOGO es a OJO como NEFRÓLOGO es a:',
    correct: 'Riñón',
    distractors: ['Hígado', 'Pulmón', 'Nervio'],
    explicacion:
      'Relación especialista médico → órgano: el oftalmólogo trata el ojo y el nefrólogo (gr. nephros) trata el riñón.',
  },
  {
    key: 'ana-16',
    subtipo: 'analogia',
    subtipoLabel: 'Analogía verbal',
    enunciado: 'IGNÍFUGO es a FUEGO como HIDRÓFUGO es a:',
    correct: 'Humedad',
    distractors: ['Oxígeno', 'Corrosión', 'Electricidad'],
    explicacion:
      'El sufijo «-fugo» indica que ahuyenta o protege contra algo: ignífugo protege frente al fuego, hidrófugo frente al agua o humedad.',
  },

  // =========================================================================
  // 4. TÉRMINO EXCLUIDO (16 ítems)
  // =========================================================================
  {
    key: 'exc-01',
    subtipo: 'termino_excluido',
    subtipoLabel: 'Término excluido',
    enunciado: '¿Qué palabra NO pertenece al mismo campo semántico que las otras tres?',
    correct: 'Parco',
    distractors: ['Verborreico', 'Locuaz', 'Gárrulo'],
    explicacion:
      '«Verborreico», «locuaz» y «gárrulo» aluden a quien habla en exceso. «Parco» significa escaso o moderado (antónimo).',
  },
  {
    key: 'exc-02',
    subtipo: 'termino_excluido',
    subtipoLabel: 'Término excluido',
    enunciado: 'Señala el término excluido respecto a «PRECAUCIÓN»:',
    correct: 'Temeridad',
    distractors: ['Cautela', 'Prudencia', 'Circunspección'],
    explicacion:
      '«Cautela», «prudencia» y «circunspección» son sinónimos de precaución. «Temeridad» es imprudencia extrema.',
  },
  {
    key: 'exc-03',
    subtipo: 'termino_excluido',
    subtipoLabel: 'Término excluido',
    enunciado: '¿Cuál de estas palabras NO es sinónimo de «ENGAÑO»?',
    correct: 'Probidad',
    distractors: ['Ardid', 'Falacia', 'Estratagema'],
    explicacion:
      '«Ardid», «falacia» y «estratagema» implican artificio o engaño; «probidad» significa honradez e integridad.',
  },
  {
    key: 'exc-04',
    subtipo: 'termino_excluido',
    subtipoLabel: 'Término excluido',
    enunciado: 'Señala la palabra que rompe el grupo semántico:',
    correct: 'Viga',
    distractors: ['Pilar', 'Columna', 'Pilastra'],
    explicacion:
      'Pilar, columna y pilastra son elementos estructurales verticales que trabajan principalmente a compresión; la «viga» es un elemento horizontal que trabaja a flexión.',
  },
  {
    key: 'exc-05',
    subtipo: 'termino_excluido',
    subtipoLabel: 'Término excluido',
    enunciado: '¿Qué término queda excluido de esta serie de palabras?',
    correct: 'Inocuo',
    distractors: ['Nocivo', 'Deletéreo', 'Pernicioso'],
    explicacion:
      '«Nocivo», «deletéreo» (mortífero/venenoso) y «pernicioso» significan dañino. «Inocuo» significa que no hace daño.',
  },
  {
    key: 'exc-06',
    subtipo: 'termino_excluido',
    subtipoLabel: 'Término excluido',
    enunciado: 'Señala el término excluido en relación con «AUSTERO»:',
    correct: 'Fastuoso',
    distractors: ['Sobrio', 'Frugal', 'Morigerado'],
    explicacion:
      '«Sobrio», «frugal» y «morigerado» expresan moderación y templanza. «Fastuoso» significa lujoso y ostentoso.',
  },
  {
    key: 'exc-07',
    subtipo: 'termino_excluido',
    subtipoLabel: 'Término excluido',
    enunciado: '¿Cuál de los siguientes sustantivos NO es un colectivo de animales?',
    correct: 'Oquedad',
    distractors: ['Bandada', 'Jauría', 'Enjambre'],
    explicacion:
      'Bandada (aves), jauría (perros) y enjambre (abejas) son sustantivos colectivos animales. «Oquedad» es un espacio hueco.',
  },
  {
    key: 'exc-08',
    subtipo: 'termino_excluido',
    subtipoLabel: 'Término excluido',
    enunciado: 'Identifica la palabra que NO comparte el significado nuclear del grupo:',
    correct: 'Eximir',
    distractors: ['Coaccionar', 'Compeler', 'Conminar'],
    explicacion:
      '«Coaccionar», «compeler» y «conminar» implican obligar o apremiar. «Eximir» significa librar o desembarazar de una carga u obligación.',
  },
  {
    key: 'exc-09',
    subtipo: 'termino_excluido',
    subtipoLabel: 'Término excluido',
    enunciado: 'Señala el término excluido de la familia de instrumentos meteorológicos:',
    correct: 'Manómetro',
    distractors: ['Barómetro', 'Anemómetro', 'Higrómetro'],
    explicacion:
      'Barómetro, anemómetro e higrómetro miden variables atmosféricas; el «manómetro» mide la presión de fluidos en recipientes o conducciones cerradas.',
  },
  {
    key: 'exc-10',
    subtipo: 'termino_excluido',
    subtipoLabel: 'Término excluido',
    enunciado: '¿Qué adjetivo NO pertenece al campo de la «OBSTINACIÓN»?',
    correct: 'Versátil',
    distractors: ['Terco', 'Contumaz', 'Pertinaz'],
    explicacion:
      '«Terco», «contumaz» y «pertinaz» designan obstinación. «Versátil» significa adaptable o capaz de cambiar con facilidad.',
  },
  {
    key: 'exc-11',
    subtipo: 'termino_excluido',
    subtipoLabel: 'Término excluido',
    enunciado: 'Señala la palabra que NO pertenece al mismo campo semántico:',
    correct: 'Atenuar',
    distractors: ['Exacerbar', 'Agravar', 'Recrudecer'],
    explicacion:
      '«Exacerbar», «agravar» y «recrudecer» significan intensificar algo negativo. «Atenuar» significa aminorar o suavizar.',
  },
  {
    key: 'exc-12',
    subtipo: 'termino_excluido',
    subtipoLabel: 'Término excluido',
    enunciado: '¿Qué término queda excluido de este grupo de sustantivos jurídicos?',
    correct: 'Silogismo',
    distractors: ['Edicto', 'Decreto', 'Resolución'],
    explicacion:
      'Edicto, decreto y resolución son disposiciones o actos administrativos/jurídicos. «Silogismo» es una estructura de razonamiento lógico.',
  },
  {
    key: 'exc-13',
    subtipo: 'termino_excluido',
    subtipoLabel: 'Término excluido',
    enunciado: 'Señala el término que NO encaja con los otros tres:',
    correct: 'Sublimación',
    distractors: ['Conducción', 'Convección', 'Radiación'],
    explicacion:
      'Conducción, convección y radiación son los tres mecanismos de transferencia de calor. «Sublimación» es un cambio de estado (sólido a gas).',
  },
  {
    key: 'exc-14',
    subtipo: 'termino_excluido',
    subtipoLabel: 'Término excluido',
    enunciado: '¿Qué palabra queda excluida del grupo semántico de «CLARIDAD EXPRESIVA»?',
    correct: 'Anfibología',
    distractors: ['Nitidez', 'Precisión', 'Diáfana'],
    explicacion:
      '«Anfibología» es un doble sentido o ambigüedad que oscurece una frase, justamente lo contrario de claridad y precisión.',
  },
  {
    key: 'exc-15',
    subtipo: 'termino_excluido',
    subtipoLabel: 'Término excluido',
    enunciado: 'Señala el término excluido respecto a «EFICACIA Y RAPIDEZ»:',
    correct: 'Desidia',
    distractors: ['Presteza', 'Celeridad', 'Diligencia'],
    explicacion:
      'Presteza, celeridad y diligencia denotan prontitud y cuidado; «desidia» significa negligencia o falta de cuidado.',
  },
  {
    key: 'exc-16',
    subtipo: 'termino_excluido',
    subtipoLabel: 'Término excluido',
    enunciado: '¿Qué término queda excluido del conjunto?',
    correct: 'Sinuoso',
    distractors: ['Rectilíneo', 'Derecho', 'Directo'],
    explicacion:
      'Rectilíneo, derecho y directo aluden a trayectoria recta; «sinuoso» significa que tiene ondas, recodos o curvas.',
  },

  // =========================================================================
  // 5. ORTOGRAFÍA Y ACENTUACIÓN RAE (24 ítems)
  // =========================================================================
  {
    key: 'ort-01',
    subtipo: 'ortografia_rae',
    subtipoLabel: 'Ortografía RAE (h / b / v)',
    enunciado: '¿Qué opción está escrita de forma completamente correcta según la RAE?',
    correct: 'Exuberante, exhalar y desahuciar',
    distractors: [
      'Exhuberante, exhalar y desahuciar',
      'Exuberante, exalar y desahuciar',
      'Exuberante, exhalar y desauciar',
    ],
    explicacion:
      '«Exuberante» se escribe SIN h intercalada; «exhalar» (del lat. exhalare) y «desahuciar» llevan h intercalada.',
  },
  {
    key: 'ort-02',
    subtipo: 'ortografia_rae',
    subtipoLabel: 'Ortografía RAE (g / j)',
    enunciado: 'Señala la serie en la que TODAS las palabras están correctamente escritas:',
    correct: 'Cónyuge, ambages y crujir',
    distractors: [
      'Cónyugue, ambages y crujir',
      'Cónyuge, ambajes y crujir',
      'Cónyuge, ambages y crugir',
    ],
    explicacion:
      'Se escribe «cónyuge» (sin u muda), «ambages» (con g) y «crujir» (excepción con j junto a «tejer»).',
  },
  {
    key: 'ort-03',
    subtipo: 'ortografia_rae',
    subtipoLabel: 'Ortografía RAE (b / v)',
    enunciado: 'Elige la frase que utiliza correctamente los parónimos «acerbo» y «acervo»:',
    correct: 'Su crítica acerba desentonó con el acervo cultural del cuerpo.',
    distractors: [
      'Su crítica acerva desentonó con el acerbo cultural del cuerpo.',
      'Su crítica acerba desentonó con el acerbo cultural del cuerpo.',
      'Su crítica acerva desentonó con el acervo cultural del cuerpo.',
    ],
    explicacion:
      '«Acerbo/a» (con b) significa áspero, cruel o riguroso. «Acervo» (con v) designa el conjunto de bienes morales o culturales acumulados.',
  },
  {
    key: 'ort-04',
    subtipo: 'ortografia_rae',
    subtipoLabel: 'Ortografía RAE (sino / si no)',
    enunciado: '¿En qué oración está empleado CORRECTAMENTE «sino» o «si no»?',
    correct: 'No intervino la dotación norte, sino la de guardia; si no llueve, remitirá.',
    distractors: [
      'No intervino la dotación norte, si no la de guardia; sino llueve, remitirá.',
      'No intervino la dotación norte, sino la de guardia; sino llueve, remitirá.',
      'Si no llegas a tiempo no es por tráfico, si no por despiste.',
    ],
    explicacion:
      '«Sino» (junto) es conjunción adversativa que contrapone elementos tras negación. «Si no» (separado) introduce una oración condicional negativa.',
  },
  {
    key: 'ort-05',
    subtipo: 'ortografia_rae',
    subtipoLabel: 'Ortografía RAE (por qué / porque / porqué)',
    enunciado: 'Señala la oración escrita con TOTAL corrección ortográfica:',
    correct: 'Desconozco el porqué de la avería y por qué no saltó el relé.',
    distractors: [
      'Desconozco el porque de la avería y por qué no saltó el relé.',
      'Desconozco el por qué de la avería y porque no saltó el relé.',
      'Desconozco el porqué de la avería y porqué no saltó el relé.',
    ],
    explicacion:
      '«El porqué» (junto y con tilde) es sustantivo masculino equivalente a «motivo». «Por qué» (separado y con tilde) introduce interrogativa indirecta.',
  },
  {
    key: 'ort-06',
    subtipo: 'ortografia_rae',
    subtipoLabel: 'Acentuación RAE 2010',
    enunciado: 'Según la Ortografía de la lengua española (RAE 2010), ¿qué serie está correctamente acentuada?',
    correct: 'Guion, truhan, fue y ti',
    distractors: [
      'Guión, truhán, fue y ti',
      'Guion, truhan, fué y ti',
      'Guion, truhan, fue y tí',
    ],
    explicacion:
      'Desde la Ortografía RAE 2010, «guion» y «truhan» son monosílabos a efectos ortográficos y se escriben sin tilde, al igual que «fue» y el pronombre «ti» (que nunca llevó tilde).',
  },
  {
    key: 'ort-07',
    subtipo: 'ortografia_rae',
    subtipoLabel: 'Tilde diacrítica',
    enunciado: '¿Qué oración aplica CORRECTAMENTE la tilde diacrítica en «aún / aun»?',
    correct: 'Aún no ha remitido el humo, pero aun así accederemos con ERA.',
    distractors: [
      'Aun no ha remitido el humo, pero aún así accederemos con ERA.',
      'Aún así, el perímetro aun no está completamente asegurado.',
      'Ni aún los veteranos recordaban un incendio tan virulento.',
    ],
    explicacion:
      '«Aún» lleva tilde cuando equivale a «todavía». «Aun» se escribe sin tilde cuando equivale a «incluso, hasta, ni siquiera» (incluidas «aun así» y «ni aun»).',
  },
  {
    key: 'ort-08',
    subtipo: 'ortografia_rae',
    subtipoLabel: 'Tilde diacrítica',
    enunciado: 'Señala la frase sin NINGÚN error de tilde diacrítica:',
    correct: 'Sé que te conviene que él te dé más datos, mas no los reveles aún.',
    distractors: [
      'Se que te conviene que él te dé más datos, mas no los reveles aún.',
      'Sé que te conviene que él te de más datos, más no los reveles aún.',
      'Sé que té conviene que él te dé más datos, mas no los reveles aun.',
    ],
    explicacion:
      '«Sé» (verbo saber), «él» (pronombre), «dé» (verbo dar), «más» (adverbio de cantidad) y «aún» (todavía) llevan tilde; «te» (pronombre) y «mas» (conjunción = pero) no la llevan.',
  },
  {
    key: 'ort-09',
    subtipo: 'ortografia_rae',
    subtipoLabel: 'Ortografía RAE (ll / y)',
    enunciado: 'Elige la opción que emplea correctamente los homófonos con «ll / y»:',
    correct: 'El agua del arroyo saltó la valla antes de que el técnico vaya a revisar.',
    distractors: [
      'El agua del arrollo saltó la valla antes de que el técnico vaya a revisar.',
      'El agua del arroyo saltó la vaya antes de que el técnico valla a revisar.',
      'El agua del arrollo saltó la vaya antes de que el técnico vaya a revisar.',
    ],
    explicacion:
      '«Arroyo» (corriente de agua, con y), «valla» (cerca/obstáculo, con ll) y «vaya» (presente de subjuntivo de ir, con y).',
  },
  {
    key: 'ort-10',
    subtipo: 'ortografia_rae',
    subtipoLabel: 'Ortografía RAE (h / sin h)',
    enunciado: '¿Qué opción usa correctamente «haya / halla / allá»?',
    correct: 'Espero que haya revisado el material que se halla allí, más allá del garaje.',
    distractors: [
      'Espero que halla revisado el material que se haya allí, más allá del garaje.',
      'Espero que haya revisado el material que se haya allí, más allá del garaje.',
      'Espero que halla revisado el material que se halla allí, más allá del garaje.',
    ],
    explicacion:
      '«Haya» es del verbo haber; «halla» es del verbo hallar (encontrar); «allá» es adverbio de lugar.',
  },
  {
    key: 'ort-11',
    subtipo: 'ortografia_rae',
    subtipoLabel: 'Ortografía RAE (h / sin h)',
    enunciado: 'Selecciona la oración correcta respecto a «deshecho / desecho»:',
    correct: 'El bloque quedó deshecho tras el impacto y retiramos cada desecho.',
    distractors: [
      'El bloque quedó desecho tras el impacto y retiramos cada deshecho.',
      'El bloque quedó deshecho tras el impacto y retiramos cada deshecho.',
      'El bloque quedó desecho tras el impacto y retiramos cada desecho.',
    ],
    explicacion:
      '«Deshecho» (con h) es el participio de deshacer; «desecho» (sin h) es residuo o forma del verbo desechar.',
  },
  {
    key: 'ort-12',
    subtipo: 'ortografia_rae',
    subtipoLabel: 'Ortografía RAE (g / j)',
    enunciado: '¿Cuál de estas palabras contiene una FALTA de ortografía?',
    correct: 'Garaje, extrangero, proteger, elegir',
    distractors: [
      'Garaje, extranjero, proteger, elegir',
      'Hospedaje, mensajero, converger, dirigir',
      'Peaje, relojero, sumergir, exigir',
    ],
    explicacion:
      '«Extranjero» se escribe con j (como las terminaciones -jero/-jera/-jería, salvo ligero). La serie errónea escribe «extrangero».',
  },
  {
    key: 'ort-13',
    subtipo: 'ortografia_rae',
    subtipoLabel: 'Ortografía RAE (b / v)',
    enunciado: 'Elige la opción en la que TODAS las palabras están bien escritas:',
    correct: 'Subvención, absorber, absolver y movilidad',
    distractors: [
      'Subbención, absorber, absolver y movilidad',
      'Subvención, absorver, absolver y movilidad',
      'Subvención, absorber, absolber y mobilidad',
    ],
    explicacion:
      '«Subvención» (sub + vención), «absorber» (con b), «absolver» (con v) y «movilidad» (excepción a -bilidad, deriva de móvil).',
  },
  {
    key: 'ort-14',
    subtipo: 'ortografia_rae',
    subtipoLabel: 'Acentuación de hiatos',
    enunciado: 'Señala la serie en la que TODAS las palabras llevan correctamente la tilde por hiato:',
    correct: 'Búho, caída, transeúnte y reír',
    distractors: [
      'Buho, caída, transeúnte y reír',
      'Búho, caida, transeúnte y reir',
      'Búho, caída, transeunte y reír',
    ],
    explicacion:
      'Los hiatos formados por vocal abierta átona + vocal cerrada tónica (o viceversa) siempre llevan tilde sobre la cerrada, aunque haya h intercalada («búho»).',
  },
  {
    key: 'ort-15',
    subtipo: 'ortografia_rae',
    subtipoLabel: 'Ortografía RAE (b / v)',
    enunciado: '¿Qué oración emplea CORRECTAMENTE «basto» y «vasto»?',
    correct: 'El vasto incendio forestal exigió abrir un cortafuegos de trazado basto.',
    distractors: [
      'El basto incendio forestal exigió abrir un cortafuegos de trazado vasto.',
      'El vasto incendio forestal exigió abrir un cortafuegos de trazado vasto.',
      'El basto incendio forestal exigió abrir un cortafuegos de trazado basto.',
    ],
    explicacion:
      '«Vasto» (con v) significa dilatado o muy extenso. «Basto» (con b) significa tosco, grosero o sin pulir.',
  },
  {
    key: 'ort-16',
    subtipo: 'ortografia_rae',
    subtipoLabel: 'Ortografía RAE (h / sin h)',
    enunciado: 'Señala la serie en la que TODAS las palabras están escritas correctamente:',
    correct: 'Alharaca, inhalar, exhaustivo y óseo',
    distractors: [
      'Alaraca, inhalar, exhaustivo y óseo',
      'Alharaca, inalar, exhaustivo y hóseo',
      'Alharaca, inhalar, exaustivo y óseo',
    ],
    explicacion:
      '«Alharaca», «inhalar» y «exhaustivo» llevan h intercalada; «óseo» (relativo al hueso) se escribe SIN h inicial (al igual que osario y osamenta).',
  },
  {
    key: 'ort-17',
    subtipo: 'ortografia_rae',
    subtipoLabel: 'Ortografía RAE (palabras compuestas)',
    enunciado: '¿Cuál de estas series de palabras compuestas y adverbios está acentuada CORRECTAMENTE?',
    correct: 'Decimoséptimo, asimismo, cortafuegos y fácilmente',
    distractors: [
      'Décimoséptimo, así mismo, cortafuegos y fácilmente',
      'Decimoséptimo, asímismo, cortafuegos y facilmente',
      'Décimoseptimo, asimismo, cortafuégos y fácilmente',
    ],
    explicacion:
      'En compuestos sin guion solo el segundo elemento conserva tilde («decimoséptimo», «asimismo» sin tilde); los adverbios en -mente mantienen la tilde del adjetivo base («fácilmente»).',
  },
  {
    key: 'ort-18',
    subtipo: 'ortografia_rae',
    subtipoLabel: 'Ortografía RAE (g / j)',
    enunciado: 'Elige la frase correcta respecto a «ingerir» e «injerir»:',
    correct: 'No debe ingerir líquidos antes de la prueba ni injerirse en competencias ajenas.',
    distractors: [
      'No debe injerir líquidos antes de la prueba ni ingerirse en competencias ajenas.',
      'No debe ingerir líquidos antes de la prueba ni ingerirse en competencias ajenas.',
      'No debe injerir líquidos antes de la prueba ni injerirse en competencias ajenas.',
    ],
    explicacion:
      '«Ingerir» (con g) significa introducir comida o bebida por la boca; «injerir(se)» (con j) significa entremeterse o insertar.',
  },
  {
    key: 'ort-19',
    subtipo: 'ortografia_rae',
    subtipoLabel: 'Ortografía RAE (ll / y)',
    enunciado: '¿Cuál de las siguientes oraciones usa CORRECTAMENTE «rallar / rayar» y «callado / cayado»?',
    correct: 'El pastor apoyó su cayado, permaneció callado y evitó rayar el cristal.',
    distractors: [
      'El pastor apoyó su callado, permaneció cayado y evitó rayar el cristal.',
      'El pastor apoyó su cayado, permaneció callado y evitó rallar el cristal.',
      'El pastor apoyó su callado, permaneció callado y evitó rallar el cristal.',
    ],
    explicacion:
      '«Cayado» (bastón curvo, con y), «callado» (silencioso, con ll) y «rayar» (hacer rayas o estropear una superficie lisa, con y; «rallar» es desmenuzar con rallador).',
  },
  {
    key: 'ort-20',
    subtipo: 'ortografia_rae',
    subtipoLabel: 'Ortografía RAE (conque / con que / con qué)',
    enunciado: 'Señala la oración escrita de forma completamente correcta:',
    correct: 'Ya llegó la escala, conque despejad el acceso; desconozco con qué manguera atacaron.',
    distractors: [
      'Ya llegó la escala, con que despejad el acceso; desconozco conque manguera atacaron.',
      'Ya llegó la escala, con qué despejad el acceso; desconozco con que manguera atacaron.',
      'Ya llegó la escala, conque despejad el acceso; desconozco conque manguera atacaron.',
    ],
    explicacion:
      '«Conque» (junto) es conjunción consecutiva (= así que). «Con qué» (separado y con tilde) introduce interrogativa directa o indirecta.',
  },
  {
    key: 'ort-21',
    subtipo: 'ortografia_rae',
    subtipoLabel: 'Acentuación RAE (mayúsculas y extranjerismos)',
    enunciado: '¿Qué afirmación se ajusta estrictamente a la normativa ortográfica de la RAE?',
    correct: 'Las letras mayúsculas llevan tilde siempre que les corresponda por regla general.',
    distractors: [
      'Las palabras escritas íntegramente en mayúsculas nunca llevan tilde.',
      'El pronombre «ti» lleva tilde cuando cierra una oración exclamativa.',
      'Los monosílabos «dio», «vio» y «fui» llevan tilde para marcar el diptongo.',
    ],
    explicacion:
      'La RAE establece que las mayúsculas —iniciales o en palabras completas— siguen exactamente las mismas reglas de acentuación que las minúsculas.',
  },
  {
    key: 'ort-22',
    subtipo: 'ortografia_rae',
    subtipoLabel: 'Ortografía RAE (b / v)',
    enunciado: '¿Qué opción emplea CORRECTAMENTE «ribera» y «rivera»?',
    correct: 'El retén forestal aseguró la ribera del río y cruzó la pequeña rivera del valle.',
    distractors: [
      'El retén forestal aseguró la rivera del río y cruzó la pequeña ribera del valle.',
      'El retén forestal aseguró la rivera del río porque toda orilla lleva v.',
      '«Ribera» y «rivera» son estrictamente intercambiables para designar una orilla.',
    ],
    explicacion:
      '«Ribera» (con b) es la margen u orilla de un río o mar. «Rivera» (con v) es un arroyo o pequeño caudal de agua.',
  },
  {
    key: 'ort-23',
    subtipo: 'ortografia_rae',
    subtipoLabel: 'Ortografía RAE (haber / a ver)',
    enunciado: 'Señala la frase sin errores ortográficos:',
    correct: 'Vamos a ver si va a haber suficiente caudal en el hidrante.',
    distractors: [
      'Vamos haber si va a ver suficiente caudal en el hidrante.',
      'Vamos a ver si va haber suficiente caudal en el hidrante.',
      'Vamos a haber si va a ver suficiente caudal en el hidrante.',
    ],
    explicacion:
      '«A ver» (preposición + verbo ver) expresa expectación o comprobación; «va a haber» es perífrasis con el infinitivo del verbo haber.',
  },
  {
    key: 'ort-24',
    subtipo: 'ortografia_rae',
    subtipoLabel: 'Ortografía RAE (sobretodo / sobre todo)',
    enunciado: 'Elige la opción escrita correctamente según el DPD de la RAE:',
    correct: 'Revisa sobre todo la presión de la botella; dejó el sobretodo en la taquilla.',
    distractors: [
      'Revisa sobretodo la presión de la botella; dejó el sobre todo en la taquilla.',
      'Revisa sobretodo la presión de la botella; dejó el sobretodo en la taquilla.',
      'Revisa sobre todo la presión de la botella; dejó el sobre todo en la taquilla.',
    ],
    explicacion:
      '«Sobre todo» (separado) es locución adverbial (= especialmente). «Sobretodo» (junto) es un sustantivo que designa una prenda de vestir (abrigo).',
  },
];

export function buildVerbalQuestionFromEntry(
  entry: VerbalBankEntry,
  seed: number,
  index = 0
): PsicoQuestion {
  const rng = createRng(seed);
  const opts = buildVerifiedOptions(
    rng,
    { label: entry.correct },
    entry.distractors.map((label) => ({ label }))
  );

  const question: PsicoQuestion = {
    id: `psico-ver-${entry.key}-${seed}-${index}`,
    aptitud: 'verbal_ortografia',
    subtipo: entry.subtipo,
    subtipoLabel: entry.subtipoLabel,
    enunciado: entry.enunciado,
    ...opts,
    explicacion: entry.explicacion,
  };
  assertValidPsicoQuestion(question);
  return question;
}

export function generateVerbalOrtografiaBatch(
  count: number,
  seed: number
): PsicoQuestion[] {
  const rng = createRng(seed);
  const pool = rng.shuffle(VERBAL_ORTOGRAFIA_BANK);
  const out: PsicoQuestion[] = [];
  for (let i = 0; i < count; i += 1) {
    const entry = pool[i % pool.length];
    const itemSeed = (seed + Math.imul(i + 1, 2654435761)) >>> 0;
    out.push(buildVerbalQuestionFromEntry(entry, itemSeed, i));
  }
  return out;
}

export function generateVerbalOrtografiaItem(
  seed: number,
  index = 0
): PsicoQuestion {
  const rng = createRng(seed);
  const entry = VERBAL_ORTOGRAFIA_BANK[Math.abs(index + rng.int(0, VERBAL_ORTOGRAFIA_BANK.length - 1)) % VERBAL_ORTOGRAFIA_BANK.length];
  return buildVerbalQuestionFromEntry(entry, seed, index);
}
