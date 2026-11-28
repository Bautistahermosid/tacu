// Nido de Tacu: una isla arriba al centro de la pantalla.
// - En reposo: la cabecita de Tacu (clic = abrir el lanzador para anotar).
// - Al copiar algo: «¿Lo guardo?» con una vista previa. Se va sola a los pocos segundos.
// - Al arrastrarle archivos: Tacu tiene hambre; al soltarlos, se come las lombrices (= los guarda).
import { api, inTauri } from './api.js';
import { parseNote, splitSecret } from './parser.js';
import { previewChips, escapeHtml as h, sourceChip } from './common.js';

const body = document.body;
const $ = (id) => document.getElementById(id);
const ASK_MS = 7000;
let cats = [];
let current = null;
let timer = null;

function setMode(mode) {
  body.dataset.mode = mode;
  api.nestMode(mode);
}
function idle() { clearTimeout(timer); current = null; setMode('idle'); }

// Lombriz dibujada a mano (cada archivo es una).
const WORM = `<svg class="worm" viewBox="0 0 50 30" fill="none" stroke="#2d2d2d" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M4 20c4-9 9-9 12-1s8 8 11-1 8-9 11 0 6 6 8 1" stroke="#c96f7b" stroke-width="7"/>
  <path d="M4 20c4-9 9-9 12-1s8 8 11-1 8-9 11 0 6 6 8 1"/>
  <path d="M15 14.5v4M26 17.5v4M37 12.5v4" stroke-width="1.4"/>
  <circle cx="45.6" cy="17.6" r=".9" fill="#2d2d2d"/></svg>`;
const worms = (n) => WORM.repeat(Math.max(1, Math.min(5, n)));
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// ---------- ¿Lo guardo? ----------
async function ask(clip) {
  cats = await api.categories();
  current = clip;
  let html = '';
  if (clip.kind === 'imagen') {
    $('ask-title').textContent = '¿Guardo esta imagen?';
    html = `<img class="thumb" src="${api.fileSrc(clip.file)}" alt="">`;
  } else if (clip.kind === 'archivos') {
    const names = clip.text.split('\n').map((p) => p.split('/').pop());
    $('ask-title').textContent = names.length === 1 ? '¿Guardo este archivo?' : `¿Guardo estos ${names.length} archivos?`;
    html = `<div class="preview-box">${h(names.join(' · '))}</div>`;
  } else {
    const p = parseNote(clip.text, cats);
    $('ask-title').textContent = '¿Lo guardo?';
    const shown = p.kind === 'clave' ? (splitSecret(clip.text).before + '••••••') : clip.text.trim();
    html = `<div class="preview-box">${h(shown.slice(0, 220))}</div><div class="chips">${previewChips(p, cats).replace(/<span class="hint-inline">.*?<\/span>/, '')}</div>`;
  }
  $('ask-body').innerHTML = html + (clip.source_app ? `<div class="src">${sourceChip(clip.source_app, clip.source_title, 'de')}</div>` : '');
  const t = $('timer');
  t.style.animation = 'none'; void t.offsetWidth;
  t.style.animation = `shrink ${ASK_MS}ms linear forwards`;
  setMode('ask');
  clearTimeout(timer);
  timer = setTimeout(idle, ASK_MS);
}
const style = document.createElement('style');
style.textContent = '@keyframes shrink { from { transform: scaleX(1); } to { transform: scaleX(0); } }';
document.head.append(style);

// Pasar el mouse por encima pausa la cuenta regresiva.
$('pill').addEventListener('mouseenter', () => { if (body.dataset.mode === 'ask') clearTimeout(timer); });
$('pill').addEventListener('mouseleave', () => { if (body.dataset.mode === 'ask') timer = setTimeout(idle, 2500); });

$('yes').addEventListener('click', async (e) => {
  e.stopPropagation();
  const clip = current; if (!clip) return;
  clearTimeout(timer);
  try {
    if (clip.kind === 'texto') {
      const p = parseNote(clip.text, cats);
      await api.add({ text: clip.text.trim(), category: p.category, kind: p.kind, due_date: p.due_date, due_time: p.due_time, source_app: clip.source_app, source_title: clip.source_title });
      await api.markClipSaved(clip.id);
      $('eat-title').textContent = `¡Guardado en ${p.category}!`;
      $('eat-sub').textContent = '';
      $('worms').innerHTML = '';
      setMode('eat');
      setTimeout(idle, 1100);
    } else {
      const n = clip.kind === 'archivos' ? clip.text.split('\n').length : 1;
      $('worms').innerHTML = worms(n);
      setMode('drag');
      await api.clipToNote(clip.id);
      eaten(n);
    }
  } catch (e) {
    $('ask-title').textContent = 'No pude guardarlo';
    $('ask-body').textContent = String(e);
    timer = setTimeout(idle, 3000);
  }
});
// «Ahora no» solo cierra: no tiene que llegar al clic de la pastilla (que abre el lanzador).
$('no').addEventListener('click', (e) => { e.stopPropagation(); idle(); });

// ---------- Comer archivos ----------
function hungry(count) {
  clearTimeout(timer);
  $('eat-title').textContent = '¡Dámelo, tengo hambre!';
  $('eat-sub').textContent = `Soltá ${count === 1 ? 'el archivo' : `los ${count} archivos`} acá`;
  $('worms').innerHTML = worms(count);
  setMode('drag');
}
function eaten(count) {
  $('eat-title').textContent = '¡Ñam!';
  $('eat-sub').textContent = `Guardé ${plural(count, 'archivo', 'archivos')} en Archivos`;
  if (!$('worms').innerHTML) $('worms').innerHTML = worms(count);
  setMode('eat');
  clearTimeout(timer);
  timer = setTimeout(idle, 1800);
}

$('pill').addEventListener('click', (e) => {
  if (body.dataset.mode === 'idle' && inTauri) window.__TAURI__.core.invoke('show_capture');
  e.stopPropagation();
});

api.onEvent('clip-new', (clip) => ask(clip));
api.onEvent('nest-drag', (count) => hungry(count || 1));
api.onEvent('nest-leave', () => { if (body.dataset.mode === 'drag') idle(); });
api.onEvent('files-eaten', (count) => eaten(count || 1));
api.onEvent('files-error', (msg) => { $('eat-title').textContent = 'Uy, no pude'; $('eat-sub').textContent = String(msg); setMode('eat'); timer = setTimeout(idle, 3000); });

// Demo en el navegador: teclas 1-4 muestran cada estado.
if (!inTauri) {
  const d = document.createElement('div'); d.className = 'demo';
  d.textContent = 'demo: 1 reposo · 2 texto · 3 imagen · 4 arrastrar · 5 comer';
  document.body.append(d);
  document.addEventListener('keydown', (e) => {
    if (e.key === '1') idle();
    if (e.key === '2') ask({ id: 1, kind: 'texto', text: 'mañana 10hs turno con el dentista en la calle Corrientes', source_app: 'brave-browser', source_title: 'Dentista Centro - Turnos online - Brave' });
    if (e.key === '3') ask({ id: 2, kind: 'imagen', file: 'assets/tacu-rama.png' });
    if (e.key === '4') hungry(3);
    if (e.key === '5') eaten(3);
  });
}
body.dataset.mode = 'idle';
