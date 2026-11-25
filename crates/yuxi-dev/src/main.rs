//! Development bridge. Serves the built UI and exposes the core over HTTP on
//! 127.0.0.1, to test the whole flow in an ordinary browser. It is not part of
//! the app that ships.
//!
//! Usage: `cargo run -p yuxi-dev -- [--data DIR] [--port 4517] [--static dist] [--simulated-ai]`

use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tiny_http::{Header, Method, Request, Response, Server};
use yuxi_core::adapters::keychain::InMemorySecrets;
use yuxi_core::adapters::simulated_ai::SimulatedProviders;
use yuxi_core::adapters::LiveProviders;
use yuxi_core::app::Core;
use yuxi_core::domain::settings::AiMode;
use yuxi_core::ports::secrets::{credential_name, SecretStore};
use yuxi_core::ports::ProviderFactory;

struct Options {
    data: PathBuf,
    port: u16,
    static_dir: Option<PathBuf>,
    simulated_ai: bool,
}

fn options() -> Options {
    let mut o = Options { data: PathBuf::from(".yuxi-dev"), port: 4517, static_dir: None, simulated_ai: false };
    let mut args = std::env::args().skip(1);
    while let Some(a) = args.next() {
        match a.as_str() {
            "--data" => o.data = PathBuf::from(args.next().expect("--data needs a folder")),
            "--port" => o.port = args.next().and_then(|p| p.parse().ok()).expect("--port needs a number"),
            "--static" => o.static_dir = Some(PathBuf::from(args.next().expect("--static needs a folder"))),
            "--simulated-ai" => o.simulated_ai = true,
            other => panic!("unknown option: {other}"),
        }
    }
    o
}

fn header(name: &str, value: &str) -> Header {
    Header::from_bytes(name.as_bytes(), value.as_bytes()).expect("valid header")
}

fn respond_json(req: Request, v: Value) {
    let _ = req.respond(Response::from_string(v.to_string()).with_header(header("content-type", "application/json; charset=utf-8")));
}

fn respond_text(req: Request, status: u16, text: &str) {
    let _ = req.respond(Response::from_string(text).with_status_code(status));
}

fn content_type(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "ico" => "image/x-icon",
        "pdf" => "application/pdf",
        "json" | "map" => "application/json",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "wasm" => "application/wasm",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = vec![];
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(if b[i] == b'+' { b' ' } else { b[i] });
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// File to serve for a URL path of a static multi-page build: the file itself,
/// the page's `index.html` (`/catalog` and `/catalog/`), `<page>.html`, and the
/// site's `index.html` as the last resort.
fn static_file(base: &Path, url_path: &str) -> PathBuf {
    let relative = percent_decode(url_path);
    let relative = relative.trim_matches('/');
    let fallback = base.join("index.html");
    if relative.is_empty() || relative.split('/').any(|part| part == ".." || part.is_empty()) {
        return fallback;
    }
    let direct = base.join(relative);
    if direct.is_file() {
        return direct;
    }
    let page = direct.join("index.html");
    if page.is_file() {
        return page;
    }
    let flat = base.join(format!("{relative}.html"));
    if flat.is_file() {
        return flat;
    }
    fallback
}

fn handle(mut req: Request, core: &Core, o: &Options, uploads: &Path) {
    let url = req.url().to_string();
    let (path, query) = url.split_once('?').unwrap_or((&url, ""));
    match (req.method().clone(), path) {
        (Method::Post, "/api") => {
            let mut body = String::new();
            let _ = req.as_reader().read_to_string(&mut body);
            let call: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
            let cmd = call["cmd"].as_str().unwrap_or("");
            let r = match core.dispatch(cmd, call["args"].clone()) {
                Ok(data) => json!({"ok": true, "data": data}),
                Err(e) => json!({"ok": false, "error": e.to_json()}),
            };
            respond_json(req, r);
        }
        // A browser does not hand out file paths: the photo is uploaded and imported from here.
        (Method::Post, "/upload") => {
            let name = query.strip_prefix("name=").map(percent_decode).unwrap_or_else(|| "photo.jpg".into());
            let safe: String = name.chars().filter(|c| c.is_alphanumeric() || matches!(c, '.' | '-' | '_' | ' ')).collect();
            let dir = uploads.join(uuid::Uuid::new_v4().simple().to_string());
            let mut bytes = vec![];
            let ok = std::fs::create_dir_all(&dir).is_ok() && req.as_reader().read_to_end(&mut bytes).is_ok();
            let dest = dir.join(if safe.is_empty() { "photo.jpg".to_string() } else { safe });
            if ok && std::fs::write(&dest, bytes).is_ok() {
                respond_json(req, json!({"path": dest}));
            } else {
                respond_text(req, 500, "could not save the upload");
            }
        }
        // Reports and exports: only inside the bridge's data folder.
        (Method::Get, "/file") => {
            let wanted = PathBuf::from(query.strip_prefix("path=").map(percent_decode).unwrap_or_default());
            let allowed = wanted.canonicalize().ok().zip(o.data.canonicalize().ok()).map_or(false, |(p, base)| p.starts_with(base));
            match (allowed, std::fs::read(&wanted)) {
                (true, Ok(bytes)) => {
                    let _ = req.respond(Response::from_data(bytes).with_header(header("content-type", content_type(&wanted))));
                }
                _ => respond_text(req, 404, "not found"),
            }
        }
        (Method::Get, _) => {
            let Some(base) = &o.static_dir else {
                respond_text(req, 404, "Yuxi bridge. The UI runs separately with `npm run dev`.");
                return;
            };
            let file = static_file(base, path);
            match std::fs::read(&file) {
                Ok(bytes) => {
                    let _ = req.respond(Response::from_data(bytes).with_header(header("content-type", content_type(&file))));
                }
                Err(_) => respond_text(req, 404, "not found"),
            }
        }
        _ => respond_text(req, 405, "method not allowed"),
    }
}

fn main() {
    let o = options();
    std::fs::create_dir_all(&o.data).expect("could not create the data folder");
    let secrets = InMemorySecrets::default();
    if let Ok(key) = std::env::var("ANTHROPIC_API_KEY") {
        let _ = secrets.set(credential_name(AiMode::Byok), &key);
    }
    let providers: Arc<dyn ProviderFactory> = if o.simulated_ai {
        let _ = secrets.set(credential_name(AiMode::Byok), "simulated-credential-for-development");
        // A delay per call, so the progress shows in the UI.
        Arc::new(SimulatedProviders::new(350))
    } else {
        Arc::new(LiveProviders)
    };
    let core = Core::with(&o.data, Arc::new(secrets), providers).expect("could not open the core");
    let uploads = o.data.join("uploads");
    let server = Arc::new(Server::http(("127.0.0.1", o.port)).expect("could not open the port"));
    println!("Yuxi bridge at http://127.0.0.1:{} · data in {}{}", o.port, o.data.display(), if o.simulated_ai { " · simulated AI" } else { "" });
    let o = Arc::new(o);
    let mut workers = vec![];
    for _ in 0..8 {
        let (server, core, o, uploads) = (server.clone(), core.clone(), o.clone(), uploads.clone());
        workers.push(std::thread::spawn(move || {
            while let Ok(req) = server.recv() {
                handle(req, &core, &o, &uploads);
            }
        }));
    }
    for w in workers {
        let _ = w.join();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn static_pages_of_a_multi_page_build_resolve() {
        let dir = std::env::temp_dir().join(format!("yuxi-dev-static-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(dir.join("catalog")).unwrap();
        std::fs::create_dir_all(dir.join("_astro")).unwrap();
        std::fs::write(dir.join("index.html"), "home").unwrap();
        std::fs::write(dir.join("catalog/index.html"), "catalog").unwrap();
        std::fs::write(dir.join("usage.html"), "usage").unwrap();
        std::fs::write(dir.join("_astro/app.js"), "js").unwrap();
        let read = |url: &str| std::fs::read_to_string(static_file(&dir, url)).unwrap();
        assert_eq!(read("/"), "home");
        assert_eq!(read("/catalog"), "catalog");
        assert_eq!(read("/catalog/"), "catalog");
        assert_eq!(read("/catalog/index.html"), "catalog");
        assert_eq!(read("/usage"), "usage");
        assert_eq!(read("/_astro/app.js"), "js");
        // Unknown pages and attempts to leave the folder fall back to the home page.
        assert_eq!(read("/project"), "home");
        assert_eq!(read("/../secret"), "home");
        assert_eq!(read("/catalog/%2e%2e/%2e%2e/etc/passwd"), "home");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn decodes_query_values() {
        assert_eq!(percent_decode("fachada%20A+1.jpg"), "fachada A 1.jpg");
        assert_eq!(percent_decode("%2Ftmp%2Fx"), "/tmp/x");
    }
}
