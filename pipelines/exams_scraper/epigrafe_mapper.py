"""Mapeador de preguntas oficiales CBCM contra el catálogo real de `temas` y `epigrafes` de Supabase.

Combina:
1. Índice BM25 sobre todos los `epigrafes` (título + jerarquía padre + `contenido_md`).
2. Anclas deterministas normativas/técnicas para los 35 temas oficiales CBCM + coincidencia de artículos.
3. Extracción de `cita_literal` verificada (oración real del `contenido_md` con mayor solapamiento léxico
   con el enunciado + la opción correcta).
"""

from __future__ import annotations

import math
import re
from collections import Counter, defaultdict
from typing import Iterable, Optional

from .models import EpigrafeIndexEntry, MappingResult, ParsedQuestion, strip_accents

TOKEN_RE = re.compile(r"[a-z0-9]+(?:[/-][a-z0-9]+)?")
ARTICLE_REF_RE = re.compile(r"\bart(?:[ií]culo|\.)\s+(\d{1,3}(?:\.\d+)?)\b", re.IGNORECASE)

SPANISH_STOPWORDS: frozenset[str] = frozenset(
    {
        "de", "la", "el", "en", "y", "a", "los", "las", "del", "que", "por", "para",
        "con", "un", "una", "unos", "unas", "se", "su", "sus", "al", "lo", "como",
        "mas", "o", "u", "es", "son", "ser", "fue", "sea", "han", "ha", "hay",
        "entre", "sobre", "sin", "ante", "bajo", "cabe", "desde", "hasta", "hacia",
        "esta", "este", "estos", "estas", "ese", "esa", "esos", "esas", "aquel",
        "cual", "cuales", "quien", "quienes", "donde", "cuando", "cuanto", "cuanta",
        "segun", "siguiente", "siguientes", "respuesta", "respuestas", "correcta",
        "correcto", "incorrecta", "incorrecto", "falsa", "falso", "verdadera",
        "temario", "afirmacion", "afirmaciones", "opcion", "opciones", "indique",
        "senale", "todas", "todos", "ninguna", "ninguno", "anteriores", "anterior",
        "no", "si", "ni", "pero", "sino", "aunque", "porque", "pues", "muy",
        "puede", "pueden", "debe", "deben", "podra", "podran", "debera", "deberan",
        "caso", "casos", "forma", "tipo", "tipos", "parte", "partes", "cada",
        "todo", "toda", "otro", "otra", "otros", "otras", "mismo", "misma",
        "tiene", "tienen", "tendra", "hace", "hacen", "solo", "solamente",
    }
)

# Anclas normativas y técnicas por tema (1..35)
TEMA_ANCHORS: tuple[tuple[int, float, tuple[str, ...]], ...] = (
    (
        1,
        1.55,
        (
            "trebep", "5/2015", "empleado publico", "empleados publicos",
            "funcionarios de carrera", "funcionario interino", "personal laboral",
            "personal eventual", "ley 39/2015", "ley 40/2015", "procedimiento administrativo",
            "constitucion espanola", "estatuto de autonomia", "asamblea de madrid",
            "recurso de alzada", "recurso potestativo", "silencio administrativo",
            "tribunal constitucional", "cortes generales", "defensor del pueblo",
            "derechos fundamentales", "funcion publica",
        ),
    ),
    (
        2,
        1.65,
        (
            "igualdad efectiva", "ley organica 3/2007", "violencia de genero",
            "ley organica 1/2004", "ley 5/2005", "acoso sexual", "acoso por razon de sexo",
            "discriminacion directa", "discriminacion indirecta", "ley 2/2016",
            "ley 3/2016", "lgtbifobia", "identidad de genero", "transversalidad de genero",
            "plan de igualdad", "permiso de paternidad", "conciliacion",
        ),
    ),
    (
        3,
        1.60,
        (
            "ley 31/1995", "prevencion de riesgos laborales", "prl", "real decreto 773/1997",
            "equipo de proteccion individual", "equipos de proteccion individual", "epi",
            "delegados de prevencion", "comite de seguridad y salud", "riesgo grave e inminente",
            "evaluacion de riesgos", "vigilancia de la salud", "categoria iii",
            "en 469", "en 443", "en 659", "en 15090", "era", "equipo de respiracion autonoma",
        ),
    ),
    (
        4,
        1.85,
        (
            "decreto legislativo 1/2006", "dl 1/2006", "1/2006",
            "servicios de prevencion y extincion de incendios y salvamentos",
            "texto refundido de la ley por la que se regulan los servicios de prevencion",
            "prima neta", "seguro combinado", "consejo del fuego",
            "segunda actividad", "regimen disciplinario", "faltas muy graves",
        ),
    ),
    (
        5,
        1.75,
        (
            "ley 17/2015", "sistema nacional de proteccion civil", "snpc",
            "norma basica de proteccion civil", "emergencia de interes nacional",
            "red nacional de informacion", "red de alerta nacional",
            "consejo nacional de proteccion civil", "zona afectada gravemente",
            "real decreto 524/2023",
        ),
    ),
    (
        6,
        1.85,
        (
            "platercam", "plan territorial de proteccion civil de la comunidad de madrid",
            "situacion operativa", "cecop", "cecopi", "puesto de mando avanzado", "pma",
            "comite asesor", "gabinete de informacion", "grupos de accion",
            "nivel 0", "nivel 1", "nivel 2", "nivel 3", "decreto 85/1992", "decreto 25/2019",
            "infoma", "inuncam", "inclemencias invernales",
        ),
    ),
    (
        7,
        1.80,
        (
            "cte", "db-si", "db si", "codigo tecnico de la edificacion",
            "documento basico si", "si 1", "si 2", "si 3", "si 4", "si 5", "si 6",
            "sector de incendio", "vestibulo de independencia", "escalera protegida",
            "escalera especialmente protegida", "recorrido de evacuacion",
            "resistencia al fuego", "reaccion al fuego", "euroclase", "rei ", "ei 60", "ei 120",
            "propagacion interior", "propagacion exterior", "intervencion de los bomberos",
            "columna seca", "boca de incendio equipada", "bie",
        ),
    ),
    (
        8,
        1.65,
        (
            "comunidad de madrid", "red de infraestructuras", "red viaria", "autovia",
            "m-30", "m-40", "m-45", "m-50", "m-607", "m-501", "a-1", "a-2", "a-3", "a-4", "a-5", "a-6",
            "rio jarama", "rio guadarrama", "rio alberche", "rio henares", "rio tajuña", "rio lozoya",
            "embalse", "puerto de navacerrada", "somosierra", "cotos", "peñalara",
            "sierra de guadarrama", "comarca", "cercanias", "gaseoducto", "oleoducto",
        ),
    ),
    (
        9,
        1.65,
        (
            "organizacion del cbcm", "cbcm", "parque de bomberos", "parques de bomberos",
            "escala ejecutiva", "escala tecnica", "jefe de dotacion", "jefe de equipo",
            "jefe supervisor", "oficial de area", "oficial tecnico", "inspector",
            "bombero especialista", "jefatura del cuerpo", "zonas operativas",
            "ger", "grupo especial de rescate", "ericam", "asem 112", "turnos de guardia",
        ),
    ),
    (
        10,
        1.60,
        (
            "mecanica basica", "motor diesel", "motor de cuatro tiempos", "cilindro",
            "piston", "ciguenal", "arbol de levas", "embrague", "caja de cambios",
            "diferencial", "transmision", "suspension", "frenos neumaticos", "calderin",
            "alternador", "motor de arranque", "bateria", "circuito de refrigeracion",
            "lubricacion", "turbocompresor", "par motor", "relacion de compresion",
            "toma de fuerza", "carrozado", "bup", "brp", "bnl", "bul", "aea", "fsv",
        ),
    ),
    (
        11,
        1.75,
        (
            "comunicaciones", "tetra", "sirdee", "codigo icao", "codigo fonetico",
            "uhf", "vhf", "hf", "shf", "frecuencia", "mhz", "ghz", "repetidor",
            "modo directo", "dmo", "tmo", "ptt", "emisora", "walkie", "antena",
            "modulacion", "simplex", "semiduplex", "duplex", "full duplex",
            "troncal", "espectro radioelectrico", "onda electromagnetica", "tetra",
        ),
    ),
    (
        12,
        1.55,
        (
            "soporte vital basico", "svb", "rcp", "reanimacion cardiopulmonar",
            "dea", "desa", "desfibrilador", "parada cardiorrespiratoria", "ovace",
            "heimlich", "posicion lateral de seguridad", "pls", "compresiones toracicas",
            "ventilaciones", "cadena de supervivencia", "constantes vitales", "pulso",
            "via aerea", "canula de guedel", "oxigenoterapia",
        ),
    ),
    (
        13,
        1.55,
        (
            "hemorragia", "torniquete", "quemadura", "regla de wallace", "regla de los 9",
            "fractura", "luxacion", "esguince", "politraumatizado", "traumatismo craneoencefalico",
            "escala de glasgow", "triaje", "start", "shock", "hipotermia", "golpe de calor",
            "intoxicacion por monoxido", "cianuro", "parto de urgencia", "inmovilizacion cervical",
            "collarin", "ferula",
        ),
    ),
    (
        14,
        1.75,
        (
            "psicologia para intervinientes", "primeros auxilios psicologicos", "pap",
            "estres agudo", "estres postraumatico", "tept", "burnout", "defusing",
            "debriefing", "comunicacion de malas noticias", "escucha activa", "empatia",
            "duelo", "crisis psicologica", "victima en crisis", "ansiedad",
        ),
    ),
    (
        15,
        1.70,
        (
            "hidraulica", "hidrostatica", "hidrodinamica", "perdida de carga",
            "caudal", "presion", "bernoulli", "torricelli", "pascal", "venturi",
            "ecuacion de continuidad", "golpe de ariete", "cavitacion", "altura de aspiracion",
            "bomba centrifuga", "cebad", "rodete", "voluta", "manguera", "racor", "barcelona",
            "lanza", "hidrante", "columna hidrante", "premezclador", "proporcionador",
            "reaccion en lanza", "mca", "metros de columna de agua",
        ),
    ),
    (
        16,
        1.70,
        (
            "naturaleza del fuego", "triangulo del fuego", "tetraedro del fuego",
            "punto de inflamacion", "punto de ignicion", "punto de autoinflamacion",
            "rango de inflamabilidad", "limite inferior de inflamabilidad", "combustible",
            "comburente", "reaccion en cadena", "calor latente", "calor especifico",
            "conduccion", "conveccion", "radiacion", "pirolisis", "combustion",
            "agente extintor", "agentes extintores", "espumogeno", "espuma", "espumante",
            "polvo abc", "polvo polivalente", "fosfato monoamonico", "bicarbonato",
            "co2", "anhidrido carbonico", "humectante", "espesante", "modificador de flujo",
            "inhibicion", "sofocacion", "enfriamiento", "desalimentacion", "clase a", "clase b",
            "clase c", "clase d", "clase f",
        ),
    ),
    (
        17,
        1.60,
        (
            "incendios en la edificacion", "incendio en edificacion", "incendio de interior",
            "flashover", "backdraft", "rollover", "explosion de humo", "capa de humo",
            "plano neutro", "regimen de ventilacion", "limitado por ventilacion",
            "limitado por combustible", "pulsacion", "enfriamiento de gases",
            "ataque directo", "ataque indirecto", "ataque combinado", "confinamiento",
            "camara termica", "orientacion y rescate", "busqueda en interiores",
        ),
    ),
    (
        18,
        1.60,
        (
            "ventilacion tactica", "ventilacion por presion positiva", "vpp",
            "ventilacion natural", "ventilacion hidraulica", "ventilacion forzada",
            "incendio en garaje", "incendio en tunel", "incendio en sotano",
            "incendio en edificio de gran altura", "incendio industrial", "nave industrial",
            "control de flujo", "antiventilacion", "cortina de humo",
        ),
    ),
    (
        19,
        1.65,
        (
            "incendios de vegetacion", "incendio forestal", "incendios forestales",
            "combustible forestal", "modelo de combustible", "rothermel", "triangulo de comportamiento",
            "topografia", "pendiente", "viento local", "brisa de valle", "brisa de ladera",
            "humedad relativa", "regla 30-30-30", "incendio de copas", "incendio de superficie",
            "incendio de subsuelo", "foco secundario", "pavesas", "interfaz urbano-forestal",
        ),
    ),
    (
        20,
        1.65,
        (
            "linea de defensa", "linea de control", "contrafuego", "quema de ensanche",
            "ataque directo", "ataque indirecto", "ataque paralelo", "batefuegos",
            "pulaski", "mcleod", "gorgui", "azadon", "mochila extintora", "oaces",
            "campbell", "zona segura", "ruta de escape", "tendido forestal", "autobomba forestal",
            "medios aereos", "descarga aerea", "retardante",
        ),
    ),
    (
        21,
        1.70,
        (
            "rbq", "nbq", "adr", "mercancias peligrosas", "numero onu", "numero de peligro",
            "panel naranja", "kemler", "etiqueta de peligro", "clase 1", "clase 2", "clase 3",
            "clase 4", "clase 5", "clase 6", "clase 7", "clase 8", "clase 9",
            "bleve", "boilover", "slopover", "frothover", "uvce", "pool fire", "jet fire",
            "ficha de intervencion", "zona caliente", "zona templada", "zona fria",
        ),
    ),
    (
        22,
        1.70,
        (
            "descontaminacion", "traje nivel 1", "traje nivel 2", "traje nivel 3",
            "estanco a gases", "radiacion alfa", "radiacion beta", "radiacion gamma",
            "radiacion ionizante", "dosimetro", "radiametro", "sievert", "becquerel",
            "agente biologico", "agente quimico", "nervioso", "vesicante", "taponamiento",
            "trasvase", "absorcion", "neutralizacion", "dique de contencion",
        ),
    ),
    (
        23,
        1.65,
        (
            "construccion", "cimentacion", "zapata", "pilote", "losa", "pilar", "viga",
            "forjado", "vigueta", "bovedilla", "muro de carga", "tabique", "hormigon armado",
            "acero estructural", "cercha", "cubierta", "arco", "boveda", "traccion",
            "compresion", "flexion", "cortante", "pandeo", "torsion", "esfuerzo",
        ),
    ),
    (
        24,
        1.65,
        (
            "apeo", "apeos", "apuntalamiento", "puntal", "sopanda", "durmiente", "codal",
            "tornapunta", "riostra", "cuña", "patologia", "grieta", "fisura", "asiento diferencial",
            "colapso estructural", "derrumbe", "rescate en estructuras colapsadas", "brec",
            "apuntalamiento vertical", "apuntalamiento inclinado", "apuntalamiento de huecos",
        ),
    ),
    (
        25,
        1.70,
        (
            "accidentes de trafico", "accidente de trafico", "rat", "excarcelacion",
            "estabilizacion", "calzo", "cuña escalonada", "cizalla", "separador",
            "cilindro separador", "ram", "herramienta hidraulica", "bomba hidraulica",
            "vidrio laminado", "vidrio templado", "pilar a", "pilar b", "pilar c",
            "airbag", "pretensor", "bateria de 12v", "hoja de rescate",
        ),
    ),
    (
        26,
        1.70,
        (
            "vehiculo electrico", "vehiculo hibrido", "alta tension", "bateria de traccion",
            "vehiculo pesado", "camion", "autobus", "ferrocarril", "tren", "catenaria",
            "levantamiento con cojines", "cojin neumatico", "cojines de alta presion",
            "extraccion rapida", "extraccion controlada", "tabla espinal", "tablero espinal",
            "fernoked", "chaleco espinal", "abatimiento de techo", "tercera puerta",
        ),
    ),
    (
        27,
        1.75,
        (
            "trabajos verticales", "rescate vertical", "cuerda semiestatica", "cuerda dinamica",
            "factor de caida", "fuerza de choque", "nudo ocho", "ocho doble", "ballestrinque",
            "nudo dinamico", "pescador doble", "as de guia", "polipasto", "desmultiplicacion",
            "descensor", "bloqueador", "anticaidas", "arnes", "mosqueton", "anclaje",
            "triangulo de fuerzas", "rapel", "tirolina", "en 1891", "en 892",
        ),
    ),
    (
        28,
        1.75,
        (
            "riesgo electrico", "alta tension", "baja tension", "media tension",
            "centro de transformacion", "subestacion", "arco electrico", "contacto directo",
            "contacto indirecto", "tension de paso", "tension de contacto", "puesta a tierra",
            "cinco reglas de oro", "pertiga", "guantes dielectricos", "banqueta aislante",
            "intensidad", "voltaje", "amperio", "ohmio", "fibrilacion ventricular",
            "distancia de seguridad", "linea aerea", "fotovoltaica",
        ),
    ),
    (
        29,
        1.75,
        (
            "suministros de gas", "gas natural", "glp", "butano", "propano", "metano",
            "explosimetro", "detector de gases", "lie", "lse", "llave de acometida",
            "llave de edificio", "llave de montante", "llave de usuario", "armario de regulacion",
            "estacion de regulacion y medida", "erm", "fuga de gas", "densidad relativa",
            "odorizacion", "mercaptano", "botella de butano", "deposito de glp",
        ),
    ),
    (
        30,
        1.85,
        (
            "abejas", "abeja", "avispa", "vespa velutina", "avispa asiatica", "enjambre",
            "colmena", "apicultor", "ahumador", "himenopteros", "picadura", "anafilaxia",
            "traje de apicultor", "nido primario", "nido secundario", "reina", "obrera", "zangano",
        ),
    ),
    (
        31,
        1.80,
        (
            "ascensor", "ascensores", "cabina", "contrapeso", "cuarto de maquinas",
            "freno electromagnetico", "volante de inercia", "limitador de velocidad",
            "paracaidas", "ascensor hidraulico", "ascensor electrico", "llave triangular",
            "apertura forzosa", "aperturas forzosas", "cerradura", "bombin", "cilindro",
            "resbalon", "mica", "radiografia", "extractor de bombines", "halligan",
            "puerta blindada", "puerta acorazada", "puerta abatible",
        ),
    ),
    (
        32,
        1.85,
        (
            "apeos de arbolado", "apeo de arbolado", "motosierra", "entalla", "bisagra",
            "corte de caida", "corte de direccion", "rebote de motosierra", "cadena",
            "espada", "cuna de apeo", "rama en tension", "fibra comprimida", "fibra traccionada",
            "tala", "desramado", "tronzado", "arbol inclinado", "zona de caida",
        ),
    ),
    (
        33,
        1.85,
        (
            "conducta autolitica", "conductas autoliticas", "suicidio", "intento autolitico",
            "autolisis", "precipitacion", "colchon de salvamento", "negociacion",
            "ideacion suicida", "riesgo suicida", "puente", "cornisa", "ahorcamiento",
        ),
    ),
    (
        34,
        1.80,
        (
            "rescate acuatico", "corriente", "rebujo", "rebufos", "rulo", "presa", "azud",
            "remolino", "colador", "sifon", "cuerda de lanzamiento", "bolsa de rescate",
            "posicion defensiva", "posicion ofensiva", "nadador de rescate", "chaleco salvavidas",
            "neopreno", "embarcacion", "inundacion", "riada", "vadeo", "laminas de agua",
        ),
    ),
    (
        35,
        1.80,
        (
            "conduccion segura", "vehiculo prioritario", "senales acusticas", "senales luminosas",
            "senal v-1", "v-1", "distancia de seguridad", "tiempo de reaccion", "distancia de frenado",
            "aquaplaning", "subviraje", "sobreviraje", "abs", "esp", "freno motor",
            "ralentizador", "retarder", "intarder", "centro de gravedad", "efecto ola",
            "cisterna", "permiso c", "c+e", "reglamento general de circulacion",
        ),
    ),
)


def _stem_token(tok: str) -> str:
    if len(tok) >= 6 and tok.endswith("iones"):
        return tok[:-5] + "ion"
    if len(tok) >= 5 and tok.endswith("es") and not tok.endswith(("tes", "nes")):
        return tok[:-2]
    if len(tok) >= 5 and tok.endswith("s"):
        return tok[:-1]
    return tok


def tokenize(text: str) -> list[str]:
    norm = strip_accents(text)
    tokens: list[str] = []
    for raw in TOKEN_RE.findall(norm):
        if len(raw) < 2:
            continue
        if raw in SPANISH_STOPWORDS:
            continue
        tokens.append(_stem_token(raw))
    return tokens


def _extract_article_numbers(text: str) -> set[str]:
    return {m.group(1).split(".")[0] for m in ARTICLE_REF_RE.finditer(text)}


def _strip_markdown(text: str) -> str:
    cleaned = re.sub(r"^#{1,6}\s+", "", text, flags=re.MULTILINE)
    cleaned = re.sub(r"\*\*([^*]+)\*\*", r"\1", cleaned)
    cleaned = re.sub(r"\*([^*]+)\*", r"\1", cleaned)
    cleaned = re.sub(r"^\s*[-•*]\s+", "", cleaned, flags=re.MULTILINE)
    return cleaned


def _extract_verbatim_cita(
    contenido_md: str,
    query_tokens: set[str],
    answer_tokens: set[str],
    article_nums: set[str],
) -> Optional[str]:
    """Extrae la oración o cláusula literal más relevante de `contenido_md`."""
    if not contenido_md or len(contenido_md.strip()) < 25:
        return None

    plain = _strip_markdown(contenido_md)
    # Dividir por párrafos y oraciones preservando texto literal
    candidates: list[str] = []
    for para in re.split(r"\n{2,}|\n", plain):
        para_clean = re.sub(r"\s+", " ", para).strip()
        if len(para_clean) < 25:
            continue
        # Dividir párrafos largos en oraciones
        if len(para_clean) > 360:
            sents = re.split(r"(?<=[.;:])\s+(?=[A-ZÁÉÍÓÚÜÑ0-9a-z]\S)", para_clean)
            for s in sents:
                s_clean = s.strip()
                if len(s_clean) >= 25:
                    candidates.append(s_clean)
        else:
            candidates.append(para_clean)

    if not candidates:
        return None

    best_sent: Optional[str] = None
    best_score = 0.0

    for sent in candidates:
        # Evitar citas que solo son un titular corto de artículo sin cuerpo
        if len(sent) < 45 and re.match(r"^Art[ií]culo\s+\d+", sent, re.IGNORECASE):
            continue
        sent_tokens = set(tokenize(sent))
        if len(sent_tokens) < 4:
            continue
        q_overlap = len(sent_tokens & query_tokens)
        a_overlap = len(sent_tokens & answer_tokens)
        if q_overlap + a_overlap < 3 or a_overlap < 1:
            continue

        # Bonus si la oración contiene exactamente el artículo citado; descartar si cita otro distinto
        art_bonus = 0.0
        if article_nums:
            sent_arts = _extract_article_numbers(sent)
            if sent_arts & article_nums:
                art_bonus = 2.5
            elif sent_arts and not (sent_arts & article_nums):
                continue

        # Penalizar levemente líneas excesivamente largas
        length_norm = math.log2(max(4, len(sent_tokens)))
        score = ((q_overlap * 1.0 + a_overlap * 1.4) / length_norm) + art_bonus
        if score > best_score:
            best_score = score
            best_sent = sent

    if best_sent is None or best_score < 1.35:
        return None

    if len(best_sent) > 380:
        cut = best_sent[:377].rsplit(" ", 1)[0].rstrip(",;:")
        best_sent = f"{cut}..."
    return best_sent


class EpigrafeMapper:
    """Índice BM25 + anclas temáticas sobre los `epigrafes` oficiales cargados desde Supabase."""

    def __init__(self, epigrafes: Iterable[EpigrafeIndexEntry]) -> None:
        raw_list = list(epigrafes)
        # Enriquecer títulos jerárquicos padre (ej. '1.2.1' hereda título de '1' y '1.2')
        by_tema_code: dict[tuple[int, str], str] = {
            (ep.tema_id, ep.codigo_jerarquico): ep.titulo for ep in raw_list
        }
        enriched: list[EpigrafeIndexEntry] = []
        for ep in raw_list:
            parts = ep.codigo_jerarquico.split(".")
            parents: list[str] = []
            for depth in range(1, len(parts)):
                parent_code = ".".join(parts[:depth])
                p_title = by_tema_code.get((ep.tema_id, parent_code))
                if p_title:
                    parents.append(p_title)
            ep.parent_titles = " · ".join(parents)
            enriched.append(ep)

        # Indexar preferentemente epígrafes con contenido real (evita nodos contenedores vacíos)
        temas_with_body = {ep.tema_id for ep in enriched if len(ep.contenido_md.strip()) >= 20}
        self.entries: list[EpigrafeIndexEntry] = [
            ep
            for ep in enriched
            if len(ep.contenido_md.strip()) >= 20 or ep.tema_id not in temas_with_body
        ]

        # Precalcular frecuencias de términos BM25
        self._doc_tf: list[Counter[str]] = []
        self._doc_len: list[int] = []
        self._doc_articles: list[set[str]] = []
        self._df: Counter[str] = Counter()
        self._postings: dict[str, list[tuple[int, int]]] = defaultdict(list)

        for idx, ep in enumerate(self.entries):
            title_tokens = tokenize(f"{ep.tema_titulo} {ep.parent_titles} {ep.titulo}")
            body_tokens = tokenize(ep.contenido_md)
            # Ponderar título y jerarquía padre x3 dentro del documento
            tf: Counter[str] = Counter(body_tokens)
            for tok in title_tokens:
                tf[tok] += 3

            doc_len = sum(tf.values()) or 1
            self._doc_tf.append(tf)
            self._doc_len.append(doc_len)
            self._doc_articles.append(_extract_article_numbers(f"{ep.titulo}\n{ep.contenido_md}"))

            for tok, freq in tf.items():
                self._df[tok] += 1
                self._postings[tok].append((idx, freq))

        self._n_docs = max(1, len(self.entries))
        self._avgdl = sum(self._doc_len) / self._n_docs if self._doc_len else 1.0
        self._idf: dict[str, float] = {
            tok: math.log(1.0 + (self._n_docs - df + 0.5) / (df + 0.5))
            for tok, df in self._df.items()
        }

    def _compute_tema_priors(self, full_text: str) -> dict[int, float]:
        """Calcula multiplicadores suaves por tema cuando hay anclas normativas/técnicas claras."""
        norm = f" {strip_accents(full_text)} "
        priors: dict[int, float] = {}
        for tema_id, weight, hints in TEMA_ANCHORS:
            hits = 0
            for hint in hints:
                h_norm = strip_accents(hint)
                if len(h_norm) <= 4:
                    if re.search(rf"\b{re.escape(h_norm)}\b", norm):
                        hits += 1
                elif h_norm in norm:
                    hits += 1
            if hits > 0:
                # Escala logarítmica para que 1 hit claro impulse y múltiples hits confirmen
                priors[tema_id] = 1.0 + (weight - 1.0) * (1.0 + 0.35 * min(hits - 1, 4))
        return priors

    def map_question(
        self,
        question: ParsedQuestion,
        correcta: str,
    ) -> MappingResult:
        """Asigna `tema_id`, `epigrafe_id` más preciso y `cita_literal` a una pregunta oficial."""
        opt_map = {
            "A": question.opcion_a,
            "B": question.opcion_b,
            "C": question.opcion_c,
            "D": question.opcion_d,
        }
        correct_text = opt_map.get(correcta.upper(), "")
        other_text = " ".join(v for k, v in opt_map.items() if k != correcta.upper())
        full_text = f"{question.enunciado}\n{correct_text}\n{other_text}"

        priors = self._compute_tema_priors(full_text)
        article_nums = _extract_article_numbers(f"{question.enunciado}\n{correct_text}")

        # Si no hay epígrafes cargados (modo offline sin Supabase), clasificar por anclas temáticas
        if not self.entries:
            best_tema = max(priors.items(), key=lambda kv: kv[1])[0] if priors else 1
            return MappingResult(tema_id=best_tema, score=priors.get(best_tema, 0.0), confidence="low")

        # Construir query ponderada (enunciado 1.5x, opción correcta 1.3x, otras 0.25x)
        q_weights: Counter[str] = Counter()
        stem_tokens = tokenize(question.enunciado)
        ans_tokens = tokenize(correct_text)
        other_tokens = tokenize(other_text)

        for tok in stem_tokens:
            q_weights[tok] += 1.5  # type: ignore[assignment]
        for tok in ans_tokens:
            q_weights[tok] += 1.3  # type: ignore[assignment]
        for tok in other_tokens:
            q_weights[tok] += 0.25  # type: ignore[assignment]

        k1 = 1.5
        b = 0.75
        scores: dict[int, float] = defaultdict(float)

        for tok, qw in q_weights.items():
            idf = self._idf.get(tok)
            if idf is None:
                continue
            for doc_idx, tf in self._postings[tok]:
                dl = self._doc_len[doc_idx]
                denom = tf + k1 * (1.0 - b + b * dl / self._avgdl)
                scores[doc_idx] += qw * idf * (tf * (k1 + 1.0) / denom)

        if not scores:
            best_tema = max(priors.items(), key=lambda kv: kv[1])[0] if priors else 1
            return MappingResult(tema_id=best_tema, score=0.0, confidence="low")

        # Aplicar anclas de tema y coincidencia exacta de número de artículo
        ranked: list[tuple[float, int]] = []
        for doc_idx, raw_score in scores.items():
            ep = self.entries[doc_idx]
            mult = priors.get(ep.tema_id, 1.0)
            if article_nums and (self._doc_articles[doc_idx] & article_nums):
                mult *= 1.45
            ranked.append((raw_score * mult, doc_idx))

        ranked.sort(key=lambda item: item[0], reverse=True)
        best_score, best_idx = ranked[0]
        best_ep = self.entries[best_idx]

        # Extraer cita literal verificada del contenido oficial del epígrafe
        all_q_tokens = set(stem_tokens) | set(ans_tokens)
        cita = _extract_verbatim_cita(
            best_ep.contenido_md,
            query_tokens=all_q_tokens,
            answer_tokens=set(ans_tokens),
            article_nums=article_nums,
        )

        # Calibrar confianza: evitar asignar un epigrafe_id erróneo cuando el texto es de un tema antiguo ya eliminado
        if best_score >= 22.0 or (best_score >= 14.0 and cita is not None):
            confidence = "high"
            return MappingResult(
                tema_id=best_ep.tema_id,
                epigrafe_id=best_ep.id,
                epigrafe_codigo=best_ep.codigo_jerarquico,
                epigrafe_titulo=best_ep.titulo,
                cita_literal=cita,
                score=round(best_score, 2),
                confidence=confidence,
            )
        if best_score >= 10.0:
            confidence = "medium"
            return MappingResult(
                tema_id=best_ep.tema_id,
                epigrafe_id=best_ep.id,
                epigrafe_codigo=best_ep.codigo_jerarquico,
                epigrafe_titulo=best_ep.titulo,
                cita_literal=cita,
                score=round(best_score, 2),
                confidence=confidence,
            )

        # Baja similitud: usar mejor tema por anclas (si existe) o el del mejor epígrafe sin forzar epigrafe_id
        fallback_tema = (
            max(priors.items(), key=lambda kv: kv[1])[0]
            if priors
            else best_ep.tema_id
        )
        return MappingResult(
            tema_id=fallback_tema,
            epigrafe_id=None,
            epigrafe_codigo=None,
            epigrafe_titulo=None,
            cita_literal=None,
            score=round(best_score, 2),
            confidence="low",
        )
