//! Archivos e imágenes que le das a Tacu: se copian a su carpeta de datos.
use std::path::{Path, PathBuf};

pub fn mime_for(path: &Path) -> &'static str {
    if path.is_dir() {
        return "inode/directory";
    }
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "avif" => "image/avif",
        "pdf" => "application/pdf",
        "txt" | "md" => "text/plain",
        "zip" => "application/zip",
        "mp4" => "video/mp4",
        "mp3" => "audio/mpeg",
        _ => "application/octet-stream",
    }
}

pub fn ext_for_mime(mime: &str) -> &'static str {
    match mime {
        "image/jpeg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        "image/svg+xml" => "svg",
        "image/bmp" => "bmp",
        _ => "png",
    }
}

fn stamp() -> String {
    chrono::Local::now().format("%Y%m%d-%H%M%S").to_string()
}

/// Ruta libre dentro de `dir` para `name` (agrega -2, -3… si ya existe).
pub fn free_path(dir: &Path, name: &str) -> PathBuf {
    let p = dir.join(name);
    if !p.exists() {
        return p;
    }
    let (stem, ext) = match name.rsplit_once('.') {
        Some((s, e)) => (s.to_string(), format!(".{e}")),
        None => (name.to_string(), String::new()),
    };
    (2..).map(|i| dir.join(format!("{stem}-{i}{ext}"))).find(|p| !p.exists()).unwrap()
}

/// Copia un archivo a la carpeta de Tacu. Las carpetas no se copian: se guarda el enlace.
/// Devuelve (ruta guardada, mime, nombre visible).
pub fn import(src: &Path, files_dir: &Path) -> std::io::Result<(PathBuf, String, String)> {
    let name = src.file_name().and_then(|n| n.to_str()).unwrap_or("archivo").to_string();
    let mime = mime_for(src).to_string();
    if src.is_dir() {
        return Ok((src.to_path_buf(), mime, name));
    }
    std::fs::create_dir_all(files_dir)?;
    let dest = free_path(files_dir, &format!("{}-{}", stamp(), name));
    std::fs::copy(src, &dest)?;
    Ok((dest, mime, name))
}

/// Guarda bytes de una imagen (pegada o copiada) como archivo nuevo.
pub fn save_bytes(bytes: &[u8], mime: &str, files_dir: &Path, base: &str) -> std::io::Result<PathBuf> {
    std::fs::create_dir_all(files_dir)?;
    let dest = free_path(files_dir, &format!("{}-{}.{}", stamp(), base, ext_for_mime(mime)));
    std::fs::write(&dest, bytes)?;
    Ok(dest)
}

/// Borra un archivo solo si está dentro de la carpeta de Tacu (nunca toca archivos tuyos de afuera).
pub fn remove_if_ours(path: &str, data_dir: &Path) {
    let p = Path::new(path);
    if let (Ok(p), Ok(d)) = (p.canonicalize(), data_dir.canonicalize()) {
        if p.starts_with(&d) && p.is_file() {
            let _ = std::fs::remove_file(p);
        }
    }
}
