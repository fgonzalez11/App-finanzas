/**
 * 04_IA.gs — Gemini para audios, fotos de tickets y frases que las reglas no pescan.
 * Es OPCIONAL: si no hay API key, el bot funciona igual con el parser de texto.
 * Key gratuita: https://aistudio.google.com/apikey
 */

var GEMINI_URL_ = 'https://generativelanguage.googleapis.com/v1beta/models/';

// Google da de baja modelos viejos para cuentas nuevas (2.5-flash dio 404 el 2026-12-05).
// Si vuelve a pasar, no hace falta tocar código: propiedad GEMINI_MODEL en el script.
function modeloGemini_() { return getProp_('GEMINI_MODEL', 'gemini-3.5-flash-lite'); }
function hayIA_() { return !!getProp_('GEMINI_API_KEY'); }

/** partes: [{text}] o [{inline_data:{mime_type,data}}]. esquema: JSON Schema (opcional). */
function llamarGemini_(partes, esquema) {
  var key = getProp_('GEMINI_API_KEY');
  if (!key) return null;

  var cuerpo = {
    contents: [{ role: 'user', parts: partes }],
    generationConfig: { temperature: 0 }
  };
  if (esquema) {
    cuerpo.generationConfig.responseMimeType = 'application/json';
    cuerpo.generationConfig.responseSchema = esquema;
  }

  try {
    var r = UrlFetchApp.fetch(GEMINI_URL_ + modeloGemini_() + ':generateContent?key=' + key, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify(cuerpo),
      muteHttpExceptions: true
    });
    if (r.getResponseCode() !== 200) {
      Logger.log('Gemini ' + r.getResponseCode() + ': ' + r.getContentText().substring(0, 500));
      guardarErrorGemini_('HTTP ' + r.getResponseCode() + ': ' + r.getContentText().substring(0, 300));
      return null;
    }
    var data = JSON.parse(r.getContentText());
    var txt = data.candidates && data.candidates[0] &&
      data.candidates[0].content && data.candidates[0].content.parts &&
      data.candidates[0].content.parts[0] && data.candidates[0].content.parts[0].text;
    if (!txt) {
      guardarErrorGemini_('Respondió sin texto: ' + r.getContentText().substring(0, 300));
      return null;
    }
    var salida = esquema ? JSON.parse(txt) : txt;
    guardarErrorGemini_('');
    return salida;
  } catch (e) {
    Logger.log('Error Gemini: ' + e);
    guardarErrorGemini_('Excepción: ' + e);
    return null;
  }
}

/**
 * Las ejecuciones de la app web no siempre muestran el registro, así que el
 * último error de Gemini queda guardado y lo muestra el diagnóstico.
 */
function guardarErrorGemini_(msg) {
  try { setProp_('GEMINI_ULTIMO_ERROR', msg ? Utilities.formatDate(new Date(), ZONA, 'dd/MM HH:mm') + ' · ' + msg : ''); }
  catch (e) { /* un registro que falla no puede tirar abajo el bot */ }
}

/** Para correr a mano desde el editor: prueba la key y el modelo con una frase corta. */
function probarGemini() {
  var r = llamarGemini_([{ text: 'Respondé solo con la palabra: ok' }]);
  Logger.log(r ? 'Gemini anda: ' + r : 'Gemini NO anda. ' + getProp_('GEMINI_ULTIMO_ERROR', '(sin detalle)'));
}

var ESQUEMA_GASTO_ = {
  type: 'OBJECT',
  properties: {
    monto: { type: 'NUMBER' },
    moneda: { type: 'STRING' },
    fecha: { type: 'STRING' },
    categoria: { type: 'STRING' },
    descripcion: { type: 'STRING' },
    medio: { type: 'STRING' },
    esIngreso: { type: 'BOOLEAN' },
    persona: { type: 'STRING' },
    cuotas: { type: 'INTEGER' }
  },
  required: ['monto', 'descripcion']
};

function contextoPrompt_(categorias, hoy) {
  var f = Utilities.formatDate(hoy || new Date(), ZONA, 'yyyy-MM-dd');
  var personas = leerPersonas_();
  return 'Sos un asistente que registra los movimientos de finanzas personales de alguien ' +
    'que vive en Argentina.\n' +
    'Hoy es ' + f + '.\n' +
    'Categorías válidas (elegí exactamente una, tal cual está escrita): ' +
    categorias.map(function (c) { return c.nombre; }).join(' | ') + '\n' +
    'Medios de pago válidos: ' + MEDIOS.join(' | ') + ' (o vacío si no se menciona).\n' +
    (personas.length
      ? 'Personas con cuenta abierta: ' + personas.map(function (p) {
          return p.nombre + ' (' + p.vinculo + ', ' + p.concepto + ')';
        }).join(' | ') + '. Completá "persona" solo si el movimiento la involucra.\n'
      : '') +
    'esIngreso: true si es plata que ENTRA (sueldo, cobro, devolución, reintegro), ' +
    'false si es plata que sale.\n' +
    'Moneda: "ARS" salvo que hable de dólares, en cuyo caso "USD".\n' +
    'Montos: vienen en formato argentino (1.234,56 = mil doscientos treinta y cuatro con 56). ' +
    '"luca"/"k"/"mil" = x1000, "palo" = x1000000.\n' +
    'La fecha va en formato yyyy-MM-dd. Si no se menciona, usá hoy.\n' +
    'El monto siempre positivo; el signo lo pone el sistema.\n' +
    'cuotas: la cantidad de cuotas si es un plan ("en 6 cuotas", "seis pagos"); ' +
    'si no hay cuotas, 0 o vacío. Cuando hay cuotas, "monto" tiene que ser el ' +
    'TOTAL de la compra: si te dicen el valor de cada cuota, multiplicá.\n' +
    'La descripción tiene que ser corta (2 a 5 palabras), sin el monto ni la fecha.\n';
}

/** Fallback cuando el parser de reglas no encuentra monto o categoría. */
function iaParsearTexto_(texto, categorias, hoy) {
  if (!hayIA_()) return null;
  var r = llamarGemini_([{
    text: contextoPrompt_(categorias, hoy) +
      '\nExtraé el gasto de este mensaje:\n"""' + texto + '"""'
  }], ESQUEMA_GASTO_);
  return normalizarSalidaIA_(r, categorias, hoy);
}

/** Transcribe una nota de voz y devuelve el gasto. */
function iaAudioAGasto_(base64, mime, categorias, hoy) {
  if (!hayIA_()) return null;
  var r = llamarGemini_([
    { text: contextoPrompt_(categorias, hoy) + '\nEscuchá el audio y extraé el gasto que menciona.' },
    { inline_data: { mime_type: mime || 'audio/ogg', data: base64 } }
  ], ESQUEMA_GASTO_);
  return normalizarSalidaIA_(r, categorias, hoy);
}

var ESQUEMA_AUDIO_ = {
  type: 'OBJECT',
  properties: {
    tipo: { type: 'STRING', description: 'Solo una de estas palabras: gasto, agenda o nada' },
    transcripcion: { type: 'STRING', description: 'Lo que dice el audio, textual y nada más' },
    monto: { type: 'NUMBER' },
    moneda: { type: 'STRING' },
    fecha: { type: 'STRING' },
    categoria: { type: 'STRING' },
    descripcion: { type: 'STRING' },
    medio: { type: 'STRING' },
    esIngreso: { type: 'BOOLEAN' },
    persona: { type: 'STRING' },
    cuotas: { type: 'INTEGER' },
    titulo: { type: 'STRING', description: 'Agenda: el motivo en 2 a 5 palabras. Sin fecha, sin hora, sin explicaciones ni razonamiento' },
    hora: { type: 'STRING', description: 'Agenda: HH:mm en 24 horas, o vacío si no dice hora' },
    fechaDudosa: { type: 'BOOLEAN', description: 'Agenda: true solo si de verdad no se puede saber qué día es' }
  },
  required: ['tipo', 'transcripcion']
};

/** "viernes 2026-12-04": con el día de la semana, "el jueves" se resuelve bien. */
function hoyConDiaPrompt_(hoy) {
  var p = partesAhora_(hoy || new Date());
  return DIAS_LARGOS_[diaSemanaDe_(p.ymd)] + ' ' + p.ymd;
}

/**
 * Un audio puede ser un gasto o algo para agendar. Una sola llamada decide y
 * extrae: transcribir primero y pasar por las reglas obligaría a hablar "como
 * se escribe", y una llamada más haría más lento al bot (si tarda, Telegram reintenta).
 * Devuelve null si Gemini no contestó. Si no, { tipo, transcripcion, gasto?, agenda? }.
 */
function iaAudioAMensaje_(base64, mime, categorias, hoy) {
  if (!hayIA_()) return null;
  var r = llamarGemini_([
    {
      text: contextoPrompt_(categorias, hoy) +
        'Hoy es ' + hoyConDiaPrompt_(hoy) + '.\n' +
        'Escuchá el audio. Transcribilo tal cual en "transcripcion" y decidí "tipo":\n' +
        '- "gasto": cuenta una plata que salió o entró (hay un monto). Completá los campos de gasto.\n' +
        '- "agenda": es un turno, tarea o recordatorio con fecha (ej. "turno con el dentista el jueves a las diez"). ' +
        'Completá "titulo" (2 a 5 palabras, sin la fecha ni la hora), "fecha" (yyyy-MM-dd, siempre futura o de hoy) ' +
        'y "hora" (HH:mm, 24 horas) solo si dice una hora; si no dice hora, dejala vacía. ' +
        '"a las 5" sin aclarar es de la tarde. Si no queda claro QUÉ DÍA, poné fechaDudosa en true y no inventes la fecha.\n' +
        '- "nada": no es ninguna de las dos o no se entiende.\n' +
        'Si el audio mezcla las dos cosas, elegí la primera que se menciona.'
    },
    { inline_data: { mime_type: mime || 'audio/ogg', data: base64 } }
  ], ESQUEMA_AUDIO_);
  if (!r) return null;

  var tipo = String(r.tipo || '').toLowerCase();
  var out = { tipo: 'nada', transcripcion: String(r.transcripcion || '').trim() };
  if (tipo === 'agenda') {
    out.tipo = 'agenda';
    out.agenda = normalizarAgendaIA_(r, hoy);
  } else if (tipo === 'gasto') {
    out.tipo = 'gasto';
    out.gasto = normalizarSalidaIA_(r, categorias, hoy);   // null si no hay monto
  }
  return out;
}

/**
 * Valida lo que dijo Gemini antes de agendar: si la fecha no existe, ya pasó o
 * quedó dudosa, mejor preguntar que agendar mal. { ok, titulo, fecha, hora, motivo }.
 */
function normalizarAgendaIA_(r, hoy) {
  var ahora = partesAhora_(hoy || new Date());
  var titulo = limpiarTituloAgenda_(r.titulo || '');
  // Un modelo chico a veces escribe su razonamiento en el título. Si no parece un título, no se usa.
  var tituloRaro = titulo.length > 60 || titulo.split(/\s+/).length > 8 || /\d{4}-\d{2}-\d{2}|fecha|dudos/i.test(titulo);
  var fecha = String(r.fecha || '').trim();
  var m = fecha.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  var geminiCerro = !r.fechaDudosa && m && ymdValido_(+m[1], +m[2], +m[3]);

  // Respaldo: las reglas de siempre sobre lo que Gemini transcribió. Entienden "mañana",
  // "el jueves a las diez", "21 horas", y no dependen de que el modelo cierre bien el JSON.
  if (!geminiCerro || tituloRaro) {
    var p = parsearAgenda_(r.transcripcion || '', hoy);
    // Solo si la transcripción trae un día de verdad: con solo una hora, las reglas inventarían hoy o mañana.
    if (p.ok && p.tieneFecha) {
      if (!geminiCerro) return { ok: true, titulo: p.titulo, fecha: p.fecha, hora: p.hora, tieneHora: !!p.hora, deRespaldo: true };
      titulo = p.titulo;
    }
    if (!geminiCerro) return { ok: false, titulo: tituloRaro ? 'Recordatorio' : titulo, motivo: 'sin-fecha' };
    if (tituloRaro) titulo = limpiarTituloAgenda_(titulo.split(/\s+/).slice(0, 5).join(' '));
  }
  var hm = String(r.hora || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  var hora = (hm && +hm[1] <= 23 && +hm[2] <= 59) ? pad2_(+hm[1]) + ':' + hm[2] : '';
  if (fecha < ahora.ymd || (fecha === ahora.ymd && hora && +hm[1] * 60 + +hm[2] <= ahora.min)) {
    return { ok: false, titulo: titulo, fecha: fecha, hora: hora, motivo: 'pasado' };
  }
  return { ok: true, titulo: titulo, fecha: fecha, hora: hora, tieneHora: !!hora };
}

/**
 * Un audio que responde a "✏️ Cambiar". Devuelve { transcripcion, entendido,
 * fecha, hora, titulo } o null. Con campo "fecha" solo trae lo que el audio
 * menciona: si dice "a las 11" y nada más, la fecha viene vacía y se conserva.
 */
function iaAudioACambio_(base64, mime, hoy, campo, it) {
  if (!hayIA_()) return null;
  var pedido = campo === 'titulo'
    ? 'Quiere cambiar el TÍTULO. Poné el nuevo título en "titulo" (2 a 5 palabras) y entendido en true.'
    : 'Quiere cambiar la FECHA y/u HORA. "fecha" (yyyy-MM-dd) solo si menciona un día; "hora" (HH:mm, 24 horas) ' +
      'solo si menciona una hora; lo que no mencione, vacío. "a las 5" sin aclarar es de la tarde. ' +
      'Entendido en true si trae al menos uno de los dos.';
  var r = llamarGemini_([
    {
      text: 'Sos un asistente de agenda de alguien que vive en Argentina. Hoy es ' + hoyConDiaPrompt_(hoy) + '.\n' +
        'El evento actual es "' + it.titulo + '", el ' + it.fecha + (it.hora ? ' a las ' + it.hora : ' sin hora') + '.\n' +
        pedido + '\nSi el audio habla de otra cosa (por ejemplo un gasto), poné entendido en false. ' +
        'Siempre transcribilo en "transcripcion".'
    },
    { inline_data: { mime_type: mime || 'audio/ogg', data: base64 } }
  ], {
    type: 'OBJECT',
    properties: {
      transcripcion: { type: 'STRING' }, entendido: { type: 'BOOLEAN' },
      fecha: { type: 'STRING' }, hora: { type: 'STRING' }, titulo: { type: 'STRING' }
    },
    required: ['transcripcion', 'entendido']
  });
  return r || null;
}

/** Lee la foto de un ticket / comprobante. */
function iaTicketAGasto_(base64, mime, categorias, hoy) {
  if (!hayIA_()) return null;
  var r = llamarGemini_([
    {
      text: contextoPrompt_(categorias, hoy) +
        '\nEsta es la foto de un ticket o comprobante. Extraé el TOTAL final (no los items sueltos, ' +
        'no el subtotal), el comercio como descripción y la fecha del ticket si se ve.'
    },
    { inline_data: { mime_type: mime || 'image/jpeg', data: base64 } }
  ], ESQUEMA_GASTO_);
  return normalizarSalidaIA_(r, categorias, hoy);
}

function normalizarSalidaIA_(r, categorias, hoy) {
  if (!r || !r.monto || isNaN(Number(r.monto))) return null;
  var fecha;
  if (r.fecha && /^\d{4}-\d{2}-\d{2}$/.test(r.fecha)) fecha = new Date(r.fecha + 'T12:00:00');
  else fecha = hoy ? new Date(hoy.getTime()) : new Date();

  var nombres = categorias.map(function (c) { return c.nombre; });
  var cat = (r.categoria && nombres.indexOf(r.categoria) >= 0)
    ? catPorNombre_(r.categoria, categorias)
    : categorizarObj_(r.descripcion || '', categorias);

  var personas = leerPersonas_();
  var persona = '';
  personas.forEach(function (p) {
    if (r.persona && normalizar_(r.persona) === normalizar_(p.nombre)) persona = p.nombre;
    if (!persona && cat && cat.tipo && cat.tipo === p.tipo) persona = p.nombre;
  });

  var tipo = cat ? cat.tipo : '';
  var cuotas = parseInt(r.cuotas, 10);
  if (!(cuotas >= 2 && cuotas <= 60)) cuotas = 0;
  return {
    ok: true,
    cuotas: cuotas,
    monto: Math.abs(Math.round(Number(r.monto) * 100) / 100),
    moneda: (r.moneda === 'USD') ? 'USD' : MONEDA_DEFAULT,
    fecha: fecha,
    categoria: cat ? cat.nombre : '',
    tipo: tipo,
    persona: persona,
    esIngreso: r.esIngreso === true || (tipo && tipo.indexOf('01.') === 0),
    descripcion: String(r.descripcion || '').trim(),
    medio: (r.medio && MEDIOS.indexOf(r.medio) >= 0) ? r.medio : '',
    confianza: 'ia'
  };
}

/**
 * Parser combinado: primero reglas (instantáneo y gratis), IA solo si hace falta.
 */
function interpretarTexto_(texto, categorias, hoy) {
  var opts = {
    categorias: categorias, personas: leerPersonas_(),
    hoy: hoy, monedaDefault: MONEDA_DEFAULT
  };
  var r = parsearGasto_(texto, opts);
  if (r.ok && r.categoria && r.descripcion) return r;

  var ia = iaParsearTexto_(texto, categorias, hoy);
  if (ia) return ia;

  if (r.ok) {
    r.categoria = r.categoria || CATEGORIA_OTROS;
    r.tipo = r.tipo || tipoDeCategoria_(r.categoria, categorias);
    return r;
  }
  return r;
}
