use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Note {
    pub id: i64,
    pub text: String,
    pub category: String,
    pub kind: String,
    pub due_date: Option<String>,
    pub due_time: Option<String>,
    pub done: bool,
    pub pinned: bool,
    pub created_at: String,
    pub updated_at: String,
    /// Ruta absoluta del archivo adjunto (imagen o archivo), si tiene.
    #[serde(default)]
    pub attachment: Option<String>,
    #[serde(default)]
    pub mime: Option<String>,
    /// De dónde vino: aplicación y título de la ventana activa al copiar/anotar.
    #[serde(default)]
    pub source_app: Option<String>,
    #[serde(default)]
    pub source_title: Option<String>,
}

#[derive(Deserialize, Debug)]
pub struct NewNote {
    pub text: String,
    pub category: String,
    pub kind: String,
    pub due_date: Option<String>,
    pub due_time: Option<String>,
    #[serde(default)]
    pub attachment: Option<String>,
    #[serde(default)]
    pub mime: Option<String>,
    #[serde(default)]
    pub source_app: Option<String>,
    #[serde(default)]
    pub source_title: Option<String>,
}

/// Algo que se copió al portapapeles.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Clip {
    pub id: i64,
    /// "texto", "imagen" o "archivos"
    pub kind: String,
    pub text: String,
    /// Imagen guardada en disco (para kind = imagen)
    pub file: Option<String>,
    pub hash: String,
    pub saved: bool,
    pub created_at: String,
    pub source_app: Option<String>,
    pub source_title: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Category {
    pub name: String,
    pub color: String,
    pub keywords: String,
    pub position: i64,
}

const SCHEMA: &str = "
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS notes (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    text        TEXT NOT NULL,
    category    TEXT NOT NULL DEFAULT 'General',
    kind        TEXT NOT NULL DEFAULT 'nota',
    due_date    TEXT,
    due_time    TEXT,
    done        INTEGER NOT NULL DEFAULT 0,
    pinned      INTEGER NOT NULL DEFAULT 0,
    notified    INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notes_due ON notes(due_date);
CREATE TABLE IF NOT EXISTS clips (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    kind        TEXT NOT NULL,
    text        TEXT NOT NULL DEFAULT '',
    file        TEXT,
    hash        TEXT NOT NULL,
    saved       INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS categories (
    name      TEXT PRIMARY KEY,
    color     TEXT NOT NULL DEFAULT '#8b8b8b',
    keywords  TEXT NOT NULL DEFAULT '',
    position  INTEGER NOT NULL DEFAULT 100
);
";

const DEFAULT_CATEGORIES: &[(&str, &str, &str)] = &[
    ("General", "#8b8b8b", ""),
    ("Personal", "#e0794c", "turno,medico,dentista,odontologo,banco,gym,cumple,familia,mama,papa,veterinario,tramite,dni,auto,casa"),
    ("Front", "#4c8de0", "front,frontend,css,boton,pantalla,ui,ux,estilo,html,react,vue,vista,componente,diseño,responsive,formulario,modal"),
    ("Back", "#7a5ce0", "back,backend,api,endpoint,servidor,base de datos,bd,sql,query,migracion,deploy,docker,auth,login"),
    ("Ideas", "#e0c04c", "idea,se me ocurre,podria,estaria bueno,y si"),
    ("Compras", "#4cb07a", "comprar,super,supermercado,mercado,farmacia,pedir"),
    ("Claves", "#d0506a", ""),
    ("Archivos", "#a0785a", ""),
];

pub fn now() -> String {
    chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string()
}

fn row_to_note(r: &Row) -> rusqlite::Result<Note> {
    Ok(Note {
        id: r.get(0)?,
        text: r.get(1)?,
        category: r.get(2)?,
        kind: r.get(3)?,
        due_date: r.get(4)?,
        due_time: r.get(5)?,
        done: r.get::<_, i64>(6)? != 0,
        pinned: r.get::<_, i64>(7)? != 0,
        created_at: r.get(8)?,
        updated_at: r.get(9)?,
        attachment: r.get(10)?,
        mime: r.get(11)?,
        source_app: r.get(12)?,
        source_title: r.get(13)?,
    })
}

const NOTE_COLS: &str =
    "id, text, category, kind, due_date, due_time, done, pinned, created_at, updated_at, attachment, mime, source_app, source_title";

pub struct Db {
    conn: Connection,
}

impl Db {
    pub fn open(path: &Path) -> rusqlite::Result<Self> {
        let conn = Connection::open(path)?;
        conn.execute_batch(SCHEMA)?;
        // Migraciones: columnas nuevas en bases creadas por versiones anteriores.
        for (table, new_cols) in [
            ("notes", &["attachment", "mime", "source_app", "source_title"][..]),
            ("clips", &["source_app", "source_title"][..]),
        ] {
            let cols: Vec<String> = {
                let mut st = conn.prepare(&format!("SELECT name FROM pragma_table_info('{table}')"))?;
                let rows = st.query_map([], |r| r.get::<_, String>(0))?;
                rows.collect::<rusqlite::Result<_>>()?
            };
            for col in new_cols {
                if !cols.iter().any(|c| c == col) {
                    conn.execute(&format!("ALTER TABLE {table} ADD COLUMN {col} TEXT"), [])?;
                }
            }
        }
        let count: i64 = conn.query_row("SELECT COUNT(*) FROM categories", [], |r| r.get(0))?;
        if count == 0 {
            for (i, (name, color, kw)) in DEFAULT_CATEGORIES.iter().enumerate() {
                conn.execute(
                    "INSERT INTO categories (name, color, keywords, position) VALUES (?1, ?2, ?3, ?4)",
                    params![name, color, kw, i as i64],
                )?;
            }
        }
        // Categoría para archivos e imágenes (también en bases ya existentes).
        conn.execute(
            "INSERT OR IGNORE INTO categories (name, color, keywords, position) VALUES ('Archivos', '#a0785a', '', 50)",
            [],
        )?;
        Ok(Db { conn })
    }

    pub fn all_notes(&self) -> rusqlite::Result<Vec<Note>> {
        let mut st = self
            .conn
            .prepare(&format!("SELECT {NOTE_COLS} FROM notes ORDER BY created_at DESC"))?;
        let rows = st.query_map([], row_to_note)?;
        rows.collect()
    }

    fn get_note(&self, id: i64) -> rusqlite::Result<Note> {
        self.conn.query_row(
            &format!("SELECT {NOTE_COLS} FROM notes WHERE id = ?1"),
            [id],
            row_to_note,
        )
    }

    fn ensure_category(&self, name: &str) -> rusqlite::Result<()> {
        self.conn.execute(
            "INSERT OR IGNORE INTO categories (name, color, position) VALUES (?1, '#8b8b8b', 100)",
            [name],
        )?;
        Ok(())
    }

    pub fn add_note(&self, n: &NewNote) -> rusqlite::Result<Note> {
        let ts = now();
        self.ensure_category(&n.category)?;
        self.conn.execute(
            "INSERT INTO notes (text, category, kind, due_date, due_time, created_at, updated_at, attachment, mime, source_app, source_title)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?7, ?8, ?9, ?10)",
            params![n.text, n.category, n.kind, n.due_date, n.due_time, ts, n.attachment, n.mime, n.source_app, n.source_title],
        )?;
        self.get_note(self.conn.last_insert_rowid())
    }

    pub fn update_note(&self, n: &Note) -> rusqlite::Result<Note> {
        self.ensure_category(&n.category)?;
        // Si cambia la fecha/hora, el recordatorio vuelve a quedar pendiente de aviso.
        self.conn.execute(
            "UPDATE notes SET text = ?1, category = ?2, kind = ?3,
                notified = CASE WHEN due_date IS ?4 AND due_time IS ?5 THEN notified ELSE 0 END,
                due_date = ?4, due_time = ?5, done = ?6, pinned = ?7, updated_at = ?8
             WHERE id = ?9",
            params![n.text, n.category, n.kind, n.due_date, n.due_time, n.done as i64, n.pinned as i64, now(), n.id],
        )?;
        self.get_note(n.id)
    }

    /// Borra la nota y devuelve su adjunto (para borrar el archivo si es una copia nuestra).
    pub fn delete_note(&self, id: i64) -> rusqlite::Result<Option<String>> {
        let att: Option<String> = self
            .conn
            .query_row("SELECT attachment FROM notes WHERE id = ?1", [id], |r| r.get(0))
            .optional()?
            .flatten();
        self.conn.execute("DELETE FROM notes WHERE id = ?1", [id])?;
        Ok(att)
    }

    // ---------- Portapapeles ----------

    fn row_to_clip(r: &Row) -> rusqlite::Result<Clip> {
        Ok(Clip {
            id: r.get(0)?,
            kind: r.get(1)?,
            text: r.get(2)?,
            file: r.get(3)?,
            hash: r.get(4)?,
            saved: r.get::<_, i64>(5)? != 0,
            created_at: r.get(6)?,
            source_app: r.get(7)?,
            source_title: r.get(8)?,
        })
    }

    pub fn clips(&self) -> rusqlite::Result<Vec<Clip>> {
        let mut st = self.conn.prepare(
            "SELECT id, kind, text, file, hash, saved, created_at, source_app, source_title FROM clips ORDER BY id DESC",
        )?;
        let rows = st.query_map([], Self::row_to_clip)?;
        rows.collect()
    }

    pub fn get_clip(&self, id: i64) -> rusqlite::Result<Clip> {
        self.conn.query_row(
            "SELECT id, kind, text, file, hash, saved, created_at, source_app, source_title FROM clips WHERE id = ?1",
            [id],
            Self::row_to_clip,
        )
    }

    pub fn last_clip_hash(&self) -> rusqlite::Result<Option<String>> {
        self.conn
            .query_row("SELECT hash FROM clips ORDER BY id DESC LIMIT 1", [], |r| r.get(0))
            .optional()
    }

    /// Agrega un recorte. Si ya existía uno igual, lo sube al principio. Devuelve el recorte y
    /// los archivos de imagen que quedaron fuera del límite (para borrarlos del disco).
    #[allow(clippy::too_many_arguments)]
    pub fn add_clip(&self, kind: &str, text: &str, file: Option<&str>, hash: &str, keep: i64, source: Option<(&str, &str)>) -> rusqlite::Result<(Clip, Vec<String>)> {
        self.conn.execute("DELETE FROM clips WHERE hash = ?1", [hash])?;
        self.conn.execute(
            "INSERT INTO clips (kind, text, file, hash, created_at, source_app, source_title) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![kind, text, file, hash, now(), source.map(|s| s.0), source.map(|s| s.1)],
        )?;
        let clip = self.get_clip(self.conn.last_insert_rowid())?;
        let old: Vec<String> = {
            let mut st = self.conn.prepare(
                "SELECT file FROM clips WHERE file IS NOT NULL AND id NOT IN (SELECT id FROM clips ORDER BY id DESC LIMIT ?1)",
            )?;
            let rows = st.query_map([keep], |r| r.get::<_, String>(0))?;
            rows.collect::<rusqlite::Result<_>>()?
        };
        self.conn.execute(
            "DELETE FROM clips WHERE id NOT IN (SELECT id FROM clips ORDER BY id DESC LIMIT ?1)",
            [keep],
        )?;
        Ok((clip, old))
    }

    pub fn mark_clip_saved(&self, id: i64) -> rusqlite::Result<()> {
        self.conn.execute("UPDATE clips SET saved = 1 WHERE id = ?1", [id])?;
        Ok(())
    }

    pub fn delete_clip(&self, id: i64) -> rusqlite::Result<Option<String>> {
        let file: Option<String> = self
            .conn
            .query_row("SELECT file FROM clips WHERE id = ?1", [id], |r| r.get(0))
            .optional()?
            .flatten();
        self.conn.execute("DELETE FROM clips WHERE id = ?1", [id])?;
        Ok(file)
    }

    pub fn clear_clips(&self) -> rusqlite::Result<Vec<String>> {
        let files: Vec<String> = {
            let mut st = self.conn.prepare("SELECT file FROM clips WHERE file IS NOT NULL")?;
            let rows = st.query_map([], |r| r.get::<_, String>(0))?;
            rows.collect::<rusqlite::Result<_>>()?
        };
        self.conn.execute("DELETE FROM clips", [])?;
        Ok(files)
    }

    // ---------- Ajustes ----------

    pub fn setting(&self, key: &str, default: &str) -> String {
        self.conn
            .query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| r.get(0))
            .optional()
            .ok()
            .flatten()
            .unwrap_or_else(|| default.to_string())
    }

    pub fn set_setting(&self, key: &str, value: &str) -> rusqlite::Result<()> {
        self.conn.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = ?2",
            params![key, value],
        )?;
        Ok(())
    }

    pub fn categories(&self) -> rusqlite::Result<Vec<Category>> {
        let mut st = self
            .conn
            .prepare("SELECT name, color, keywords, position FROM categories ORDER BY position, name")?;
        let rows = st.query_map([], |r| {
            Ok(Category { name: r.get(0)?, color: r.get(1)?, keywords: r.get(2)?, position: r.get(3)? })
        })?;
        rows.collect()
    }

    /// Crea o actualiza una categoría; si se renombró, mueve sus notas.
    pub fn save_category(&self, c: &Category, old_name: Option<&str>) -> rusqlite::Result<()> {
        match old_name {
            Some(old) if old != c.name => {
                self.conn.execute(
                    "UPDATE categories SET name = ?1, color = ?2, keywords = ?3, position = ?4 WHERE name = ?5",
                    params![c.name, c.color, c.keywords, c.position, old],
                )?;
                self.conn
                    .execute("UPDATE notes SET category = ?1 WHERE category = ?2", params![c.name, old])?;
            }
            _ => {
                self.conn.execute(
                    "INSERT INTO categories (name, color, keywords, position) VALUES (?1, ?2, ?3, ?4)
                     ON CONFLICT(name) DO UPDATE SET color = ?2, keywords = ?3, position = ?4",
                    params![c.name, c.color, c.keywords, c.position],
                )?;
            }
        }
        Ok(())
    }

    pub fn delete_category(&self, name: &str) -> rusqlite::Result<()> {
        if name == "General" {
            return Ok(());
        }
        self.conn
            .execute("UPDATE notes SET category = 'General' WHERE category = ?1", [name])?;
        self.conn.execute("DELETE FROM categories WHERE name = ?1", [name])?;
        Ok(())
    }

    /// Recordatorios con hora que ya llegaron y todavía no se avisaron. Los marca como avisados.
    pub fn take_due_reminders(&self, today: &str, hhmm: &str) -> rusqlite::Result<Vec<Note>> {
        let notes: Vec<Note> = {
            let mut st = self.conn.prepare(&format!(
                "SELECT {NOTE_COLS} FROM notes
                 WHERE done = 0 AND notified = 0 AND due_time IS NOT NULL
                   AND (due_date < ?1 OR (due_date = ?1 AND due_time <= ?2))
                   AND due_date >= date(?1, '-1 day')"
            ))?;
            let rows = st.query_map(params![today, hhmm], row_to_note)?;
            rows.collect::<rusqlite::Result<_>>()?
        };
        for n in &notes {
            self.conn.execute("UPDATE notes SET notified = 1 WHERE id = ?1", [n.id])?;
        }
        Ok(notes)
    }

    /// (atrasadas, para hoy) pendientes.
    pub fn today_summary(&self, today: &str) -> rusqlite::Result<(i64, i64)> {
        let overdue = self.conn.query_row(
            "SELECT COUNT(*) FROM notes WHERE done = 0 AND due_date < ?1",
            [today],
            |r| r.get(0),
        )?;
        let due_today = self.conn.query_row(
            "SELECT COUNT(*) FROM notes WHERE done = 0 AND due_date = ?1",
            [today],
            |r| r.get(0),
        )?;
        Ok((overdue, due_today))
    }

}
