/* =========================================================================
   MISIÓN 1.5 °C  —  Motor del juego
   -------------------------------------------------------------------------
   Simulador educativo de política climática. El jugador actúa como líder
   global e intenta evitar que la temperatura supere +1.5 °C al 2100,
   gestionando capital político, PIB global y descontento social.

   Este archivo contiene TODOS los sistemas del juego funcionando de punta
   a punta (12 políticas, 6 eventos, 4 finales). Para extenderlo, ver
   HANDOFF.md.

   ARQUITECTURA
   ============
   - state ................ objeto único con todo el estado del juego
   - BALANCE .............. constantes de balanceo (tunear aquí)
   - POLITICAS ............ catálogo de políticas (agregar más aquí)
   - EVENTOS .............. catálogo de eventos aleatorios (agregar más aquí)
   - tick() ............... avanza la simulación un frame
   - avanzarAnio() ........ aplica la lógica de 1 año de juego
   - render*() ............ funciones que pintan la UI desde el estado
   ========================================================================= */

'use strict';

/* -------------------------------------------------------------------------
   BALANCE — todas las perillas de dificultad viven acá.
   ------------------------------------------------------------------------- */
const BALANCE = {
  ANIO_INICIO: 2025,
  ANIO_FIN: 2100,
  TEMP_INICIAL: 1.2,          // °C sobre nivel preindustrial
  TEMP_OBJETIVO: 1.5,         // meta a no superar
  TEMP_LIMITE_CASI: 2.0,      // umbral del final "casi lo logras"

  // 1 minuto real = 5 años de juego  →  75 años / 5 = 15 min por partida
  ANIOS_POR_MINUTO: 5,

  EMISIONES_BASE: 100,        // índice de emisiones sin ninguna política
  K_CALENTAMIENTO: 0.00023,   // °C por (unidad de emisión · año). Calibrado
                              // para que sin acción se llegue a ~2.9 °C en 2100.

  CAPITAL_INICIAL: 60,
  CAPITAL_REGEN_ANUAL: 8,     // capital político que se recupera por año
  CAPITAL_MAX: 200,

  GDP_INICIAL: 100,           // índice de PIB global
  DESCONTENTO_INICIAL: 20,
  DESCONTENTO_MAX: 100,       // si llega a 100 → cae el gobierno

  // El descontento sube solo con el calor (impactos climáticos percibidos)
  // y baja lentamente si la situación es estable.
  DESCONTENTO_POR_CALOR: 3.0, // multiplica (temp - objetivo) cuando temp > objetivo
  DESCONTENTO_ENFRIAMIENTO: 0.4, // baja pasiva por año
};

/* -------------------------------------------------------------------------
   POLÍTICAS
   ---------
   Esquema de cada política (REPLICAR ESTE PATRÓN para agregar más):

   {
     id:            string único (sin espacios)
     nombre:        texto visible en la carta
     tipo:          'permanente' | 'temporal' | 'reversible'
     costoCapital:  capital político que cuesta activarla
     duracion:      (solo 'temporal') años que dura antes de expirar
     desbloqueo:    función (state) => bool. Si existe y devuelve false,
                    la política está BLOQUEADA. Si no existe, parte disponible.
     efectos: {                       // modificadores CONTINUOS mientras está activa
       emisiones:        delta al índice de emisiones (negativo = enfría)
       gdpPorAnio:       delta al PIB por año
       descontentoPorAnio: delta al descontento por año
     }
     desc:          texto corto para la carta
     ciencia:       texto largo para el modal científico (educativo)
   }

   Estados de una política en runtime (state.estadoPolitica[id]):
     'disponible' | 'activa' | 'bloqueada' | 'agotada'
   ------------------------------------------------------------------------- */
const POLITICAS = [
  {
    id: 'renovables',
    nombre: 'Transición a Energías Renovables',
    tipo: 'permanente',
    costoCapital: 40,
    efectos: { emisiones: -42, gdpPorAnio: -0.25, descontentoPorAnio: 0 },
    desc: 'Reemplaza generación fósil por solar y eólica. Gran recorte de emisiones, irreversible.',
    ciencia: 'La generación eléctrica con carbón y gas es la mayor fuente de CO₂ del planeta. ' +
             'Sustituirla por renovables (solar fotovoltaica y eólica) recorta emisiones de forma ' +
             'estructural. Una vez desplegada la infraestructura, la decisión es prácticamente ' +
             'irreversible: por eso esta política es PERMANENTE. En En-ROADS, electrificar y ' +
             'descarbonizar la red es una de las palancas de mayor impacto.',
  },
  {
    id: 'impuesto_carbono',
    nombre: 'Impuesto al Carbono',
    tipo: 'reversible',
    costoCapital: 25,
    efectos: { emisiones: -25, gdpPorAnio: -0.4, descontentoPorAnio: 1.6 },
    desc: 'Pone precio a las emisiones. Efectivo pero impopular. Se puede activar y desactivar.',
    ciencia: 'Un impuesto al carbono internaliza el costo ambiental de emitir: encarece los ' +
             'combustibles fósiles y desincentiva su uso. Es de las medidas más costo-efectivas ' +
             'según economistas del clima, pero genera resistencia social por el alza de precios. ' +
             'Por eso es REVERSIBLE: puedes desactivarlo para aliviar el descontento, a costa de ' +
             'perder su efecto sobre las emisiones.',
  },
  {
    id: 'subsidio_energia',
    nombre: 'Subsidio Energético de Emergencia',
    tipo: 'temporal',
    costoCapital: 15,
    duracion: 10, // años
    efectos: { emisiones: 0, gdpPorAnio: -0.5, descontentoPorAnio: -2.5 },
    desc: 'Alivia el bolsillo de la población. Baja el descontento, pero es caro y temporal.',
    ciencia: 'Un subsidio directo a la energía reduce el costo de vida y calma el malestar social ' +
             'de corto plazo, pero no reduce emisiones y presiona las cuentas fiscales. Es una ' +
             'medida TEMPORAL: expira tras unos años. Útil como válvula de escape política mientras ' +
             'implementas medidas estructurales, no como solución de fondo.',
  },
  {
    id: 'captura_carbono',
    nombre: 'Captura y Almacenamiento de Carbono',
    tipo: 'permanente',
    costoCapital: 50,
    // BLOQUEADA hasta que exista base renovable Y estemos en 2035+.
    // Demuestra la transición bloqueada → disponible.
    desbloqueo: (s) => s.year >= 2035 && s.estadoPolitica['renovables'] === 'activa',
    efectos: { emisiones: -32, gdpPorAnio: -0.6, descontentoPorAnio: 0 },
    desc: 'Retira CO₂ de la atmósfera. Puede llevar las emisiones a terreno negativo. Requiere red renovable (2035+).',
    ciencia: 'La captura y almacenamiento de carbono (CCS/CDR) retira CO₂ ya emitido. Combinada con ' +
             'recortes fuertes, puede empujar las emisiones NETAS por debajo de cero y de hecho ' +
             'enfriar. Es cara y energéticamente intensiva: solo tiene sentido con una red ya ' +
             'descarbonizada, por eso se DESBLOQUEA recién tras adoptar renovables y entrada la ' +
             'década de 2030.',
  },
  // ── Políticas 5–12 ──────────────────────────────────────────────────────────
  {
    id: 'eficiencia_energetica',
    nombre: 'Estándares de Eficiencia Energética',
    tipo: 'reversible',
    costoCapital: 22,
    efectos: { emisiones: -12, gdpPorAnio: -0.15, descontentoPorAnio: 0.6 },
    desc: 'Normas mínimas de eficiencia para industria y edificios. Recorte moderado con resistencia del sector industrial.',
    ciencia: 'Los estándares mínimos de eficiencia energética regulan cuánta energía consumen ' +
             'industrias, electrodomésticos y edificios. Es una de las herramientas más costo-efectivas ' +
             'para reducir emisiones: actúa sobre la demanda, no solo la oferta. La resistencia política ' +
             'proviene del sector industrial, que debe invertir en renovar equipos. En En-ROADS, mejorar ' +
             'la eficiencia energética global tiene un enorme potencial de reducción sin grandes costos ' +
             'sociales directos.',
  },
  {
    id: 'reforestacion',
    nombre: 'Reforestación y Restauración de Bosques',
    tipo: 'temporal',
    costoCapital: 15,
    duracion: 20,
    efectos: { emisiones: -8, gdpPorAnio: 0.1, descontentoPorAnio: -0.4 },
    desc: 'Restaura ecosistemas forestales globalmente. Popular y benéfico, pero necesita financiamiento continuo para perdurar.',
    ciencia: 'Los bosques absorben CO₂ mediante fotosíntesis y almacenan carbono en su biomasa. ' +
             'La reforestación y restauración de ecosistemas degradados (manglares, turberas, selvas) ' +
             'es una "solución basada en la naturaleza" con cobeneficios en biodiversidad y agua. ' +
             'Pero no es permanente: los bosques pueden quemarse, talarse o morir por el propio ' +
             'calentamiento. Por eso en el juego es TEMPORAL: requiere financiamiento y protección ' +
             'continua. El IPCC la incluye en todos los escenarios de 1.5 °C, pero como complemento, ' +
             'no como sustituto de los recortes de emisiones.',
  },
  {
    id: 'transporte_electrico',
    nombre: 'Electrificación del Transporte',
    tipo: 'permanente',
    costoCapital: 35,
    desbloqueo: (s) => s.year >= 2030 && s.estadoPolitica['renovables'] === 'activa',
    efectos: { emisiones: -16, gdpPorAnio: -0.2, descontentoPorAnio: -0.3 },
    desc: 'Masifica vehículos y transporte público eléctrico. Requiere red renovable activa (2030+). Reduce también la contaminación urbana.',
    ciencia: 'El transporte representa ~16% de las emisiones globales de CO₂. Electrificarlo elimina ' +
             'las emisiones directas del caño de escape, pero solo es limpio si la electricidad también ' +
             'lo es. Por eso en el juego se desbloquea cuando ya tienes renovables activas: cargar un ' +
             'auto eléctrico con carbón no soluciona nada. Según En-ROADS, la electrificación del ' +
             'transporte combinada con una red limpia es una de las palancas de mayor impacto para ' +
             'la segunda mitad del siglo.',
  },
  {
    id: 'fin_subsidios_fosiles',
    nombre: 'Eliminar Subsidios a Combustibles Fósiles',
    tipo: 'reversible',
    costoCapital: 30,
    efectos: { emisiones: -20, gdpPorAnio: 0.5, descontentoPorAnio: 2.8 },
    desc: 'Retira los apoyos estatales a petróleo, gas y carbón. Libera presupuesto y recorta emisiones, pero encarece la energía.',
    ciencia: 'Los países del G20 destinan más de 1 billón de dólares anuales a subsidiar combustibles ' +
             'fósiles, según el FMI. Eliminarlos encarece el petróleo y el gas, desincentivando su ' +
             'consumo, y libera recursos públicos para inversión verde. El problema: el alza de precios ' +
             'afecta desproporcionadamente a hogares de menores ingresos, generando fuerte rechazo ' +
             'político. Por eso es REVERSIBLE: los gobiernos suelen restaurar los subsidios bajo presión. ' +
             'Es una de las palancas de mayor impacto en En-ROADS, pero una de las más difíciles de ' +
             'sostener políticamente.',
  },
  {
    id: 'nuclear',
    nombre: 'Energía Nuclear de Nueva Generación',
    tipo: 'permanente',
    costoCapital: 55,
    desbloqueo: (s) => s.year >= 2040,
    efectos: { emisiones: -25, gdpPorAnio: -0.35, descontentoPorAnio: 0.5 },
    desc: 'Reactores avanzados que generan electricidad firme y libre de carbono. Solo factibles a partir de 2040.',
    ciencia: 'La energía nuclear de cuarta generación (reactores modulares pequeños, de sal fundida, ' +
             'rápidos) promete electricidad firme y libre de carbono, resolviendo la intermitencia del ' +
             'sol y el viento. Su limitación es el tiempo: diseñar, licenciar y construir estos reactores ' +
             'toma décadas, por eso solo está disponible a partir de 2040. En En-ROADS, la nuclear puede ' +
             'contribuir significativamente al mix limpio, pero ningún escenario de 1.5 °C depende ' +
             'exclusivamente de ella: debe combinarse con renovables, eficiencia y otras medidas.',
  },
  {
    id: 'agricultura_sostenible',
    nombre: 'Alimentación y Agricultura Sostenible',
    tipo: 'reversible',
    costoCapital: 18,
    efectos: { emisiones: -7, gdpPorAnio: -0.1, descontentoPorAnio: -0.3 },
    desc: 'Reduce metano ganadero, óxido nitroso de fertilizantes y deforestación agrícola. Popular y con cobeneficios de salud.',
    ciencia: 'La agricultura, ganadería y el cambio de uso del suelo generan ~22% de las emisiones ' +
             'globales: metano de las vacas, óxido nitroso de fertilizantes y CO₂ por deforestación ' +
             'para cultivos. Prácticas sostenibles —agroforestería, reducir desperdicios, dietas con ' +
             'menos carne— recortan estas emisiones. Es REVERSIBLE porque depende de hábitos y ' +
             'regulaciones que pueden relajarse. El IPCC la incluye como medida esencial, especialmente ' +
             'al considerar que el sistema alimentario debe alimentar a 10 mil millones de personas ' +
             'para 2050 sin destruir el clima.',
  },
  {
    id: 'adaptacion_costera',
    nombre: 'Infraestructura de Adaptación Climática',
    tipo: 'temporal',
    costoCapital: 28,
    duracion: 15,
    desbloqueo: (s) => s.year >= 2035,
    efectos: { emisiones: 0, gdpPorAnio: -0.4, descontentoPorAnio: -2.0 },
    desc: 'Diques, reubicación de comunidades en riesgo e infraestructura resiliente. No mitiga emisiones, pero reduce el malestar social.',
    ciencia: 'La adaptación al cambio climático significa prepararse para los impactos ya inevitables: ' +
             'diques y rompeolas contra mareas extremas, reubicación de comunidades costeras inundables, ' +
             'sistemas de alerta para olas de calor. Esta política NO reduce las emisiones, pero sí el ' +
             'sufrimiento humano y el descontento social. Es TEMPORAL porque la infraestructura requiere ' +
             'mantenimiento continuo. El Grupo de Trabajo II del IPCC señala que retrasar la adaptación ' +
             'multiplica sus costos, y que mitigación y adaptación son estrategias complementarias, ' +
             'no alternativas.',
  },
  {
    id: 'acuerdo_global',
    nombre: 'Acuerdo Climático Global Reforzado',
    tipo: 'permanente',
    costoCapital: 45,
    desbloqueo: (s) => s.year >= 2030,
    efectos: { emisiones: -12, gdpPorAnio: 0.2, descontentoPorAnio: -0.8 },
    desc: 'Tratado internacional con compromisos vinculantes y mercados climáticos. Reduce emisiones y mejora el clima político global.',
    ciencia: 'El Acuerdo de París (2015) establece metas voluntarias de reducción de emisiones (NDC), ' +
             'pero los compromisos actuales son insuficientes para mantenerse en 1.5 °C. Un acuerdo ' +
             'reforzado con mecanismos vinculantes, mercados internacionales de carbono y financiamiento ' +
             'climático real hacia países en desarrollo podría cerrar esa brecha. En el juego tiene un ' +
             'efecto moderado pero con trade-off favorable: reduce emisiones, baja el descontento ' +
             '(la cooperación internacional normaliza las medidas) y mejora levemente el PIB vía ' +
             'comercio de bienes verdes. Se desbloquea en 2030 porque construir ese consenso político ' +
             'toma años.',
  },
];

/* -------------------------------------------------------------------------
   EVENTOS ALEATORIOS
   ------------------
   Cada evento se dispara una vez, cuando se cumple `condicion(state)` y pasa
   una tirada de probabilidad. Presenta opciones; cada opción aplica `efecto`.

   Esquema (REPLICAR para agregar más eventos):
   {
     id, titulo, texto,
     condicion: (s) => bool     // cuándo es elegible
     opciones: [
       { texto, efecto: (s) => void }
     ]
   }
   ------------------------------------------------------------------------- */
const EVENTOS = [
  {
    id: 'crisis_energetica',
    titulo: '⚡ Crisis Energética Global',
    texto: 'Un colapso en el suministro dispara los precios de la energía. La población exige ' +
           'respuestas inmediatas y el descontento amenaza con desbordarse.',
    condicion: (s) => s.year >= 2030,
    opciones: [
      {
        texto: 'Liberar reservas fósiles (alivio rápido, más emisiones)',
        efecto: (s) => { s.descontento -= 15; s.emisionesEvento += 15; },
      },
      {
        texto: 'Acelerar renovables por decreto (caro en capital, sin emisiones)',
        efecto: (s) => { s.descontento -= 8; s.politicalCapital -= 20; },
      },
    ],
  },
  {
    id: 'avance_tecnologico',
    titulo: '🔬 Avance Tecnológico',
    texto: 'Un salto en eficiencia de baterías abarata la transición. Tienes una ventana para ' +
           'capitalizarlo.',
    condicion: (s) => s.year >= 2035,
    opciones: [
      {
        texto: 'Invertir capital político en desplegarlo (bono de emisiones)',
        efecto: (s) => { s.politicalCapital -= 10; s.emisionesEvento -= 15; },
      },
      {
        texto: 'Anunciarlo como logro de gobierno (baja descontento)',
        efecto: (s) => { s.descontento -= 12; },
      },
    ],
  },
  // ── Eventos 3–6 ─────────────────────────────────────────────────────────────
  {
    id: 'ola_calor_extrema',
    titulo: '🌡️ Ola de Calor Extrema',
    texto: 'Una ola de calor sin precedentes azota tres continentes simultáneamente. Miles de muertes, ' +
           'colapso hospitalario y protestas masivas. La opinión pública presiona por acción inmediata.',
    condicion: (s) => s.year >= 2040 && s.temperature > 1.5,
    opciones: [
      {
        texto: 'Declarar emergencia climática global (impulso político, tensión social a corto plazo)',
        efecto: (s) => { s.politicalCapital += 25; s.descontento += 10; },
      },
      {
        texto: 'Lanzar plan de compensación social (baja descontento, costo de capital político)',
        efecto: (s) => { s.descontento -= 20; s.politicalCapital -= 15; },
      },
    ],
  },
  {
    id: 'presion_fosil',
    titulo: '🛢️ Presión de la Industria Fósil',
    texto: 'Grandes corporaciones petroleras y gaseras financian campañas para revertir las políticas ' +
           'climáticas. Tu coalición de gobierno está bajo amenaza. El lobby exige concesiones.',
    condicion: (s) => s.year >= 2028,
    opciones: [
      {
        texto: 'Ceder parcialmente (más emisiones, pero evitas una crisis política)',
        efecto: (s) => { s.emisionesEvento += 12; s.descontento -= 10; },
      },
      {
        texto: 'Mantener el rumbo (pierdes capital político, pero defiendes la agenda climática)',
        efecto: (s) => { s.politicalCapital -= 20; },
      },
    ],
  },
  {
    id: 'cumbre_climatica',
    titulo: '🌐 Cumbre Climática Internacional Exitosa',
    texto: 'Una ronda de negociaciones climáticas alcanza un acuerdo histórico. El momentum internacional ' +
           'te da una oportunidad para impulsar medidas más ambiciosas en tu propio país.',
    condicion: (s) => s.year >= 2030,
    opciones: [
      {
        texto: 'Liderar el acuerdo y comprometerte a más (gran bono de capital político)',
        efecto: (s) => { s.politicalCapital += 35; s.descontento += 6; },
      },
      {
        texto: 'Adherirte con perfil bajo (bono moderado, sin costo político)',
        efecto: (s) => { s.politicalCapital += 15; },
      },
    ],
  },
  {
    id: 'sequia_hambruna',
    titulo: '🌾 Sequía y Crisis Alimentaria',
    texto: 'La alteración de los patrones de lluvia colapsa la producción agrícola en regiones enteras. ' +
           'El precio de los alimentos se dispara y el hambre amenaza con desestabilizar el orden social.',
    condicion: (s) => s.year >= 2035 && s.temperature > 1.4,
    opciones: [
      {
        texto: 'Importar alimentos de emergencia y subsidiar precios (costoso, evita la crisis)',
        efecto: (s) => { s.descontento -= 18; s.politicalCapital -= 12; },
      },
      {
        texto: 'Acelerar la transición agrícola sostenible (solución estructural a largo plazo)',
        efecto: (s) => { s.descontento -= 8; s.emisionesEvento += 6; },
      },
    ],
  },
];

/* -------------------------------------------------------------------------
   ESTADO GLOBAL
   ------------------------------------------------------------------------- */
let state;

function nuevoEstado() {
  const estadoPolitica = {};
  const timerTemporal = {}; // años restantes para políticas temporales activas
  POLITICAS.forEach((p) => { estadoPolitica[p.id] = 'disponible'; });

  return {
    year: BALANCE.ANIO_INICIO,
    temperature: BALANCE.TEMP_INICIAL,
    politicalCapital: BALANCE.CAPITAL_INICIAL,
    gdp: BALANCE.GDP_INICIAL,
    descontento: BALANCE.DESCONTENTO_INICIAL,

    emisionesEvento: 0,        // ajuste permanente al índice de emisiones por eventos
    estadoPolitica,            // id -> 'disponible'|'activa'|'bloqueada'|'agotada'
    timerTemporal,             // id -> años restantes

    eventosDisparados: {},     // id -> true (para no repetir)
    historialTemp: [{ year: BALANCE.ANIO_INICIO, temp: BALANCE.TEMP_INICIAL }],

    corriendo: false,          // ¿el loop está activo?
    terminado: false,          // ¿ya hubo final?
    _acumAnio: 0,              // acumulador fraccional de años entre frames
    _ultimoTimestamp: null,
  };
}

/* -------------------------------------------------------------------------
   MODELO DE SIMULACIÓN
   ------------------------------------------------------------------------- */

// Índice de emisiones actual = base + suma de políticas activas + ajustes de eventos.
function emisionesActuales() {
  let e = BALANCE.EMISIONES_BASE + state.emisionesEvento;
  POLITICAS.forEach((p) => {
    if (state.estadoPolitica[p.id] === 'activa') e += p.efectos.emisiones;
  });
  return e;
}

// Temperatura proyectada al 2100 si las emisiones se mantuvieran constantes.
function tempProyectada2100() {
  const emis = emisionesActuales();
  const aniosRestantes = BALANCE.ANIO_FIN - state.year;
  return state.temperature + emis * BALANCE.K_CALENTAMIENTO * aniosRestantes;
}

// Aplica la lógica de UN año de juego.
function avanzarAnio() {
  const emis = emisionesActuales();

  // 1) Temperatura
  state.temperature += emis * BALANCE.K_CALENTAMIENTO;

  // 2) Recursos por políticas activas
  POLITICAS.forEach((p) => {
    if (state.estadoPolitica[p.id] === 'activa') {
      state.gdp += p.efectos.gdpPorAnio;
      state.descontento += p.efectos.descontentoPorAnio;

      // Políticas temporales: descontar duración y expirar.
      if (p.tipo === 'temporal') {
        state.timerTemporal[p.id] -= 1;
        if (state.timerTemporal[p.id] <= 0) {
          state.estadoPolitica[p.id] = 'agotada';
        }
      }
    }
  });

  // 3) Descontento por calor + enfriamiento pasivo
  if (state.temperature > BALANCE.TEMP_OBJETIVO) {
    state.descontento += (state.temperature - BALANCE.TEMP_OBJETIVO) * BALANCE.DESCONTENTO_POR_CALOR;
  }
  state.descontento -= BALANCE.DESCONTENTO_ENFRIAMIENTO;
  state.descontento = clamp(state.descontento, 0, 999);

  // 4) Capital político se recupera
  state.politicalCapital = Math.min(
    BALANCE.CAPITAL_MAX,
    state.politicalCapital + BALANCE.CAPITAL_REGEN_ANUAL
  );

  // 5) Desbloqueo de políticas bloqueadas
  actualizarDesbloqueos();

  // 6) Registrar y avanzar el año
  state.year += 1;
  state.historialTemp.push({ year: state.year, temp: state.temperature });

  // 7) Chequear eventos y finales
  quizasDispararEvento();
  chequearFinales();
}

// Recalcula qué políticas bloqueadas ya cumplen su condición de desbloqueo.
function actualizarDesbloqueos() {
  POLITICAS.forEach((p) => {
    if (!p.desbloqueo) return;
    const st = state.estadoPolitica[p.id];
    if (st === 'activa' || st === 'agotada') return;
    state.estadoPolitica[p.id] = p.desbloqueo(state) ? 'disponible' : 'bloqueada';
  });
}

/* -------------------------------------------------------------------------
   ACCIONES DEL JUGADOR
   ------------------------------------------------------------------------- */
function activarPolitica(id) {
  const p = POLITICAS.find((x) => x.id === id);
  const st = state.estadoPolitica[id];
  if (!p || state.terminado) return;

  if (st === 'activa') {
    // Solo las reversibles se pueden apagar.
    if (p.tipo === 'reversible') {
      state.estadoPolitica[id] = 'disponible';
      renderTodo();
    }
    return;
  }

  if (st !== 'disponible') return;               // bloqueada o agotada
  if (state.politicalCapital < p.costoCapital) { // sin capital suficiente
    flashCarta(id);
    return;
  }

  state.politicalCapital -= p.costoCapital;
  state.estadoPolitica[id] = 'activa';
  if (p.tipo === 'temporal') state.timerTemporal[id] = p.duracion;

  actualizarDesbloqueos();
  renderTodo();
}

/* -------------------------------------------------------------------------
   EVENTOS
   ------------------------------------------------------------------------- */
function quizasDispararEvento() {
  if (state.terminado) return;
  // ~8% de probabilidad por año entre los eventos elegibles no disparados.
  const candidatos = EVENTOS.filter(
    (e) => !state.eventosDisparados[e.id] && e.condicion(state)
  );
  if (candidatos.length === 0) return;
  if (Math.random() > 0.08) return;

  const evento = candidatos[Math.floor(Math.random() * candidatos.length)];
  state.eventosDisparados[evento.id] = true;
  mostrarEvento(evento);
}

/* -------------------------------------------------------------------------
   FINALES
   ------------------------------------------------------------------------- */
function chequearFinales() {
  if (state.terminado) return;

  // Final temprano: cae el gobierno.
  if (state.descontento >= BALANCE.DESCONTENTO_MAX) {
    return finalizar('revuelta');
  }

  // Finales al llegar a 2100.
  if (state.year >= BALANCE.ANIO_FIN) {
    if (state.temperature <= BALANCE.TEMP_OBJETIVO) return finalizar('victoria');
    if (state.temperature <= BALANCE.TEMP_LIMITE_CASI) return finalizar('casi');
    return finalizar('colapso');
  }
}

const FINALES = {
  victoria: {
    clase: 'final-victoria',
    titulo: '🌍 MISIÓN CUMPLIDA',
    texto: 'Mantuviste el calentamiento en 1.5 °C o menos. El planeta respira. Las generaciones ' +
           'futuras heredan un mundo habitable gracias a tus decisiones.',
    leccion: 'En la vida real, mantenerse en 1.5 °C exige recortar las emisiones globales de CO₂ a ' +
             'la mitad para 2030 y llegar a cero neto hacia 2050. Requiere combinar muchas medidas ' +
             'a la vez —tal como en este juego—, no una sola solución mágica.',
  },
  casi: {
    clase: 'final-casi',
    titulo: '⚠️ CASI LO LOGRAS',
    texto: 'Superaste el objetivo de 1.5 °C pero contuviste el desastre bajo los 2 °C. Hay daños, ' +
           'pero también futuro. La historia recordará que faltó poco.',
    leccion: 'Cada décima de grado cuenta. La diferencia entre 1.5 °C y 2 °C significa millones de ' +
             'personas más expuestas a olas de calor, sequías y aumento del nivel del mar. Actuar ' +
             'antes y con más fuerza es lo que cierra esa brecha.',
  },
  colapso: {
    clase: 'final-colapso',
    titulo: '🔥 COLAPSO CLIMÁTICO',
    texto: 'El calentamiento superó los 2 °C. Puntos de no retorno se activaron en cadena. El ' +
           'mundo que dejas es uno de crisis permanente.',
    leccion: 'Superar los 2 °C puede gatillar "puntos de inflexión" (deshielo, colapso de ' +
             'ecosistemas) difíciles de revertir. La demora en actuar es el mayor riesgo: mientras ' +
             'más tarde empiezan los recortes, más drásticos deben ser.',
  },
  revuelta: {
    clase: 'final-colapso',
    titulo: '✊ CAÍDA DEL GOBIERNO',
    texto: 'El descontento social desbordó todo límite. Fuiste destituido antes de completar la ' +
           'misión. Sin liderazgo estable, la acción climática se detuvo.',
    leccion: 'La acción climática real también es un desafío político y social: las medidas deben ser ' +
             'justas y socialmente sostenibles. Sin apoyo ciudadano, incluso las mejores políticas ' +
             'ambientales fracasan. Esto se conoce como transición justa.',
  },
};

function finalizar(claveFinal) {
  state.terminado = true;
  state.corriendo = false;
  const f = FINALES[claveFinal];
  const panel = document.getElementById('final-panel');
  panel.className = 'overlay ' + f.clase;
  panel.querySelector('.final-titulo').textContent = f.titulo;
  panel.querySelector('.final-texto').textContent = f.texto;
  panel.querySelector('.final-stats').innerHTML =
    `Año: <b>${state.year}</b> · Temperatura final: <b>${state.temperature.toFixed(2)} °C</b> · ` +
    `Descontento: <b>${Math.round(state.descontento)}</b>`;
  panel.querySelector('.final-leccion').textContent = f.leccion;
  panel.classList.remove('oculto');
  renderTodo();
}

/* =========================================================================
   LOOP DE JUEGO
   ========================================================================= */
function tick(timestamp) {
  if (!state.corriendo) return;
  if (state._ultimoTimestamp == null) state._ultimoTimestamp = timestamp;
  const deltaSeg = (timestamp - state._ultimoTimestamp) / 1000;
  state._ultimoTimestamp = timestamp;

  // años a avanzar en este frame
  state._acumAnio += deltaSeg * (BALANCE.ANIOS_POR_MINUTO / 60);
  while (state._acumAnio >= 1 && !state.terminado) {
    state._acumAnio -= 1;
    avanzarAnio();
  }

  renderTodo();
  if (state.corriendo && !state.terminado) requestAnimationFrame(tick);
}

function play() {
  if (state.terminado || state.corriendo) return;
  state.corriendo = true;
  state._ultimoTimestamp = null;
  document.getElementById('btn-play').textContent = '⏸ Pausar';
  requestAnimationFrame(tick);
}

function pause() {
  state.corriendo = false;
  document.getElementById('btn-play').textContent = '▶ Reanudar';
}

function togglePlay() { state.corriendo ? pause() : play(); }

function reiniciar() {
  state = nuevoEstado();
  actualizarDesbloqueos();
  document.getElementById('final-panel').classList.add('oculto');
  document.getElementById('btn-play').textContent = '▶ Iniciar';
  renderTodo();
}

/* =========================================================================
   RENDER — funciones puras que pintan la UI desde el estado
   ========================================================================= */
function renderTodo() {
  renderHUD();
  renderCoach();
  renderPoliticas();
  renderMapa();
  renderChart();
}

// Coach: traduce el estado del juego en una recomendación legible.
// Es la capa didáctica que hace visible el vínculo causa→efecto.
function renderCoach() {
  const el = document.getElementById('coach');
  const proy = tempProyectada2100();
  let msg, clase;

  if (state.descontento >= 80) {
    msg = '⚠️ El descontento social está peligrosamente alto. Activa un subsidio o desactiva medidas impopulares antes de que caiga tu gobierno.';
    clase = 'coach-bad';
  } else if (proy <= BALANCE.TEMP_OBJETIVO) {
    msg = '✅ Tu proyección está bajo 1.5 °C. Vas por buen camino: mantén el rumbo y cuida el descontento.';
    clase = 'coach-ok';
  } else if (proy <= BALANCE.TEMP_LIMITE_CASI) {
    msg = '🟡 Vas encaminado, pero a este ritmo superarás 1.5 °C. Necesitas más recortes de emisiones.';
    clase = 'coach-warn';
  } else {
    msg = '🔥 A este ritmo el planeta superará los 2 °C. Activa más políticas de mitigación cuanto antes.';
    clase = 'coach-bad';
  }
  el.textContent = msg;
  el.className = 'coach ' + clase;
}

function renderHUD() {
  setBar('capital', state.politicalCapital, BALANCE.CAPITAL_MAX);
  setBar('descontento', state.descontento, BALANCE.DESCONTENTO_MAX);
  document.getElementById('hud-anio').textContent = state.year;
  document.getElementById('hud-temp').textContent = state.temperature.toFixed(2) + ' °C';
  document.getElementById('hud-proy').textContent = tempProyectada2100().toFixed(2) + ' °C';
  document.getElementById('hud-gdp').textContent = state.gdp.toFixed(1);

  const proy = tempProyectada2100();
  const proyEl = document.getElementById('hud-proy');
  proyEl.className = 'valor ' +
    (proy <= BALANCE.TEMP_OBJETIVO ? 'ok' : proy <= BALANCE.TEMP_LIMITE_CASI ? 'warn' : 'bad');
}

function setBar(nombre, valor, max) {
  const pct = clamp((valor / max) * 100, 0, 100);
  document.getElementById('bar-' + nombre).style.width = pct + '%';
  document.getElementById('val-' + nombre).textContent = Math.round(valor);
}

function renderPoliticas() {
  const cont = document.getElementById('politicas');
  cont.innerHTML = '';
  POLITICAS.forEach((p) => {
    const st = state.estadoPolitica[p.id];
    const puede = st === 'disponible' && state.politicalCapital >= p.costoCapital;

    const carta = document.createElement('div');
    carta.className = 'carta carta-' + st + (puede ? '' : st === 'disponible' ? ' sin-capital' : '');
    carta.id = 'carta-' + p.id;

    const badge = { permanente: 'PERMANENTE', temporal: 'TEMPORAL', reversible: 'REVERSIBLE' }[p.tipo];
    let extra = '';
    if (st === 'activa' && p.tipo === 'temporal') extra = ` · ${state.timerTemporal[p.id]} años restantes`;
    if (st === 'activa' && p.tipo === 'reversible') extra = ' · click para desactivar';
    if (st === 'bloqueada') extra = ' · 🔒 bloqueada';
    if (st === 'agotada') extra = ' · agotada';

    carta.innerHTML =
      `<div class="carta-top">
         <span class="carta-tipo tipo-${p.tipo}">${badge}</span>
         <span class="carta-costo">⚡ ${p.costoCapital}</span>
       </div>
       <h3 class="carta-nombre">${p.nombre}</h3>
       <p class="carta-desc">${p.desc}</p>
       <div class="carta-efectos">${resumenEfectos(p)}</div>
       <div class="carta-estado">${etiquetaEstado(st)}${extra}</div>
       <button class="carta-info" data-info="${p.id}">ⓘ ciencia</button>`;

    carta.addEventListener('click', (ev) => {
      if (ev.target.dataset.info) { mostrarCiencia(p); return; }
      activarPolitica(p.id);
    });
    cont.appendChild(carta);
  });
}

function etiquetaEstado(st) {
  return { disponible: 'Disponible', activa: '● ACTIVA', bloqueada: 'Bloqueada', agotada: 'Agotada' }[st];
}

// Traduce los efectos numéricos de una política en "chips" legibles.
// Verde = efecto beneficioso; magenta = costo/efecto adverso.
function resumenEfectos(p) {
  const e = p.efectos;
  const chips = [];
  if (e.emisiones < 0) chips.push(`<span class="chip chip-bien">🌍 emisiones ${e.emisiones}</span>`);
  if (e.emisiones > 0) chips.push(`<span class="chip chip-mal">🌍 emisiones +${e.emisiones}</span>`);
  if (e.descontentoPorAnio > 0) chips.push(`<span class="chip chip-mal">😠 descontento +${e.descontentoPorAnio}/año</span>`);
  if (e.descontentoPorAnio < 0) chips.push(`<span class="chip chip-bien">😌 descontento ${e.descontentoPorAnio}/año</span>`);
  if (e.gdpPorAnio < 0) chips.push(`<span class="chip chip-mal">📉 PIB ${e.gdpPorAnio}/año</span>`);
  return chips.join('');
}

// -------- MAPA DE REGIONES --------
// Los continentes están definidos como <path class="region" data-lat="…"> en index.html.
// data-lat: 0 = polo, 1 = ecuador. renderMapa() colorea cada región según temperatura.

function renderMapa() {
  document.querySelectorAll('#mapa .region').forEach((d) => {
    const lat = parseFloat(d.dataset.lat);
    const tempLocal = state.temperature + lat * 0.5; // trópicos más calientes que polos
    d.setAttribute('fill', colorCalor(tempLocal));
  });
  document.getElementById('mapa-label').textContent =
    `Estrés térmico global — ${state.temperature.toFixed(2)} °C`;
}

// Interpola color de frío (cian) → verde tóxico → magenta/rojo (caliente).
function colorCalor(temp) {
  const t = clamp((temp - 1.0) / (3.0 - 1.0), 0, 1); // 0 en 1.0°C, 1 en 3.0°C
  let c;
  if (t < 0.5) {
    c = lerpColor([0, 230, 255], [57, 255, 20], t / 0.5);      // cian → verde tóxico
  } else {
    c = lerpColor([57, 255, 20], [255, 40, 90], (t - 0.5) / 0.5); // verde → magenta/rojo
  }
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

// Gráfico SVG: construye los elementos estáticos una sola vez (llamada desde init).
function buildChart() {
  const svg = document.getElementById('chart');
  const W = 600, H = 260, padL = 40, padB = 24, padT = 12, padR = 12;
  // y(1.5°C) = padT + (1 - 0.5/2) * (H-padT-padB) = 12 + 0.75*224 = 180
  const yMeta = (padT + (1 - (BALANCE.TEMP_OBJETIVO - 1.0) / 2.0) * (H - padT - padB)).toFixed(1);

  svg.innerHTML =
    `<line x1="${padL}" y1="${yMeta}" x2="${W - padR}" y2="${yMeta}" class="linea-meta"/>
     <text x="${W - padR - 2}" y="${(parseFloat(yMeta) - 4).toFixed(1)}" class="txt-meta" text-anchor="end">meta 1.5 °C</text>
     <polyline id="chart-proy" points="" class="linea-proy"/>
     <polyline id="chart-hist" points="" class="linea-hist"/>
     <text x="${padL}" y="${H - 6}" class="txt-eje">${BALANCE.ANIO_INICIO}</text>
     <text x="${W - padR}" y="${H - 6}" class="txt-eje" text-anchor="end">${BALANCE.ANIO_FIN}</text>`;
}

// Actualiza solo los puntos de las dos polilíneas (sin tocar el DOM estático).
function renderChart() {
  const W = 600, H = 260, padL = 40, padB = 24, padT = 12, padR = 12;
  const cx = (yr) => padL + ((yr - BALANCE.ANIO_INICIO) / (BALANCE.ANIO_FIN - BALANCE.ANIO_INICIO)) * (W - padL - padR);
  const cy = (t)  => padT + (1 - (t - 1.0) / (3.0 - 1.0)) * (H - padT - padB);

  const histPts = state.historialTemp.map((d) => `${cx(d.year).toFixed(1)},${cy(d.temp).toFixed(1)}`).join(' ');
  const proyFin = tempProyectada2100();
  const proyPts = `${cx(state.year).toFixed(1)},${cy(state.temperature).toFixed(1)} ${cx(BALANCE.ANIO_FIN).toFixed(1)},${cy(proyFin).toFixed(1)}`;

  document.getElementById('chart-hist').setAttribute('points', histPts);
  document.getElementById('chart-proy').setAttribute('points', proyPts);
}

/* -------------------------------------------------------------------------
   MODALES: ciencia (por política) y eventos
   ------------------------------------------------------------------------- */
function mostrarCiencia(p) {
  const m = document.getElementById('modal-ciencia');
  m.querySelector('.modal-titulo').textContent = p.nombre;
  m.querySelector('.modal-cuerpo').textContent = p.ciencia;
  m.classList.remove('oculto');
}

function mostrarEvento(evento) {
  const estabaCorriendo = state.corriendo;
  pause(); // los eventos pausan el juego para forzar una decisión
  const m = document.getElementById('modal-evento');
  m.querySelector('.modal-titulo').textContent = evento.titulo;
  m.querySelector('.modal-cuerpo').textContent = evento.texto;
  const cont = m.querySelector('.evento-opciones');
  cont.innerHTML = '';
  evento.opciones.forEach((op) => {
    const btn = document.createElement('button');
    btn.className = 'btn-opcion';
    btn.textContent = op.texto;
    btn.addEventListener('click', () => {
      op.efecto(state);
      state.descontento = clamp(state.descontento, 0, 999);
      m.classList.add('oculto');
      renderTodo();
      chequearFinales();
      if (estabaCorriendo && !state.terminado) play();
    });
    cont.appendChild(btn);
  });
  m.classList.remove('oculto');
}

/* -------------------------------------------------------------------------
   UTILIDADES
   ------------------------------------------------------------------------- */
function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }
function lerp(a, b, t) { return a + (b - a) * t; }
function lerpColor(c1, c2, t) {
  return [Math.round(lerp(c1[0], c2[0], t)), Math.round(lerp(c1[1], c2[1], t)), Math.round(lerp(c1[2], c2[2], t))];
}
function flashCarta(id) {
  const el = document.getElementById('carta-' + id);
  if (!el) return;
  el.classList.add('flash');
  setTimeout(() => el.classList.remove('flash'), 400);
}

/* -------------------------------------------------------------------------
   INICIALIZACIÓN
   ------------------------------------------------------------------------- */
function init() {
  state = nuevoEstado();
  actualizarDesbloqueos();
  buildChart();

  document.getElementById('btn-play').addEventListener('click', togglePlay);
  document.getElementById('btn-reset').addEventListener('click', reiniciar);
  document.getElementById('btn-comenzar').addEventListener('click', () => {
    document.getElementById('intro-panel').classList.add('oculto');
  });
  document.querySelectorAll('[data-cerrar]').forEach((b) => {
    b.addEventListener('click', () => {
      document.getElementById(b.dataset.cerrar).classList.add('oculto');
    });
  });

  renderTodo();
}

document.addEventListener('DOMContentLoaded', init);
