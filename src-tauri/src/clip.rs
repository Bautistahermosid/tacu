//! Portapapeles en Wayland (KDE) usando `wl-clipboard`:
//! `wl-paste --watch` avisa cada vez que cambia y después leemos el contenido.
use std::hash::{Hash, Hasher};
use std::io::{BufRead, BufReader};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;

static WATCHER: Mutex<Option<Child>> = Mutex::new(None);
/// Hash de lo último que copió Tacu mismo, para no preguntar por eso.
static IGNORE: Mutex<Option<String>> = Mutex::new(None);

pub enum Content {
    Text(String),
    Image(Vec<u8>, &'static str),
    Files(Vec<String>),
}

pub fn available() -> bool {
    Command::new("wl-paste").arg("--version").stdout(Stdio::null()).stderr(Stdio::null()).status().is_ok()
}

pub fn hash_bytes(b: &[u8]) -> String {
    let mut h = std::collections::hash_map::DefaultHasher::new();
    b.hash(&mut h);
    format!("{:016x}", h.finish())
}

fn read_type(t: &str) -> Option<Vec<u8>> {
    let out = Command::new("wl-paste").args(["--no-newline", "--type", t]).stderr(Stdio::null()).output().ok()?;
    out.status.success().then_some(out.stdout)
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Lee lo que hay ahora en el portapapeles. Devuelve None si está vacío o si lo copió un
/// gestor de contraseñas (que lo marca como secreto).
pub fn read_current() -> Option<Content> {
    let out = Command::new("wl-paste").arg("--list-types").stderr(Stdio::null()).output().ok()?;
    let types: Vec<String> = String::from_utf8_lossy(&out.stdout).lines().map(|s| s.trim().to_string()).collect();
    let has = |t: &str| types.iter().any(|x| x == t);
    if types.is_empty() {
        return None;
    }
    if has("x-kde-passwordManagerHint") {
        if let Some(v) = read_type("x-kde-passwordManagerHint") {
            if String::from_utf8_lossy(&v).trim() == "secret" {
                return None;
            }
        }
    }
    // Archivos copiados desde Dolphin u otro gestor
    if has("text/uri-list") {
        if let Some(v) = read_type("text/uri-list") {
            let files: Vec<String> = String::from_utf8_lossy(&v)
                .lines()
                .map(str::trim)
                .filter_map(|l| l.strip_prefix("file://"))
                .map(percent_decode)
                .collect();
            if !files.is_empty() {
                return Some(Content::Files(files));
            }
        }
    }
    // Texto primero: muchas apps (planillas, navegadores) ofrecen también una imagen del texto.
    for t in ["text/plain;charset=utf-8", "UTF8_STRING", "text/plain", "STRING", "TEXT"] {
        if has(t) {
            if let Some(b) = read_type(t) {
                let s = String::from_utf8_lossy(&b).into_owned();
                if !s.trim().is_empty() {
                    return Some(Content::Text(s));
                }
            }
        }
    }
    for (t, ext) in [("image/png", "png"), ("image/jpeg", "jpg"), ("image/webp", "webp"), ("image/gif", "gif")] {
        if has(t) {
            if let Some(b) = read_type(t) {
                if !b.is_empty() {
                    return Some(Content::Image(b, ext));
                }
            }
        }
    }
    None
}

/// Arranca `wl-paste --watch` y llama a `on_change` en cada cambio. Devuelve false si no hay wl-clipboard.
pub fn watch<F: Fn() + Send + 'static>(on_change: F) -> bool {
    let child = Command::new("wl-paste")
        .args(["--watch", "echo", "."])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn();
    let Ok(mut child) = child else { return false };
    let Some(stdout) = child.stdout.take() else { return false };
    *WATCHER.lock().unwrap() = Some(child);
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines() {
            if line.is_err() {
                break;
            }
            on_change();
        }
    });
    true
}

pub fn stop() {
    if let Some(mut c) = WATCHER.lock().unwrap().take() {
        let _ = c.kill();
    }
}

/// ¿Es esto algo que acaba de copiar Tacu? (lo consume)
pub fn take_ignored(hash: &str) -> bool {
    let mut g = IGNORE.lock().unwrap();
    if g.as_deref() == Some(hash) {
        *g = None;
        true
    } else {
        false
    }
}

/// Copia bytes al portapapeles con `wl-copy` (queda sirviendo en segundo plano).
pub fn copy_bytes(bytes: &[u8], mime: &str) -> std::io::Result<()> {
    *IGNORE.lock().unwrap() = Some(hash_bytes(bytes));
    let mut child = Command::new("wl-copy").args(["--type", mime]).stdin(Stdio::piped()).spawn()?;
    if let Some(mut stdin) = child.stdin.take() {
        use std::io::Write;
        stdin.write_all(bytes)?;
    }
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

pub fn copy_file(path: &Path, mime: &str) -> std::io::Result<()> {
    copy_bytes(&std::fs::read(path)?, mime)
}
