// Puente con el backend Rust. Fuera de Tauri (navegador común) usa un mock en localStorage
// para poder probar la interfaz sin compilar.
const T = window.__TAURI__;
export const inTauri = !!T;

function mock() {
  const KEY = 'apunte-mock';
  const load = () => {
    try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; }
  };
  let db = load() || {
    seq: 1, notes: [],
    categories: [
      ['General', '#8b8b8b', ''],
      ['Personal', '#e0794c', 'turno,medico,dentista,odontologo,banco,gym,cumple,familia,mama,papa,veterinario,tramite,dni,auto,casa'],
      ['Front', '#4c8de0', 'front,frontend,css,boton,pantalla,ui,ux,estilo,html,react,vue,vista,componente,diseño,responsive,formulario,modal'],
      ['Back', '#7a5ce0', 'back,backend,api,endpoint,servidor,base de datos,bd,sql,query,migracion,deploy,docker,auth,login'],
      ['Ideas', '#e0c04c', 'idea,se me ocurre,podria,estaria bueno,y si'],
      ['Compras', '#4cb07a', 'comprar,super,supermercado,mercado,farmacia,pedir'],
      ['Claves', '#d0506a', ''],
    ].map(([name, color, keywords], position) => ({ name, color, keywords, position })),
  };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { /* sin storage */ } };
  const listeners = [];
  const changed = () => { save(); listeners.forEach((f) => f()); };
  const ts = () => { const d = new Date(); d.setMilliseconds(0); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 19); };
  const ensureCat = (name) => {
    if (!db.categories.some((c) => c.name === name)) db.categories.push({ name, color: '#8b8b8b', keywords: '', position: 100 });
  };
  return {
    notes: async () => [...db.notes].sort((a, b) => b.created_at.localeCompare(a.created_at)),
    add: async (n) => {
      ensureCat(n.category);
      const note = { id: db.seq++, done: false, pinned: false, created_at: ts(), updated_at: ts(), ...n };
      db.notes.push(note); changed(); return note;
    },
    update: async (n) => { ensureCat(n.category); db.notes = db.notes.map((x) => (x.id === n.id ? { ...n, updated_at: ts() } : x)); changed(); return n; },
    remove: async (id) => { db.notes = db.notes.filter((x) => x.id !== id); changed(); },
    categories: async () => [...db.categories].sort((a, b) => a.position - b.position || a.name.localeCompare(b.name)),
    saveCategory: async (cat, oldName) => {
      if (oldName && oldName !== cat.name) {
        db.categories = db.categories.map((c) => (c.name === oldName ? cat : c));
        db.notes.forEach((n) => { if (n.category === oldName) n.category = cat.name; });
      } else {
        const i = db.categories.findIndex((c) => c.name === cat.name);
        if (i >= 0) db.categories[i] = cat; else db.categories.push(cat);
      }
      changed();
    },
    deleteCategory: async (name) => {
      if (name === 'General') return;
      db.notes.forEach((n) => { if (n.category === name) n.category = 'General'; });
      db.categories = db.categories.filter((c) => c.name !== name); changed();
    },
    showCapture: async () => window.open('capture.html', 'captura', 'width=660,height=190'),
    hideCapture: async () => window.close(),
    quit: async () => {},
    getAutostart: async () => false,
    setAutostart: async () => {},
    captureCommand: async () => 'apunte --capture',
    dataDir: async () => '(modo navegador: localStorage)',
    onChange: (f) => { listeners.push(f); window.addEventListener('storage', (e) => { if (e.key === KEY) { db = load(); f(); } }); },
    onEvent: () => {},
    // Portapapeles y archivos (datos de ejemplo para probar la interfaz en el navegador)
    clips: async () => (db.clips ||= [
      { id: 3, kind: 'texto', text: 'https://tauri.app/develop/calling-rust/', saved: false, created_at: ts() },
      { id: 2, kind: 'imagen', text: '', file: 'assets/tacu-rama.png', saved: false, created_at: ts() },
      { id: 1, kind: 'texto', text: 'revisar el padding del header en mobile', saved: true, created_at: ts() },
    ]),
    markClipSaved: async (id) => { (db.clips || []).forEach((c) => { if (c.id === id) c.saved = true; }); changed(); },
    clipToNote: async (id) => {
      const c = (db.clips || []).find((x) => x.id === id);
      if (c) { c.saved = true; db.notes.push({ id: db.seq++, text: 'Imagen copiada', category: 'Archivos', kind: 'imagen', done: false, pinned: false, created_at: ts(), updated_at: ts(), attachment: c.file, mime: 'image/png' }); changed(); }
    },
    copyClip: async () => {},
    deleteClip: async (id) => { db.clips = (db.clips || []).filter((c) => c.id !== id); changed(); },
    clearClips: async () => { db.clips = []; changed(); },
    addFiles: async () => [],
    saveImage: async (data, mime, text, category) => {
      const note = { id: db.seq++, text: text || 'Imagen pegada', category, kind: 'imagen', done: false, pinned: false, created_at: ts(), updated_at: ts(), attachment: `data:${mime};base64,${data}`, mime };
      db.notes.push(note); changed(); return note;
    },
    openPath: async () => {}, revealPath: async () => {}, copyAttachment: async () => {},
    clipboardStatus: async () => true,
    getSettings: async () => ({ ask_on_copy: true, history: true, nest: true, ...(db.settings || {}) }),
    setSetting: async (key, value) => { db.settings = { ...(db.settings || {}), [key]: value }; changed(); },
    nestMode: async () => {},
    fileSrc: (p) => p,
  };
}

function tauri() {
  const { invoke } = T.core;
  const { listen } = T.event;
  return {
    notes: () => invoke('get_notes'),
    add: (note) => invoke('add_note', { note }),
    update: (note) => invoke('update_note', { note }),
    remove: (id) => invoke('delete_note', { id }),
    categories: () => invoke('get_categories'),
    saveCategory: (cat, oldName) => invoke('save_category', { cat, oldName: oldName ?? null }),
    deleteCategory: (name) => invoke('delete_category', { name }),
    showCapture: () => invoke('show_capture'),
    hideCapture: () => invoke('hide_capture'),
    quit: () => invoke('quit'),
    getAutostart: () => invoke('get_autostart'),
    setAutostart: (enabled) => invoke('set_autostart', { enabled }),
    captureCommand: () => invoke('capture_command'),
    dataDir: () => invoke('data_dir'),
    onChange: (f) => listen('notes-changed', () => f()),
    onEvent: (name, f) => listen(name, (e) => f(e.payload)),
    clips: () => invoke('get_clips'),
    markClipSaved: (id) => invoke('mark_clip_saved', { id }),
    clipToNote: (id) => invoke('clip_to_note', { id }),
    copyClip: (id) => invoke('copy_clip', { id }),
    deleteClip: (id) => invoke('delete_clip', { id }),
    clearClips: () => invoke('clear_clips'),
    addFiles: (paths) => invoke('add_files', { paths }),
    saveImage: (data, mime, text, category) => invoke('save_image', { data, mime, text, category }),
    openPath: (path) => invoke('open_path', { path }),
    revealPath: (path) => invoke('reveal_path', { path }),
    copyAttachment: (path, mime) => invoke('copy_attachment', { path, mime }),
    clipboardStatus: () => invoke('clipboard_status'),
    getSettings: () => invoke('get_settings'),
    setSetting: (key, value) => invoke('set_setting', { key, value }),
    nestMode: (mode) => invoke('nest_mode', { mode }),
    fileSrc: (p) => T.core.convertFileSrc(p),
  };
}

export const api = inTauri ? tauri() : mock();
