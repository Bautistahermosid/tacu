//! ¿De dónde viene lo que copiaste? Wayland no lo dice, pero KDE sabe qué ventana está activa.
//! Cargamos un script chiquito en KWin que, cada vez que cambia la ventana activa (o su título,
//! p. ej. al cambiar de pestaña en el navegador), le avisa a Tacu por D-Bus.
use serde::Serialize;
use std::sync::{Mutex, OnceLock};

#[derive(Clone, Debug, Serialize)]
pub struct Source {
    pub app: String,
    pub title: String,
}

/// Última ventana activa que no es de Tacu.
static LAST: Mutex<Option<Source>> = Mutex::new(None);
static CONN: OnceLock<zbus::blocking::Connection> = OnceLock::new();

const BUS_NAME: &str = "dev.apunte.Tacu";
const OBJ_PATH: &str = "/dev/apunte/Tacu";
const SCRIPT_NAME: &str = "tacu-ventana-activa";
const SCRIPT: &str = r#"
var actual = null;
function avisar() {
    var w = workspace.activeWindow;
    if (!w) return;
    callDBus("dev.apunte.Tacu", "/dev/apunte/Tacu", "dev.apunte.Tacu", "ActiveWindow",
             String(w.resourceClass || ""), String(w.caption || ""));
}
function alActivar(w) {
    if (actual) { try { actual.captionChanged.disconnect(avisar); } catch (e) {} }
    actual = w;
    if (w) w.captionChanged.connect(avisar);
    avisar();
}
workspace.windowActivated.connect(alActivar);
alActivar(workspace.activeWindow);
"#;

struct Tracker;

#[zbus::interface(name = "dev.apunte.Tacu")]
impl Tracker {
    fn active_window(&self, class: String, caption: String) {
        let lc = class.to_lowercase();
        if class.is_empty() || lc == "tacu" || caption.starts_with("Tacu") || lc.contains("plasmashell") {
            return;
        }
        *LAST.lock().unwrap() = Some(Source { app: class, title: caption });
    }
}

pub fn last() -> Option<Source> {
    LAST.lock().unwrap().clone()
}

/// Arranca el servicio D-Bus y carga el script en KWin. Si no es KDE, simplemente no hay origen.
pub fn start() -> bool {
    let run = || -> zbus::Result<()> {
        let conn = zbus::blocking::connection::Builder::session()?
            .name(BUS_NAME)?
            .serve_at(OBJ_PATH, Tracker)?
            .build()?;
        let path = std::env::temp_dir().join(format!("{SCRIPT_NAME}.js"));
        std::fs::write(&path, SCRIPT).map_err(|e| zbus::Error::Failure(e.to_string()))?;
        let scripting = zbus::blocking::Proxy::new(&conn, "org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting")?;
        let _: zbus::Result<bool> = scripting.call("unloadScript", &(SCRIPT_NAME,));
        let id: i32 = scripting.call("loadScript", &(path.to_string_lossy().as_ref(), SCRIPT_NAME))?;
        if id >= 0 {
            let script = zbus::blocking::Proxy::new(&conn, "org.kde.KWin", format!("/Scripting/Script{id}"), "org.kde.kwin.Script")?;
            let _: zbus::Result<()> = script.call("run", &());
        }
        let _ = CONN.set(conn);
        Ok(())
    };
    match run() {
        Ok(()) => true,
        Err(e) => {
            eprintln!("Sin origen de las copias (KWin no disponible): {e}");
            false
        }
    }
}

/// Descarga el script de KWin al salir.
pub fn stop() {
    if let Some(conn) = CONN.get() {
        if let Ok(p) = zbus::blocking::Proxy::new(conn, "org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting") {
            let _: zbus::Result<bool> = p.call("unloadScript", &(SCRIPT_NAME,));
        }
    }
}
