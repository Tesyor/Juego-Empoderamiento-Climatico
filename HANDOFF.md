# HANDOFF — Misión 1.5 °C

Este documento es para retomar el desarrollo del juego (por ejemplo, con ChatGPT).
Lee esto **completo** antes de tocar el código.

---

## 1. Qué es esto

Juego educativo de política climática en el navegador (HTML + CSS + JS puro, sin
frameworks, sin build). El jugador es un líder global que intenta evitar que la
temperatura supere **+1.5 °C al 2100**, gestionando **capital político, PIB global
y descontento social**. Estética cyberpunk/distópica. Idioma: español. Se despliega
en **GitHub Pages** subiendo los tres archivos tal cual.

Archivos:
- `index.html` — estructura (HUD, mapa SVG, gráfico, cartas, modales).
- `styles.css` — estética cyberpunk. Colores en variables `:root` (fácil de retocar).
- `game.js` — **todo el motor**. Es la fuente de verdad de la arquitectura.

---

## 2. Estado actual: qué YA funciona (no rehacer)

YA funciona (contenido completo para despliegue):

- ✅ Loop de tiempo (1 min real = 5 años; partida 2025→2100 en ~15 min), con play/pausa.
- ✅ Modelo de temperatura calibrado (sin acción → ~2.9 °C; juego perfecto → ~1.35 °C).
- ✅ Proyección de temperatura al 2100 en vivo (HUD + línea punteada en el gráfico).
- ✅ 4 métricas con HUD y barras (capital político, PIB, descontento, temperatura).
- ✅ **12 políticas** cubriendo los 3 patrones de tipo:
  - `renovables` — permanente.
  - `impuesto_carbono` — reversible.
  - `subsidio_energia` — temporal 10 años.
  - `captura_carbono` — permanente, bloqueada hasta 2035 + renovables.
  - `eficiencia_energetica` — reversible (desbloqueo libre).
  - `reforestacion` — temporal 20 años.
  - `transporte_electrico` — permanente, bloqueada hasta 2030 + renovables.
  - `fin_subsidios_fosiles` — reversible, alto descontento (desbloqueo libre).
  - `nuclear` — permanente, bloqueada hasta 2040.
  - `agricultura_sostenible` — reversible, popular y asequible.
  - `adaptacion_costera` — temporal 15 años, 0 emisiones; bloqueada hasta 2035.
  - `acuerdo_global` — permanente, bloqueada hasta 2030.
- ✅ Cartas en 3 estados visuales: activa / disponible / bloqueada (+ agotada).
- ✅ Modal científico por política (texto educativo).
- ✅ **6 eventos aleatorios** con decisiones que afectan métricas (pausan el juego):
  - `crisis_energetica`, `avance_tecnologico` (originales).
  - `ola_calor_extrema` (≥2040, temp > 1.5 °C).
  - `presion_fosil` (≥2028).
  - `cumbre_climatica` (≥2030).
  - `sequia_hambruna` (≥2035, temp > 1.4 °C).
- ✅ **4 finales**: victoria (≤1.5), casi (≤2.0), colapso (>2.0), revuelta (descontento=100).
- ✅ Mapa SVG de puntos que colorea según estrés térmico (ecuador más cálido que polos).
- ✅ Gráfico SVG con histórico + proyección + línea meta.
- ✅ **Pantalla de inicio / tutorial** que explica objetivo, recursos y cómo jugar.
- ✅ **Coach dinámico** (barra bajo el HUD) que traduce el estado en consejos legibles.
- ✅ **Chips de efectos** en cada carta (emisiones/descontento/PIB) para ver el trade-off.
- ✅ **Finales con lección educativa + fuentes reales** (Acuerdo de París, IPCC, En-ROADS).

---

## 3. Cómo está organizado `game.js` (arquitectura)

Leer de arriba a abajo, en este orden:

1. `BALANCE` — **todas las perillas de dificultad**. Tunear valores aquí, no en la lógica.
2. `POLITICAS` — catálogo (array). **Agregar políticas = agregar objetos a este array.**
3. `EVENTOS` — catálogo de eventos (array). Mismo patrón.
4. `nuevoEstado()` — construye el objeto `state` (todo el estado vive acá).
5. Modelo: `emisionesActuales()`, `tempProyectada2100()`, `avanzarAnio()`.
6. Acciones del jugador: `activarPolitica()`.
7. Eventos y finales: `quizasDispararEvento()`, `chequearFinales()`, `FINALES`.
8. Loop: `tick()`, `play()`, `pause()`, `reiniciar()`.
9. Render (pintan la UI desde el estado): `renderHUD/Politicas/Mapa/Chart`.
10. Modales y utilidades.

**Regla de oro:** el estado es la única fuente de verdad. Nunca guardes datos en el
DOM. Cambias `state` → llamas `renderTodo()` → la UI se repinta sola.

---

## 4. El patrón a seguir (CRÍTICO)

> ⚠️ **Instrucción para quien continúe (ej. ChatGPT):** al agregar contenido nuevo,
> **copia exactamente la estructura de los objetos que ya existen.** No inventes
> convenciones nuevas, no cambies nombres de campos, no reorganices el estado.
> Consistencia > creatividad.

### Agregar una política nueva
Copia un objeto de `POLITICAS` y cambia los valores. Esquema:

```js
{
  id: 'id_unico_sin_espacios',
  nombre: 'Nombre visible',
  tipo: 'permanente' | 'temporal' | 'reversible',
  costoCapital: 30,
  duracion: 10,                 // SOLO si tipo === 'temporal'
  desbloqueo: (s) => s.year >= 2040,   // OPCIONAL. Si falta, parte disponible
  efectos: {
    emisiones: -20,             // negativo = enfría. Ver calibración abajo
    gdpPorAnio: -0.3,
    descontentoPorAnio: 1.0,
  },
  desc: 'Texto corto para la carta.',
  ciencia: 'Texto educativo largo para el modal.',
}
```
No hay que tocar ninguna otra parte del código: el render, la activación, los timers
y los desbloqueos ya recorren el array automáticamente. Los **chips de efectos** de la
carta se generan solos desde `efectos` (función `resumenEfectos`), así que una política
nueva muestra sus trade-offs sin trabajo extra.

> 💡 Capa didáctica: al agregar un final nuevo, incluye siempre el campo `leccion`
> (texto educativo) para mantener la coherencia con la pantalla de cierre. El `coach`
> (función `renderCoach`) reacciona a la proyección y al descontento; si agregas una
> métrica de derrota nueva, añade también su consejo ahí.

### Agregar un evento nuevo
Copia un objeto de `EVENTOS`:

```js
{
  id: 'id_unico',
  titulo: '🌊 Título del evento',
  texto: 'Descripción de la situación.',
  condicion: (s) => s.year >= 2030,     // cuándo es elegible
  opciones: [
    { texto: 'Opción A', efecto: (s) => { s.descontento -= 10; s.emisionesEvento += 10; } },
    { texto: 'Opción B', efecto: (s) => { s.politicalCapital -= 15; } },
  ],
}
```
Dentro de `efecto`, modifica campos de `s` (el estado). Para cambiar emisiones de
forma permanente usa `s.emisionesEvento += / -=`.

### Agregar un final nuevo
Añade una entrada a `FINALES` y su condición en `chequearFinales()`.

---

## 5. Calibración del modelo de temperatura

`temperatura += emisionesActuales() * BALANCE.K_CALENTAMIENTO` cada año.
`emisionesActuales = 100 (base) + suma de 'emisiones' de políticas activas + eventos`.

Referencia (con despliegue realista por el límite de capital político):
- Sin ninguna política → **~2.93 °C** (colapso).
- Renovables + impuesto, sin captura → **~1.84 °C** (casi).
- Las tres principales desplegadas → **~1.40 °C** (victoria ajustada).
- Juego perfecto y temprano → **~1.35 °C**.

Si agregas muchas políticas con `emisiones` negativas, ganar se vuelve trivial.
Regla práctica: la **suma total** de recortes de emisiones "razonablemente alcanzables"
debería rondar **−80 a −100** para que la victoria exija buenas decisiones. Si sumas
más políticas, baja el valor individual de cada una o sube `EMISIONES_BASE`.

---

## 6. Tareas pendientes (en orden de prioridad)

Prioridad alta (completar el alcance del proyecto):
1. ✅ ~~**Políticas 5–12.**~~ Completado: 12 políticas en total (ver sección 2).
2. ✅ ~~**Eventos 3–6.**~~ Completado: 6 eventos en total (ver sección 2).
3. **Finales adicionales / matices.**
   - _Final por PIB colapsado:_ descartado sin cambios de modelo. El PIB no tiene
     regeneración (`gdpPorAnio` solo baja), así que casi cualquier estrategia activa
     llevaría el PIB a cero en 75 años. Requeriría añadir `GDP_REGEN_ANUAL` a BALANCE
     y ajustar `avanzarAnio()` antes de añadir este final.
   - _Texto de final que varíe según qué políticas usaste:_ factible sin cambios de
     modelo. En `finalizar()`, leer `state.estadoPolitica` para añadir una frase
     personalizada al `.final-texto` según las políticas activas al terminar.

Prioridad media (pulido y consigna):
4. ✅ ~~**Mapa real:**~~ Completado. Los continentes son `<path class="region" data-lat="X">` en `index.html`.
   `renderMapa()` colorea vía `setAttribute('fill', ...)`. `data-lat` va de 0 (polo) a 1 (ecuador).
   CSS `.region { transition: fill 1.2s ease }` hace el cambio de color suave.
   Para refinar la geografía, editar solo los atributos `d=` de los paths en `index.html`.
5. ✅ ~~**Trayectorias fluidas:**~~ Completado. `buildChart()` (llamada en `init()`) construye el SVG estático
   una sola vez (línea meta, etiquetas de años, las dos polilíneas vacías con `id="chart-hist"` y
   `id="chart-proy"`). `renderChart()` solo llama `setAttribute('points', ...)` cada frame, sin
   reconstruir el DOM. Esto elimina el parpadeo y permite que CSS anime los elementos estáticos.
6. **Audio** — descartado en esta sesión. Si se retoma, crear `audio.js` separado y enlazarlo.
7. **Ajuste de dificultad** tras playtesting con las 12 políticas. Revisar en particular
   si `fin_subsidios_fosiles` (−20 emisiones, +descontento 2.8/año) está bien calibrada.

Prioridad baja (extra):
7. Guardar partida en `localStorage`. ⚠️ OJO: `localStorage` **no** funciona dentro de
   un artifact de Claude, pero **sí** en GitHub Pages, que es donde se despliega. Seguro.
8. Estadísticas de fin de partida (qué políticas se usaron, línea de tiempo).

---

## 7. Cómo probar

Local: abre `index.html` en el navegador (doble clic). No necesita servidor.
Deploy: sube `index.html`, `styles.css`, `game.js` a un repo y activa GitHub Pages
(Settings → Pages → rama main / carpeta root). Listo.

---

## 8. Decisiones de diseño ya tomadas (no reabrir sin motivo)

- HTML/CSS/JS puro, **sin frameworks ni build** (para desplegar directo en Pages).
- Archivos separados (no inline).
- Estética: fondo oscuro + neón cian/magenta/verde tóxico. Colores en `:root`.
- Estado único centralizado; el DOM nunca guarda estado.
- Contenido y textos en español.
