import { api, inTauri } from './api.js';
import { parseNote, norm, fmtDate, splitSecret } from './parser.js';
import {
  KIND, escapeHtml as h, todayStr, friendlyDate, friendlyDayHeader, relativeCreated,
  isOverdue, previewChips, MONTHS_LONG, sourceChip, sourceInfo,
} from './common.js';
import { icon } from './icons.js';

const S = {
  notes: [], cats: [], view: 'hoy', search: '',
  calMonth: (() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); })(),
  calDay: todayStr(), revealed: new Set(), editing: null, sel: null, showDone: false,
  clips: [],
};
const $ = (s) => document.querySelector(s);
const content = $('#content');
const quick = $('#quick');
const search = $('#search');
const preview = $('#preview');
const HINT = '<span><kbd>F1</kbd> ver atajos</span>';
const BIRD = { hoy: 'tacu-rama', proximos: 'tacu-vuela', todas: 'tacu-picotea', cat: 'tacu-picotea', search: 'tacu-frente', help: 'tacu-frente', clips: 'tacu-camina' };

async function load() {
  [S.notes, S.cats, S.clips] = await Promise.all([api.notes(), api.categories(), api.clips()]);
  render();
}

// ---------- Utilidades ----------
const catColor = (name) => S.cats.find((c) => c.name === name)?.color || '#8b8b8b';
const pending = (n) => !n.done;
const byDue = (a, b) => (a.due_date || '9').localeCompare(b.due_date || '9') || (a.due_time || '99').localeCompare(b.due_time || '99');
const isTyping = (el) => el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
const addDays = (s, n) => { const [y, m, d] = s.split('-').map(Number); return fmtDate(new Date(y, m - 1, d + n)); };

function toast(msg) {
  document.querySelectorAll('.toast').forEach((x) => x.remove());
  const t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = msg;
  document.body.append(t); setTimeout(() => t.remove(), 1900);
}
async function copy(text) {
  try { await navigator.clipboard.writeText(text); } catch {
    const ta = document.createElement('textarea'); ta.value = text; document.body.append(ta); ta.select();
    document.execCommand('copy'); ta.remove();
  }
  toast('Copiado al portapapeles');
}
async function saveNote(n, patch) {
  const updated = { ...n, ...patch };
  S.notes = S.notes.map((x) => (x.id === n.id ? updated : x));
  render();
  await api.update(updated);
}
const selectedNote = () => S.notes.find((n) => n.id === S.sel);

// ---------- Anotar (barra superior) ----------
function autosize(ta) { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 140) + 'px'; }
function parseForView(text) {
  const p = parseNote(text, S.cats);
  if (!p.due_date && S.view === 'calendario') { p.due_date = S.calDay; if (p.kind === 'nota') p.kind = 'tarea'; }
  if (!p.forced && p.category === 'General' && S.view.startsWith('cat:')) p.category = S.view.slice(4);
  return p;
}
quick.addEventListener('input', () => {
  autosize(quick);
  const t = quick.value.trim();
  preview.innerHTML = t ? previewChips(parseForView(t), S.cats) : HINT;
});
quick.addEventListener('keydown', async (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    const text = quick.value.trim();
    if (!text) return;
    const p = parseForView(text);
    const n = await api.add({ text, category: p.category, kind: p.kind, due_date: p.due_date, due_time: p.due_time });
    quick.value = ''; autosize(quick); preview.innerHTML = HINT;
    toast(`Anotado en ${p.category}${p.due_date ? ' · ' + friendlyDate(p.due_date, p.due_time) : ''}`);
    S.sel = n?.id ?? S.sel;
    await load();
  } else if (e.key === 'Escape' || (e.key === 'ArrowDown' && !quick.value)) {
    e.preventDefault(); quick.blur(); selectFirst();
  }
});
// Pegar una imagen (Ctrl+V) en el campo de anotar la guarda como nota con imagen.
async function pasteImage(e, input, after) {
  const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'));
  if (!item) return false;
  e.preventDefault();
  const blob = item.getAsFile();
  const b64 = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.readAsDataURL(blob); });
  const text = input.value.trim();
  const p = text ? parseNote(text, S.cats) : null;
  const n = await api.saveImage(b64, item.type, text, p && p.category !== 'General' ? p.category : 'Archivos');
  input.value = ''; autosize(input); preview.innerHTML = HINT;
  toast(`Imagen guardada en ${n?.category || 'Archivos'}`);
  after?.(n);
  return true;
}
quick.addEventListener('paste', (e) => pasteImage(e, quick, (n) => { S.sel = n?.id ?? S.sel; load(); }));
search.addEventListener('input', () => { S.search = search.value; S.sel = null; renderContent(); });
search.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.preventDefault(); if (search.value) { search.value = ''; S.search = ''; renderContent(); } search.blur(); selectFirst(); }
  if (e.key === 'Enter' || e.key === 'ArrowDown') { e.preventDefault(); search.blur(); selectFirst(); }
});

// ---------- Menú superior ----------
const VIEWS = [
  { id: 'hoy', label: 'Hoy', key: '1' },
  { id: 'proximos', label: 'Próximos', key: '2' },
  { id: 'calendario', label: 'Calendario', key: '3' },
  { id: 'todas', label: 'Todas', key: '4' },
];
function renderTabs() {
  const today = todayStr();
  const late = S.notes.filter(isOverdue).length;
  const counts = {
    hoy: S.notes.filter((n) => pending(n) && n.due_date === today).length + late,
    proximos: S.notes.filter((n) => pending(n) && n.due_date > today).length,
  };
  const inCat = S.view.startsWith('cat:') && !S.search;
  $('#tabs').innerHTML = VIEWS.map((v) =>
    `<button class="tab ${S.view === v.id && !S.search ? 'active' : ''}" data-view="${v.id}" aria-keyshortcuts="${v.key}">
      ${v.label}${counts[v.id] ? `<span class="count ${v.id === 'hoy' && late ? 'warn' : ''}">${counts[v.id]}</span>` : ''}<kbd>${v.key}</kbd></button>`).join('') +
    `<button class="tab ${inCat ? 'active' : ''}" data-menu="cats" aria-haspopup="listbox" aria-keyshortcuts="5">
      ${inCat ? `<span class="chip" style="--c:${catColor(S.view.slice(4))}">${h(S.view.slice(4))}</span>` : 'Categorías'} <span class="caret">▾</span><kbd>5</kbd></button>
     <button class="tab ${S.view === 'clips' && !S.search ? 'active' : ''}" data-view="clips" aria-keyshortcuts="6">Portapapeles${S.clips.filter((c) => !c.saved).length ? `<span class="count">${S.clips.filter((c) => !c.saved).length}</span>` : ''}<kbd>6</kbd></button>
     <button class="tab" data-menu="settings" aria-keyshortcuts=","><span data-ico="ajustes"></span>Ajustes<kbd>,</kbd></button>`;
  hydrateIcons($('#tabs'));
}
$('#tabs').addEventListener('click', (e) => {
  const v = e.target.closest('[data-view]');
  if (v) return goView(v.dataset.view);
  const m = e.target.closest('[data-menu]');
  if (m?.dataset.menu === 'cats') openCatsMenu();
  if (m?.dataset.menu === 'settings') openSettings();
});
function goView(view) {
  closePop();
  S.view = view; S.search = ''; search.value = ''; S.sel = null; S.editing = null;
  render(); selectFirst();
}
function openCatsMenu() {
  const anchor = $('[data-menu="cats"]');
  openMenu(anchor, {
    filter: true, placeholder: 'Escribí para filtrar o crear…',
    items: S.cats.map((c) => {
      const count = S.notes.filter((n) => n.category === c.name && pending(n)).length;
      return { text: c.name, value: c.name, selected: S.view === 'cat:' + c.name,
        html: `<i class="dot" style="--c:${c.color}"></i>${h(c.name)}${count ? `<span class="count">${count}</span>` : ''}` };
    }),
    extra: (q, shown) => (shown.some((i) => norm(i.text) === norm(q)) ? null
      : { text: q, value: q, create: true, html: `${icon('mas', 'sm')} Crear «${h(q)}»` }),
    onPick: async (it) => {
      if (it.create) await createCategory(it.value);
      goView('cat:' + it.value);
    },
  });
}
async function createCategory(name) {
  const colors = ['#e0794c', '#4c8de0', '#7a5ce0', '#e0c04c', '#4cb07a', '#d0506a', '#3bb3c4', '#c45cb0'];
  await api.saveCategory({ name, color: colors[S.cats.length % colors.length], keywords: '', position: S.cats.length });
  S.cats = await api.categories();
  toast(`Categoría «${name}» creada`);
}

// ---------- Tarjeta de nota ----------
function noteCard(n) {
  const k = KIND[n.kind] || KIND.nota;
  const checkable = n.kind === 'tarea' || n.kind === 'evento';
  let text;
  if (S.editing === n.id) {
    text = `<div class="text"><textarea data-edit="${n.id}" rows="2" aria-label="Editar nota">${h(n.text)}</textarea></div>`;
  } else if (n.kind === 'clave' && !S.revealed.has(n.id)) {
    const s = splitSecret(n.text);
    text = `<div class="text" data-act="edit">${h(s.before)}${s.secret ? `<span class="secret" aria-label="clave oculta">••••••••</span>` : ''}${h(s.after || '')}</div>`;
  } else {
    text = `<div class="text" data-act="edit">${h(n.text)}</div>`;
  }
  let att = '';
  if (n.attachment) {
    const name = n.attachment.split('/').pop().replace(/^\d{8}-\d{6}-/, '');
    att = n.mime?.startsWith('image/')
      ? `<button class="att-img" data-act="open" tabindex="-1" title="Abrir imagen"><img src="${h(api.fileSrc(n.attachment))}" alt="" loading="lazy"></button>`
      : `<button class="att-file" data-act="open" tabindex="-1">${icon('archivo', 'sm')} ${h(name)}</button>`;
    att += `<button class="mini" data-act="reveal-file" tabindex="-1">mostrar en la carpeta</button>`;
  }
  const late = isOverdue(n);
  const dateChip = n.due_date
    ? `<button class="meta-item ${late ? 'late' : ''}" data-act="date" tabindex="-1">${icon('reloj', 'sm')} ${h(friendlyDate(n.due_date, n.due_time))}</button>`
    : `<button class="mini" data-act="date" tabindex="-1">${icon('mas', 'sm')} fecha</button>`;
  const secretBtns = n.kind === 'clave'
    ? `<button class="mini" data-act="reveal" tabindex="-1">${S.revealed.has(n.id) ? icon('ocultar', 'sm') + ' ocultar' : icon('ver', 'sm') + ' ver'}</button><button class="mini" data-act="copy" tabindex="-1">${icon('copiar', 'sm')} copiar clave</button>`
    : '';
  return `<div class="note ${n.done ? 'done' : ''} ${S.sel === n.id ? 'sel' : ''}" data-id="${n.id}">
    ${checkable ? `<input type="checkbox" class="check" data-act="done" ${n.done ? 'checked' : ''} tabindex="-1" aria-label="Hecha">` : `<span class="kind-icon" title="${k.label}">${icon(k.icon)}</span>`}
    <div class="body">
      ${text}
      ${att ? `<div class="att">${att}</div>` : ''}
      <div class="meta">
        <button class="chip" style="--c:${catColor(n.category)}" data-act="cat" tabindex="-1">${h(n.category)}</button>
        ${dateChip}
        <button class="mini" data-act="kind" tabindex="-1">${icon(k.icon, 'sm')} ${k.label}</button>
        ${secretBtns}
        ${n.pinned ? `<span class="mini pinned">${icon('fijar', 'sm')} fijada</span>` : ''}
        <span title="${h(n.created_at.replace('T', ' '))}">anotado ${relativeCreated(n.created_at)}</span>
        ${sourceChip(n.source_app, n.source_title)}
      </div>
    </div>
    <div class="keys-hint" aria-hidden="true">${n.attachment ? '<kbd>a</kbd> abrir ' : '<kbd>x</kbd> hecha '}<kbd>e</kbd> editar <kbd>c</kbd> categoría <kbd>d</kbd> fecha <kbd>Supr</kbd> borrar</div>
  </div>`;
}
const list = (notes) => notes.map(noteCard).join('');
const sortNotes = (notes) => [...notes].sort((a, b) => (b.pinned - a.pinned) || byDue(a, b) || b.created_at.localeCompare(a.created_at));
const emptyState = (bird, msg) => `<div class="empty"><img src="assets/${BIRD[bird] || 'tacu-frente'}.png" alt=""><span>${msg}</span></div>`;
function section(title, notes, cls = '') {
  if (!notes.length) return '';
  return `<div class="section"><h3 class="${cls}">${title} <span class="n">(${notes.length})</span></h3>${list(notes)}</div>`;
}
function withDoneCollapsed(notes) {
  const open = sortNotes(notes.filter(pending));
  const done = notes.filter((n) => n.done).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  return list(open) + (done.length ? `<details class="done-list" ${S.showDone ? 'open' : ''}><summary>Completadas (${done.length}) <kbd>o</kbd></summary>${list(done)}</details>` : '');
}

// ---------- Vistas ----------
function viewHoy() {
  const today = todayStr();
  const late = sortNotes(S.notes.filter(isOverdue));
  const todays = sortNotes(S.notes.filter((n) => n.due_date === today));
  const shown = new Set([...late, ...todays].map((n) => n.id));
  const undated = sortNotes(S.notes.filter((n) => pending(n) && !n.due_date && n.kind === 'tarea' && !shown.has(n.id)));
  undated.forEach((n) => shown.add(n.id));
  const fresh = S.notes.filter((n) => n.created_at.startsWith(today) && !shown.has(n.id));
  const body = section('Atrasado', late, 'late') + section('Para hoy', todays) + section('Pendientes sin fecha', undated) + section('Anotado hoy', fresh);
  const pend = late.length + todays.filter(pending).length;
  return `<h1>${friendlyDayHeader(today).replace('Hoy · ', '')}</h1><div class="subtitle">${pend ? `${pend} cosa${pend > 1 ? 's' : ''} para hoy` : 'Día libre, por ahora'}</div>` +
    (body || emptyState('hoy', 'Nada pendiente para hoy. Cuando se te cruce algo, apretá <kbd>n</kbd> y anotalo.'));
}
function viewProximos() {
  const today = todayStr();
  const up = S.notes.filter((n) => pending(n) && n.due_date && n.due_date > today).sort(byDue);
  if (!up.length) return `<h1>Próximos</h1>${emptyState('proximos', 'No hay nada agendado a futuro.')}`;
  const groups = {};
  up.forEach((n) => (groups[n.due_date] ||= []).push(n));
  return `<h1>Próximos</h1><div class="subtitle">${up.length} pendientes con fecha</div>` +
    Object.entries(groups).map(([d, ns]) => `<div class="section"><h3>${friendlyDayHeader(d)}</h3>${list(ns)}</div>`).join('');
}
function viewCalendario() {
  const m = S.calMonth;
  const first = new Date(m.getFullYear(), m.getMonth(), 1);
  const start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7));
  const today = todayStr();
  const byDay = {};
  S.notes.filter((n) => n.due_date).sort(byDue).forEach((n) => (byDay[n.due_date] ||= []).push(n));
  let cells = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'].map((w) => `<div class="wd">${w}</div>`).join('');
  for (let i = 0; i < 42; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i);
    const ds = fmtDate(d);
    const items = byDay[ds] || [];
    const evs = items.slice(0, 3).map((n) => `<div class="ev ${n.done ? 'done' : ''}" style="--c:${catColor(n.category)}">${n.due_time ? n.due_time + ' ' : ''}${h(n.text)}</div>`).join('');
    cells += `<button class="cell ${d.getMonth() !== m.getMonth() ? 'out' : ''} ${ds === today ? 'today' : ''} ${ds === S.calDay ? 'sel' : ''}" data-day="${ds}" tabindex="-1">
      <span class="num">${d.getDate()}</span>${evs}${items.length > 3 ? `<span class="more">+${items.length - 3} más</span>` : ''}</button>`;
  }
  const dayNotes = sortNotes(byDay[S.calDay] || []);
  return `<div class="cal-head">
      <h1>${MONTHS_LONG[m.getMonth()]} ${m.getFullYear()}</h1>
      <button class="btn secondary" data-cal="-1" aria-label="Mes anterior">‹</button><button class="btn secondary" data-cal="0">Hoy</button><button class="btn secondary" data-cal="1" aria-label="Mes siguiente">›</button>
      <span class="hint-inline"><kbd>← ↑ → ↓</kbd> día · <kbd>RePág</kbd> <kbd>AvPág</kbd> mes · <kbd>Inicio</kbd> hoy · <kbd>Enter</kbd> anotar ese día</span>
    </div>
    <div class="cal">${cells}</div>
    <div class="section" style="margin-top:22px"><h3>${friendlyDayHeader(S.calDay)}</h3>
      ${dayNotes.length ? list(dayNotes) : '<div class="hint-inline">Nada agendado. <kbd>Enter</kbd> para anotar algo para este día.</div>'}</div>`;
}
function viewTodas() {
  return `<h1>Todas las notas</h1><div class="subtitle">${S.notes.length} en total</div>` +
    (S.notes.length ? withDoneCollapsed(S.notes) : emptyState('todas', 'Todavía no anotaste nada. Apretá <kbd>n</kbd> y empezá.'));
}
function viewCategoria(name) {
  const c = S.cats.find((x) => x.name === name);
  if (!c) { S.view = 'hoy'; return viewHoy(); }
  const notes = S.notes.filter((n) => n.category === name);
  const editable = name !== 'General';
  return `<h1><span class="chip" style="--c:${c.color};font:inherit;padding:0 12px">${h(name)}</span></h1>
    <div class="subtitle">${notes.filter(pending).length} pendientes · lo que anotes acá sin categoría cae en ${h(name)}</div>
    <div class="cat-edit">
      <input type="color" value="${c.color}" data-catfield="color" aria-label="Color">
      <input type="text" value="${h(c.keywords)}" data-catfield="keywords" aria-label="Palabras clave" placeholder="Palabras clave separadas por coma (ej: front, css, botón)">
      <span class="hint-inline"><kbd>p</kbd> palabras clave${editable ? ' · <kbd>r</kbd> renombrar · <kbd>Shift+Supr</kbd> borrar categoría' : ''}</span>
    </div>` + (notes.length ? withDoneCollapsed(notes) : emptyState('cat', `Vacía. Usá <kbd>#${h(name.toLowerCase())}</kbd> o sus palabras clave para mandar notas acá.`));
}
function clipCard(c) {
  let body;
  if (c.kind === 'imagen') body = `<img class="clip-img" src="${h(api.fileSrc(c.file))}" alt="" loading="lazy">`;
  else if (c.kind === 'archivos') body = `<div class="text">${c.text.split('\n').map((p) => `${icon('archivo', 'sm')} ${h(p.split('/').pop())}`).join('<br>')}</div>`;
  else body = `<div class="text clip-text">${h(c.text)}</div>`;
  const k = { texto: 'portapapeles', imagen: 'imagen', archivos: 'archivo' }[c.kind];
  return `<div class="note clip ${S.sel === c.id ? 'sel' : ''}" data-id="${c.id}">
    <span class="kind-icon">${icon(k)}</span>
    <div class="body">${body}
      <div class="meta">
        ${c.saved ? `<span class="pinned">${icon('tarea', 'sm')} guardado como nota</span>` : `<button class="mini" data-act="clip-save" tabindex="-1">${icon('mas', 'sm')} guardar como nota</button>`}
        <button class="mini" data-act="clip-copy" tabindex="-1">${icon('copiar', 'sm')} copiar de nuevo</button>
        <span>copiado ${relativeCreated(c.created_at)}</span>
        ${sourceChip(c.source_app, c.source_title, 'de')}
      </div>
    </div>
    <div class="keys-hint" aria-hidden="true"><kbd>s</kbd> guardar <kbd>y</kbd> copiar <kbd>Supr</kbd> quitar</div>
  </div>`;
}
function viewClips() {
  const status = S.clipStatus === false
    ? `<div class="warn-box">Para ver lo que copiás hace falta <b>wl-clipboard</b>. Instalalo con <code>sudo dnf install wl-clipboard</code> y reabrí Tacu.</div>` : '';
  return `<h1>Portapapeles</h1><div class="subtitle">Lo último que copiaste (${S.clips.length}) · las contraseñas de gestores como KeePassXC no se guardan
    ${S.clips.length ? ' · <button class="mini" data-clips="clear">vaciar historial <kbd>Shift+Supr</kbd></button>' : ''}</div>${status}` +
    (S.clips.length ? S.clips.map(clipCard).join('') : emptyState('clips', 'Todavía no copiaste nada. Cuando copies algo, Tacu se asoma arriba y te pregunta si lo guarda.'));
}
async function clipAction(act, c) {
  if (act === 'clip-save') {
    if (c.saved) return toast('Ya está guardado');
    if (c.kind === 'texto') {
      const p = parseNote(c.text, S.cats);
      await api.add({ text: c.text.trim(), category: p.category, kind: p.kind, due_date: p.due_date, due_time: p.due_time, source_app: c.source_app, source_title: c.source_title });
      await api.markClipSaved(c.id);
      toast(`Guardado en ${p.category}`);
    } else {
      await api.clipToNote(c.id);
      toast('Guardado en Archivos');
    }
    return load();
  }
  if (act === 'clip-copy') { await api.copyClip(c.id); return toast('Copiado otra vez'); }
  if (act === 'clip-del') {
    const els = visibleNotes();
    const i = els.findIndex((el) => +el.dataset.id === c.id);
    const next = els[i + 1] || els[i - 1];
    S.sel = next ? +next.dataset.id : null;
    await api.deleteClip(c.id);
    return load();
  }
}
async function clearClips() {
  if (!(await confirmBox('¿Vaciar el historial del portapapeles?', 'Las notas que ya guardaste no se tocan.', 'Vaciar'))) return;
  await api.clearClips(); S.sel = null; load();
}

function viewSearch() {
  const terms = norm(S.search.trim()).split(/\s+/).filter(Boolean);
  const res = S.notes.filter((n) => {
    const src = sourceInfo(n.source_app, n.source_title);
    const hay = norm(`${n.text} ${n.category} ${n.kind} ${n.due_date || ''} ${src ? src.label + ' ' + src.title : ''}`);
    return terms.every((t) => hay.includes(t));
  });
  return `<h1>Buscando «${h(S.search.trim())}»</h1><div class="subtitle">${res.length} notas · <kbd>Enter</kbd> ir a los resultados · <kbd>Esc</kbd> limpiar</div>` +
    (res.length ? withDoneCollapsed(res) : emptyState('search', 'Nada coincide.'));
}

function renderContent() {
  let html;
  if (S.search.trim()) html = viewSearch();
  else if (S.view === 'hoy') html = viewHoy();
  else if (S.view === 'proximos') html = viewProximos();
  else if (S.view === 'calendario') html = viewCalendario();
  else if (S.view === 'todas') html = viewTodas();
  else if (S.view === 'clips') html = viewClips();
  else html = viewCategoria(S.view.slice(4));
  const prevIdx = S.sel ? visibleNotes().findIndex((el) => +el.dataset.id === S.sel) : -1;
  content.innerHTML = html;
  const ed = content.querySelector('[data-edit]');
  if (ed) { ed.focus(); ed.setSelectionRange(ed.value.length, ed.value.length); autosize(ed); }
  if (S.sel && !content.querySelector(`.note[data-id="${S.sel}"]`)) {
    // La nota salió de esta vista (otra fecha/categoría): seleccionar la que quedó en su lugar.
    const els = visibleNotes();
    S.sel = prevIdx >= 0 && els.length ? +els[Math.min(prevIdx, els.length - 1)].dataset.id : null;
    if (S.sel) content.querySelector(`.note[data-id="${S.sel}"]`).classList.add('sel');
  }
  content.querySelector('.note.sel')?.scrollIntoView({ block: 'nearest' });
}
function render() { renderTabs(); renderContent(); }

// ---------- Selección con el teclado ----------
const visibleNotes = () => [...content.querySelectorAll('.note')].filter((el) => el.offsetParent !== null);
function select(id) {
  S.sel = id;
  content.querySelectorAll('.note.sel').forEach((el) => el.classList.remove('sel'));
  const el = content.querySelector(`.note[data-id="${id}"]`);
  if (el) { el.classList.add('sel'); el.scrollIntoView({ block: 'nearest' }); }
}
function selectFirst() { const f = visibleNotes()[0]; if (f) select(+f.dataset.id); }
function moveSel(delta) {
  const els = visibleNotes();
  if (!els.length) return;
  let i = els.findIndex((el) => +el.dataset.id === S.sel);
  i = i < 0 ? (delta > 0 ? 0 : els.length - 1) : Math.max(0, Math.min(els.length - 1, i + delta));
  select(+els[i].dataset.id);
}
const anchorOf = (n, act) => content.querySelector(`.note[data-id="${n.id}"] [data-act="${act}"]`) || content.querySelector(`.note[data-id="${n.id}"]`);

async function noteAction(act, n) {
  switch (act) {
    case 'done': return saveNote(n, { done: !n.done });
    case 'cat': return catMenu(anchorOf(n, 'cat'), n);
    case 'date': return dateMenu(anchorOf(n, 'date'), n);
    case 'kind': return kindMenu(anchorOf(n, 'kind'), n);
    case 'edit': S.editing = n.id; return renderContent();
    case 'reveal': S.revealed.has(n.id) ? S.revealed.delete(n.id) : S.revealed.add(n.id); return renderContent();
    case 'open': if (n.attachment) { api.openPath(n.attachment).catch((e) => toast(String(e))); } return;
    case 'reveal-file': if (n.attachment) api.revealPath(n.attachment); return;
    case 'copy':
      if (n.attachment) { await api.copyAttachment(n.attachment, n.mime || ''); return toast(n.mime?.startsWith('image/') ? 'Imagen copiada' : 'Archivo copiado'); }
      return copy(n.kind === 'clave' ? (splitSecret(n.text).secret || n.text) : n.text);
    case 'pin': toast(n.pinned ? 'Desfijada' : 'Fijada arriba'); return saveNote(n, { pinned: !n.pinned });
    case 'delete': {
      const els = visibleNotes();
      const i = els.findIndex((el) => +el.dataset.id === n.id);
      if (!(await confirmBox('¿Borrar esta nota?', h(n.kind === 'clave' ? splitSecret(n.text).before + '••••' : n.text), 'Borrar'))) return;
      const next = els[i + 1] || els[i - 1];
      S.notes = S.notes.filter((x) => x.id !== n.id);
      S.sel = next ? +next.dataset.id : null;
      render();
      await api.remove(n.id);
      toast('Nota borrada');
    }
  }
}

content.addEventListener('click', async (e) => {
  const cal = e.target.closest('[data-cal]');
  if (cal) return calMove('month', +cal.dataset.cal);
  const day = e.target.closest('[data-day]');
  if (day) { S.calDay = day.dataset.day; return renderContent(); }
  if (e.target.closest('[data-clips="clear"]')) return clearClips();
  const card = e.target.closest('.note');
  if (!card) return;
  if (card.classList.contains('clip')) {
    const c = S.clips.find((x) => x.id === +card.dataset.id);
    select(c.id);
    const el = e.target.closest('[data-act]');
    if (el) clipAction(el.dataset.act, c);
    return;
  }
  const n = S.notes.find((x) => x.id === +card.dataset.id);
  if (!n) return;
  select(n.id);
  const el = e.target.closest('[data-act]');
  if (!el) return;
  if (el.dataset.act === 'done') e.preventDefault();
  if (el.dataset.act === 'edit' && n.kind === 'clave' && e.detail < 2) return;
  noteAction(el.dataset.act, n);
});
content.addEventListener('keydown', (e) => {
  const ta = e.target.closest('[data-edit]');
  if (!ta) return;
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ta.blur(); }
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); S.editing = null; renderContent(); }
});
content.addEventListener('focusout', (e) => {
  const ta = e.target.closest('[data-edit]');
  if (!ta || S.editing === null) return;
  const n = S.notes.find((x) => x.id === +ta.dataset.edit);
  S.editing = null;
  const text = ta.value.trim();
  if (n && text && text !== n.text) saveNote(n, { text }); else renderContent();
});
content.addEventListener('input', (e) => { if (e.target.matches('[data-edit]')) autosize(e.target); });
content.addEventListener('keydown', (e) => {
  if (e.target.matches('[data-catfield="keywords"]') && (e.key === 'Enter' || e.key === 'Escape')) { e.preventDefault(); e.target.blur(); }
});
content.addEventListener('change', async (e) => {
  const f = e.target.dataset.catfield;
  if (!f) return;
  const c = S.cats.find((x) => x.name === S.view.slice(4));
  await api.saveCategory({ ...c, [f]: e.target.value });
  toast(f === 'keywords' ? 'Palabras clave guardadas' : 'Color guardado');
  await load();
});
content.addEventListener('toggle', (e) => { if (e.target.matches('details.done-list')) S.showDone = e.target.open; }, true);

async function categoryAction(act) {
  const c = S.cats.find((x) => x.name === S.view.slice(4));
  if (!c || c.name === 'General') return;
  if (act === 'rename') {
    const name = await promptBox('Renombrar categoría', c.name);
    if (!name || name === c.name) return;
    await api.saveCategory({ ...c, name }, c.name);
    S.view = 'cat:' + name;
  } else if (act === 'delete') {
    if (!(await confirmBox(`¿Borrar la categoría «${h(c.name)}»?`, 'Sus notas pasan a General.', 'Borrar'))) return;
    await api.deleteCategory(c.name);
    S.view = 'hoy';
  }
  await load();
}

// ---------- Calendario con el teclado ----------
function calMove(kind, n) {
  if (kind === 'month' && n === 0) { S.calDay = todayStr(); }
  else if (kind === 'month') {
    const [y, m, d] = S.calDay.split('-').map(Number);
    const last = new Date(y, m - 1 + n + 1, 0).getDate();
    S.calDay = fmtDate(new Date(y, m - 1 + n, Math.min(d, last)));
  } else S.calDay = addDays(S.calDay, n);
  const [y, m] = S.calDay.split('-').map(Number);
  S.calMonth = new Date(y, m - 1, 1);
  S.sel = null;
  renderContent();
}

// ---------- Menús desplegables (todo con teclado) ----------
let pop = null;
let popReturn = null;
function closePop() {
  if (!pop) return;
  pop.remove(); pop = null;
  popReturn?.focus?.(); popReturn = null;
}
document.addEventListener('mousedown', (e) => { if (pop && !pop.contains(e.target)) closePop(); });
function placePop(anchor) {
  const r = anchor.getBoundingClientRect();
  const top = Math.min(r.bottom + 6, innerHeight - pop.offsetHeight - 8);
  pop.style.top = `${Math.max(8, top)}px`;
  pop.style.left = `${Math.max(8, Math.min(r.left, innerWidth - pop.offsetWidth - 12))}px`;
}
/**
 * Lista navegable: ↑/↓ mueve, Enter elige, Esc cierra, letras filtran (si filter) o activan atajos (item.key).
 * items: [{ text, html, value, key?, selected? }]; extra(q, shown) agrega una opción calculada del texto.
 */
function openMenu(anchor, opts) {
  closePop();
  popReturn = document.activeElement !== document.body ? document.activeElement : null;
  pop = document.createElement('div');
  pop.className = 'pop'; pop.tabIndex = -1; pop.setAttribute('role', 'listbox');
  pop.innerHTML = (opts.title ? `<div class="pop-title">${opts.title}</div>` : '') +
    (opts.filter ? `<input class="pop-filter" placeholder="${h(opts.placeholder || 'Filtrar…')}" aria-label="Filtrar">` : '') +
    `<div class="opts"></div><div class="pop-hint"><kbd>↑↓</kbd> mover <kbd>Enter</kbd> elegir <kbd>Esc</kbd> cerrar</div>`;
  document.body.append(pop);
  const box = pop.querySelector('.opts');
  const inp = pop.querySelector('.pop-filter');
  let active = Math.max(0, opts.items.findIndex((i) => i.selected));
  let shown = opts.items;
  const draw = () => {
    const q = inp ? inp.value.trim() : '';
    let items = q && !opts.keepAll ? opts.items.filter((i) => norm(i.text).includes(norm(q))) : [...opts.items];
    const extra = q && opts.extra ? opts.extra(q, items) : null;
    if (extra) items = opts.extraFirst ? [extra, ...items] : [...items, extra];
    shown = items;
    if (q && (opts.extraFirst || !items[active])) active = 0;
    active = Math.max(0, Math.min(active, shown.length - 1));
    box.innerHTML = shown.map((it, i) =>
      `<button class="opt ${i === active ? 'active' : ''} ${it.selected ? 'sel' : ''}" data-i="${i}" tabindex="-1" role="option" aria-selected="${i === active}">${it.html}${it.key ? `<kbd>${it.key}</kbd>` : ''}</button>`).join('') ||
      '<div class="pop-empty">Nada coincide</div>';
    box.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  };
  const pick = (i) => { const it = shown[i]; if (!it) return; const ret = popReturn; popReturn = null; closePop(); ret?.focus?.(); opts.onPick(it); };
  pop.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || (e.key === 'Tab' && !e.shiftKey)) { e.preventDefault(); active = (active + 1) % Math.max(1, shown.length); draw(); }
    else if (e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey)) { e.preventDefault(); active = (active - 1 + shown.length) % Math.max(1, shown.length); draw(); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(active); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePop(); }
    else if (!inp && e.key.length === 1) {
      const i = shown.findIndex((it) => it.key === e.key.toLowerCase());
      if (i >= 0) { e.preventDefault(); pick(i); }
    }
    e.stopPropagation();
  });
  box.addEventListener('mousedown', (e) => { const b = e.target.closest('[data-i]'); if (b) { e.preventDefault(); pick(+b.dataset.i); } });
  inp?.addEventListener('input', () => draw());
  draw(); placePop(anchor);
  (inp || pop).focus();
}
function catMenu(anchor, n) {
  openMenu(anchor, {
    title: 'Mover a…', filter: true, placeholder: 'Filtrar o crear categoría…',
    items: S.cats.map((c) => ({ text: c.name, value: c.name, selected: c.name === n.category, html: `<i class="dot" style="--c:${c.color}"></i>${h(c.name)}` })),
    extra: (q, shown) => (shown.some((i) => norm(i.text) === norm(q)) ? null : { text: q, value: q, create: true, html: `${icon('mas', 'sm')} Crear «${h(q)}»` }),
    onPick: async (it) => {
      if (it.create) await createCategory(it.value);
      await saveNote(n, { category: it.value, kind: it.value === 'Claves' ? 'clave' : n.kind });
      toast(`Movida a ${it.value}`);
    },
  });
}
function kindMenu(anchor, n) {
  const keys = { nota: 'n', tarea: 't', evento: 'e', clave: 'c' };
  openMenu(anchor, {
    title: 'Tipo',
    items: Object.entries(KIND).map(([k, v]) => ({ text: v.label, value: k, key: keys[k], selected: k === n.kind, html: `${icon(v.icon, 'sm')} ${v.label}` })),
    onPick: (it) => saveNote(n, { kind: it.value }),
  });
}
function dateMenu(anchor, n) {
  const today = todayStr();
  const kindFor = (date) => (date && n.kind === 'nota' ? 'tarea' : n.kind);
  const items = [
    { text: 'hoy', value: [today, null], key: '', html: 'Hoy' },
    { text: 'mañana', value: [addDays(today, 1), null], html: 'Mañana' },
    { text: 'en una semana', value: [addDays(today, 7), null], html: 'En una semana' },
  ];
  if (n.due_date) items.push({ text: 'quitar fecha sin', value: [null, null], html: `${icon('cerrar', 'sm')} Quitar fecha` });
  openMenu(anchor, {
    title: 'Fecha', filter: true, extraFirst: true, keepAll: true,
    placeholder: 'Escribila: «jueves 15hs», «en 3 días», «12/12»…',
    items,
    extra: (q) => {
      const p = parseNote(q, []);
      return p.due_date ? { text: q, value: [p.due_date, p.due_time], html: `${icon('reloj', 'sm')} ${h(friendlyDate(p.due_date, p.due_time))}` } : null;
    },
    onPick: (it) => {
      const [d, t] = it.value;
      saveNote(n, { due_date: d, due_time: d ? t : null, kind: kindFor(d) });
      toast(d ? `Para ${friendlyDate(d, t)}` : 'Fecha quitada');
    },
  });
}

// ---------- Ventanas modales (foco atrapado, Esc cierra) ----------
let modal = null;
function openModal(html, { onClose } = {}) {
  const prev = document.activeElement;
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`;
  document.body.append(bg);
  modal = bg;
  const focusables = () => [...bg.querySelectorAll('button, input, textarea, [tabindex]:not([tabindex="-1"])')].filter((x) => !x.disabled);
  const close = (val) => { bg.remove(); if (modal === bg) modal = null; prev?.focus?.(); onClose?.(val); };
  bg.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); close(null); }
    if (e.key === 'Tab') {
      const f = focusables(); if (!f.length) return;
      const i = f.indexOf(document.activeElement);
      e.preventDefault();
      f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
    }
  });
  bg.addEventListener('mousedown', (e) => { if (e.target === bg) close(null); });
  return { bg, close, focusables };
}
function confirmBox(title, body, ok = 'Aceptar') {
  return new Promise((res) => {
    const m = openModal(`<h2>${title}</h2><p class="hint-inline">${body}</p>
      <div class="foot"><button class="btn secondary" data-no>Cancelar <kbd>Esc</kbd></button><button class="btn" data-ok>${ok} <kbd>Enter</kbd></button></div>`,
    { onClose: (v) => res(v === true) });
    m.bg.querySelector('[data-ok]').addEventListener('click', () => m.close(true));
    m.bg.querySelector('[data-no]').addEventListener('click', () => m.close(false));
    m.bg.querySelector('[data-ok]').focus();
  });
}
function promptBox(title, value = '') {
  return new Promise((res) => {
    const m = openModal(`<h2>${title}</h2><input class="line-input" value="${h(value)}" data-in>
      <div class="foot"><button class="btn secondary" data-no>Cancelar <kbd>Esc</kbd></button><button class="btn" data-ok>Guardar <kbd>Enter</kbd></button></div>`,
    { onClose: (v) => res(typeof v === 'string' && v.trim() ? v.trim() : null) });
    const inp = m.bg.querySelector('[data-in]');
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); m.close(inp.value); } });
    m.bg.querySelector('[data-ok]').addEventListener('click', () => m.close(inp.value));
    m.bg.querySelector('[data-no]').addEventListener('click', () => m.close(null));
    inp.focus(); inp.select();
  });
}

// ---------- Ajustes ----------
async function openSettings() {
  closePop();
  const [auto, cmd, dir, st, clipOk] = await Promise.all([api.getAutostart(), api.captureCommand(), api.dataDir(), api.getSettings(), api.clipboardStatus()]);
  const m = openModal(`
    <h2>${icon('ajustes')} Ajustes</h2>
    <label><input type="checkbox" class="check" data-auto ${auto ? 'checked' : ''}> Abrir Tacu al iniciar sesión (te muestra «Hoy» al prender la PC)</label>
    <h3>Portapapeles y nido</h3>
    ${clipOk ? '' : '<div class="warn-box">Falta <b>wl-clipboard</b>: <code>sudo dnf install wl-clipboard</code> y reabrí Tacu.</div>'}
    <label><input type="checkbox" class="check" data-set="ask_on_copy" ${st.ask_on_copy ? 'checked' : ''}> Cuando copio algo, que Tacu se asome y me pregunte si lo guarda</label>
    <label><input type="checkbox" class="check" data-set="history" ${st.history ? 'checked' : ''}> Guardar el historial de lo que copio (últimos 200)</label>
    <label><input type="checkbox" class="check" data-set="nest" ${st.nest ? 'checked' : ''}> Mostrar el nido de Tacu arriba al centro (para soltarle archivos)</label>
    <h3>Atajo para anotar desde cualquier lado</h3>
    <div class="hint-inline">En Wayland las apps no pueden registrar atajos globales, así que se configura en KDE una sola vez:
      Configuración del sistema → Teclado → Atajos de teclado → Añadir nuevo → Comando, pegá esto y asignale p. ej. <kbd>Meta+N</kbd>:</div>
    <code>${h(cmd)}</code>
    <button class="mini" data-copycmd>${icon('copiar', 'sm')} Copiar comando</button>
    <div class="hint-inline" style="margin-top:14px">Tus datos se guardan en: <code>${h(dir)}</code></div>
    <div class="foot">
      <button class="btn danger" data-quit>${icon('salir', 'sm')} Cerrar Tacu <kbd>Ctrl+Q</kbd></button>
      <button class="btn secondary" data-help>Atajos <kbd>?</kbd></button>
      <button class="btn" data-close>Listo <kbd>Esc</kbd></button>
    </div>`);
  m.bg.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) m.close();
    if (e.target.closest('[data-copycmd]')) copy(cmd);
    if (e.target.closest('[data-quit]')) { m.close(); quitApp(); }
    if (e.target.closest('[data-help]')) { m.close(); openHelp(); }
  });
  m.bg.querySelector('[data-auto]').addEventListener('change', async (e) => {
    try { await api.setAutostart(e.target.checked); toast(e.target.checked ? 'Se abrirá al iniciar sesión' : 'Inicio automático desactivado'); }
    catch (err) { toast('Error: ' + err); e.target.checked = !e.target.checked; }
  });
  m.bg.querySelectorAll('[data-set]').forEach((el) => el.addEventListener('change', async () => {
    await api.setSetting(el.dataset.set, el.checked);
    toast('Guardado');
  }));
  m.bg.querySelector('[data-auto]').focus();
}
async function quitApp() {
  if (!inTauri) return toast('En el navegador no hay nada que cerrar');
  if (await confirmBox('¿Cerrar Tacu?', 'Dejarán de llegar los recordatorios y el atajo para anotar.', 'Cerrar')) api.quit();
}

// ---------- Ayuda de atajos ----------
const SHORTCUTS = [
  ['General', [
    ['n', 'Anotar algo nuevo (también Ctrl+K)'], ['/', 'Buscar (también Ctrl+F)'],
    ['1 2 3 4', 'Hoy · Próximos · Calendario · Todas'], ['5', 'Elegir categoría'], ['6', 'Portapapeles'], [',', 'Ajustes'],
    ['Ctrl+V', 'En el campo de anotar: pegar una imagen la guarda'],
    ['?', 'Esta ayuda'], ['Esc', 'Salir del campo de texto / cerrar'], ['Ctrl+Q', 'Cerrar Tacu'],
  ]],
  ['Notas', [
    ['↑ ↓  o  j k', 'Moverse entre notas'], ['Inicio / Fin', 'Primera / última'],
    ['x  o  Espacio', 'Marcar como hecha'], ['e  o  Enter', 'Editar el texto'],
    ['c', 'Cambiar categoría'], ['d', 'Cambiar fecha (escribila: «viernes 18hs»)'], ['t', 'Cambiar tipo'],
    ['f', 'Fijar arriba'], ['y', 'Copiar (en claves solo la clave; en imágenes, la imagen)'], ['v', 'Ver / ocultar clave'], ['a', 'Abrir el archivo o la imagen'],
    ['Supr', 'Borrar'], ['o', 'Mostrar / ocultar completadas'],
  ]],
  ['Portapapeles', [['s  o  Enter', 'Guardar como nota'], ['y', 'Copiar de nuevo'], ['Supr', 'Quitar del historial'], ['Shift+Supr', 'Vaciar historial']]],
  ['Calendario', [['← → ↑ ↓', 'Cambiar de día'], ['RePág / AvPág', 'Mes anterior / siguiente'], ['Inicio', 'Ir a hoy'], ['Enter', 'Anotar para ese día'], ['j k', 'Moverse entre las notas del día']]],
];
function openHelp() {
  const m = openModal(`<h2>Atajos de teclado</h2>
    <img class="help-bird" src="assets/tacu-frente.png" alt="">
    <div class="help-grid">${SHORTCUTS.map(([t, rows]) => `<div><h3>${t}</h3><dl>${rows.map(([k, d]) => `<dt>${k.split('  o  ').map((x) => `<kbd>${h(x)}</kbd>`).join(' o ')}</dt><dd>${d}</dd>`).join('')}</dl></div>`).join('')}</div>
    <div class="foot"><button class="btn" data-close>Entendido <kbd>Esc</kbd></button></div>`);
  m.bg.classList.add('wide');
  m.bg.querySelector('[data-close]').addEventListener('click', () => m.close());
  m.bg.querySelector('[data-close]').focus();
}

// ---------- Teclado global ----------
document.addEventListener('keydown', (e) => {
  const k = e.key;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && k.toLowerCase() === 'k') { e.preventDefault(); closePop(); return quick.focus(); }
  if (mod && k.toLowerCase() === 'f') { e.preventDefault(); closePop(); search.focus(); return search.select(); }
  if (mod && k.toLowerCase() === 'q') { e.preventDefault(); return quitApp(); }
  if (k === 'F1') { e.preventDefault(); closePop(); return modal ? null : openHelp(); }
  if (e.altKey && /^[1-6]$/.test(k)) { e.preventDefault(); return k === '5' ? openCatsMenu() : k === '6' ? goView('clips') : goView(VIEWS[+k - 1].id); }
  if (pop || modal || mod || e.altKey) return;
  if (isTyping(document.activeElement)) return;

  const n = selectedNote();
  const inCal = S.view === 'calendario' && !S.search;
  const go = (fn) => { e.preventDefault(); fn(); };
  if (inCal) {
    if (k === 'ArrowLeft') return go(() => calMove('day', -1));
    if (k === 'ArrowRight') return go(() => calMove('day', 1));
    if (k === 'ArrowUp') return go(() => calMove('day', -7));
    if (k === 'ArrowDown') return go(() => calMove('day', 7));
    if (k === 'PageUp') return go(() => calMove('month', -1));
    if (k === 'PageDown') return go(() => calMove('month', 1));
    if (k === 'Home') return go(() => calMove('month', 0));
    if (k === 'Enter' && !n) return go(() => quick.focus());
  }
  switch (k) {
    case 'n': return go(() => quick.focus());
    case '/': return go(() => { search.focus(); search.select(); });
    case '1': case '2': case '3': case '4': return go(() => goView(VIEWS[+k - 1].id));
    case '5': return go(openCatsMenu);
    case '6': return go(() => goView('clips'));
    case ',': return go(openSettings);
    case '?': return go(openHelp);
    case 'ArrowDown': case 'j': return go(() => moveSel(1));
    case 'ArrowUp': case 'k': return go(() => moveSel(-1));
    case 'Home': return go(() => moveSel(-1e9));
    case 'End': return go(() => moveSel(1e9));
    case 'o': return go(() => { S.showDone = !S.showDone; renderContent(); });
    case 'Escape': if (S.sel) return go(() => { S.sel = null; renderContent(); }); return;
  }
  if (S.view === 'clips' && !S.search) {
    if (k === 'Delete' && e.shiftKey) return go(clearClips);
    const c = S.clips.find((x) => x.id === S.sel);
    const cmap = { s: 'clip-save', Enter: 'clip-save', y: 'clip-copy', Delete: 'clip-del', Backspace: 'clip-del' };
    if (cmap[k]) { e.preventDefault(); if (c) clipAction(cmap[k], c); else selectFirst(); }
    return;
  }
  if (S.view.startsWith('cat:') && !S.search) {
    if (k === 'p') return go(() => content.querySelector('[data-catfield="keywords"]')?.focus());
    if (k === 'r') return go(() => categoryAction('rename'));
    if (k === 'Delete' && e.shiftKey) return go(() => categoryAction('delete'));
  }
  if (!n) { if (['x', ' ', 'e', 'Enter', 'c', 'd', 't', 'f', 'y', 'v', 'Delete'].includes(k)) go(selectFirst); return; }
  const map = { x: 'done', ' ': 'done', e: 'edit', Enter: 'edit', c: 'cat', d: 'date', t: 'kind', f: 'pin', y: 'copy', v: 'reveal', a: 'open', Delete: 'delete', Backspace: 'delete' };
  if (map[k]) { e.preventDefault(); noteAction(map[k], n); }
});

// ---------- Inicio ----------
function hydrateIcons(root = document) {
  root.querySelectorAll('[data-ico]').forEach((el) => { el.outerHTML = icon(el.dataset.ico); });
}
hydrateIcons();
preview.innerHTML = HINT;
api.onChange(load);
api.onEvent('clips-changed', async () => { S.clips = await api.clips(); if (S.view === 'clips') renderContent(); renderTabs(); });
api.onEvent('files-eaten', (n) => { toast(`Guardé ${n} archivo${n === 1 ? '' : 's'} en Archivos`); load(); });
api.onEvent('files-error', (msg) => toast('No pude guardar: ' + msg));
api.clipboardStatus().then((ok) => { S.clipStatus = ok; });
api.onEvent('main-opened', () => { S.view = 'hoy'; S.search = ''; search.value = ''; load().then(() => quick.focus()); });
setInterval(renderTabs, 60000);
load().then(() => quick.focus());
