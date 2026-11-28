mod clip;
mod db;
mod files;
mod kwin;

use base64::Engine;
use db::{Category, Clip, Db, NewNote, Note};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, DragDropEvent, Emitter, LogicalSize, Manager, RunEvent, State, WindowEvent};
use tauri_plugin_notification::NotificationExt;

struct AppState(Mutex<Db>);
type R<T> = Result<T, String>;

fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

/// ¿Está Tacu en primer plano? (si copiás algo desde Tacu no te pregunta si guardarlo)
static TACU_FOCUSED: AtomicBool = AtomicBool::new(false);
/// El primer aviso de `wl-paste --watch` es lo que ya había al arrancar: no preguntar por eso.
static FIRST_CLIP: AtomicBool = AtomicBool::new(true);

fn data_path(app: &AppHandle) -> PathBuf {
    app.path().app_data_dir().unwrap_or_else(|_| PathBuf::from("."))
}

// ---------- Notas ----------

#[tauri::command]
fn get_notes(state: State<AppState>) -> R<Vec<Note>> {
    state.0.lock().unwrap().all_notes().map_err(err)
}

#[tauri::command]
fn add_note(app: AppHandle, state: State<AppState>, note: NewNote) -> R<Note> {
    let n = state.0.lock().unwrap().add_note(&note).map_err(err)?;
    let _ = app.emit("notes-changed", ());
    Ok(n)
}

#[tauri::command]
fn update_note(app: AppHandle, state: State<AppState>, note: Note) -> R<Note> {
    let n = state.0.lock().unwrap().update_note(&note).map_err(err)?;
    let _ = app.emit("notes-changed", ());
    Ok(n)
}

#[tauri::command]
fn delete_note(app: AppHandle, state: State<AppState>, id: i64) -> R<()> {
    let att = state.0.lock().unwrap().delete_note(id).map_err(err)?;
    if let Some(a) = att {
        files::remove_if_ours(&a, &data_path(&app));
    }
    let _ = app.emit("notes-changed", ());
    Ok(())
}

// ---------- Archivos e imágenes ----------

fn add_paths(app: &AppHandle, paths: &[PathBuf]) -> R<Vec<Note>> {
    let dir = data_path(app).join("files");
    let state = app.state::<AppState>();
    let mut out = vec![];
    for p in paths {
        let (dest, mime, name) = files::import(p, &dir).map_err(err)?;
        let kind = if mime.starts_with("image/") { "imagen" } else { "archivo" };
        let note = NewNote {
            text: name,
            category: "Archivos".into(),
            kind: kind.into(),
            due_date: None,
            due_time: None,
            attachment: Some(dest.display().to_string()),
            mime: Some(mime),
            source_app: None,
            source_title: None,
        };
        out.push(state.0.lock().unwrap().add_note(&note).map_err(err)?);
    }
    let _ = app.emit("notes-changed", ());
    Ok(out)
}

#[tauri::command]
fn add_files(app: AppHandle, paths: Vec<String>) -> R<Vec<Note>> {
    let paths: Vec<PathBuf> = paths.into_iter().map(PathBuf::from).collect();
    add_paths(&app, &paths)
}

/// Imagen pegada (Ctrl+V) en un campo de Tacu. Llega en base64 desde la interfaz.
#[tauri::command]
fn save_image(app: AppHandle, state: State<AppState>, data: String, mime: String, text: String, category: String) -> R<Note> {
    let bytes = base64::engine::general_purpose::STANDARD.decode(data).map_err(err)?;
    let dest = files::save_bytes(&bytes, &mime, &data_path(&app).join("files"), "imagen").map_err(err)?;
    let note = NewNote {
        text: if text.trim().is_empty() { "Imagen pegada".into() } else { text },
        category,
        kind: "imagen".into(),
        due_date: None,
        due_time: None,
        attachment: Some(dest.display().to_string()),
        mime: Some(mime),
        source_app: None,
        source_title: None,
    };
    let n = state.0.lock().unwrap().add_note(&note).map_err(err)?;
    let _ = app.emit("notes-changed", ());
    Ok(n)
}

/// Abre un adjunto con la aplicación predeterminada.
#[tauri::command]
fn open_path(path: String) -> R<()> {
    if !Path::new(&path).exists() {
        return Err("El archivo ya no existe".into());
    }
    std::process::Command::new("xdg-open").arg(&path).spawn().map_err(err)?;
    Ok(())
}

/// Muestra el archivo seleccionado en Dolphin (o el gestor de archivos que haya).
#[tauri::command]
fn reveal_path(path: String) -> R<()> {
    let uri = format!("file://{path}");
    let ok = std::process::Command::new("dbus-send")
        .args(["--session", "--dest=org.freedesktop.FileManager1", "--type=method_call",
               "/org/freedesktop/FileManager1", "org.freedesktop.FileManager1.ShowItems",
               &format!("array:string:{uri}"), "string:"])
        .status()
        .map(|s| s.success())
        .unwrap_or(false);
    if !ok {
        let dir = Path::new(&path).parent().map(|p| p.to_path_buf()).unwrap_or_default();
        std::process::Command::new("xdg-open").arg(dir).spawn().map_err(err)?;
    }
    Ok(())
}

/// Copia una imagen (o archivo) de Tacu al portapapeles.
#[tauri::command]
fn copy_attachment(path: String, mime: String) -> R<()> {
    let p = Path::new(&path);
    if mime.starts_with("image/") {
        clip::copy_file(p, &mime).map_err(err)
    } else {
        clip::copy_bytes(format!("file://{path}\n").as_bytes(), "text/uri-list").map_err(err)
    }
}

// ---------- Portapapeles ----------

#[tauri::command]
fn get_clips(state: State<AppState>) -> R<Vec<Clip>> {
    state.0.lock().unwrap().clips().map_err(err)
}

#[tauri::command]
fn mark_clip_saved(app: AppHandle, state: State<AppState>, id: i64) -> R<()> {
    state.0.lock().unwrap().mark_clip_saved(id).map_err(err)?;
    let _ = app.emit("clips-changed", ());
    Ok(())
}

/// Guarda como nota un recorte que es imagen o archivos (el texto lo guarda la interfaz con el parser).
#[tauri::command]
fn clip_to_note(app: AppHandle, id: i64) -> R<Vec<Note>> {
    let clip = app.state::<AppState>().0.lock().unwrap().get_clip(id).map_err(err)?;
    let notes = match clip.kind.as_str() {
        "imagen" => {
            let src = clip.file.clone().ok_or("La imagen ya no está")?;
            let bytes = std::fs::read(&src).map_err(err)?;
            let mime = files::mime_for(Path::new(&src)).to_string();
            let dest = files::save_bytes(&bytes, &mime, &data_path(&app).join("files"), "imagen").map_err(err)?;
            let note = NewNote {
                text: "Imagen copiada".into(),
                category: "Archivos".into(),
                kind: "imagen".into(),
                due_date: None,
                due_time: None,
                attachment: Some(dest.display().to_string()),
                mime: Some(mime),
                source_app: clip.source_app.clone(),
                source_title: clip.source_title.clone(),
            };
            vec![app.state::<AppState>().0.lock().unwrap().add_note(&note).map_err(err)?]
        }
        "archivos" => {
            let paths: Vec<PathBuf> = clip.text.lines().map(PathBuf::from).filter(|p| p.exists()).collect();
            add_paths(&app, &paths)?
        }
        _ => return Err("Los textos se guardan desde la interfaz".into()),
    };
    app.state::<AppState>().0.lock().unwrap().mark_clip_saved(id).map_err(err)?;
    let _ = app.emit("notes-changed", ());
    let _ = app.emit("clips-changed", ());
    Ok(notes)
}

#[tauri::command]
fn copy_clip(app: AppHandle, id: i64) -> R<()> {
    let clip = app.state::<AppState>().0.lock().unwrap().get_clip(id).map_err(err)?;
    match (clip.kind.as_str(), &clip.file) {
        ("imagen", Some(f)) => clip::copy_file(Path::new(f), files::mime_for(Path::new(f))).map_err(err),
        ("archivos", _) => {
            let list: String = clip.text.lines().map(|l| format!("file://{l}\n")).collect();
            clip::copy_bytes(list.as_bytes(), "text/uri-list").map_err(err)
        }
        _ => clip::copy_bytes(clip.text.as_bytes(), "text/plain;charset=utf-8").map_err(err),
    }
}

#[tauri::command]
fn delete_clip(app: AppHandle, state: State<AppState>, id: i64) -> R<()> {
    if let Some(f) = state.0.lock().unwrap().delete_clip(id).map_err(err)? {
        files::remove_if_ours(&f, &data_path(&app));
    }
    let _ = app.emit("clips-changed", ());
    Ok(())
}

#[tauri::command]
fn clear_clips(app: AppHandle, state: State<AppState>) -> R<()> {
    for f in state.0.lock().unwrap().clear_clips().map_err(err)? {
        files::remove_if_ours(&f, &data_path(&app));
    }
    let _ = app.emit("clips-changed", ());
    Ok(())
}

/// Se llama en cada cambio del portapapeles.
fn on_clipboard_change(app: &AppHandle) {
    let first = FIRST_CLIP.swap(false, Ordering::SeqCst);
    let state = app.state::<AppState>();
    let (history, ask) = {
        let db = state.0.lock().unwrap();
        (db.setting("history", "1") == "1", db.setting("ask_on_copy", "1") == "1")
    };
    if !history && !ask {
        return;
    }
    let Some(content) = clip::read_current() else { return };
    let (kind, text, img): (&str, String, Option<(Vec<u8>, &str)>) = match content {
        clip::Content::Text(t) => ("texto", t, None),
        clip::Content::Files(f) => ("archivos", f.join("\n"), None),
        clip::Content::Image(b, ext) => ("imagen", String::new(), Some((b, ext))),
    };
    let hash = match &img {
        Some((b, _)) => clip::hash_bytes(b),
        None => clip::hash_bytes(text.as_bytes()),
    };
    let own = clip::take_ignored(&hash);
    if state.0.lock().unwrap().last_clip_hash().ok().flatten().as_deref() == Some(hash.as_str()) {
        return;
    }
    let file = match img {
        Some((bytes, ext)) => {
            let dir = data_path(app).join("clips");
            let _ = std::fs::create_dir_all(&dir);
            let path = dir.join(format!("{hash}.{ext}"));
            if std::fs::write(&path, bytes).is_err() {
                return;
            }
            Some(path.display().to_string())
        }
        None => None,
    };
    let keep = if history { 200 } else { 1 };
    let src = kwin::last();
    let res = state.0.lock().unwrap().add_clip(
        kind, &text, file.as_deref(), &hash, keep,
        src.as_ref().map(|s| (s.app.as_str(), s.title.as_str())),
    );
    let Ok((clip, old)) = res else { return };
    for f in old {
        files::remove_if_ours(&f, &data_path(app));
    }
    let _ = app.emit("clips-changed", ());
    if ask && !first && !own && !TACU_FOCUSED.load(Ordering::SeqCst) {
        let _ = app.emit_to("nest", "clip-new", clip);
    }
}

#[tauri::command]
fn clipboard_status() -> bool {
    clip::available()
}

// ---------- Ajustes ----------

#[tauri::command]
fn get_settings(state: State<AppState>) -> serde_json::Value {
    let db = state.0.lock().unwrap();
    serde_json::json!({
        "ask_on_copy": db.setting("ask_on_copy", "1") == "1",
        "history": db.setting("history", "1") == "1",
        "nest": db.setting("nest", "1") == "1",
    })
}

#[tauri::command]
fn set_setting(app: AppHandle, state: State<AppState>, key: String, value: bool) -> R<()> {
    if !["ask_on_copy", "history", "nest"].contains(&key.as_str()) {
        return Err("Ajuste desconocido".into());
    }
    state.0.lock().unwrap().set_setting(&key, if value { "1" } else { "0" }).map_err(err)?;
    if key == "nest" {
        set_nest_mode(&app, if value { "idle" } else { "hidden" });
    }
    Ok(())
}

// ---------- Nido de Tacu (la "isla" de arriba) ----------

#[cfg(target_os = "linux")]
thread_local! {
    /// Ventana GTK propia del nido, convertida en capa de KDE (solo se toca desde el hilo principal).
    static NEST_LAYER: std::cell::RefCell<Option<gtk::ApplicationWindow>> = const { std::cell::RefCell::new(None) };
}

/// Convierte el nido en una capa de KDE anclada arriba al centro (wlr-layer-shell), así no es una
/// ventana común: no aparece en la barra de tareas ni le roba el foco a nadie.
/// La ventana que arma Tauri ya está construida y GTK no la vuelve a dibujar si se la convierte
/// después, así que creamos una ventana GTK nueva, la hacemos capa desde el principio y le pasamos
/// el contenido (la vista web) de la ventana de Tauri.
fn setup_nest(app: &AppHandle) {
    let Some(w) = app.get_webview_window("nest") else { return };
    #[cfg(target_os = "linux")]
    {
        use gtk::prelude::*;
        use gtk_layer_shell::LayerShell;
        if gtk_layer_shell::is_supported() {
            if let (Ok(old), Ok(vbox)) = (w.gtk_window(), w.default_vbox()) {
                if let Some(gapp) = old.application() {
                    old.remove(&vbox);
                    let win = gtk::ApplicationWindow::new(&gapp);
                    win.set_title("Tacu · nido");
                    win.set_decorated(false);
                    win.set_app_paintable(true);
                    if let Some(visual) = WidgetExt::screen(&win).and_then(|s| s.rgba_visual()) {
                        win.set_visual(Some(&visual));
                    }
                    win.add(&vbox);
                    win.init_layer_shell();
                    win.set_layer(gtk_layer_shell::Layer::Top);
                    win.set_anchor(gtk_layer_shell::Edge::Top, true);
                    win.set_layer_shell_margin(gtk_layer_shell::Edge::Top, 6);
                    win.set_keyboard_mode(gtk_layer_shell::KeyboardMode::None);
                    win.set_namespace("tacu-nido");
                    NEST_LAYER.with(|n| *n.borrow_mut() = Some(win));
                }
            }
        }
    }
    let show = app.state::<AppState>().0.lock().unwrap().setting("nest", "1") == "1";
    set_nest_mode(app, if show { "idle" } else { "hidden" });
}

fn set_nest_mode(app: &AppHandle, mode: &str) {
    let size = match mode {
        "idle" => Some((112, 40)),
        "ask" => Some((480, 150)),
        "drag" | "eat" => Some((480, 180)),
        _ => None,
    };
    let app2 = app.clone();
    let _ = app.run_on_main_thread(move || {
        #[cfg(target_os = "linux")]
        {
            use gtk::prelude::*;
            let handled = NEST_LAYER.with(|n| {
                let n = n.borrow();
                let Some(win) = n.as_ref() else { return false };
                match size {
                    Some((width, height)) => {
                        win.set_size_request(width, height);
                        win.resize(width, height);
                        win.show_all();
                    }
                    None => win.hide(),
                }
                true
            });
            if handled {
                return;
            }
        }
        // Sin capas (otro escritorio): ventana común siempre encima.
        let Some(w) = app2.get_webview_window("nest") else { return };
        match size {
            Some((width, height)) => {
                let _ = w.set_size(LogicalSize::new(width as f64, height as f64));
                let _ = w.show();
            }
            None => {
                let _ = w.hide();
            }
        }
    });
}

#[tauri::command]
fn nest_mode(app: AppHandle, state: State<AppState>, mode: String) {
    // Si el nido está apagado en ajustes, igual aparece para preguntar o comer, y después se va.
    let enabled = state.0.lock().unwrap().setting("nest", "1") == "1";
    let mode = if mode == "idle" && !enabled { "hidden".to_string() } else { mode };
    set_nest_mode(&app, &mode);
}

// ---------- Categorías ----------

#[tauri::command]
fn get_categories(state: State<AppState>) -> R<Vec<Category>> {
    state.0.lock().unwrap().categories().map_err(err)
}

#[tauri::command]
fn save_category(app: AppHandle, state: State<AppState>, cat: Category, old_name: Option<String>) -> R<()> {
    state.0.lock().unwrap().save_category(&cat, old_name.as_deref()).map_err(err)?;
    let _ = app.emit("notes-changed", ());
    Ok(())
}

#[tauri::command]
fn delete_category(app: AppHandle, state: State<AppState>, name: String) -> R<()> {
    state.0.lock().unwrap().delete_category(&name).map_err(err)?;
    let _ = app.emit("notes-changed", ());
    Ok(())
}

// ---------- Ventanas ----------

fn open_capture(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("capture") {
        let _ = w.center();
        let _ = w.show();
        let _ = w.set_focus();
        // Lo que anotes queda con la ventana en la que estabas (p. ej. la página de la clave).
        let _ = app.emit_to("capture", "capture-opened", kwin::last());
    }
}

fn open_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        let _ = app.emit_to("main", "main-opened", ());
    }
}

#[tauri::command]
fn show_capture(app: AppHandle) {
    open_capture(&app);
}

#[tauri::command]
fn hide_capture(app: AppHandle) {
    if let Some(w) = app.get_webview_window("capture") {
        let _ = w.hide();
    }
}

#[tauri::command]
fn show_main(app: AppHandle) {
    open_main(&app);
}

#[tauri::command]
fn quit(app: AppHandle) {
    app.exit(0);
}

// ---------- Arranque automático y atajo ----------

fn autostart_file() -> Option<PathBuf> {
    std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config/autostart/tacu.desktop"))
}

#[tauri::command]
fn get_autostart() -> bool {
    autostart_file().map(|p| p.exists()).unwrap_or(false)
}

#[tauri::command]
fn set_autostart(enabled: bool) -> R<()> {
    let path = autostart_file().ok_or("No se encontró HOME")?;
    if enabled {
        let exe = std::env::current_exe().map_err(err)?;
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(err)?;
        }
        let content = format!(
            "[Desktop Entry]\nType=Application\nName=Tacu\nComment=Notas y recordatorios\nExec=\"{}\"\nIcon=tacu\nTerminal=false\nX-GNOME-Autostart-enabled=true\n",
            exe.display()
        );
        std::fs::write(&path, content).map_err(err)?;
    } else if path.exists() {
        std::fs::remove_file(&path).map_err(err)?;
    }
    // Limpia el autoarranque del nombre anterior (Apunte), si quedó.
    if let Some(old) = std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config/autostart/apunte.desktop")) {
        let _ = std::fs::remove_file(old);
    }
    Ok(())
}

/// En Wayland, KDE elige el ícono de la ventana buscando un `.desktop` cuyo nombre coincida
/// con el app_id (para GTK es el nombre del programa: "tacu"). Sin ese archivo muestra el logo
/// genérico de Wayland. Lo instalamos en la carpeta del usuario, junto con los íconos; de paso
/// Tacu aparece en el lanzador de aplicaciones con la acción "Anotar".
fn install_desktop_entry() -> std::io::Result<()> {
    let home = PathBuf::from(std::env::var_os("HOME").ok_or(std::io::ErrorKind::NotFound)?);
    let icons: [(&str, &[u8]); 3] = [
        ("32x32", include_bytes!("../icons/32x32.png")),
        ("128x128", include_bytes!("../icons/128x128.png")),
        ("512x512", include_bytes!("../icons/icon.png")),
    ];
    for (size, bytes) in icons {
        let dir = home.join(format!(".local/share/icons/hicolor/{size}/apps"));
        std::fs::create_dir_all(&dir)?;
        let path = dir.join("tacu.png");
        if std::fs::read(&path).ok().as_deref() != Some(bytes) {
            std::fs::write(&path, bytes)?;
        }
    }
    let exe = std::env::current_exe()?;
    let entry = format!(
        "[Desktop Entry]\nType=Application\nName=Tacu\nGenericName=Notas y recordatorios\n\
         Comment=Anotá lo que se te cruce; Tacu lo ordena solo\nExec=\"{exe}\"\nIcon=tacu\nTerminal=false\n\
         Categories=Office;\nKeywords=notas;recordatorios;calendario;tareas;\nStartupWMClass=tacu\n\
         Actions=anotar;\n\n[Desktop Action anotar]\nName=Anotar\nExec=\"{exe}\" --capture\n",
        exe = exe.display()
    );
    let dir = home.join(".local/share/applications");
    std::fs::create_dir_all(&dir)?;
    let path = dir.join("tacu.desktop");
    if std::fs::read_to_string(&path).ok().as_deref() != Some(entry.as_str()) {
        std::fs::write(&path, entry)?;
    }
    // Instalado con el .rpm/.deb: el paquete trae su propio "Tacu.desktop". Lo ocultamos del menú
    // (un archivo con el mismo nombre en la carpeta del usuario tiene prioridad) para que no haya
    // dos "Tacu"; queda el nuestro, que es el que KDE usa para el ícono de la ventana.
    if exe.starts_with("/usr/") {
        let hide = "[Desktop Entry]\nType=Application\nName=Tacu\nExec=tacu\nNoDisplay=true\n";
        let p = dir.join("Tacu.desktop");
        if std::fs::read_to_string(&p).ok().as_deref() != Some(hide) {
            std::fs::write(&p, hide)?;
        }
    }
    Ok(())
}

/// Comando que el usuario asigna a un atajo de teclado en KDE (en Wayland las apps
/// no pueden registrar atajos globales por sí mismas).
#[tauri::command]
fn capture_command() -> R<String> {
    let exe = std::env::current_exe().map_err(err)?;
    Ok(format!("\"{}\" --capture", exe.display()))
}

#[tauri::command]
fn data_dir(app: AppHandle) -> R<String> {
    app.path().app_data_dir().map(|p| p.display().to_string()).map_err(err)
}

// ---------- Recordatorios ----------

fn notify(app: &AppHandle, title: &str, body: &str) {
    let _ = app.notification().builder().title(title).body(body).show();
}

fn startup_summary(app: &AppHandle) {
    let today = chrono::Local::now().format("%Y-%m-%d").to_string();
    let state = app.state::<AppState>();
    let res = state.0.lock().unwrap().today_summary(&today);
    if let Ok((overdue, due_today)) = res {
        if overdue + due_today > 0 {
            let mut parts = vec![];
            if due_today > 0 {
                parts.push(format!("{due_today} para hoy"));
            }
            if overdue > 0 {
                parts.push(format!("{overdue} atrasada(s)"));
            }
            notify(app, "Tacu · tu día", &parts.join(" · "));
        }
    }
}

fn spawn_reminder_loop(app: AppHandle) {
    std::thread::spawn(move || loop {
        let now = chrono::Local::now();
        let today = now.format("%Y-%m-%d").to_string();
        let hhmm = now.format("%H:%M").to_string();
        let due = {
            let state = app.state::<AppState>();
            let res = state.0.lock().unwrap().take_due_reminders(&today, &hhmm);
            res
        };
        if let Ok(notes) = due {
            for n in notes {
                let when = n.due_time.clone().unwrap_or_default();
                notify(&app, &format!("⏰ {when} · {}", n.category), &n.text);
            }
            let _ = app.emit("notes-changed", ());
        }
        std::thread::sleep(Duration::from_secs(20));
    });
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            // Segunda ejecución (p. ej. desde el atajo): reutilizamos la instancia abierta.
            if argv.iter().any(|a| a == "--capture") {
                open_capture(app);
            } else {
                open_main(app);
            }
        }))
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let db = Db::open(&dir.join("apunte.db"))?;
            app.manage(AppState(Mutex::new(db)));
            if let Err(e) = install_desktop_entry() {
                eprintln!("No se pudo instalar el acceso directo: {e}");
            }
            // Si el inicio automático estaba activo, que apunte a este programa (p. ej. tras instalar el .rpm).
            if get_autostart() {
                let _ = set_autostart(true);
            }

            let handle = app.handle().clone();
            if std::env::args().any(|a| a == "--capture") {
                open_capture(&handle);
            } else {
                open_main(&handle);
            }
            setup_nest(&handle);
            kwin::start();
            let h2 = handle.clone();
            if !clip::watch(move || on_clipboard_change(&h2)) {
                eprintln!("wl-clipboard no está instalado: sin historial del portapapeles");
            }
            startup_summary(&handle);
            spawn_reminder_loop(handle);
            Ok(())
        })
        .on_window_event(|window, event| {
            let label = window.label().to_string();
            match event {
                // Cerrar = ocultar: la app sigue viva para la captura rápida y los avisos.
                WindowEvent::CloseRequested { api, .. } => {
                    api.prevent_close();
                    let _ = window.hide();
                }
                WindowEvent::Focused(f) if label != "nest" => TACU_FOCUSED.store(*f, Ordering::SeqCst),
                // Archivos arrastrados: al nido (Tacu los "come") o a cualquier ventana de Tacu.
                WindowEvent::DragDrop(ev) => {
                    let app = window.app_handle().clone();
                    match ev {
                        DragDropEvent::Enter { paths, .. } if label == "nest" => {
                            set_nest_mode(&app, "drag");
                            let _ = app.emit_to("nest", "nest-drag", paths.len());
                        }
                        DragDropEvent::Leave if label == "nest" => {
                            let _ = app.emit_to("nest", "nest-leave", ());
                        }
                        DragDropEvent::Drop { paths, .. } => {
                            let paths = paths.clone();
                            std::thread::spawn(move || match add_paths(&app, &paths) {
                                Ok(notes) => {
                                    let target = if label == "nest" { "nest" } else { label.as_str() };
                                    let _ = app.emit_to(target, "files-eaten", notes.len());
                                }
                                Err(e) => {
                                    let _ = app.emit_to(label.as_str(), "files-error", e);
                                }
                            });
                        }
                        _ => {}
                    }
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_notes,
            add_note,
            update_note,
            delete_note,
            get_categories,
            save_category,
            delete_category,
            show_capture,
            hide_capture,
            show_main,
            quit,
            get_autostart,
            set_autostart,
            capture_command,
            data_dir,
            add_files,
            save_image,
            open_path,
            reveal_path,
            copy_attachment,
            get_clips,
            mark_clip_saved,
            clip_to_note,
            copy_clip,
            delete_clip,
            clear_clips,
            clipboard_status,
            get_settings,
            set_setting,
            nest_mode
        ])
        .build(tauri::generate_context!())
        .expect("error al iniciar Tacu")
        .run(|_app, event| {
            if let RunEvent::Exit = event {
                clip::stop();
                kwin::stop();
            }
        });
}
