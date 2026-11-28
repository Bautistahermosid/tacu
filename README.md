<p align="center"><img src="src/assets/tacu-icono.png" width="110" alt="Tacu"></p>

# Tacu

Notas, tareas, recordatorios, calendario y portapapeles en un solo lugar. Anotás lo que se te cruza y Tacu lo ordena solo.

<p align="center"><img src="src/assets/tacu-camina.png" width="260" alt=""></p>

## Qué hace

- **Anotar sin pensar dónde va**: un atajo (ej. `Meta+N`) abre un lanzador; escribís y `Enter`.
- **Fechas en lenguaje natural**: «mañana», «el jueves a las 10», «en 3 días», «15/12», «pasado mañana 18hs»… quedan en el calendario y te avisa a la hora.
- **Categorías automáticas** por palabras clave (Front, Back, Personal, Compras…) o forzadas con `#categoria`.
- **Claves ocultas**: «clave del router: abc123» se guarda en *Claves* con el valor tapado y un botón para copiarlo.
- **Portapapeles**: guarda lo que copiás (texto, imágenes, archivos) y Tacu se asoma arriba de la pantalla preguntando si lo guarda como nota.
- **De dónde vino**: cada copia y cada nota recuerda la app o el sitio (YouTube, WhatsApp, Claude…) en el que estabas.
- **El nido**: una isla arriba al centro; arrastrale archivos y Tacu se los come (los guarda en *Archivos*).
- **Vista Hoy** al prender la PC, con lo atrasado y lo del día.
- **Todo con teclado**: `F1` muestra los atajos.

## Instalar

Bajá el instalador de la última versión en **[Releases](../../releases)**:

| Sistema | Archivo | Cómo |
|---|---|---|
| Fedora, Nobara | `.rpm` | abrilo, o `sudo dnf install ./Tacu-*.rpm` |
| Ubuntu, Debian, Mint | `.deb` | abrilo, o `sudo apt install ./Tacu_*.deb` |
| Otras distros | `.AppImage` | dale permiso de ejecución y abrilo; instalá también `wl-clipboard` y `gtk-layer-shell` |

**Funciona completo en KDE Plasma con Wayland.** En otros escritorios andan las notas, el calendario y los recordatorios, pero no el nido ni el origen de las copias. Windows y macOS todavía no.

### Atajo para anotar desde cualquier lado

En Wayland las apps no pueden registrar atajos globales, así que se configura una vez en KDE:
**Configuración del sistema → Teclado → Atajos de teclado → Añadir nuevo → Comando**, con `tacu --capture`, y asignale `Meta+N`.

Cerrar la ventana solo la oculta (sigue para el atajo, el nido y los avisos). Para cerrarla del todo: **Ajustes → Cerrar Tacu** o `Ctrl+Q`.

Tus notas se guardan en `~/.local/share/dev.apunte.app/`.

## Desarrollo

Requisitos en Fedora / Nobara:

```bash
sudo dnf install rust cargo gcc webkit2gtk4.1-devel openssl-devel librsvg2-devel libxdo-devel gtk-layer-shell-devel wl-clipboard
```

```bash
npm install
npm run dev        # la app en modo desarrollo
npm test           # tests del parser de fechas y categorías
npm run preview    # solo la interfaz en el navegador, con datos de prueba
npm run build      # instaladores en src-tauri/target/release/bundle/
```

### Estructura

- `src/`: interfaz (HTML, CSS y JS sin bundler). `parser.js` entiende fechas y categorías; `nest.*` es el nido; `capture.*` el lanzador.
- `src-tauri/src/`: backend en Rust. `db.rs` (SQLite), `clip.rs` (portapapeles con wl-clipboard), `kwin.rs` (ventana activa vía un script de KWin), `files.rs` (adjuntos), `main.rs` (ventanas, nido con layer-shell, recordatorios).
- `assets-src/`: dibujos originales de Tacu.

### Publicar una versión

1. Subí el número en `package.json`, `src-tauri/Cargo.toml` y `src-tauri/tauri.conf.json`.
2. `git tag v0.2.0 && git push origin v0.2.0`
3. GitHub Actions compila el `.deb`, el `.rpm` y el AppImage y arma un Release en borrador. Revisalo y tocá **Publish release**.
