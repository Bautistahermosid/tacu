// Parser de lenguaje natural (español rioplatense) para notas rápidas.
// Detecta fecha/hora, tipo de nota y categoría usando reglas locales (sin internet).

const DAYS = { domingo: 0, lunes: 1, martes: 2, miercoles: 3, jueves: 4, viernes: 5, sabado: 6 };
const MONTHS = {
  enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8,
  septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12,
};
const NUMS = {
  un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8,
  nueve: 9, diez: 10, once: 11, doce: 12, quince: 15, veinte: 20, treinta: 30,
};
const NUM = `(\\d{1,3}|${Object.keys(NUMS).join('|')})`;
const HOUR = `(?<h>\\d{1,2}|${Object.keys(NUMS).filter((k) => NUMS[k] <= 12).join('|')})`;
const TAIL = `(?:\\s*(?:hs|h|horas)\\b)?(?:\\s*(?<ap>am|pm)\\b)?(?:\\s*(?:de la|a la|por la) (?<per>manana|tarde|noche))?`;

const SECRET = ['clave', 'contrasena', 'password', 'passwd', 'pass', 'pin', 'token', 'api key', 'apikey', 'secret'];
const EVENT = [
  'turno', 'reunion', 'cita', 'cumple', 'medico', 'dentista', 'odontologo', 'entrevista', 'partido',
  'vuelo', 'clase', 'examen', 'meet', 'llamada', 'evento', 'cena', 'almuerzo', 'consulta',
];
const TASK = [
  'tengo que', 'tenemos que', 'hay que', 'acordarme', 'recordar', 'recordame', 'no olvidar', 'no me olvide',
  'falta', 'pendiente', 'comprar', 'llamar', 'pagar', 'enviar', 'mandar', 'arreglar', 'cambiar', 'revisar',
  'sacar', 'hacer', 'terminar', 'buscar', 'averiguar', 'todo', 'agregar', 'sacar', 'corregir', 'implementar',
];

export function norm(s) {
  return String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}
const pad = (n) => String(n).padStart(2, '0');
export const fmtDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const fmtTime = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const toNum = (x) => (/^\d+$/.test(x) ? parseInt(x, 10) : NUMS[x]);
const day0 = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d, n) => { const r = day0(d); r.setDate(r.getDate() + n); return r; };
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** ¿Aparece la palabra/frase clave? Las claves largas matchean como prefijo (front → frontend). */
export function hasWord(w, kw) {
  const k = norm(kw).trim();
  if (!k) return false;
  const end = k.length >= 5 ? '' : '(?![a-z0-9])';
  return new RegExp(`(?<![a-z0-9])${esc(k)}${end}`).test(w);
}

function validDate(y, m, d) {
  const r = new Date(y, m - 1, d);
  return r.getMonth() === m - 1 && r.getDate() === d ? r : null;
}

function findDate(w, now) {
  const today = day0(now);
  let m;

  // "en 3 días", "dentro de dos semanas", "en 20 minutos"
  m = w.match(new RegExp(`\\b(?:en|dentro de) ${NUM} (minutos?|horas?|dias?|semanas?|mes(?:es)?)\\b`));
  if (m) {
    const n = toNum(m[1]);
    const u = m[2];
    if (u.startsWith('minuto')) return { exact: new Date(now.getTime() + n * 60000) };
    if (u.startsWith('hora')) return { exact: new Date(now.getTime() + n * 3600000) };
    if (u.startsWith('dia')) return { date: addDays(today, n) };
    if (u.startsWith('semana')) return { date: addDays(today, 7 * n) };
    const r = new Date(today); r.setMonth(r.getMonth() + n); return { date: r };
  }
  if (/\bpasado manana\b/.test(w)) return { date: addDays(today, 2) };
  if (/\bmanana\b/.test(w)) return { date: addDays(today, 1) };
  if (/\b(hoy|esta noche|esta tarde|hoy mismo)\b/.test(w)) return { date: today };
  if (/\b(la semana que viene|la proxima semana|la semana proxima)\b/.test(w)) {
    const diff = ((1 - today.getDay() + 7) % 7) || 7;
    return { date: addDays(today, diff) };
  }
  if (/\b(el mes que viene|el proximo mes|el mes proximo)\b/.test(w)) {
    return { date: new Date(today.getFullYear(), today.getMonth() + 1, 1) };
  }
  m = w.match(/\b(lunes|martes|miercoles|jueves|viernes|sabado|domingo)\b/);
  if (m) {
    const diff = ((DAYS[m[1]] - today.getDay() + 7) % 7) || 7;
    return { date: addDays(today, diff) };
  }
  // 15/12, 15/12/26, 15-12-2026
  m = w.match(/\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/);
  if (m) {
    let y = m[3] ? parseInt(m[3], 10) : today.getFullYear();
    if (y < 100) y += 2000;
    let d = validDate(y, +m[2], +m[1]);
    if (d && !m[3] && d < today) d = validDate(y + 1, +m[2], +m[1]);
    if (d) return { date: d };
  }
  // 15 de diciembre (de 2027)
  m = w.match(new RegExp(`\\b(\\d{1,2}) de (${Object.keys(MONTHS).join('|')})(?: de (\\d{4}))?\\b`));
  if (m) {
    const y = m[3] ? +m[3] : today.getFullYear();
    let d = validDate(y, MONTHS[m[2]], +m[1]);
    if (d && !m[3] && d < today) d = validDate(y + 1, MONTHS[m[2]], +m[1]);
    if (d) return { date: d };
  }
  // "el 15", "el dia 3"
  m = w.match(/\bel (?:dia )?(\d{1,2})\b(?![:.]\d|\s*(?:hs|h|am|pm)\b)/);
  if (m) {
    const n = +m[1];
    let d = validDate(today.getFullYear(), today.getMonth() + 1, n);
    if (!d || d < today) {
      const nx = new Date(today.getFullYear(), today.getMonth() + 1, 1);
      d = validDate(nx.getFullYear(), nx.getMonth() + 1, n);
    }
    if (d) return { date: d };
  }
  return null;
}

function findTime(w) {
  if (/\bal mediodia\b/.test(w)) return { h: 12, mi: 0 };
  const patterns = [
    new RegExp(`\\b(?:a las?|tipo(?: las?)?|sobre las|para las|a eso de las|desde las) ${HOUR}(?:[:.](?<mi>\\d{2}))?${TAIL}`),
    new RegExp(`\\b(?<h>\\d{1,2}):(?<mi>\\d{2})${TAIL}`),
    new RegExp(`\\b(?<h>\\d{1,2})\\s*(?:hs|h|(?<ap>am|pm))\\b(?:\\s*(?:de la|a la|por la) (?<per>manana|tarde|noche))?`),
  ];
  for (const re of patterns) {
    const m = w.match(re);
    if (!m) continue;
    let h = toNum(m.groups.h);
    const mi = m.groups.mi ? +m.groups.mi : 0;
    const { ap, per } = m.groups;
    if (h > 23 || mi > 59) continue;
    if (ap === 'pm' && h < 12) h += 12;
    if (ap === 'am' && h === 12) h = 0;
    if ((per === 'tarde' || per === 'noche') && h < 12) h += 12;
    if (!ap && !per && h >= 1 && h <= 6) h += 12; // "a las 3" → 15:00
    return { h, mi };
  }
  if (/\b(?:a la|por la) manana\b/.test(w)) return { h: 9, mi: 0 };
  if (/\b(?:a la|por la|esta) tarde\b/.test(w)) return { h: 15, mi: 0 };
  if (/\b(?:a la|por la|esta) noche\b/.test(w)) return { h: 21, mi: 0 };
  return null;
}

function looksLikeSecret(text, w) {
  if (!SECRET.some((k) => hasWord(w, k))) return false;
  if (/[:=]\s*\S/.test(text)) return true;
  return text.split(/\s+/).some((t) => t.length >= 6 && /\d/.test(t) && /[a-z]/i.test(t));
}

/**
 * Analiza una nota.
 * @param {string} text
 * @param {{name:string, keywords:string}[]} categories
 * @param {Date} now
 */
export function parseNote(text, categories = [], now = new Date()) {
  const w = norm(text).replace(/@/g, ' ');
  // Para buscar "mañana" (día) ignoramos "a la mañana" (momento del día).
  const wDate = w.replace(/\b(?:a la|por la|de la) manana\b/g, ' ');

  let due_date = null;
  let due_time = null;
  const found = findDate(wDate, now);
  const time = findTime(w);
  if (found?.exact) {
    due_date = fmtDate(found.exact);
    due_time = fmtTime(found.exact);
  } else if (found?.date) {
    due_date = fmtDate(found.date);
    if (time) due_time = `${pad(time.h)}:${pad(time.mi)}`;
  } else if (time) {
    const t = new Date(now.getFullYear(), now.getMonth(), now.getDate(), time.h, time.mi);
    due_date = fmtDate(t <= now ? addDays(now, 1) : t);
    due_time = `${pad(time.h)}:${pad(time.mi)}`;
  }

  // Tipo
  let kind = 'nota';
  if (!due_date && looksLikeSecret(text, w)) kind = 'clave';
  else if (due_date && EVENT.some((k) => hasWord(w, k))) kind = 'evento';
  else if (due_date || TASK.some((k) => hasWord(w, k))) kind = 'tarea';

  // Categoría: #hashtag > palabras clave > General
  let category = null;
  let forced = false;
  const tag = text.match(/#([\p{L}\d_-]+)/u);
  if (tag) {
    const t = norm(tag[1]);
    const existing = categories.find((c) => norm(c.name) === t);
    category = existing ? existing.name : tag[1].charAt(0).toUpperCase() + tag[1].slice(1);
    forced = true;
  }
  if (!category && kind === 'clave' && categories.some((c) => c.name === 'Claves')) category = 'Claves';
  if (!category) {
    let best = 0;
    for (const c of categories) {
      const score = String(c.keywords || '').split(',').filter((k) => hasWord(w, k)).length;
      if (score > best) { best = score; category = c.name; }
    }
  }
  return { category: category || 'General', forced, kind, due_date, due_time };
}

/** Separa un texto de clave en { before, secret } para poder ocultar solo el valor. */
export function splitSecret(text) {
  const m = text.match(/^(.*?[:=]\s*)(\S.*)$/s);
  if (m) return { before: m[1], secret: m[2] };
  const tokens = text.split(/(\s+)/);
  const i = tokens.findIndex((t) => t.length >= 6 && /\d/.test(t) && /[a-z]/i.test(t));
  if (i < 0) return { before: text, secret: '' };
  return { before: tokens.slice(0, i).join(''), secret: tokens[i], after: tokens.slice(i + 1).join('') };
}
