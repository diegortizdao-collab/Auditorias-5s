# Auditorías 5S — Frontend (GitHub Pages)

App estática (HTML/CSS/JS, sin build) para cargar y consultar Auditorías 5S
de Escorial (Planta / Pañol / Oficina). Se conecta a la API en
`auditorias-5s-api` (Cloudflare Worker + Neon + R2).

## 1. Configurar la URL de la API

Editá `js/config.js` y reemplazá el placeholder por la URL real del Worker
(la que te dio `wrangler deploy` en el repo de la API):

```js
export const API_BASE = window.__API_BASE__ || 'https://auditorias-5s-api.TU-SUBDOMINIO.workers.dev';
```

## 2. Publicar en GitHub Pages

```bash
git init
git add .
git commit -m "Auditorías 5S — v1"
git remote add origin https://github.com/diegortizdao-collab/Auditorias-5S.git
git push -u origin main
```

En GitHub: **Settings → Pages → Deploy from a branch → main / (root)**.
La app queda en `https://diegortizdao-collab.github.io/Auditorias-5S/`.

Después volvé al repo de la API y poné esa URL en `ALLOWED_ORIGIN`
(`wrangler.toml`), y volvé a desplegar el Worker (`npx wrangler deploy`) para
que el CORS deje pasar los pedidos del frontend ya publicado.

## Estructura

- `index.html` — shell de la app (topbar, navegación, `<main>`).
- `css/style.css` — sistema de diseño con el mismo lenguaje visual que
  "Evaluación RDP · Escorial" (Inter, fondo lavanda, header índigo, tarjetas
  muy redondeadas), manteniendo los colores semáforo (verde/amarillo/rojo)
  ya validados para puntajes y estados. Todo pasa por variables CSS
  (`:root` + modo oscuro), así que un cambio de paleta no requiere tocar
  selector por selector.
- `js/config.js` — URL de la API.
- `js/api.js` — wrapper de `fetch` para cada endpoint.
- `js/app.js` — router (hash) + las pantallas (Selección, Formulario,
  Evaluación, Dashboard, Informe, Plan de Acción, Historial, Competencia,
  Layouts 5S).
- `js/charts.js` — genera los SVG de radar / evolución / comparativo con
  datos reales (misma geometría que el preview de diseño, ahora calculada
  dinámicamente). El comparativo (por sector/UET/planta) es en **columnas
  verticales** de ancho fijo, con scroll horizontal cuando hay muchas
  entradas — en vez de achicarlas hasta volverlas ilegibles.
- `js/xlsx-export.js` — genera el Informe en `.xlsx`: Hoja 1 (réplica exacta
  de la solapa "8. Auditoría 5S y KPI") + hoja "Fotos" (cada foto cargada,
  incrustada de verdad, no como link — se descarga de R2 y se normaliza a
  PNG con un `<canvas>` antes de insertarla, así no importa si la cámara la
  guardó en jpg/png/webp) + hoja "Plan de Accion" con las acciones de esa
  auditoría, usando ExcelJS (cargado por CDN).
- `assets/` — logos de Escorial y SPE.

## Cómo se usa

1. **Selección** — elegís tipo (Pañol / Planta / Oficina) y dónde es la
   auditoría, y creás el registro. Para tipo Planta la ubicación es
   Planta → UET → Sector, en cascada real: el combo de Sector solo se
   habilita después de elegir la UET, y muestra únicamente los sectores de
   esa UET (agrupados en subgrupos como "Soldadura" o "Pintura" cuando la
   UET los tiene). Si ese sector ya tiene acciones correctivas pendientes de
   una auditoría anterior, se pasa directo a **Revisión** en vez de al
   Formulario. Además de elegir el tipo, hay un toggle **Modalidad**:
   "Auditoría normal" (como se describe arriba) o **"🏆 Competencia"** — ver
   punto 9 más abajo.
2. **Revisión de Plan de Acción** *(solo aparece si hay algo pendiente de la
   vez pasada en ese mismo sector)* — se listan las acciones abiertas /
   en proceso de auditorías anteriores, agrupadas por ítem. Por cada una se
   puede marcar **"✓ Marcar cumplida"** (la cierra, con fecha de cierre de
   hoy), y para el ítem correspondiente aparece la escala 0/1/3/5 para
   puntuarlo ahí mismo, en base a lo que se ve al revisar si la acción
   realmente se cumplió. Ese puntaje queda cargado en la auditoría de hoy —
   así es como el cierre de una acción se termina reflejando en el puntaje
   de la auditoría siguiente, no como algo separado. Al continuar, ese ítem
   ya aparece puntuado (y editable) al llegar a Evaluación.
3. **Formulario** — completás el encabezado (evaluador, turno, etc.). Tiene
   también un acceso directo a "Revisar plan de acción anterior" por si se
   quiere volver a mirar.
4. **Evaluación** — puntuás cada ítem (0/1/3/5), con comentario y foto
   opcionales. El puntaje se guarda al toque, no hace falta "guardar todo"
   al final. Al lado del nombre de cada ítem hay un ícono "ℹ" que despliega
   los 4 criterios (qué distingue a un 0 de un 1, un 3 o un 5) — colapsado
   por defecto para no alargar la pantalla, pero pensado para que alguien
   que recién arranca con la app pueda consultarlo antes de elegir un
   puntaje en vez de puntuar a ciegas; una vez puntuado, el criterio elegido
   queda resaltado ahí mismo. Si un ítem queda en **0 o 1**, la IA
   (Cloudflare Workers AI) sugiere automáticamente una acción correctiva
   para ese ítem — se muestra ahí mismo, debajo del ítem, con un botón "↻"
   para pedirle otra sugerencia si no convence. También se puede agregar a
   mano cualquier cantidad de acciones manuales sobre un ítem ("+ Agregar
   acción manual"), con responsable y fecha de vencimiento opcionales.
5. **Informe** — al finalizar, se genera automáticamente la Hoja 1 (idéntica
   al Excel que exige la norma) más una **Hoja 3 · Plan de Acción** con
   todas las acciones que dejó esa auditoría (editable ahí mismo, con el
   mismo selector de estado), y se puede descargar todo en `.xlsx`
   (3 hojas: "Hoja 1", "Fotos" —con las fotos realmente incrustadas, no un
   link— y "Plan de Accion"). Al lado del botón de descarga hay un botón
   **"✉ Enviar por correo"**: descarga el mismo `.xlsx` y, en el mismo click,
   abre el cliente de correo predeterminado del usuario (Outlook u otro) con
   un borrador prellenado (sector, fecha y puntaje) y un recordatorio de
   adjuntar el archivo recién descargado. No hay envío automático ni
   servidor de correo de por medio — por eso no requiere dominio propio ni
   configuración adicional; el usuario decide si finalmente lo manda, y
   puede editar el borrador o cancelarlo antes de enviar. Además hay un
   botón **"🖨 Imprimir informe"** (arriba a la derecha, mismo mecanismo de
   `window.print()` que "Imprimir indicadores" en Competencia): arma una
   vista imprimible con el encabezado, el **radar 5S de esa auditoría**
   puntual (calculado al vuelo con el mismo criterio que el radar del
   Dashboard), y cada ítem puntuado con su comentario y su(s) foto(s)
   insertada(s) en línea — para leer o repartir en papel sin abrir el
   `.xlsx`. Es un complemento: la Hoja 1 / Fotos / Plan de Acción del Excel
   siguen intactas y se descargan igual que antes.
6. **Dashboard** — filtrable por tipo / planta / UET / sector / año / mes
   ("Todos" en año o mes promedia todas las fechas). El radar y el puntaje
   total muestran el **promedio** de todas las auditorías que matchean el
   segmentador elegido (no solo la última — con un dato de contexto aparte,
   "Última auditoría", para saber quién la hizo y cuándo), la evolución
   mensual sigue siendo Objetivo vs. Auditado para un año puntual, y hay tres
   comparativos (todos como promedio, no como última auditoría, y en
   **columnas verticales** con scroll horizontal si hay muchas entradas):
   por sector, por UET y por planta. Desde acá hay accesos directos a
   **Plan de Acción**, **Indicadores de Competencia** y **Layouts 5S**.
7. **Plan de Acción** — pantalla independiente de la Evaluación (accesible
   desde Selección, Dashboard y desde cada Evaluación) con todas las
   acciones —sugeridas por IA y manuales— de todas las auditorías, marcadas
   con su origen (🤖 IA / ✋ Manual). Se filtra por estado (abierta / en
   proceso / cerrada), tipo, y el mismo segmentador que el Dashboard
   (planta → UET → sector, año, mes) — para ver de un vistazo las acciones
   de un sector puntual y cómo viene su gestión. El estado de cada acción
   se puede cambiar ahí mismo, sin entrar a la auditoría.
8. **Historial** — la tabla de "Auditorías recientes" en Selección muestra
   solo las últimas 10 (para que esa pantalla cargue rápido); un link
   "🗓 Historial completo" lleva a `#/historial`, que trae **todas** las
   auditorías cargadas (sin tope, hasta el máximo de 500 que admite la API
   por consulta) con los mismos filtros que Plan de Acción: tipo, estado,
   el segmentador de **Planta → UET → Sector** (o Área → Sector para
   Pañol / Oficina) y, como en el Dashboard, **año y mes**, más rango de
   fechas (Desde / Hasta). El segmentador de
   Planta se ve siempre que el tipo elegido no sea explícitamente Pañol u
   Oficina (es decir, también con "Tipo: Todos"), para poder acotar por
   planta sin tener que elegir primero el tipo — así es más fácil ubicar
   los puntos de auditoría de una planta puntual. Reutiliza el mismo
   `GET /auditorias` de siempre — el filtro de ubicación no tocó la API, el
   de año/mes sí (mismo patrón `anio`/`mes` que ya usaba el Dashboard).

9. **Modalidad** — en Selección, además del tipo (Pañol / Planta / Oficina),
   hay un toggle de **Modalidad** con tres opciones:
   - **Auditoría normal** — la de siempre.
   - **🏆 Competencia** — ver punto 10.
   - **📝 Diagnóstico** — pensada para cuando alguien recién se está
     entrenando en cómo auditar. Usa el catálogo real (Planta → UET →
     Sector) igual que una auditoría normal, pero queda marcada con el
     badge **"📝 Diagnóstico"** y el backend la **excluye del promedio**
     del Dashboard y de Layouts 5S — así las ~2 auditorías "reales" por
     sector y mes no se ven alteradas por una práctica. A diferencia de
     Competencia, **sí sigue apareciendo** en Auditorías recientes,
     Historial y Plan de Acción (con el badge bien visible) — la idea es
     que quede un registro de que se practicó, no que desaparezca.
10. **Competencia anual** — competencia anual entre sectores y subsectores de
   la planta (unas 3 auditorías por año). Se elige en Selección con el
   toggle "🏆 Competencia": usa la misma rúbrica/puntaje que una auditoría
   normal del mismo tipo, pero **todo el encabezado de ubicación se completa
   a mano** (Planta, UET, Sector y Subsector, como texto libre) porque la
   competencia incluye subsectores que el catálogo general no tiene
   cargados. Una auditoría de competencia queda totalmente **aparte de lo
   habitual**: no aparece en "Auditorías recientes", Historial, Plan de
   Acción ni en el promedio del Dashboard — tiene su propia pantalla,
   **"🏆 Indicadores de Competencia"** (accesible desde Selección y desde el
   Dashboard), con un segmentador de tipo / año / subsector, el radar 5S y un
   comparativo de barras por subsector. El botón **"🖨 Imprimir
   indicadores"** usa la vista de impresión del navegador (`window.print()`)
   para imprimir esos dos gráficos con un título fijo del período elegido,
   ocultando el resto de la interfaz. El Informe de cada auditoría de
   competencia es el mismo de siempre, mostrando la ubicación cargada a mano
   en los campos PLANTA / SECTOR.
11. **Layouts 5S** — solapa `#/layouts` (accesible desde Selección y desde
    el Dashboard) pensada como recordatorio visual de qué sectores todavía
    no se auditaron en el mes. Arma un tablero zonificado por UET/grupo con
    el mismo catálogo real (Planta → UET → Sector) que usa el resto de la
    app — no un plano en píxeles calcado del PDF de referencia, así que si
    el catálogo cambia (un sector nuevo, un grupo renombrado) el layout se
    actualiza solo, sin tocar código. Cada sector es un mosaico que se
    colorea según el **promedio del mes** elegido contra el objetivo real
    de ese mes/tipo (`monthly_targets`, con 75 como respaldo si no hay
    fila cargada): verde si cumple, amarillo si está dentro de 10 puntos,
    rojo si está por debajo, o gris rayado **"Sin auditar este mes"** si
    todavía no tiene ninguna auditoría cargada ese mes — el recordatorio
    que se pidió. Arriba hay un banner de resumen ("N de M sectores
    todavía sin auditar") y filtros de Planta / Año / Mes. Clickear un
    sector lleva directo al Historial filtrado por ese sector. Las
    auditorías de Competencia y Diagnóstico quedan excluidas del promedio
    (mismo criterio que el Dashboard).

Sin login (v1): cualquiera con el link puede cargar y ver auditorías.

Pie de página con crédito de autoría ("Desarrollado por Mgter. Diego Ortiz —
Líder de Mejora Continua | Consultor ISO") — estándar a incluir en toda app
nueva que se genere para Escorial / Silver / freelance (título genérico
multiempresa, igual al de su LinkedIn, en vez del cargo puntual en cada
empresa).

Todo el flujo (crear → revisión de acciones pendientes → puntuar → foto →
cerrar → informe con Hoja 3 → dashboard → plan de acción) fue probado de
punta a punta con datos reales antes de la entrega, incluyendo el caso sin
conexión a Workers AI (el puntaje se guarda igual, la sugerencia
simplemente no aparece esa vez) y el ciclo completo de abrir una auditoría
nueva sobre un sector con una acción pendiente, cerrarla en Revisión,
puntuar el ítem ahí mismo, y verlo ya cargado al llegar a Evaluación.
