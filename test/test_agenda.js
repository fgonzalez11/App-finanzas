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
  ['3 amigos mañana', '2026-12-05', '', '3 amigos']                  // "am" dentro de una palabra no es una hora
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
chequear('un texto cualquiera sigue contestando lo de siempre', /No encontré el monto/.test(mensajes().slice(-1)[0].text));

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
