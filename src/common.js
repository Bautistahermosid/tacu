import { fmtDate } from './parser.js';
import { icon } from './icons.js';

export const KIND = {
  nota: { icon: 'nota', label: 'Nota' },
  tarea: { icon: 'tarea', label: 'Tarea' },
  evento: { icon: 'evento', label: 'Evento' },
  clave: { icon: 'clave', label: 'Clave' },
  imagen: { icon: 'imagen', label: 'Imagen' },
  archivo: { icon: 'archivo', label: 'Archivo' },
};

const WD = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const MO = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
export const MONTHS_LONG = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

export const escapeHtml = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const todayStr = () => fmtDate(new Date());
const parseD = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const diffDays = (s) => Math.round((parseD(s) - parseD(todayStr())) / 86400000);

export function friendlyDate(date, time) {
  if (!date) return '';
  const n = diffDays(date);
  const d = parseD(date);
  let label;
  if (n === 0) label = 'hoy';
  else if (n === 1) label = 'mañana';
  else if (n === -1) label = 'ayer';
  else if (n > 1 && n < 7) label = `${WD[d.getDay()]} ${d.getDate()}`;
  else label = `${WD[d.getDay()]} ${d.getDate()} ${MO[d.getMonth()]}${d.getFullYear() !== new Date().getFullYear() ? ' ' + d.getFullYear() : ''}`;
  return time ? `${label} ${time}` : label;
}

export function friendlyDayHeader(date) {
  const n = diffDays(date);
  const d = parseD(date);
  const base = `${['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'][d.getDay()]} ${d.getDate()} de ${MONTHS_LONG[d.getMonth()].toLowerCase()}`;
  if (n === 0) return `Hoy · ${base}`;
  if (n === 1) return `Mañana · ${base}`;
  return base;
}

export function relativeCreated(iso) {
  const d = new Date(iso);
  const mins = Math.round((Date.now() - d) / 60000);
  if (mins < 1) return 'recién';
  if (mins < 60) return `hace ${mins} min`;
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const n = diffDays(fmtDate(d));
  if (n === 0) return `hoy ${hm}`;
  if (n === -1) return `ayer ${hm}`;
  return `${d.getDate()} ${MO[d.getMonth()]} ${hm}`;
}

export const isOverdue = (n) => !n.done && n.due_date && n.due_date < todayStr();

/** Chips de vista previa de lo que entendió el parser. */
export function previewChips(parsed, categories) {
  const cat = categories.find((c) => c.name === parsed.category);
  const color = cat?.color || '#8b8b8b';
  const k = KIND[parsed.kind];
  let html = `<span class="chip" style="--c:${color}">${escapeHtml(parsed.category)}${cat ? '' : ' <small>(nueva)</small>'}</span>`;
  html += `<span class="chip ghost">${icon(k.icon, 'sm')} ${k.label}</span>`;
  if (parsed.due_date) html += `<span class="chip ghost">${icon('reloj', 'sm')} ${escapeHtml(friendlyDate(parsed.due_date, parsed.due_time))}</span>`;
  if (parsed.kind === 'clave') html += `<span class="hint-inline">Se guarda oculta. Tip: anotá también de qué es la clave.</span>`;
  return html;
}

// ---------- Origen (de qué app o sitio vino algo) ----------
// Sitios que se reconocen por el título de la ventana del navegador.
const SITES = [
  ['youtube', 'YouTube'], ['whatsapp', 'WhatsApp'], ['claude', 'Claude'], ['chatgpt', 'ChatGPT'],
  ['gmail', 'Gmail'], ['github', 'GitHub'], ['gitlab', 'GitLab'], ['stack overflow', 'Stack Overflow'],
  ['google docs', 'Google Docs'], ['documentos de google', 'Google Docs'], ['hojas de cálculo', 'Google Sheets'],
  ['google sheets', 'Google Sheets'], ['google drive', 'Google Drive'], ['mercado libre', 'Mercado Libre'],
  ['instagram', 'Instagram'], ['facebook', 'Facebook'], ['reddit', 'Reddit'], ['notion', 'Notion'],
  ['figma', 'Figma'], ['linkedin', 'LinkedIn'], ['telegram', 'Telegram'], ['discord', 'Discord'],
  ['spotify', 'Spotify'], ['outlook', 'Outlook'], ['twitch', 'Twitch'], ['wikipedia', 'Wikipedia'],
  ['vercel', 'Vercel'], ['netlify', 'Netlify'], ['supabase', 'Supabase'], ['jira', 'Jira'], ['trello', 'Trello'],
];
// Nombres lindos para las aplicaciones (por la "clase" de la ventana en KDE).
const APPS = {
  firefox: 'Firefox', 'brave-browser': 'Brave', brave: 'Brave', 'google-chrome': 'Chrome', chromium: 'Chromium',
  'chromium-browser': 'Chromium', vivaldi: 'Vivaldi', 'microsoft-edge': 'Edge', zen: 'Zen',
  'org.kde.dolphin': 'Dolphin', 'org.kde.konsole': 'Konsole', 'org.kde.kate': 'Kate', 'org.kde.okular': 'Okular',
  'org.kde.spectacle': 'Spectacle', 'org.kde.gwenview': 'Gwenview', 'org.kde.kwrite': 'KWrite',
  code: 'VS Code', 'code-oss': 'VS Code', codium: 'VSCodium', 'dev.zed.zed': 'Zed', cursor: 'Cursor',
  'org.telegram.desktop': 'Telegram', discord: 'Discord', vesktop: 'Discord', spotify: 'Spotify', obsidian: 'Obsidian',
  'com.anthropic.claude': 'Claude', claude: 'Claude', 'libreoffice-writer': 'LibreOffice Writer',
  'libreoffice-calc': 'LibreOffice Calc', 'org.gnome.nautilus': 'Archivos', steam: 'Steam', 'org.keepassxc.keepassxc': 'KeePassXC',
};
const BROWSERS = /firefox|brave|chrom|vivaldi|edge|zen|librewolf|opera|epiphany|falkon/;

/** { label, title } legible a partir de la app y el título de la ventana, o null si no hay origen. */
export function sourceInfo(app, title) {
  if (!app) return null;
  const a = String(app).toLowerCase();
  const t = String(title || '');
  const tl = t.toLowerCase();
  let label = APPS[a] || APPS[a.split('.').pop()] || (a.split('.').pop().replace(/[-_]/g, ' ').replace(/^./, (c) => c.toUpperCase()));
  if (BROWSERS.test(a) || a.includes('claude')) {
    const site = SITES.find(([k]) => tl.includes(k));
    if (site) label = site[1];
  }
  // El título sin el nombre del navegador al final ("… — Mozilla Firefox")
  const clean = t.replace(/\s+[—–-]\s+(Mozilla Firefox|Brave|Google Chrome|Chromium|Vivaldi|Microsoft Edge|Zen Browser)$/i, '').trim();
  return { label, title: clean && clean !== label ? clean : '' };
}

export function sourceChip(app, title, prefix = 'desde') {
  const s = sourceInfo(app, title);
  if (!s) return '';
  const tip = s.title ? ` title="${escapeHtml(s.title)}"` : '';
  const short = s.title.length > 48 ? s.title.slice(0, 46) + '…' : s.title;
  return `<span class="source"${tip}>${prefix} <b>${escapeHtml(s.label)}</b>${short ? ` · ${escapeHtml(short)}` : ''}</span>`;
}
