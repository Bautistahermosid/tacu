// Ventana tipo lanzador: escribir y Enter para anotar; abajo, lo del día (o lo que coincide con lo que escribís).
import { api, inTauri } from './api.js';
import { parseNote, norm } from './parser.js';
import { previewChips, friendlyDate, escapeHtml as h, todayStr, isOverdue, sourceChip } from './common.js';
import { icon } from './icons.js';

const t = document.getElementById('t');
const chips = document.getElementById('chips');
const listEl = document.getElementById('list');
const keysEl = document.getElementById('keys');
let cats = [];
let notes = [];
let rows = [];
let active = 0;
let hadFocus = false;
/** Ventana en la que estabas al abrir el lanzador: queda guardada con la nota. */
let source = null;

const KEYS_WRITE = '<span><kbd>Enter</kbd> anotar</span><span><kbd>Ctrl+V</kbd> pegar imagen</span><span><kbd>↓</kbd> ir a la lista</span><span><kbd>Ctrl+O</kbd> abrir Tacu</span><span><kbd>Esc</kbd> cerrar</span>';
const KEYS_LIST = '<span><kbd>↑↓</kbd> mover</span><span><kbd>x</kbd> hecha</span><span><kbd>Enter</kbd> abrir Tacu</span><span><kbd>Esc</kbd> volver a escribir</span>';

async function refresh() {
  [cats, notes] = await Promise.all([api.categories(), api.notes()]);
  draw();
}
const catColor = (name) => cats.find((c) => c.name === name)?.color || '#8b8b8b';

function draw() {
  const q = t.value.trim();
  if (!t.disabled) chips.innerHTML = q ? previewChips(parseNote(q, cats), cats) : '';
  const today = todayStr();
  let title;
  if (q.length >= 3) {
    const terms = norm(q).split(/\s+/).filter((w) => w.length > 2);
    rows = notes.filter((n) => terms.some((w) => norm(n.text).includes(w))).slice(0, 8);
    title = rows.length ? 'Ya anotado, parecido' : '';
  } else {
    rows = notes.filter((n) => !n.done && n.due_date && n.due_date <= today)
      .sort((a, b) => (a.due_date + (a.due_time || '99')).localeCompare(b.due_date + (b.due_time || '99')));
    title = 'Para hoy';
  }
  active = Math.min(active, Math.max(0, rows.length - 1));
  if (!rows.length) {
    listEl.innerHTML = q.length >= 3 ? '' : `<div class="none"><img src="assets/tacu-rama.png" alt=""><span>Nada pendiente para hoy.</span></div>`;
  } else {
    listEl.innerHTML = `<h3>${title}</h3>` + rows.map((n, i) => {
      const when = n.due_date ? friendlyDate(n.due_date, n.due_time) : '';
      const text = n.kind === 'clave' ? n.text.replace(/([:=]\s*).+$/, '$1••••') : n.text;
      return `<div class="row ${n.done ? 'done' : ''} ${i === active ? 'active' : ''}" role="option" data-i="${i}">
        <input type="checkbox" class="check" tabindex="-1" ${n.done ? 'checked' : ''} aria-label="Hecha">
        <span class="chip" style="--c:${catColor(n.category)}">${h(n.category)}</span>
        <span class="t">${h(text)}</span><span class="w ${isOverdue(n) ? 'late' : ''}">${h(when)}</span></div>`;
    }).join('');
  }
  keysEl.innerHTML = (document.activeElement === listEl ? KEYS_LIST : KEYS_WRITE) +
    (source ? `<span class="from">${sourceChip(source.app, source.title, 'anotando desde')}</span>` : '');
}

function reset() {
  t.value = ''; active = 0; t.disabled = false;
  refresh();
  setTimeout(() => t.focus(), 30);
}
const hide = () => { hadFocus = false; api.hideCapture(); };
const openMain = () => { hide(); if (inTauri) window.__TAURI__.core.invoke('show_main'); };
async function toggleDone(i) {
  const n = rows[i]; if (!n) return;
  n.done = !n.done;
  draw();
  await api.update(n);
}
function focusList() { if (!rows.length) return; listEl.focus(); draw(); listEl.querySelector('.active')?.scrollIntoView({ block: 'nearest' }); }

t.addEventListener('input', () => { active = 0; draw(); });
// Ctrl+V con una imagen: se guarda como nota con imagen (el texto escrito queda como descripción).
t.addEventListener('paste', async (e) => {
  const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'));
  if (!item) return;
  e.preventDefault();
  const b64 = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.readAsDataURL(item.getAsFile()); });
  const text = t.value.trim();
  const p = text ? parseNote(text, cats) : null;
  const cat = p && p.category !== 'General' ? p.category : 'Archivos';
  await api.saveImage(b64, item.type, text, cat);
  t.disabled = true;
  chips.innerHTML = `<span class="saved-msg">${icon('imagen', 'sm')} Imagen guardada en <span class="chip" style="--c:${catColor(cat)}">${h(cat)}</span></span>`;
  setTimeout(() => { hide(); reset(); }, 750);
});
api.onEvent('files-eaten', (n) => {
  t.disabled = true;
  chips.innerHTML = `<span class="saved-msg">${icon('archivo', 'sm')} Guardé ${n} archivo${n === 1 ? '' : 's'} en Archivos</span>`;
  setTimeout(() => { t.disabled = false; chips.innerHTML = ''; refresh(); }, 1500);
});
t.addEventListener('keydown', async (e) => {
  if (e.key === 'Escape') { e.preventDefault(); return hide(); }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') { e.preventDefault(); return openMain(); }
  if (e.key === 'ArrowDown' && !t.value.includes('\n')) { e.preventDefault(); return focusList(); }
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    const text = t.value.trim();
    if (!text) return;
    const p = parseNote(text, cats);
    await api.add({ text, category: p.category, kind: p.kind, due_date: p.due_date, due_time: p.due_time, source_app: source?.app, source_title: source?.title });
    t.disabled = true;
    chips.innerHTML = `<span class="saved-msg">${icon('tarea', 'sm')} Anotado en <span class="chip" style="--c:${catColor(p.category)}">${h(p.category)}</span>${p.due_date ? ` ${icon('reloj', 'sm')} ${h(friendlyDate(p.due_date, p.due_time))}` : ''}</span>`;
    setTimeout(() => { hide(); reset(); }, 650);
  }
});
listEl.addEventListener('keydown', (e) => {
  const k = e.key;
  if (k === 'ArrowDown' || k === 'j') { e.preventDefault(); active = Math.min(rows.length - 1, active + 1); draw(); }
  else if (k === 'ArrowUp' || k === 'k') { e.preventDefault(); if (active === 0) { t.focus(); draw(); } else { active--; draw(); } }
  else if (k === 'x' || k === ' ') { e.preventDefault(); toggleDone(active); }
  else if (k === 'Enter') { e.preventDefault(); openMain(); }
  else if (k === 'Escape') { e.preventDefault(); t.focus(); draw(); }
  else if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'o') { e.preventDefault(); openMain(); }
  listEl.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
});
listEl.addEventListener('click', (e) => {
  const r = e.target.closest('[data-i]'); if (!r) return;
  active = +r.dataset.i;
  if (e.target.matches('.check')) { e.preventDefault(); toggleDone(active); } else { listEl.focus(); draw(); }
});
listEl.addEventListener('focus', draw);

// Si hacés clic en otra ventana, se esconde sola, como un lanzador.
window.addEventListener('focus', () => { hadFocus = true; });
window.addEventListener('blur', () => { if (hadFocus && !t.value.trim()) hide(); });

api.onEvent('capture-opened', (src) => { source = src || null; reset(); });
api.onChange(refresh);
reset();
