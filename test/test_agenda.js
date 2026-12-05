/*
 * La agenda de punta a punta: el parser, la decisión agenda-o-gasto, la hoja,
 * Google Calendar (emulado), los botones y los avisos por Telegram.
 *
 * El parser se prueba con un "hoy" fijo que le pasamos como argumento, así que
 * no depende del reloj real. Las pruebas que pasan por el webhook sí usan la
 * fecha de verdad, y por eso comparan contra "mañana" calculado en el momento.
 */
const { stats, resetStats, calendario, disparadores } = require('./shim.js');

let fallas = 0;
function chequear(nombre, ok, detalle) {
  console.log(`${ok ? '✓' : '✗'} ${nombre}${detalle ? '  ' + detalle : ''}`);
  if (!ok) fallas++;
}

setProp_('TELEGRAM_TOKEN', 'x:y');
setProp_('TELEGRAM_CHAT_IDS', '12345');
setProp_('API_SECRET', 'demo');

/* ---------------------------------------------------------------- parser */
console.log('=== PARSER DE AGENDA (hoy fijo: viernes 4/12/2026, 15:00) ===');
const HOY = new Date(2026, 11, 4, 15, 0, 0);

const casos = [
  // [texto, fecha, hora, título]
  ['turno dentista martes 15 a las 10:30', '2026-12-15', '10:30', 'Turno dentista'],
  // el 15 de diciembre es martes: "jueves 15" tiene que esperar al próximo mes en que el 15 cae jueves
  ['turno dentista jueves 15 a las 10:30', '2027-04-15', '10:30', 'Turno dentista'],
  ['mañana a las 9 reunión con Juan', '2026-12-05', '09:00', 'Reunión con Juan'],
  ['recordame pagar la patente el 20', '2026-12-20', '', 'Pagar la patente'],
  ['service del auto el 20 de enero', '2027-01-20', '', 'Service del auto'],
  ['podar el pasto el sábado', '2026-12-05', '', 'Podar el pasto'],
  ['dentista el viernes', '2026-12-11', '', 'Dentista'],              // hoy es viernes: el que viene
  ['a las 18 llamar a mamá', '2026-12-04', '18:00', 'Llamar a mamá'],
  ['a las 10 llamar a mamá', '2026-12-05', '10:00', 'Llamar a mamá'], // 10:00 ya pasó hoy: mañana
  ['vacuna del nene el 3/1 a las 10 y media', '2027-01-03', '10:30', 'Vacuna del nene'],
  ['cita médica 5 de enero a las 3 de la tarde', '2027-01-05', '15:00', 'Cita médica'],
  ['pasado mañana a las 8hs vtv', '2026-12-06', '08:00', 'Vtv'],
  ['en 3 días sacar turno', '2026-12-07', '', 'Sacar turno'],
  ['a las 5 turno', '2026-12-04', '17:00', 'Turno'],                  // "a las 5" es de la tarde
  ['recordame mañana llamar al banco', '2026-12-05', '', 'Llamar al banco'],
  ['turno 10h30 médico mañana', '2026-12-05', '10:30', 'Turno médico'],
  ['reunión el 31/12 a las 20', '2026-12-31', '20:00', 'Reunión'],
  ['el próximo lunes gimnasio nuevo', '2026-12-07', '', 'Gimnasio nuevo'],
  // formatos de hora que faltaban (se detectó en producción con "10am")
  ['turno dentista de prueba mañana 10am', '2026-12-05', '10:00', 'Turno dentista de prueba'],
  ['mañana 10 AM dentista', '2026-12-05', '10:00', 'Dentista'],
  ['reunión mañana 8:15 pm', '2026-12-05', '20:15', 'Reunión'],
  ['gimnasio mañana a las 7 p.m.', '2026-12-05', '19:00', 'Gimnasio'],
  ['vuelo mañana 12am', '2026-12-05', '00:00', 'Vuelo'],
  ['pediatra mañana 10 de la mañana', '2026-12-05', '10:00', 'Pediatra'],
  ['pediatra mañana 4 de la tarde', '2026-12-05', '16:00', 'Pediatra'],
  ['3 amigos mañana', '2026-12-05', '', '3 amigos'],
  // la hora dicha con letras (así llega la transcripción de un audio)
  ['turno con el dentista el jueves a las diez', '2026-12-10', '10:00', 'Turno con el dentista'],
  ['dentista mañana a las diez y media', '2026-12-05', '10:30', 'Dentista'],
  ['reunión mañana a las tres de la tarde', '2026-12-05', '15:00', 'Reunión'],
  ['mañana a las veinte llamar a mamá', '2026-12-05', '20:00', 'Llamar a mamá'],
  ['dos amigos vienen mañana', '2026-12-05', '', 'Dos amigos vienen']          // "dos" solo no es una hora                  // "am" dentro de una palabra no es una hora
];
casos.forEach(([texto, fecha, hora, titulo]) => {
  const a = parsearAgenda_(texto, HOY);
  const ok = a.ok && a.fecha === fecha && a.hora === hora && a.titulo === titulo;
  chequear(`"${texto}"`, ok, ok ? `→ ${a.fecha} ${a.hora || '(sin hora)'} · ${a.titulo}`
    : `esperaba ${fecha} ${hora || '-'} "${titulo}" y salió ${JSON.stringify(a)}`);
});

console.log('\n=== ¿AGENDA O GASTO? ===');
const esAgenda = [
  'turno dentista jueves 15 a las 10:30', 'podar el pasto el sábado', 'dentista el viernes',
  'service del auto el 20 de enero', 'recordame pagar la patente el 20', 'a las 18 llamar a mamá'
];
const esGasto = [
  '2500 nafta', 'ayer 1.200 la anonima', '12/08 cuota noe 1.271.333', 'hoy 2500 nafta',
  'nafta hoy', 'turno peluquería $15000 jueves', 'nafta 5000 el lunes', '3 lucas cena con flor mañana',
  'sommier 480000 en 6 cuotas', 'hola', 'ok', 'cobré el sueldo 6.720.000', 'turno 10/12/2020 algo'
];
esAgenda.push('turno dentista de prueba mañana 10am', 'mañana 10 AM dentista');
esAgenda.forEach(t => chequear(`agenda: "${t}"`, !!detectarAgenda_(t, HOY)));
esGasto.forEach(t => chequear(`NO agenda: "${t}"`, !detectarAgenda_(t, HOY)));

/* ------------------------------------------------------------- webhook */
function update(updateId, texto) {
  return { update_id: updateId, message: { message_id: updateId, chat: { id: 12345 }, text: texto } };
}
function callback(updateId, data) {
  return {
    update_id: updateId,
    callback_query: { id: 'cb' + updateId, data, message: { message_id: 7, chat: { id: 12345 }, text: 'x' } }
  };
}
function post(cuerpo) {
  olvidarCache_();
  return doPost({ postData: { contents: JSON.stringify(cuerpo) } });
}
const mensajes = () => stats.fetch.filter(f => /sendMessage/.test(f.url)).map(f => JSON.parse(f.payload));
const ahoraP = () => partesAhora_(new Date());
const manana = () => sumarDias_(ahoraP().ymd, 1);

console.log('\n=== UN RECORDATORIO SIN FECHA ===');
chequear('"recordame pagar la patente" pide la fecha', pideAgendaSinFecha_('recordame pagar la patente', HOY));
chequear('"2500 nafta" no', !pideAgendaSinFecha_('2500 nafta', HOY));
chequear('"recordame el jueves llamar" ya trae fecha: no pide nada', !pideAgendaSinFecha_('recordame el jueves llamar', HOY));

console.log('\n=== POR TELEGRAM ===');
resetStats();
const filasMovAntes = hojaMov_().getLastRow();
post(update(910001, 'turno dentista mañana a las 10:30'));
let ag = leerAgenda_();
chequear('se guarda en la hoja Agenda', ag.length === 1, `${ag.length} fila`);
chequear('con la fecha, la hora y el título correctos',
  ag[0] && ag[0].fecha === manana() && ag[0].hora === '10:30' && ag[0].titulo === 'Turno dentista',
  JSON.stringify(ag[0] && [ag[0].fecha, ag[0].hora, ag[0].titulo]));
chequear('no toca la hoja de movimientos', hojaMov_().getLastRow() === filasMovAntes);
let msjs = mensajes();
chequear('confirma por Telegram con botón para cancelar',
  msjs.length === 1 && /Agendado/.test(msjs[0].text) &&
  JSON.stringify(msjs[0].reply_markup).indexOf('agx:' + ag[0].id) >= 0, msjs[0] && msjs[0].text.split('\n')[0]);
chequear('dice cuándo avisa', /1 hora antes/.test(msjs[0].text));

chequear('crea el evento en Calendar', calendario.eventos.length === 1);
const ev1 = calendario.eventos[0];
chequear('a la hora pedida (zona de Argentina)',
  ev1 && ev1.ini.getTime() === Date.parse(manana() + 'T10:30:00-03:00'));
chequear('con un único aviso, 30 minutos antes', ev1 && JSON.stringify(ev1.avisos) === '[30]',
  ev1 && JSON.stringify(ev1.avisos));
chequear('el evento queda en un calendario propio',
  calendario.calendarios.length === 1 && calendario.calendarios[0].nombre === 'Agenda del bot');
chequear('guarda el id del evento en la hoja', ag[0] && ag[0].evento === ev1.getId());

console.log('\n=== RECORDATORIO SIN FECHA, POR TELEGRAM ===');
resetStats();
const nSinFecha = leerAgenda_().length;
post(update(909999, 'recordame pagar la patente'));
chequear('contesta preguntando cuándo, sin agendar nada',
  leerAgenda_().length === nSinFecha && /¿Para cuándo\?/.test(mensajes().slice(-1)[0].text));

console.log('\n=== SIN HORA: A LAS 9 ===');
post(update(910002, 'en 10 días podar el pasto'));
ag = leerAgenda_();
const poda = ag.find(x => x.titulo === 'Podar el pasto');
chequear('se agenda sin hora, diez días más adelante',
  !!poda && poda.hora === '' && poda.fecha === sumarDias_(ahoraP().ymd, 10), poda && poda.fecha);
const evPoda = calendario.eventos[1];
chequear('el evento queda a las 9:00', evPoda && /T09:00/.test(new Date(evPoda.ini.getTime() - 3 * 3600000).toISOString()),
  evPoda && new Date(evPoda.ini.getTime() - 3 * 3600000).toISOString());
chequear('avisa justo a las 9:00 (0 min antes)', evPoda && JSON.stringify(evPoda.avisos) === '[0]');
chequear('lo aclara en la descripción', evPoda && /9:00/.test(evPoda.descripcion));
chequear('y la confirmación dice que avisa a las 9:00',
  /9:00/.test(mensajes().slice(-1)[0].text), mensajes().slice(-1)[0].text.split('\n').slice(-1)[0]);

console.log('\n=== SI PARECE AGENDA PERO NO SE PUDO CERRAR ===');
resetStats();
const nAg = leerAgenda_().length, nMov = hojaMov_().getLastRow();
post(update(909998, 'turno 2do piso mañana'));
chequear('no agenda ni carga un gasto', leerAgenda_().length === nAg && hojaMov_().getLastRow() === nMov);
const ayuda = mensajes().slice(-1)[0];
chequear('explica que parece una agenda, en vez de "no encontré el monto"',
  /Parece una agenda/.test(ayuda.text) && !/No encontré el monto/.test(ayuda.text), ayuda.text.split('\n')[0]);
chequear('dice qué entendió', /Turno 2do piso/.test(ayuda.text));
resetStats();
post(update(909997, 'qué onda'));
chequear('un texto que no es ni gasto ni turno nombra las dos cosas',
  /No entendí si es un gasto o un turno/.test(mensajes().slice(-1)[0].text) &&
  /turno dentista/.test(mensajes().slice(-1)[0].text) && /2500 nafta/.test(mensajes().slice(-1)[0].text));

console.log('\n=== LOS GASTOS SIGUEN IGUAL ===');
const antes = hojaMov_().getLastRow(), agAntes = leerAgenda_().length;
post(update(910003, '2500 nafta'));
chequear('"2500 nafta" sigue yendo a movimientos',
  hojaMov_().getLastRow() === antes + 1 && leerAgenda_().length === agAntes);
post(update(910004, 'hoy 3200 la anonima'));
chequear('"hoy 3200 la anonima" también', hojaMov_().getLastRow() === antes + 2 && leerAgenda_().length === agAntes);

console.log('\n=== REINTENTOS DE TELEGRAM ===');
const n0 = leerAgenda_().length;
for (let i = 0; i < 5; i++) post(update(910001, 'turno dentista mañana a las 10:30'));
chequear('el mismo update repetido no duplica la agenda', leerAgenda_().length === n0);

console.log('\n=== /agenda ===');
resetStats();
post(update(910005, '/agenda'));
msjs = mensajes();
chequear('lista lo que viene', msjs.length === 1 && /Turno dentista/.test(msjs[0].text) && /Podar el pasto/.test(msjs[0].text));
chequear('el que es más pronto va primero',
  msjs[0].text.indexOf('Turno dentista') < msjs[0].text.indexOf('Podar el pasto'));
chequear('con un botón por cada uno', (JSON.stringify(msjs[0].reply_markup).match(/agl:/g) || []).length === 2);

console.log('\n=== AVISOS POR TELEGRAM ===');
const dent = leerAgenda_().find(x => x.titulo === 'Turno dentista');
const inicioDent = inicioMsDeAgenda_(dent);
resetStats();
chequear('2 horas antes: no avisa', revisarAgenda_(new Date(inicioDent - 120 * 60000)) === 0 && mensajes().length === 0);
chequear('61 minutos antes: todavía no', revisarAgenda_(new Date(inicioDent - 61 * 60000)) === 0);
chequear('59 minutos antes: avisa una vez', revisarAgenda_(new Date(inicioDent - 59 * 60000)) === 1);
const aviso = mensajes()[0];
chequear('el aviso trae el título y la hora', aviso && /En 1 hora/.test(aviso.text) && /Turno dentista/.test(aviso.text) &&
  /10:30/.test(aviso.text), aviso && aviso.text.replace(/\n/g, ' | '));
chequear('en la corrida siguiente no repite', revisarAgenda_(new Date(inicioDent - 54 * 60000)) === 0 && mensajes().length === 1);
chequear('queda marcado como avisado en la hoja', leerAgenda_().find(x => x.id === dent.id).avisado === 'si');

const pod = leerAgenda_().find(x => x.titulo === 'Podar el pasto');
const nueve = inicioMsDeAgenda_(pod);
resetStats();
chequear('sin hora, a las 8:59 todavía no avisa', revisarAgenda_(new Date(nueve - 60000)) === 0);
chequear('sin hora, a las 9:01 avisa', revisarAgenda_(new Date(nueve + 60000)) === 1);
chequear('"Hoy" en el aviso', /Hoy/.test(mensajes()[0].text) && /Podar el pasto/.test(mensajes()[0].text));

console.log('\n=== SI EL AVISO LLEGA TARDE ===');
post(update(910006, 'recordame mañana a las 16 llamar al banco'));
const banco = leerAgenda_().find(x => x.titulo === 'Llamar al banco');
resetStats();
chequear('si ya empezó, no avisa de algo pasado', revisarAgenda_(new Date(inicioMsDeAgenda_(banco) + 5 * 60000)) === 0 &&
  mensajes().length === 0);
chequear('y lo marca como vencido para no reintentar', leerAgenda_().find(x => x.id === banco.id).avisado === 'vencido');

console.log('\n=== CANCELAR ===');
post(update(910007, 'turno médico pasado mañana a las 11'));
const med = leerAgenda_().find(x => x.titulo === 'Turno médico');
const evMed = calendario.eventos.find(e => e.getId() === med.evento);
post(callback(910008, 'agx:' + med.id));
chequear('el botón cancela en la hoja', leerAgenda_().find(x => x.id === med.id).estado === 'cancelado');
chequear('y borra el evento de Calendar', evMed && evMed.borrado === true);
resetStats();
chequear('lo cancelado no avisa', revisarAgenda_(new Date(inicioMsDeAgenda_(med) - 30 * 60000)) === 0);
chequear('y no figura en /agenda', (post(update(910009, '/agenda')), !/Turno médico/.test(mensajes().slice(-1)[0].text)));

post(callback(910010, 'agl:' + pod.id));
chequear('cancelar desde la lista también funciona', leerAgenda_().find(x => x.id === pod.id).estado === 'cancelado');
post(callback(910011, 'agx:noexiste'));
chequear('un botón viejo de algo que ya no está no rompe nada', true);

console.log('\n=== SI CALENDAR NO ESTÁ AUTORIZADO ===');
const originalCal = CalendarApp.getCalendarsByName;
CalendarApp.getCalendarsByName = () => { throw new Error('Authorization is required to perform that action.'); };
setProp_('AGENDA_CAL_ID', '');
resetStats();
const nAntes = leerAgenda_().length;
let exploto = false;
try { post(update(910012, 'turno kinesiólogo mañana a las 9')); } catch (e) { exploto = true; }
CalendarApp.getCalendarsByName = originalCal;
chequear('no se rompe', !exploto);
chequear('igual se guarda en la agenda', leerAgenda_().length === nAntes + 1);
msjs = mensajes();
chequear('confirma igual y después avisa del problema',
  msjs.length === 2 && /Agendado/.test(msjs[0].text) && /No pude crear el evento/.test(msjs[1].text));
chequear('y el aviso por Telegram sigue funcionando',
  revisarAgenda_(new Date(inicioMsDeAgenda_(leerAgenda_().slice(-1)[0]) - 30 * 60000)) === 1);

/* ------------------------------------------------- audio y botón Cambiar */
// Gemini simulado: contestamos lo que le pidamos, sin red. Lo demás sigue igual que el shim.
const fetchOriginal = UrlFetchApp.fetch;
let respuestaGemini = null, llamadasGemini = 0, ultimoPromptGemini = '';
UrlFetchApp.fetch = function (url, opts) {
  if (/generativelanguage/.test(url)) {
    llamadasGemini++;
    ultimoPromptGemini = opts && opts.payload ? opts.payload : '';
    stats.fetch.push({ url, payload: opts && opts.payload });
    const txt = respuestaGemini === 'caido' ? null : JSON.stringify(respuestaGemini);
    return {
      getResponseCode: () => (txt ? 200 : 500),
      getContentText: () => (txt ? JSON.stringify({ candidates: [{ content: { parts: [{ text: txt }] } }] }) : 'error')
    };
  }
  return fetchOriginal(url, opts);
};
setProp_('GEMINI_API_KEY', 'k');
function audio(updateId) {
  return { update_id: updateId, message: { message_id: updateId, chat: { id: 12345 }, voice: { file_id: 'f' + updateId, mime_type: 'audio/ogg' } } };
}
const ultimo = () => mensajes().slice(-1)[0];
const cuerpoDe = m => JSON.stringify(m.reply_markup || '');
const proxJueves = (() => { let d = sumarDias_(ahoraP().ymd, 1); while (diaSemanaDe_(d) !== 4) d = sumarDias_(d, 1); return d; })();

console.log('\n=== AUDIO: UN TURNO ===');
resetStats(); llamadasGemini = 0;
respuestaGemini = { tipo: 'agenda', transcripcion: 'turno con el dentista el jueves a las diez', titulo: 'Turno con el dentista', fecha: proxJueves, hora: '10:00' };
let nAgA = leerAgenda_().length, nMovA = hojaMov_().getLastRow();
post(audio(920001));
let nuevoAg = leerAgenda_().slice(-1)[0];
chequear('se agenda con la fecha y la hora que dijo', leerAgenda_().length === nAgA + 1 &&
  nuevoAg.fecha === proxJueves && nuevoAg.hora === '10:00' && nuevoAg.titulo === 'Turno con el dentista', JSON.stringify(nuevoAg));
chequear('no carga ningún gasto', hojaMov_().getLastRow() === nMovA);
chequear('hace UNA sola llamada a Gemini (si el bot tarda, Telegram reintenta)', llamadasGemini === 1, llamadasGemini + ' llamadas');
chequear('le pasa el día de la semana de hoy, para entender "el jueves"',
  new RegExp(DIAS_LARGOS_[diaSemanaDe_(ahoraP().ymd)] + ' ' + ahoraP().ymd).test(ultimoPromptGemini));
chequear('muestra lo que entendió y trae Cambiar y Cancelar',
  /Entendí: «turno con el dentista el jueves a las diez»/.test(ultimo().text) && /Agendado/.test(ultimo().text) &&
  cuerpoDe(ultimo()).indexOf('agc:' + nuevoAg.id) >= 0 && cuerpoDe(ultimo()).indexOf('agx:' + nuevoAg.id) >= 0, ultimo().text.split('\n')[0]);
chequear('crea el evento en Calendar', calendario.eventos.some(e => e.getId() === nuevoAg.evento && !e.borrado));
const nA2 = leerAgenda_().length;
for (let i = 0; i < 3; i++) post(audio(920001));
chequear('el mismo audio reintentado no duplica', leerAgenda_().length === nA2);

console.log('\n=== AUDIO: SIN HORA ===');
respuestaGemini = { tipo: 'agenda', transcripcion: 'el viernes tengo que ir al banco', titulo: 'Ir al banco', fecha: sumarDias_(ahoraP().ymd, 3), hora: '' };
post(audio(920002));
nuevoAg = leerAgenda_().slice(-1)[0];
chequear('queda sin hora (el aviso sale a las 9)', nuevoAg.titulo === 'Ir al banco' && nuevoAg.hora === '' && /9:00 de ese día/.test(ultimo().text));

console.log('\n=== AUDIO: UN GASTO SIGUE IGUAL ===');
respuestaGemini = { tipo: 'gasto', transcripcion: 'dos mil quinientos de nafta', monto: 2500, descripcion: 'Nafta', categoria: 'Nafta' };
const movAntes = hojaMov_().getLastRow(), agAntes2 = leerAgenda_().length;
post(audio(920003));
chequear('se carga como gasto', hojaMov_().getLastRow() === movAntes + 1 && leerAgenda_().length === agAntes2);
chequear('con la confirmación de siempre (🎤 y botones de gasto)', /^🎤/.test(ultimo().text) && /del:/.test(cuerpoDe(ultimo())), ultimo().text.split('\n')[0]);

console.log('\n=== AUDIO: EL MODELO SE ENREDA (caso real del 5/12) ===');
const agAntes5 = leerAgenda_().length;
respuestaGemini = { tipo: 'agenda', transcripcion: 'turno de dentista mañana 21 horas',
  titulo: 'Turno de dentista A las 21 00hs de mañana sabado 2026-12-05 o domingo 2026-12-06 con fecha dudosa porque no aclara si es hoy a las 21 o mañana domingo',
  fecha: '', hora: '', fechaDudosa: false };
post(audio(920020));
let enredo = leerAgenda_().slice(-1)[0];
chequear('igual agenda, con el parser de respaldo sobre la transcripción', leerAgenda_().length === agAntes5 + 1 &&
  enredo.fecha === manana() && enredo.hora === '21:00', JSON.stringify(enredo));
chequear('y con un título limpio, no el razonamiento del modelo', enredo.titulo === 'Turno de dentista', enredo.titulo);
respuestaGemini = { tipo: 'agenda', transcripcion: 'dentista el jueves a las diez', titulo: 'Dentista. La fecha es 2026-12-10 y no es dudosa porque dijo jueves y hoy es sabado',
  fecha: proxJueves, hora: '10:00' };
post(audio(920021));
enredo = leerAgenda_().slice(-1)[0];
chequear('si la fecha viene bien pero el título es un enredo, usa el título de las reglas', enredo.fecha === proxJueves && enredo.titulo === 'Dentista', enredo.titulo);
respuestaGemini = { tipo: 'agenda', transcripcion: 'tengo que ir a ver a alguien', titulo: 'Fecha dudosa porque no dice cuándo', fecha: '', hora: '', fechaDudosa: true };
const agAntes6 = leerAgenda_().length;
post(audio(920022));
chequear('si ni Gemini ni las reglas encuentran el día, pregunta', leerAgenda_().length === agAntes6 && /no me quedó claro qué día/.test(ultimo().text));
chequear('y no repite el razonamiento del modelo como si fuera el título', !/Fecha dudosa porque/.test(ultimo().text));

console.log('\n=== AUDIO: FECHA DUDOSA, PASADA, INEXISTENTE ===');
const agAntes3 = leerAgenda_().length;
respuestaGemini = { tipo: 'agenda', transcripcion: 'turno con el dentista a las diez', titulo: 'Turno con el dentista', fecha: '', hora: '10:00', fechaDudosa: true };
post(audio(920004));
chequear('no agenda a ciegas y pregunta qué día', leerAgenda_().length === agAntes3 && /no me quedó claro qué día/.test(ultimo().text) &&
  /Entendí: «turno con el dentista a las diez»/.test(ultimo().text) && /Turno con el dentista/.test(ultimo().text), ultimo().text.replace(/\n/g, ' | '));
respuestaGemini = { tipo: 'agenda', transcripcion: 'dentista el lunes', titulo: 'Dentista', fecha: sumarDias_(ahoraP().ymd, -3), hora: '' };
post(audio(920005));
chequear('una fecha que ya pasó tampoco se agenda', leerAgenda_().length === agAntes3 && /ya pasó/.test(ultimo().text));
respuestaGemini = { tipo: 'agenda', transcripcion: 'dentista', titulo: 'Dentista', fecha: '2027-02-31', hora: '' };
post(audio(920006));
chequear('ni una fecha que no existe (31/02)', leerAgenda_().length === agAntes3 && /no me quedó claro qué día/.test(ultimo().text));

console.log('\n=== AUDIO: NO SE ENTIENDE / GEMINI CAÍDO ===');
respuestaGemini = { tipo: 'nada', transcripcion: 'ruido de fondo, hola, ¿me escuchás?' };
post(audio(920007));
chequear('cuenta qué escuchó y da un ejemplo de cada cosa',
  /Entendí: «ruido de fondo/.test(ultimo().text) && /un gasto ni un turno/.test(ultimo().text) &&
  /2500 de nafta/.test(ultimo().text) && /turno con el dentista/.test(ultimo().text) && !/No encontré el monto/.test(ultimo().text));
respuestaGemini = { tipo: 'gasto', transcripcion: 'compré algo', descripcion: 'algo' };
post(audio(920008));
chequear('un gasto sin monto cae en el mismo mensaje', /un gasto ni un turno/.test(ultimo().text));
respuestaGemini = 'caido';
post(audio(920009));
chequear('con Gemini caído lo dice así, sin "no encontré el monto"',
  /No pude procesar el audio ahora/.test(ultimo().text) && !/No encontré el monto/.test(ultimo().text), ultimo().text);
chequear('y no agenda ni carga nada', leerAgenda_().length === agAntes3);

console.log('\n=== CAMBIAR: MENÚ ===');
post(update(930000, 'turno ortopedista el viernes a las 9'));
let ort = leerAgenda_().slice(-1)[0];
const evOrtViejo = calendario.eventos.find(e => e.getId() === ort.evento);
chequear('la confirmación de texto también trae ✏️ Cambiar', cuerpoDe(ultimo()).indexOf('agc:' + ort.id) >= 0);
resetStats();
post(callback(930001, 'agc:' + ort.id));
let ed = stats.fetch.filter(f => /editMessageText/.test(f.url)).map(f => JSON.parse(f.payload)).slice(-1)[0];
chequear('Cambiar ofrece Fecha / hora, Título y Dejar así',
  ed && /agf:/.test(JSON.stringify(ed.reply_markup)) && /agt:/.test(JSON.stringify(ed.reply_markup)) && /agv:/.test(JSON.stringify(ed.reply_markup)));
chequear('todavía no cambió nada', leerAgenda_().find(x => x.id === ort.id).fecha === ort.fecha);

console.log('\n=== CAMBIAR: FECHA POR TEXTO ===');
post(callback(930002, 'agf:' + ort.id));
chequear('pide la fecha nueva', (stats.fetch.filter(f => /editMessageText/.test(f.url)).map(f => JSON.parse(f.payload)).slice(-1)[0].text || '').indexOf('Para cuándo') >= 0);
const cantAgenda = leerAgenda_().length, cantMov = hojaMov_().getLastRow();
resetStats();
post(update(930003, 'el domingo a las 11'));
let ort2 = leerAgenda_().find(x => x.id === ort.id);
chequear('mueve el MISMO evento (no crea otro)', leerAgenda_().length === cantAgenda && ort2.fecha !== ort.fecha && ort2.hora === '11:00', JSON.stringify([ort2.fecha, ort2.hora]));
chequear('el día es domingo', diaSemanaDe_(ort2.fecha) === 0);
chequear('conserva el título', ort2.titulo === ort.titulo);
chequear('responde "Cambiado" con botones nuevos', /Cambiado/.test(ultimo().text) && cuerpoDe(ultimo()).indexOf('agx:' + ort.id) >= 0);
chequear('Calendar: borra el evento viejo y crea uno nuevo a la hora nueva',
  evOrtViejo.borrado === true && ort2.evento && ort2.evento !== ort.evento &&
  calendario.eventos.find(e => e.getId() === ort2.evento).ini.getTime() === Date.parse(ort2.fecha + 'T11:00:00-03:00'));
chequear('no queda más de un evento vivo para este turno',
  calendario.eventos.filter(e => !e.borrado && e.titulo === ort.titulo).length === 1);
chequear('no se cargó ningún gasto', hojaMov_().getLastRow() === cantMov);

console.log('\n=== CAMBIAR: SOLO LA HORA, SOLO EL DÍA ===');
post(callback(930004, 'agf:' + ort.id));
post(update(930005, 'a las 15'));
ort2 = leerAgenda_().find(x => x.id === ort.id);
chequear('"a las 15" cambia la hora y conserva el día', ort2.hora === '15:00' && diaSemanaDe_(ort2.fecha) === 0, JSON.stringify([ort2.fecha, ort2.hora]));
post(callback(930006, 'agf:' + ort.id));
post(update(930007, 'mañana'));
ort2 = leerAgenda_().find(x => x.id === ort.id);
chequear('"mañana" cambia el día y conserva la hora', ort2.fecha === manana() && ort2.hora === '15:00', JSON.stringify([ort2.fecha, ort2.hora]));

console.log('\n=== CAMBIAR: EL AVISO VUELVE A SALIR ===');
const hAg = ss_().getSheetByName(HOJA_AGENDA);
hAg.getRange(ort2.fila, COLA.AVISADO).setValue('si');
post(callback(930008, 'agf:' + ort.id));
post(update(930009, 'pasado mañana a las 10'));
ort2 = leerAgenda_().find(x => x.id === ort.id);
chequear('al cambiar la fecha, el "ya avisé" se borra', ort2.avisado === '');
resetStats();
chequear('y a 1 hora del nuevo horario avisa', revisarAgenda_(new Date(inicioMsDeAgenda_(ort2) - 59 * 60000)) === 1 && /Turno ortopedista/.test(ultimo().text));

console.log('\n=== CAMBIAR: TÍTULO ===');
post(callback(930010, 'agt:' + ort.id));
post(update(930011, 'turno traumatólogo'));
ort2 = leerAgenda_().find(x => x.id === ort.id);
chequear('cambia el título y conserva fecha y hora', ort2.titulo === 'Turno traumatólogo' && ort2.hora === '10:00');
chequear('el evento de Calendar tiene el título nuevo',
  calendario.eventos.find(e => e.getId() === ort2.evento).titulo === 'Turno traumatólogo');

console.log('\n=== CAMBIAR: POR AUDIO ===');
post(callback(930012, 'agf:' + ort.id));
const jueves = proxJueves;
respuestaGemini = { transcripcion: 'pasalo para el jueves a las cuatro de la tarde', entendido: true, fecha: jueves, hora: '16:00' };
llamadasGemini = 0;
post(audio(930013));
ort2 = leerAgenda_().find(x => x.id === ort.id);
chequear('mueve a lo que dijo', ort2.fecha === jueves && ort2.hora === '16:00', JSON.stringify([ort2.fecha, ort2.hora]));
chequear('con UNA llamada y mostrando lo que entendió', llamadasGemini === 1 && /Entendí: «pasalo para el jueves/.test(ultimo().text));
post(callback(930014, 'agf:' + ort.id));
respuestaGemini = { transcripcion: 'a las cinco', entendido: true, fecha: '', hora: '17:00' };
post(audio(930015));
ort2 = leerAgenda_().find(x => x.id === ort.id);
chequear('un audio con solo la hora conserva el día', ort2.fecha === jueves && ort2.hora === '17:00');

console.log('\n=== CAMBIAR: NUNCA SE PIERDE UN GASTO ===');
post(callback(930016, 'agf:' + ort.id));
const mv0 = hojaMov_().getLastRow(), fechaAntes = leerAgenda_().find(x => x.id === ort.id).fecha;
post(update(930017, '2500 nafta'));
chequear('un gasto escrito después de Cambiar se carga igual', hojaMov_().getLastRow() === mv0 + 1);
chequear('y el turno no se tocó', leerAgenda_().find(x => x.id === ort.id).fecha === fechaAntes);
post(update(930018, 'otro gasto 1800 verdulería'));
chequear('el pendiente se limpió: el siguiente mensaje es normal', hojaMov_().getLastRow() === mv0 + 2);
post(callback(930019, 'agf:' + ort.id));
respuestaGemini = { transcripcion: 'cuatro mil de nafta', entendido: false, fecha: '', hora: '' };
const agAntes4 = leerAgenda_().length;
post(audio(930020));
chequear('un audio que habla de otra cosa no cambia el turno', leerAgenda_().find(x => x.id === ort.id).fecha === fechaAntes && leerAgenda_().length === agAntes4);
post(callback(930021, 'agf:' + ort.id));
post(update(930022, '/agenda'));
post(update(930023, 'a las 8'));
chequear('un comando cancela el pendiente: ese "a las 8" ya no cambia nada', leerAgenda_().find(x => x.id === ort.id).hora === '17:00');

console.log('\n=== CAMBIAR: DEJAR ASÍ, FECHA PASADA, CANCELADO ===');
post(callback(930024, 'agf:' + ort.id));
post(callback(930025, 'agv:' + ort.id));
post(update(930026, 'mañana a las 7'));
chequear('"Dejar así" cancela el cambio', leerAgenda_().find(x => x.id === ort.id).hora === '17:00');
post(callback(930027, 'agf:' + ort.id));
post(update(930028, 'ayer a las 10'));
chequear('una fecha pasada se rechaza y no cambia nada', /ya pasó/.test(ultimo().text) && leerAgenda_().find(x => x.id === ort.id).hora === '17:00');
post(callback(930029, 'agx:' + ort.id));
post(callback(930030, 'agc:' + ort.id));
chequear('Cambiar en un evento ya cancelado no rompe nada', true);
post(callback(930031, 'agf:noexiste'));
chequear('ni en uno que no existe', true);

console.log('\n=== CAMBIAR: CALENDAR CAÍDO ===');
post(update(930032, 'turno oculista mañana a las 12'));
const ocu = leerAgenda_().slice(-1)[0];
post(callback(930033, 'agf:' + ocu.id));
const calOrig = CalendarApp.getCalendarById;
CalendarApp.getCalendarById = () => { throw new Error('Authorization is required'); };
resetStats();
let exploto2 = false;
try { post(update(930034, 'pasado mañana a las 12')); } catch (e) { exploto2 = true; }
CalendarApp.getCalendarById = calOrig;
chequear('no se rompe', !exploto2);
chequear('igual se cambia en la hoja y se avisa lo de Calendar',
  leerAgenda_().find(x => x.id === ocu.id).fecha === sumarDias_(ahoraP().ymd, 2) && mensajes().some(m => /No pude actualizar el evento/.test(m.text)));

console.log('\n=== CAMBIAR NO LEE LA HOJA DE MOVIMIENTOS ===');
post(callback(930035, 'agf:' + ocu.id));
resetStats();
post(update(930036, 'mañana a las 18'));
chequear('cambiar no escanea movimientos', stats.celdas < 500, stats.celdas + ' celdas');

UrlFetchApp.fetch = fetchOriginal;

console.log('\n=== SI LA AGENDA FALLA, EL BOT NO QUEDA MUDO ===');
const detectarOriginal = detectarAgenda_;
detectarAgenda_ = () => { throw new Error('boom'); };
const filas0 = hojaMov_().getLastRow();
post(update(910013, '4100 nafta'));
detectarAgenda_ = detectarOriginal;
chequear('un gasto se carga igual si la detección explota', hojaMov_().getLastRow() === filas0 + 1);

console.log('\n=== VELOCIDAD ===');
resetStats();
post(update(910014, 'dentista el lunes a las 9'));
console.log(`   lecturas de planilla: ${stats.lecturas} · celdas: ${stats.celdas.toLocaleString('es-AR')}`);
chequear('agendar no escanea la hoja de movimientos', stats.celdas < 500, `${stats.celdas} celdas`);
chequear('el aviso periódico no lee movimientos', (() => {
  resetStats(); revisarAgenda_(new Date()); return stats.celdas < 800;
})(), `${stats.celdas} celdas`);

console.log('\n=== ACTIVAR LA AGENDA (menú) ===');
instalarAgenda(); instalarAgenda();
const tareas = disparadores.filter(t => t.getHandlerFunction() === 'revisarAgenda');
chequear('crea una sola tarea programada aunque la actives dos veces', tareas.length === 1);
chequear('cada 5 minutos', tareas[0] && tareas[0].cada === 5);
chequear('el diagnóstico la ve', /Avisos cada 5 min: ✅/.test(textoDiagnostico_()));
chequear('y detecta que 07_Agenda.gs está cargado', archivosCargados_().every(p => p.ok));

console.log(fallas ? `\n❌ ${fallas} fallas` : '\n✅ todo en verde');
process.exit(fallas ? 1 : 0);
