/**
 * 07_Agenda.gs — Cosas con fecha que no son gastos: turnos, tareas, el service.
 *
 *   "turno dentista jueves 15 a las 10:30"
 *   "podar el pasto el sábado"
 *   "recordame pagar la patente el 20"
 *
 * Cada una se guarda en la hoja Agenda, se crea en Google Calendar (calendario
 * propio, para poder limpiarlo de una sin tocar el tuyo) y el bot avisa por
 * Telegram. Los dos avisos son distintos a propósito:
 *   - Telegram:  1 hora antes. Sin hora, a las 9:00 del día.
 *   - Calendar:  30 min antes. Sin hora, el evento queda a las 9:00 y avisa ahí.
 *
 * El parser es JavaScript puro (sin APIs de Google) para poder probarlo aparte.
 */

var NOMBRE_CALENDARIO_ = 'Agenda del bot';
var AGENDA_AVISO_TELEGRAM_MIN = 60;
var AGENDA_AVISO_CALENDAR_MIN = 30;
var AGENDA_HORA_SIN_HORA = '09:00';
var AGENDA_DURACION_MIN = 60;

var ENCABEZADOS_AGENDA = ['ID', 'Fecha', 'Hora', 'Titulo', 'Estado', 'EventoId', 'Avisado', 'CreadoEn'];
var COLA = { ID: 1, FECHA: 2, HORA: 3, TITULO: 4, ESTADO: 5, EVENTO: 6, AVISADO: 7, CREADO: 8 };

var DIAS_LARGOS_ = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

function escHtml_(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// ------------------------------------------------------------ fechas puras

function pad2_(n) { return (n < 10 ? '0' : '') + n; }

function ymdDe_(y, m, d) { return y + '-' + pad2_(m) + '-' + pad2_(d); }

/** 'yyyy-MM-dd' si la fecha existe de verdad (31/04 no), si no null. */
function ymdValido_(y, m, d) {
  var f = new Date(Date.UTC(y, m - 1, d));
  if (f.getUTCFullYear() !== y || f.getUTCMonth() !== m - 1 || f.getUTCDate() !== d) return null;
  return ymdDe_(y, m, d);
}

function sumarDias_(ymd, n) {
  var p = ymd.split('-');
  var f = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] + n));
  return ymdDe_(f.getUTCFullYear(), f.getUTCMonth() + 1, f.getUTCDate());
}

function diaSemanaDe_(ymd) {
  var p = ymd.split('-');
  return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])).getUTCDay();
}

/** Hoy según la zona del proyecto: { ymd, y, m, d, min (minutos desde las 0:00) }. */
function partesAhora_(hoy) {
  var s = Utilities.formatDate(hoy, ZONA, 'yyyy-MM-dd HH:mm');
  var p = s.split(/[- :]/);
  return { ymd: p[0] + '-' + p[1] + '-' + p[2], y: +p[0], m: +p[1], d: +p[2], min: +p[3] * 60 + +p[4] };
}

/**
 * El día N del mes, el que venga primero desde hoy (hoy incluido).
 * Si además dijiste el día de la semana ("jueves 15"), tiene que coincidir: se
 * busca el próximo mes en que el 15 cae jueves. Sin eso, "jueves 15" daba el 15
 * del mes aunque ese día no fuera jueves.
 */
function proximoDiaDelMes_(dia, ahora, diaSemana) {
  var meses = (diaSemana === undefined || diaSemana === null) ? 14 : 60;
  for (var i = 0; i < meses; i++) {
    var yy = ahora.y + Math.floor((ahora.m - 1 + i) / 12);
    var mm = ((ahora.m - 1 + i) % 12) + 1;
    var s = ymdValido_(yy, mm, dia);
    if (s && s >= ahora.ymd && (diaSemana === undefined || diaSemana === null || diaSemanaDe_(s) === diaSemana)) return s;
  }
  return null;
}

/** Día y mes sin año: la próxima vez que cae. Con año explícito, tiene que ser futura. */
function proximaFecha_(dia, mes, anio, ahora) {
  if (anio) {
    if (anio < 100) anio += 2000;
    var e = ymdValido_(anio, mes, dia);
    return (e && e >= ahora.ymd) ? e : null;
  }
  var s = ymdValido_(ahora.y, mes, dia);
  if (s && s >= ahora.ymd) return s;
  return ymdValido_(ahora.y + 1, mes, dia);
}

/** El próximo día de la semana, siempre hacia adelante: "el jueves" dicho un jueves es el que viene. */
function proximoDiaSemana_(indice, ahora) {
  var delta = (indice - diaSemanaDe_(ahora.ymd) + 7) % 7;
  if (delta === 0) delta = 7;
  return sumarDias_(ahora.ymd, delta);
}

// ----------------------------------------------------------------- parser

/* Trabajamos sobre una copia sin acentos y en minúsculas para buscar, y sobre
   el texto original para armar el título. Cada letra se cambia por otra, así
   que los índices de las dos coinciden.
   La ñ hay que pasarla a mano: sinAcentos_ no la toca, y "mañana" nunca
   coincidía con el patrón. */
function planoAgenda_(t) { return sinAcentos_(t).toLowerCase().replace(/ñ/g, 'n'); }
function nuevoTexto_(t) { return { t: t, p: planoAgenda_(t) }; }

function sacarDe_(c, m) {
  c.t = c.t.substring(0, m.index) + ' ' + c.t.substring(m.index + m[0].length);
  c.p = planoAgenda_(c.t);
}

/** { hh, mm } o null. Saca la hora del texto si la encuentra. */
function extraerHoraAgenda_(c) {
  var m, hh, mm = 0, periodo = '';

  if ((m = c.p.match(/\b(?:a\s+las?\s+)?(\d{1,2})(?:[:h](\d{2}))?\s*([ap])\.?m\b\.?/))) {
    // 10am · 10:30 pm · a las 8 p.m.  Va primero: si no, "10:30" se lleva la hora y deja el "pm" suelto.
    hh = +m[1]; mm = m[2] ? +m[2] : 0;
    periodo = m[3] === 'p' ? 'tarde' : 'manana';
  } else if ((m = c.p.match(/\b(?:a\s+las?\s+|las?\s+)?(\d{1,2})[:h](\d{2})(?:\s*(?:hs|hrs|horas|h)\b)?/))) {
    // 10:30 · 10h30 · a las 10:30 hs
    hh = +m[1]; mm = +m[2];
  } else if ((m = c.p.match(/\ba\s+las?\s+(\d{1,2})(?:\s*(?:hs|hrs|horas|h)\b)?(?:\s+y\s+(media|cuarto)\b)?(?:\s+de\s+la\s+(manana|tarde|noche|madrugada)\b)?/))) {
    // a las 10 · a las 10 y media · a las 3 de la tarde
    hh = +m[1];
    if (m[2]) mm = m[2] === 'media' ? 30 : 15;
    periodo = m[3] || '';
  } else if ((m = c.p.match(/\b(\d{1,2})(?:[:h](\d{2}))?\s+de\s+la\s+(manana|tarde|noche|madrugada)\b/))) {
    // 10 de la mañana · 3 de la tarde (sin el "a las")
    hh = +m[1]; mm = m[2] ? +m[2] : 0; periodo = m[3];
  } else if ((m = c.p.match(/\b(\d{1,2})\s*(?:hs|hrs|horas|h)\b/))) {
    // 10hs · 15 hs
    hh = +m[1];
  } else {
    return null;
  }
  if (hh > 23 || mm > 59) return null;

  if (periodo === 'tarde' || periodo === 'noche') { if (hh < 12) hh += 12; }
  else if (periodo === 'manana') { if (hh === 12) hh = 0; }
  // Sin aclarar, "a las 5" es de la tarde: nadie se agenda algo a las 5 de la madrugada.
  else if (!periodo && hh >= 1 && hh <= 6) hh += 12;

  sacarDe_(c, m);
  return { hh: hh, mm: mm };
}

/**
 * Fecha hacia ADELANTE. El parser de gastos mira al pasado ("el 20" es el del
 * mes que pasó); acá es al revés, por eso es otra función.
 * Devuelve 'yyyy-MM-dd', null si no hay pista, o 'PASADO' si es algo que ya fue.
 */
function extraerFechaAgenda_(c, ahora) {
  var m, re, dia, i;

  if ((m = c.p.match(/\bpasado\s+manana\b/))) { sacarDe_(c, m); return sumarDias_(ahora.ymd, 2); }
  if ((m = c.p.match(/\bmanana\b/)))          { sacarDe_(c, m); return sumarDias_(ahora.ymd, 1); }
  if ((m = c.p.match(/\b(?:hoy|esta\s+(?:tarde|noche|manana))\b/))) { sacarDe_(c, m); return ahora.ymd; }
  if ((m = c.p.match(/\ben\s+(\d{1,3})\s+dias?\b/)))   { sacarDe_(c, m); return sumarDias_(ahora.ymd, +m[1]); }
  if ((m = c.p.match(/\ben\s+(\d{1,2})\s+semanas?\b/))) { sacarDe_(c, m); return sumarDias_(ahora.ymd, 7 * +m[1]); }
  if ((m = c.p.match(/\b(?:en\s+una\s+semana|la\s+semana\s+(?:que\s+viene|proxima))\b/))) {
    sacarDe_(c, m); return sumarDias_(ahora.ymd, 7);
  }

  // "15 de diciembre", "el 3 ene", "jueves 15 de diciembre de 2027"
  re = /\b(?:(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo)\s+)?(?:el\s+)?(\d{1,2})\s+(?:de\s+)?([a-z]{3,10})\b(?:\s+(?:de\s+)?((?:19|20)\d{2}))?/g;
  while ((m = re.exec(c.p)) !== null) {
    if (!MESES_NOMBRE_.hasOwnProperty(m[2])) continue;
    var f1 = proximaFecha_(+m[1], MESES_NOMBRE_[m[2]] + 1, m[3] ? +m[3] : 0, ahora);
    if (!f1) return 'PASADO';
    sacarDe_(c, m);
    return f1;
  }

  // 15/12 · 15-12 · 15/12/2027
  m = c.p.match(/\b(?:el\s+)?(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?\b/);
  if (m) {
    var f2 = proximaFecha_(+m[1], +m[2], m[3] ? +m[3] : 0, ahora);
    if (!f2) return 'PASADO';
    sacarDe_(c, m);
    return f2;
  }

  // "jueves 15" · "el 20" · "día 5": el día del mes que venga primero
  m = c.p.match(/\b(lunes|martes|miercoles|jueves|viernes|sabado|domingo)\s+(?:el\s+|dia\s+)?(\d{1,2})\b/);
  if (m) {
    dia = +m[2];
    var f3 = (dia >= 1 && dia <= 31) ? proximoDiaDelMes_(dia, ahora, DIAS_SEMANA_.indexOf(m[1])) : null;
    if (f3) { sacarDe_(c, m); return f3; }
  }
  m = c.p.match(/\b(?:el|dia)\s+(\d{1,2})\b/);
  if (m) {
    dia = +m[1];
    var f4 = (dia >= 1 && dia <= 31) ? proximoDiaDelMes_(dia, ahora) : null;
    if (f4) { sacarDe_(c, m); return f4; }
  }

  // "el jueves", "el próximo sábado"
  for (i = 0; i < DIAS_SEMANA_.length; i++) {
    re = new RegExp('\\b(?:(?:el|este)\\s+)?(?:proximo\\s+)?' + DIAS_SEMANA_[i] + '(?:\\s+que\\s+viene)?\\b');
    m = c.p.match(re);
    if (m) { sacarDe_(c, m); return proximoDiaSemana_(i, ahora); }
  }
  return null;
}

function limpiarTituloAgenda_(t) {
  var s = String(t).replace(/[,;:.]+/g, ' ').replace(/\s+/g, ' ').trim();
  var previo = null;
  for (var i = 0; i < 8 && s !== previo; i++) {
    previo = s;
    s = s.replace(/^(?:de|del|que|para|el|la|los|las|tengo|hay|a|un|una)\s+/i, '');
    s = s.replace(/\s+(?:de|del|en|para|el|la|los|las|a|al|que|y|este|esta|proximo|próximo|por)$/i, '');
  }
  s = s.trim();
  if (!s) return 'Recordatorio';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Devuelve { ok, titulo, fecha:'yyyy-MM-dd', hora:'HH:mm' | '', tieneHora, verbo }.
 * ok es false si no hay ninguna pista de cuándo, o si es algo que ya pasó.
 */
function parsearAgenda_(texto, hoy) {
  var crudo = String(texto || '').trim();
  if (!crudo) return { ok: false };
  var c = nuevoTexto_(crudo);
  var ahora = partesAhora_(hoy || new Date());

  if (/\b(ayer|anteayer|antes de ayer)\b/.test(c.p)) return { ok: false, pasado: true };

  var verbo = false;
  var mv = c.p.match(/^\s*(agendame|agendarme|agendar|agenda|recordame|recordarme|recorda|avisame|anotame|anota|programame)\b[\s:,]*/);
  if (mv) { verbo = true; sacarDe_(c, mv); }

  var hora = extraerHoraAgenda_(c);
  var fecha = extraerFechaAgenda_(c, ahora);
  if (fecha === 'PASADO') return { ok: false, pasado: true };
  if (!fecha && !hora) return { ok: false };

  if (!fecha) {
    // Solo la hora: si todavía no pasó es hoy; si ya pasó, mañana.
    fecha = (hora.hh * 60 + hora.mm > ahora.min) ? ahora.ymd : sumarDias_(ahora.ymd, 1);
  }

  return {
    ok: true,
    titulo: limpiarTituloAgenda_(c.t),
    fecha: fecha,
    hora: hora ? pad2_(hora.hh) + ':' + pad2_(hora.mm) : '',
    tieneHora: !!hora,
    verbo: verbo
  };
}

/**
 * ¿Esto es agenda o es un gasto? Devuelve el resultado del parser, o null.
 *
 * Un gasto con fecha ("12/08 cuota 1.271.333", "hoy 2500 nafta") tiene
 * números en el resto del texto; una agenda no. Por eso, sin verbo ni hora,
 * pedimos título sin números y de al menos dos palabras: "nafta hoy" sigue
 * siendo un gasto al que le falta el monto, no una tarea.
 */
function detectarAgenda_(texto, hoy) {
  var a = parsearAgenda_(texto, hoy);
  if (!a.ok) return null;
  if (a.verbo) return a;

  var plano = planoAgenda_(String(texto));
  if (/\$|\bu\$s\b|\busd\b|\bpesos?\b/.test(plano) || /\d\s*(k|mil|lucas?|palos?)\b/.test(plano)) return null;
  if (a.tieneHora) return a;

  if (/\d/.test(a.titulo)) return null;
  // Una sola palabra alcanza si la fecha es futura ("dentista el viernes"). Con
  // "hoy" no: "nafta hoy" es un gasto al que le falta el monto.
  var esHoy = a.fecha === partesAhora_(hoy || new Date()).ymd;
  return (a.titulo.split(/\s+/).length >= 2 || !esHoy) ? a : null;
}

/**
 * "recordame pagar la patente" (con el verbo pero sin ninguna pista de cuándo).
 * No lo podemos agendar, pero tampoco conviene contestar "no encontré el monto".
 */
var VERBOS_AGENDA_RE_ = /^\s*(agendame|agendarme|agendar|agenda|recordame|recordarme|recorda|avisame|anotame|anota|programame)\b/;
function pideAgendaSinFecha_(texto, hoy) {
  var t = planoAgenda_(String(texto || ''));
  if (!VERBOS_AGENDA_RE_.test(t)) return false;
  var a = parsearAgenda_(texto, hoy);
  return !a.ok && !a.pasado;
}

/**
 * Se llama cuando el texto no se pudo cargar como gasto. Si encontramos una fecha
 * pero no pudimos cerrar la agenda (por ejemplo un número suelto en el detalle),
 * le contamos qué entendimos y cómo escribirlo, en vez del "no encontré el monto".
 * Devuelve '' si no parece agenda.
 */
function ayudaAgendaNoEntendida_(texto, hoy) {
  var a = parsearAgenda_(texto, hoy);
  if (!a.ok) return '';
  var ahora = partesAhora_(hoy || new Date());
  return '📅 Parece una agenda, pero no la pude cerrar.\n' +
    'Entendí: <b>' + escHtml_(a.titulo) + '</b> · 🗓 ' + etiquetaDiaAgenda_(a.fecha, ahora) +
    (a.hora ? ' · 🕙 ' + a.hora : '') + '\n\n' +
    'Probá poniendo la hora así y sin números sueltos en el detalle:\n' +
    '<code>turno dentista mañana a las 10:30</code>';
}

// ------------------------------------------------------------------ hoja

function crearHojaAgenda_(ss) {
  var h = ss.getSheetByName(HOJA_AGENDA);
  if (!h) h = ss.insertSheet(HOJA_AGENDA);
  encabezar_(h, ENCABEZADOS_AGENDA);
  // Fecha y hora como TEXTO: si no, Sheets convierte "10:30" y "2026-12-15" en
  // fechas, y al leerlas vuelve una fecha de 1899 con un corrimiento raro.
  h.getRange('B:C').setNumberFormat('@');
  [100, 100, 70, 320, 90, 200, 80, 140].forEach(function (w, i) { h.setColumnWidth(i + 1, w); });
  return h;
}

function hojaAgenda_() {
  var h = ss_().getSheetByName(HOJA_AGENDA);
  return h || crearHojaAgenda_(ss_());
}

function textoFechaAgenda_(v) {
  return (v instanceof Date) ? Utilities.formatDate(v, ZONA, 'yyyy-MM-dd') : String(v || '').trim();
}
function textoHoraAgenda_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, ZONA, 'HH:mm');
  if (typeof v === 'number' && v >= 0 && v < 1) {         // hora tipeada a mano sin formato texto
    var min = Math.round(v * 1440);
    return pad2_(Math.floor(min / 60)) + ':' + pad2_(min % 60);
  }
  var s = String(v || '').trim();
  return /^\d{1,2}:\d{2}$/.test(s) ? pad2_(+s.split(':')[0]) + ':' + s.split(':')[1] : '';
}

function leerAgenda_() {
  var h = ss_().getSheetByName(HOJA_AGENDA);
  if (!h || h.getLastRow() < 2) return [];
  var filas = h.getRange(2, 1, h.getLastRow() - 1, ENCABEZADOS_AGENDA.length).getValues();
  var out = [];
  filas.forEach(function (f, i) {
    if (!f[COLA.ID - 1]) return;
    out.push({
      fila: i + 2, id: String(f[COLA.ID - 1]),
      fecha: textoFechaAgenda_(f[COLA.FECHA - 1]), hora: textoHoraAgenda_(f[COLA.HORA - 1]),
      titulo: String(f[COLA.TITULO - 1] || ''), estado: String(f[COLA.ESTADO - 1] || 'activo'),
      evento: String(f[COLA.EVENTO - 1] || ''), avisado: String(f[COLA.AVISADO - 1] || '')
    });
  });
  return out;
}

function agendaPorId_(id) {
  var todas = leerAgenda_();
  for (var i = 0; i < todas.length; i++) if (todas[i].id === id) return todas[i];
  return null;
}

/** Argentina no tiene horario de verano: el offset es fijo, sin depender de la zona del script. */
function inicioMsDeAgenda_(it) {
  return Date.parse(it.fecha + 'T' + (it.hora || AGENDA_HORA_SIN_HORA) + ':00-03:00');
}

function agregarAgenda_(a) {
  var id = Utilities.getUuid().replace(/-/g, '').substring(0, 12);
  var h = hojaAgenda_();
  h.appendRow([id, a.fecha, a.hora || '', a.titulo, 'activo', '', '', new Date()]);
  return { id: id, fila: h.getLastRow(), fecha: a.fecha, hora: a.hora || '', titulo: a.titulo };
}

function cancelarAgenda_(id) {
  var it = agendaPorId_(id);
  if (!it) return null;
  hojaAgenda_().getRange(it.fila, COLA.ESTADO).setValue('cancelado');
  if (it.evento) {
    try {
      var ev = calendarioAgenda_().getEventById(it.evento);
      if (ev) ev.deleteEvent();
    } catch (e) { Logger.log('No pude borrar el evento: ' + e); }
  }
  return it;
}

// -------------------------------------------------------------- calendar

function calendarioAgenda_() {
  var cal = null;
  var id = getProp_('AGENDA_CAL_ID');
  if (id) cal = CalendarApp.getCalendarById(id);
  if (!cal) {
    var l = CalendarApp.getCalendarsByName(NOMBRE_CALENDARIO_);
    cal = l.length ? l[0] : CalendarApp.createCalendar(NOMBRE_CALENDARIO_, { timeZone: ZONA });
    setProp_('AGENDA_CAL_ID', cal.getId());
  }
  return cal;
}

/** Crea el evento y devuelve su id. Con hora, avisa 30 min antes; sin hora, el evento queda a las 9:00 y avisa ahí. */
function crearEventoAgenda_(it) {
  var conHora = !!it.hora;
  var ini = new Date(inicioMsDeAgenda_(it));
  var fin = new Date(ini.getTime() + (conHora ? AGENDA_DURACION_MIN : 15) * 60000);
  var ev = calendarioAgenda_().createEvent(it.titulo, ini, fin, {
    description: conHora ? '' : 'Sin hora indicada: la puse a las 9:00 para que te avise.'
  });
  ev.removeAllReminders();
  ev.addPopupReminder(conHora ? AGENDA_AVISO_CALENDAR_MIN : 0);
  return ev.getId();
}

// ------------------------------------------------------------- mensajes

function etiquetaDiaAgenda_(ymd, ahora) {
  var p = ymd.split('-');
  var dow = DIAS_LARGOS_[diaSemanaDe_(ymd)];
  return dow + ' ' + (+p[2]) + '/' + (+p[1]) + (+p[0] !== ahora.y ? '/' + p[0] : '');
}

function lineaCuandoAgenda_(it, ahora) {
  return '🗓 ' + etiquetaDiaAgenda_(it.fecha, ahora) + (it.hora ? ' · 🕙 ' + it.hora : ' · sin hora');
}

function textoAgendado_(it, ahora) {
  var avisoTg = it.hora
    ? '🔔 Te aviso por acá 1 hora antes.'
    : '🔔 Te aviso por acá a las 9:00 de ese día.';
  return '📅 <b>Agendado</b>\n<b>' + escHtml_(it.titulo) + '</b>\n' + lineaCuandoAgenda_(it, ahora) + '\n\n' + avisoTg;
}

function tecladoAgendado_(id) {
  return [[{ text: '🗑 Cancelar', callback_data: 'agx:' + id }]];
}

/** Lo próximo, en orden. Hoy cuenta aunque la hora ya haya pasado. */
function proximasAgenda_(ahora, limite) {
  return leerAgenda_().filter(function (x) {
    return x.estado === 'activo' && x.fecha >= ahora.ymd;
  }).sort(function (a, b) { return inicioMsDeAgenda_(a) - inicioMsDeAgenda_(b); })
    .slice(0, limite || 10);
}

function textoListaAgenda_(lista, ahora) {
  if (!lista.length) return '📅 No tenés nada agendado.\n\n<i>Mandame algo como "turno dentista jueves 15 a las 10:30".</i>';
  return '📅 <b>Lo que viene</b>\n\n' + lista.map(function (x, i) {
    return (i + 1) + '. ' + etiquetaDiaAgenda_(x.fecha, ahora) + (x.hora ? ' · ' + x.hora : '') +
      '\n      <b>' + escHtml_(x.titulo) + '</b>';
  }).join('\n');
}

function tecladoListaAgenda_(lista) {
  var teclado = [], fila = [];
  lista.forEach(function (x, i) {
    fila.push({ text: '🗑 ' + (i + 1), callback_data: 'agl:' + x.id });
    if (fila.length === 5) { teclado.push(fila); fila = []; }
  });
  if (fila.length) teclado.push(fila);
  return teclado;
}

// -------------------------------------------------------------- Telegram

/** Un mensaje que ya sabemos que es agenda. Guarda, confirma y recién después toca Calendar. */
function manejarAgenda_(chatId, a, hoy) {
  var ahora = partesAhora_(hoy || new Date());
  var it = agregarAgenda_(a);
  tgEnviar_(chatId, textoAgendado_(it, ahora), tecladoAgendado_(it.id));

  // Calendar va después de contestar: tarda, y si Telegram no recibe respuesta reintenta.
  // Si falla (por ejemplo, falta autorizar), la agenda y los avisos de acá siguen andando.
  try {
    var eventoId = crearEventoAgenda_(it);
    hojaAgenda_().getRange(it.fila, COLA.EVENTO).setValue(eventoId);
  } catch (e) {
    Logger.log('Calendar: ' + e);
    tgEnviar_(chatId, '⚠️ No pude crear el evento en Google Calendar. El aviso por acá sí te llega.\n' +
      '<i>Falta correr "📅 Activar la agenda" desde el menú de la planilla.</i>');
  }
}

function manejarCallbackAgenda_(cb, accion, id) {
  var chatId = cb.message.chat.id;
  var it = cancelarAgenda_(id);
  if (!it) { tgResponderCallback_(cb.id, 'Ya no está'); return true; }
  tgResponderCallback_(cb.id, 'Cancelado');
  if (accion === 'agx') {
    tgEditar_(chatId, cb.message.message_id, '🗑 <s>' + escHtml_(it.titulo) + '</s> — cancelado', []);
  } else {
    var ahora = partesAhora_(new Date());
    var lista = proximasAgenda_(ahora, 10);
    tgEditar_(chatId, cb.message.message_id, textoListaAgenda_(lista, ahora), tecladoListaAgenda_(lista));
  }
  return true;
}

function comandoAgenda_(chatId) {
  var ahora = partesAhora_(new Date());
  var lista = proximasAgenda_(ahora, 10);
  tgEnviar_(chatId, textoListaAgenda_(lista, ahora), lista.length ? tecladoListaAgenda_(lista) : undefined);
}

// ----------------------------------------------------------------- avisos

/**
 * La corre la tarea programada cada 5 minutos. Lee solo la hoja Agenda, que es
 * chica: si leyera Movimientos cada 5 minutos pasaríamos el día entero leyendo.
 */
function revisarAgenda() { revisarAgenda_(new Date()); }

function revisarAgenda_(ahoraDate) {
  var chat = chatPrincipal_();
  if (!chat) return 0;
  var h = ss_().getSheetByName(HOJA_AGENDA);
  if (!h || h.getLastRow() < 2) return 0;

  var lock = LockService.getScriptLock();
  try { lock.waitLock(5000); } catch (e) { return 0; }   // otra corrida en curso: que no se pisen

  var enviados = 0;
  try {
    var ahoraMs = ahoraDate.getTime();
    var ahora = partesAhora_(ahoraDate);
    leerAgenda_().forEach(function (x) {
      if (x.estado !== 'activo' || x.avisado) return;
      var ini = inicioMsDeAgenda_(x);
      var celda = h.getRange(x.fila, COLA.AVISADO);

      if (x.hora) {
        if (ahoraMs >= ini) { celda.setValue('vencido'); return; }          // llegamos tarde: no avisar de algo que ya empezó
        if (ahoraMs < ini - AGENDA_AVISO_TELEGRAM_MIN * 60000) return;
        var r = tgEnviar_(chat, '⏰ <b>En 1 hora</b>\n<b>' + escHtml_(x.titulo) + '</b>\n' +
          lineaCuandoAgenda_(x, ahora));
        if (r && r.ok) { celda.setValue('si'); enviados++; }
      } else {
        if (x.fecha < ahora.ymd) { celda.setValue('vencido'); return; }
        if (ahoraMs < ini) return;
        var r2 = tgEnviar_(chat, '📌 <b>Hoy</b>\n<b>' + escHtml_(x.titulo) + '</b>\n' +
          lineaCuandoAgenda_(x, ahora));
        if (r2 && r2.ok) { celda.setValue('si'); enviados++; }
      }
    });
  } finally {
    lock.releaseLock();
  }
  return enviados;
}

/** Desde el menú: pide el permiso de Calendar ahora, deja el calendario y la tarea de avisos. */
function instalarAgenda() {
  var ui = SpreadsheetApp.getUi();
  calendarioAgenda_();       // primero lo que pide permiso, para que Google lo muestre acá y no en medio de un mensaje
  crearHojaAgenda_(ss_());
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'revisarAgenda') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('revisarAgenda').timeBased().everyMinutes(5).create();
  ui.alert('Agenda activada 📅\n\n' +
    '· Calendario "' + NOMBRE_CALENDARIO_ + '" listo en tu Google Calendar.\n' +
    '· Hoja "Agenda" creada.\n' +
    '· Cada 5 minutos reviso si hay algo para avisarte por Telegram.\n\n' +
    'Probá mandándole al bot: turno dentista mañana a las 10:30');
}
