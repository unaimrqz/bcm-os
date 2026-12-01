# BCM-OS — Sistema de Diseño (Guía Visual Estricta)

> Documento normativo para todos los módulos de `web/src/features/` (T1.3–T3.3 y sucesivos).
> Cualquier agente o desarrollador que construya UI en `web/` **debe** respetar estas reglas sin excepciones.

---

## 1. Filosofía: Editorial, Técnico y Utilitario

BCM-OS es una herramienta de estudio de alto rendimiento para preparar una oposición exigente, no una landing de marketing.

* **Referentes visuales:** Linear, Notion, iA Writer y documentación técnica moderna.
* **Jerarquía por tipografía y bordes, no por ornamento:** la estructura se comunica mediante contraste tipográfico, espaciado constante y líneas nítidas de `1px`.
* **Mobile-first real (uso con una mano en iPhone):**
  * Toda vista debe ser cómoda en `375px–430px` de ancho antes de escalar a escritorio.
  * Acciones principales y navegación frecuente al alcance del pulgar.
  * Nunca depender de estados `:hover` para revelar información o botones esenciales.
  * Respetar siempre las zonas seguras de iOS (`viewport-fit=cover` y `env(safe-area-inset-*)`).

---

## 2. Reglas Anti-"AI Slop" (Prohibiciones Absolutas)

Queda **estrictamente prohibido** en toda la aplicación:

1. **Gradientes decorativos:** nada de `bg-gradient-to-*`, textos con degradado ni fondos "mesh".
2. **Brillos y glows neón:** prohibido `shadow-red-500/50`, `drop-shadow` luminoso, anillos fosforescentes o acentos saturados sobre fondos oscuros.
3. **Glassmorphism gratuito:** prohibido `backdrop-blur` y transparencias decorativas sobre barras o tarjetas. Las superficies son opacas y nítidas.
4. **Emojis como iconos de interfaz:** nunca usar `🔥`, `📚`, `✅`, `⚠️`, `🎯`, etc. Usar exclusivamente iconos vectoriales de `lucide-react` con trazo consistente (`strokeWidth={1.75}`).
5. **Sombras exageradas:** prohibido `shadow-lg`, `shadow-xl`, `shadow-2xl`. El diseño es plano con bordes de `1px` (como máximo `shadow-xs` en overlays/drawers temporales).
6. **Tarjetas anidadas (card-in-card):** nunca meter una tarjeta con borde dentro de otra tarjeta con borde. Usar divisores (`divide-y`) o fondo `bg-subtle` sin borde adicional.
7. **Estética genérica azulada/morada en modo oscuro:** prohibido usar escalas `slate-*`, `indigo-*` o `purple-*` como base del tema oscuro. Usar exclusivamente grises neutros definidos abajo.
8. **Relleno innecesario:** sin banners promocionales, frases motivacionales vacías ni animaciones de rebote.

---

## 3. Paleta de Color y Tokens Semánticos

El **modo claro es el valor por defecto** para lectura prolongada sin fatiga visual, con un **toggle real a modo oscuro neutro** persistido en `localStorage` (`bcm-os-theme`).

### 3.1 Superficies, Bordes y Texto

| Token Tailwind (`@theme`) | Variable CSS | Modo Claro (Defecto) | Modo Oscuro (Neutro) | Uso |
| :--- | :--- | :--- | :--- | :--- |
| `bg-canvas` | `--bg-canvas` | `#FAFAFA` | `#0B0C0E` | Fondo base de la aplicación (papel / negro neutro) |
| `bg-surface` | `--bg-surface` | `#FFFFFF` | `#14161A` | Tarjetas planas, barras, inputs, paneles de lectura |
| `bg-subtle` | `--bg-subtle` | `#F4F4F5` | `#1C1F24` | Hover sutil, fondos de píldoras neutras, bloques de código |
| `border-edge` | `--border-default` | `#E5E7EB` | `#262930` | Bordes principales (`1px`) y divisores |
| `border-edge-strong` | `--border-strong` | `#D1D5DB` | `#343842` | Bordes en hover, controles interactivos |
| `text-ink` | `--text-primary` | `#111827` | `#F3F4F6` | Títulos, enunciados, cuerpo de lectura |
| `text-ink-secondary` | `--text-secondary` | `#4B5563` | `#A1A7B3` | Subtítulos, explicaciones secundarias, etiquetas |
| `text-ink-muted` | `--text-muted` | `#6B7280` | `#787F8C` | Metadatos, versiones PDF, marcas de tiempo |

### 3.2 Color de Acento Único (Rojo Técnico Bomberos)

| Token Tailwind | Variable CSS | Valor | Hover | Uso exclusivo |
| :--- | :--- | :--- | :--- | :--- |
| `bg-accent` / `text-accent` | `--accent` | `#B91C1C` | `#991B1B` (`--accent-hover`) | Botón primario principal, marca discreta, alertas críticas y estado de fallo grave |

* **Regla de contención:** el rojo `#B91C1C` nunca debe ocupar más del ~5% del viewport. En modo oscuro, cuando se use como texto de error sobre `#0B0C0E` o `#14161A`, usar el rojo apagado legible `#F87171` (`dark:text-red-400`) para garantizar contraste WCAG AA.

### 3.3 Estados Semánticos Apagados

Reservados exclusivamente a corrección de tests, estado FSRS, dudas y alertas oficiales:

| Semántica | Claro (texto / fondo / borde) | Oscuro (texto / fondo / borde) | Uso |
| :--- | :--- | :--- | :--- |
| **Acierto / OK** | `#15803D` / `#F0FDF4` / `#BBF7D0` | `#86EFAC` / `#102217` / `#1E3A28` | Respuesta correcta, estado verificado, retención alta |
| **Duda / Aviso / Errata** | `#92400E` / `#FFFBEB` / `#FDE68A` | `#FCD34D` / `#231C0E` / `#42351A` | Pregunta marcada "Dudosa", aviso `correccion_oficial` |
| **Error / Fallo** | `#B91C1C` / `#FEF2F2` / `#FECACA` | `#FCA5A5` / `#261315` / `#4A2125` | Respuesta fallada, error de red/autenticación, alerta crítica |

---

## 4. Tipografía y Números Tabulares

* **Familia principal (UI y lectura):** pila sans-serif del sistema (`-apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif`) para máxima nitidez en iOS y carga instantánea sin FOUT.
* **Familia monoespaciada:** `ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace` para códigos de epígrafe (`6.1.2`), números de tema (`01`–`35`), artículos legales y referencias de examen.
* **Escala tipográfica:**
  * Título de vista: `text-xl sm:text-2xl font-semibold tracking-tight` (`20px–24px`).
  * Encabezado de sección / bloque: `text-sm font-semibold tracking-tight` o `text-xs font-semibold uppercase tracking-wider text-ink-muted`.
  * Lectura de temario / enunciados: `text-[15px] sm:text-base leading-relaxed` con ancho máximo de línea `max-w-3xl` (`~68ch`).
  * UI estándar: `text-sm` (`14px`).
  * Metadatos / pies: `text-xs` (`12px`).
* **Números tabulares (`tabular-nums`) obligatorios** en:
  * Notas sobre 10 (`7,67 / 10`), aciertos, fallos y blancos.
  * Temporizadores y cronómetros (`145:59`).
  * Contadores de progreso (`14/35`, `140+6`).
  * Intervalos y métricas FSRS (`4d`, `12d`, `92%`).
  * Códigos de tema (`01`–`35`).

---

## 5. Ergonomía Táctil y Componentes Base

### 5.1 Áreas Táctiles (iPhone / Móvil)
* **Opciones de respuesta (Tests A/B/C/D) y botones FSRS (`Otra vez` / `Difícil` / `Bien` / `Fácil`):** altura mínima obligatoria **`min-h-12`** (`48px`), padding horizontal generoso (`px-4 py-3`), ancho completo en móvil y separación mínima de `8px` (`gap-2`) para evitar pulsaciones accidentales.
* **Botones primarios y campos de formulario (`<input>`, `<select>`):** altura mínima **`min-h-11`** (`44px`, preferiblemente `min-h-12` en formularios de acción directa). Los inputs deben usar **`text-base`** (`16px`) en móvil para evitar el zoom automático de Safari en iOS.
* **Botones de icono en barra superior:** área mínima `h-10 w-10` o `min-h-11 min-w-11` (`40px–44px`).

### 5.2 Geometría y Espaciado
* **Radios sobrios:** `rounded-md` (`6px`) para botones, inputs y badges; `rounded-lg` (`8px`) para contenedores y listas. Evitar `rounded-2xl` o `rounded-3xl` salvo en pills muy pequeñas (`rounded-full`).
* **Anchos máximos de contenedor:**
  * Shell / vistas de catálogo y analítica: `max-w-5xl mx-auto px-4 sm:px-6`.
  * Vistas de lectura intensiva (Temario) y ejecución de Tests/FSRS: `max-w-3xl mx-auto px-4 sm:px-6`.
* **Focus visible accesible:** `focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas`.

### 5.3 Patrones por Módulo (Referencia T1.3–T3.3)
* **Temario (`features/temario`):** cuerpo en `bg-surface` o `bg-canvas` de alto contraste, tipografía amplia, bloque `correccion_oficial` con borde izquierdo de `3px` en ámbar semántico (sin gradientes ni alertas chillonas).
* **Tests (`features/tests`):** una pregunta visible con foco total; barra superior compacta con cronómetro `tabular-nums` y progreso; opciones A–D como botones planos `min-h-12` con letra en `font-mono`.
* **FSRS (`features/fsrs`):** vista sin distracciones; tarjeta plana en `bg-surface`; los 4 botones de calificación anclados en zona inferior cómoda para el pulgar con el intervalo previsto en `tabular-nums`.
* **Radar (`features/radar`):** lista densa tipo inbox (estilo Linear), divisores `1px`, etiqueta discreta de categoría y acciones en 1 clic sin modales recargados.
* **Analítica (`features/analytics`):** matriz de 35 celdas compactas en escala sobria de 4 tonos, cifras clave en `tabular-nums` sin gráficos 3D ni decoración.

---

## 6. Convención Técnica de Implementación

* El cambio de tema usa la clase `.dark` en `<html>` configurada en `web/src/index.css` mediante `@custom-variant dark (&:where(.dark, .dark *));`.
* Los módulos de `web/src/features/` deben consumir los tokens semánticos (`bg-canvas`, `bg-surface`, `bg-subtle`, `border-edge`, `text-ink`, `text-ink-secondary`, `text-ink-muted`, `bg-accent`) definidos en `web/src/index.css`, y el helper de tema desde `web/src/lib/theme.ts` si necesitan leer o cambiar el modo.
