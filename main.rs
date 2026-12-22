// Ghost Lens — camera capture platform (Rust, single static binary)
// Build: cargo build --release   (deps: tiny_http 0.12, serde_json 1, sha2 0.10)
// Run:   ./ghost-lens             (env: PORT, GHOST_DATA, GHOST_PUBLIC)

use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{SystemTime, UNIX_EPOCH};

use hosted_kit::serde_json::{self, json, Value};
use hosted_kit::sha2::{Digest, Sha256};
use hosted_kit::tiny_http::{Header, Method, Request, Response, Server, StatusCode};

const MAX_UPLOAD: u64 = 26 * 1024 * 1024;
const SESSION_TTL: i64 = 60 * 60 * 24 * 14;

static SEED: AtomicU64 = AtomicU64::new(0);

fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn rnd() -> u64 {
    let mut x = SEED.fetch_add(0x9E37_79B9_7F4A_7C15, Ordering::Relaxed);
    if x == 0 {
        x = now() as u64 ^ 0xDEAD_BEEF_1234_5678;
    }
    x ^= x << 13;
    x ^= x >> 7;
    x ^= x << 17;
    x
}

fn rand_hex(bytes: usize) -> String {
    let mut s = String::new();
    for _ in 0..bytes {
        s.push_str(&format!("{:02x}", (rnd() & 0xff) as u8));
    }
    s
}

fn hex(b: &[u8]) -> String {
    let mut s = String::with_capacity(b.len() * 2);
    for x in b {
        s.push_str(&format!("{:02x}", x));
    }
    s
}

fn hash_pw(salt: &str, pw: &str) -> String {
    let mut h = Sha256::new();
    h.update(salt.as_bytes());
    h.update(b"::");
    h.update(pw.as_bytes());
    let mut d: [u8; 32] = h.finalize().into();
    for _ in 0..14000 {
        let mut h2 = Sha256::new();
        h2.update(d);
        h2.update(salt.as_bytes());
        d = h2.finalize().into();
    }
    hex(&d)
}

// ---------------- models ----------------

#[derive(Clone)]
struct User {
    id: String,
    username: String,
    salt: String,
    pass: String,
    role: String,
    active: bool,
    created: i64,
    token: String,
    brand: String,
}

impl User {
    fn admin(&self) -> bool {
        self.role == "admin"
    }
    fn to_value(&self) -> Value {
        json!({
            "id": self.id, "username": self.username, "salt": self.salt, "pass": self.pass,
            "role": self.role, "active": self.active, "created": self.created,
            "token": self.token, "brand": self.brand
        })
    }
    fn from_value(v: &Value) -> User {
        User {
            id: sv(v, "id"),
            username: sv(v, "username"),
            salt: sv(v, "salt"),
            pass: sv(v, "pass"),
            role: if sv(v, "role").is_empty() { "user".into() } else { sv(v, "role") },
            active: v.get("active").and_then(|x| x.as_bool()).unwrap_or(true),
            created: v.get("created").and_then(|x| x.as_i64()).unwrap_or(0),
            token: sv(v, "token"),
            brand: if sv(v, "brand").is_empty() { "Phantom Lens".into() } else { sv(v, "brand") },
        }
    }
}

#[derive(Clone)]
struct Sess {
    token: String,
    uid: String,
    exp: i64,
}

#[derive(Clone)]
struct FRec {
    name: String,
    kind: String,
    size: u64,
}

#[derive(Clone)]
struct Cap {
    id: String,
    owner: String,
    owner_name: String,
    created: i64,
    ip: String,
    ua: String,
    device: String,
    files: Vec<FRec>,
    done: bool,
}

fn sv(v: &Value, k: &str) -> String {
    v.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string()
}

fn iv(v: &Value, k: &str) -> i64 {
    v.get(k).and_then(|x| x.as_i64()).unwrap_or(0)
}

struct Db {
    users: Vec<User>,
    sessions: Vec<Sess>,
    caps: Vec<Cap>,
    allow_register: bool,
    dir: PathBuf,
}

impl Db {
    fn load(dir: PathBuf) -> Db {
        let users = read_arr(&dir.join("users.json")).iter().map(User::from_value).collect();
        let sessions = read_arr(&dir.join("sessions.json"))
            .iter()
            .map(|v| Sess { token: sv(v, "token"), uid: sv(v, "uid"), exp: iv(v, "exp") })
            .collect::<Vec<_>>();
        let caps = read_arr(&dir.join("captures.json"))
            .iter()
            .map(|v| Cap {
                id: sv(v, "id"),
                owner: sv(v, "owner"),
                owner_name: sv(v, "owner_name"),
                created: iv(v, "created"),
                ip: sv(v, "ip"),
                ua: sv(v, "ua"),
                device: sv(v, "device"),
                done: v.get("done").and_then(|x| x.as_bool()).unwrap_or(false),
                files: v
                    .get("files")
                    .and_then(|f| f.as_array())
                    .map(|arr| {
                        arr.iter()
                            .map(|f| FRec {
                                name: sv(f, "name"),
                                kind: sv(f, "kind"),
                                size: f.get("size").and_then(|x| x.as_u64()).unwrap_or(0),
                            })
                            .collect()
                    })
                    .unwrap_or_default(),
            })
            .collect::<Vec<_>>();
        let cfg = fs::read(dir.join("config.json"))
            .ok()
            .and_then(|d| serde_json::from_slice::<Value>(&d).ok())
            .unwrap_or(Value::Null);
        let allow_register = cfg.get("allow_register").and_then(|x| x.as_bool()).unwrap_or(true);
        Db { users, sessions, caps, allow_register, dir }
    }

    fn persist(&self) {
        let _ = fs::create_dir_all(&self.dir);
        let users: Vec<Value> = self.users.iter().map(|u| u.to_value()).collect();
        write_json(&self.dir.join("users.json"), &Value::Array(users));
        let sessions: Vec<Value> = self
            .sessions
            .iter()
            .map(|s| json!({"token": s.token, "uid": s.uid, "exp": s.exp}))
            .collect();
        write_json(&self.dir.join("sessions.json"), &Value::Array(sessions));
        let caps: Vec<Value> = self
            .caps
            .iter()
            .map(|c| {
                json!({
                    "id": c.id, "owner": c.owner, "owner_name": c.owner_name, "created": c.created,
                    "ip": c.ip, "ua": c.ua, "device": c.device, "done": c.done,
                    "files": c.files.iter().map(|f| json!({"name": f.name, "kind": f.kind, "size": f.size})).collect::<Vec<_>>()
                })
            })
            .collect();
        write_json(&self.dir.join("captures.json"), &Value::Array(caps));
        write_json(&self.dir.join("config.json"), &json!({"allow_register": self.allow_register}));
    }
}

fn read_arr(p: &Path) -> Vec<Value> {
    fs::read(p)
        .ok()
        .and_then(|d| serde_json::from_slice::<Value>(&d).ok())
        .and_then(|v| v.as_array().cloned())
        .unwrap_or_default()
}

fn write_json(p: &Path, v: &Value) {
    if let Some(parent) = p.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(mut f) = fs::File::create(p) {
        let _ = f.write_all(serde_json::to_string_pretty(v).unwrap_or_default().as_bytes());
    }
}

struct App {
    db: Mutex<Db>,
    public: PathBuf,
    data: PathBuf,
}

// ---------------- http helpers ----------------

fn hdr(name: &'static str, val: &str) -> Header {
    Header::from_bytes(name.as_bytes(), val.as_bytes()).unwrap()
}

fn send_json(req: Request, code: u16, v: &Value) {
    let mut resp = Response::from_string(v.to_string()).with_status_code(StatusCode(code));
    resp.add_header(hdr("Content-Type", "application/json; charset=utf-8"));
    resp.add_header(hdr("Cache-Control", "no-store, max-age=0"));
    let _ = req.respond(resp);
}

fn ok(req: Request, v: Value) {
    send_json(req, 200, &v);
}

fn fail(req: Request, code: u16, msg: &str) {
    send_json(req, code, &json!({"ok": false, "error": msg}));
}

fn redirect(req: Request, to: &str) {
    let resp = Response::empty(StatusCode(302)).with_header(hdr("Location", to));
    let _ = req.respond(resp);
}

fn mime_of(p: &str) -> &'static str {
    let e = p.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    match e.as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" => "application/javascript; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "ico" => "image/x-icon",
        "webm" => "video/webm",
        "mp4" => "video/mp4",
        _ => "application/octet-stream",
    }
}

fn send_bytes(req: Request, data: Vec<u8>, mime: &'static str) {
    let mut resp = Response::from_data(data).with_status_code(StatusCode(200));
    resp.add_header(hdr("Content-Type", mime));
    resp.add_header(hdr("Cache-Control", "private, max-age=300"));
    let _ = req.respond(resp);
}

fn send_file_plain(req: Request, p: &Path) {
    match fs::read(p) {
        Ok(d) => {
            let m = mime_of(&p.to_string_lossy());
            send_bytes(req, d, m)
        }
        Err(_) => {
            let _ = req.respond(Response::from_string("not found").with_status_code(StatusCode(404)));
        }
    }
}

fn send_media(req: Request, p: &Path) {
    let data = match fs::read(p) {
        Ok(d) => d,
        Err(_) => {
            let _ = req.respond(Response::from_string("missing").with_status_code(StatusCode(404)));
            return;
        }
    };
    let total = data.len();
    let mime = mime_of(&p.to_string_lossy());

    let mut range: Option<(usize, usize)> = None;
    for h in req.headers() {
        if h.field.equiv("Range") {
            let v = h.value.as_str().to_string();
            if let Some(spec) = v.strip_prefix("bytes=") {
                let spec = spec.split(',').next().unwrap_or("");
                let mut it = spec.split('-');
                let a = it.next().unwrap_or("").trim().to_string();
                let b = it.next().unwrap_or("").trim().to_string();
                let start: usize = a.parse().unwrap_or(0);
                let end: usize = if b.is_empty() {
                    total.saturating_sub(1)
                } else {
                    b.parse::<usize>().unwrap_or(total.saturating_sub(1)).min(total.saturating_sub(1))
                };
                if start <= end && start < total {
                    range = Some((start, end));
                }
            }
        }
    }

    match range {
        Some((start, end)) => {
            let slice = data[start..=end].to_vec();
            let mut resp = Response::from_data(slice).with_status_code(StatusCode(206));
            resp.add_header(hdr("Content-Type", mime));
            resp.add_header(hdr("Accept-Ranges", "bytes"));
            resp.add_header(hdr("Cache-Control", "private, max-age=600"));
            resp.add_header(hdr("Content-Range", &format!("bytes {}-{}/{}", start, end, total)));
            let _ = req.respond(resp);
        }
        None => {
            let mut resp = Response::from_data(data).with_status_code(StatusCode(200));
            resp.add_header(hdr("Content-Type", mime));
            resp.add_header(hdr("Accept-Ranges", "bytes"));
            resp.add_header(hdr("Cache-Control", "private, max-age=600"));
            let _ = req.respond(resp);
        }
    }
}

fn cookie(headers: &[Header], key: &str) -> Option<String> {
    for h in headers {
        if h.field.equiv("Cookie") {
            for part in h.value.as_str().split(';') {
                let p = part.trim();
                if let Some(rest) = p.strip_prefix(&format!("{}=", key)) {
                    return Some(rest.to_string());
                }
            }
        }
    }
    None
}

fn client_ip(req: &Request) -> String {
    for h in req.headers() {
        if h.field.equiv("x-forwarded-for") || h.field.equiv("x-real-ip") {
            let v = h.value.as_str().trim().to_string();
            if !v.is_empty() {
                return v.split(',').next().unwrap_or("").trim().to_string();
            }
        }
    }
    req.remote_addr().map(|a| a.ip().to_string()).unwrap_or_default()
}

fn header_val(req: &Request, name: &'static str) -> String {
    for h in req.headers() {
        if h.field.equiv(name) {
            return h.value.as_str().to_string();
        }
    }
    String::new()
}

fn query_param(q: &str, key: &str) -> String {
    for part in q.split('&') {
        if let Some((k, v)) = part.split_once('=') {
            if k == key {
                return urldecode(v);
            }
        }
    }
    String::new()
}

fn urldecode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out: Vec<u8> = Vec::new();
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'%' if i + 2 < b.len() => {
                let h = (b[i + 1] as char).to_digit(16);
                let l = (b[i + 2] as char).to_digit(16);
                if let (Some(h), Some(l)) = (h, l) {
                    out.push((h * 16 + l) as u8);
                    i += 3;
                    continue;
                }
                out.push(b[i]);
                i += 1;
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            c => {
                out.push(c);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).to_string()
}

fn read_body(req: &mut Request) -> Option<Vec<u8>> {
    let mut buf = Vec::new();
    let mut r = req.as_reader().take(MAX_UPLOAD + 1);
    if r.read_to_end(&mut buf).is_err() {
        return None;
    }
    if buf.len() as u64 > MAX_UPLOAD {
        return None;
    }
    Some(buf)
}

fn body_json(body: &[u8]) -> Value {
    serde_json::from_slice::<Value>(body).unwrap_or(Value::Null)
}

// ---------------- auth ----------------

impl App {
    fn user_by_session(&self, tok: &str) -> Option<User> {
        let db = self.db.lock().ok()?;
        let s = db.sessions.iter().find(|s| s.token == tok && s.exp > now())?;
        db.users.iter().find(|u| u.id == s.uid && u.active).cloned()
    }
    fn user_by_token(&self, link: &str) -> Option<User> {
        let db = self.db.lock().ok()?;
        db.users.iter().find(|u| u.token == link && u.active).cloned()
    }
    fn find_user(&self, name: &str) -> Option<User> {
        let db = self.db.lock().ok()?;
        db.users.iter().find(|u| u.username.eq_ignore_ascii_case(name)).cloned()
    }
    fn media_dir(&self, cap: &str) -> PathBuf {
        self.data.join("media").join(cap)
    }
}

fn new_user(name: &str, pw: &str, role: &str, brand: &str) -> User {
    let salt = rand_hex(8);
    User {
        id: rand_hex(6),
        username: name.to_string(),
        salt: salt.clone(),
        pass: hash_pw(&salt, pw),
        role: role.to_string(),
        active: true,
        created: now(),
        token: rand_hex(9),
        brand: brand.to_string(),
    }
}

fn public_user(u: &User) -> Value {
    json!({
        "id": u.id, "username": u.username, "role": u.role, "active": u.active,
        "created": u.created, "token": u.token, "brand": u.brand,
        "link": format!("/g/{}", u.token)
    })
}

fn cap_json(c: &Cap, with_files: bool) -> Value {
    let mut v = json!({
        "id": c.id, "owner": c.owner, "owner_name": c.owner_name, "created": c.created,
        "ip": c.ip, "ua": c.ua, "device": c.device, "done": c.done,
        "photos": c.files.iter().filter(|f| f.kind != "video").count(),
        "videos": c.files.iter().filter(|f| f.kind == "video").count(),
    });
    if with_files {
        let files: Vec<Value> = c
            .files
            .iter()
            .map(|f| json!({"name": f.name, "kind": f.kind, "size": f.size, "url": format!("/media/{}/{}", c.id, f.name)}))
            .collect();
        v["files"] = Value::Array(files);
        v["thumb"] = c
            .files
            .iter()
            .find(|f| f.kind != "video")
            .map(|f| json!(format!("/media/{}/{}", c.id, f.name)))
            .unwrap_or(Value::Null);
    }
    v
}

// ---------------- routing ----------------

fn handle(req: Request, app: Arc<App>) {
    let raw = req.url().to_string();
    let (path, qs) = match raw.split_once('?') {
        Some((p, q)) => (p.to_string(), q.to_string()),
        None => (raw.clone(), String::new()),
    };
    let segs: Vec<String> = path
        .trim_matches('/')
        .split('/')
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .collect();
    let is_post = *req.method() == Method::Post;
    let sid = cookie(req.headers(), "sid");
    let me = sid.as_deref().and_then(|t| app.user_by_session(t));

    if !segs.is_empty() && segs[0] == "api" {
        handle_api(req, app, &segs, &qs, is_post, me, sid);
        return;
    }

    // media: owner or admin only
    if segs.len() == 3 && segs[0] == "media" {
        let cap_id = segs[1].clone();
        let fname = segs[2].clone();
        let cap = {
            let db = match app.db.lock() {
                Ok(d) => d,
                Err(_) => return fail(req, 500, "state"),
            };
            db.caps.iter().find(|c| c.id == cap_id).cloned()
        };
        let cap = match cap {
            Some(c) => c,
            None => {
                let _ = req.respond(Response::from_string("not found").with_status_code(StatusCode(404)));
                return;
            }
        };
        let allowed = match &me {
            Some(u) => u.admin() || u.id == cap.owner,
            None => false,
        };
        if !allowed {
            let _ = req.respond(Response::from_string("forbidden").with_status_code(StatusCode(403)));
            return;
        }
        let safe = fname.replace("..", "").replace('/', "");
        if !cap.files.iter().any(|f| f.name == safe) {
            let _ = req.respond(Response::from_string("not found").with_status_code(StatusCode(404)));
            return;
        }
        let p = app.media_dir(&cap.id).join(&safe);
        send_media(req, &p);
        return;
    }

    if segs.is_empty() {
        if let Some(u) = &me {
            return redirect(req, if u.admin() { "/admin" } else { "/app" });
        }
        return send_file_plain(req, &app.public.join("index.html"));
    }

    match segs[0].as_str() {
        "g" => {
            if segs.len() >= 2 {
                send_file_plain(req, &app.public.join("g.html"));
            } else {
                redirect(req, "/");
            }
        }
        "app" => match &me {
            Some(_) => send_file_plain(req, &app.public.join("app.html")),
            None => redirect(req, "/"),
        },
        "admin" => match &me {
            Some(u) if u.admin() => send_file_plain(req, &app.public.join("admin.html")),
            _ => redirect(req, "/"),
        },
        "assets" => {
            let name = segs[1..].join("/").replace("..", "");
            send_file_plain(req, &app.public.join("assets").join(name));
        }
        "health" => ok(req, json!({"ok": true})),
        _ => {
            let _ = req.respond(Response::from_string("not found").with_status_code(StatusCode(404)));
        }
    }
}

fn handle_api(
    mut req: Request,
    app: Arc<App>,
    segs: &[String],
    qs: &str,
    is_post: bool,
    me: Option<User>,
    sid: Option<String>,
) {
    let seg: Vec<&str> = segs.iter().map(|s| s.as_str()).collect();

    // POST /api/login
    if seg.len() == 2 && seg[1] == "login" && is_post {
        let body = body_json(&read_body(&mut req).unwrap_or_default());
        let name = sv(&body, "username").trim().to_string();
        let pw = sv(&body, "password");
        let user = match app.find_user(&name) {
            Some(u) => u,
            None => return fail(req, 401, "Wrong username or password"),
        };
        if !user.active {
            return fail(req, 403, "Account disabled");
        }
        if hash_pw(&user.salt, &pw) != user.pass {
            return fail(req, 401, "Wrong username or password");
        }
        let tok = rand_hex(20);
        if let Ok(mut db) = app.db.lock() {
            db.sessions.retain(|s| s.exp > now());
            db.sessions.push(Sess { token: tok.clone(), uid: user.id.clone(), exp: now() + SESSION_TTL });
            db.persist();
        }
        let mut resp = Response::from_string(json!({"ok": true, "user": public_user(&user)}).to_string())
            .with_status_code(StatusCode(200));
        resp.add_header(hdr("Content-Type", "application/json; charset=utf-8"));
        resp.add_header(hdr(
            "Set-Cookie",
            &format!("sid={}; Path=/; HttpOnly; SameSite=Lax; Max-Age={}", tok, SESSION_TTL),
        ));
        let _ = req.respond(resp);
        return;
    }

    // POST /api/register
    if seg.len() == 2 && seg[1] == "register" && is_post {
        let body = body_json(&read_body(&mut req).unwrap_or_default());
        let name = sv(&body, "username").trim().to_string();
        let pw = sv(&body, "password");
        let allowed = app.db.lock().map(|d| d.allow_register).unwrap_or(false);
        if !allowed {
            return fail(req, 403, "Sign up is closed");
        }
        if name.len() < 3 || name.len() > 24 {
            return fail(req, 400, "Username must be 3-24 characters");
        }
        if !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '.' || c == '-') {
            return fail(req, 400, "Username: letters, numbers, _ . - only");
        }
        if pw.len() < 5 {
            return fail(req, 400, "Password must be at least 5 characters");
        }
        if app.find_user(&name).is_some() {
            return fail(req, 409, "That username is taken");
        }
        let u = new_user(&name, &pw, "user", "Phantom Lens");
        let tok = rand_hex(20);
        if let Ok(mut db) = app.db.lock() {
            db.users.push(u.clone());
            db.sessions.push(Sess { token: tok.clone(), uid: u.id.clone(), exp: now() + SESSION_TTL });
            db.persist();
        }
        let mut resp = Response::from_string(json!({"ok": true, "user": public_user(&u)}).to_string())
            .with_status_code(StatusCode(200));
        resp.add_header(hdr("Content-Type", "application/json; charset=utf-8"));
        resp.add_header(hdr(
            "Set-Cookie",
            &format!("sid={}; Path=/; HttpOnly; SameSite=Lax; Max-Age={}", tok, SESSION_TTL),
        ));
        let _ = req.respond(resp);
        return;
    }

    // POST /api/logout
    if seg.len() == 2 && seg[1] == "logout" {
        if let Some(t) = &sid {
            if let Ok(mut db) = app.db.lock() {
                db.sessions.retain(|s| &s.token != t);
                db.persist();
            }
        }
        let mut resp = Response::from_string(json!({"ok": true}).to_string());
        resp.add_header(hdr("Content-Type", "application/json"));
        resp.add_header(hdr("Set-Cookie", "sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0"));
        let _ = req.respond(resp);
        return;
    }

    // GET /api/me
    if seg.len() == 2 && seg[1] == "me" {
        return match me {
            Some(u) => ok(req, json!({"ok": true, "user": public_user(&u)})),
            None => fail(req, 401, "Not signed in"),
        };
    }

    // POST /api/me/password
    if seg.len() == 3 && seg[1] == "me" && seg[2] == "password" && is_post {
        let u = match me {
            Some(u) => u,
            None => return fail(req, 401, "Not signed in"),
        };
        let body = body_json(&read_body(&mut req).unwrap_or_default());
        let old = sv(&body, "old");
        let newp = sv(&body, "new");
        if hash_pw(&u.salt, &old) != u.pass {
            return fail(req, 403, "Current password is wrong");
        }
        if newp.len() < 5 {
            return fail(req, 400, "New password too short");
        }
        if let Ok(mut db) = app.db.lock() {
            if let Some(x) = db.users.iter_mut().find(|x| x.id == u.id) {
                let salt = rand_hex(8);
                x.salt = salt.clone();
                x.pass = hash_pw(&salt, &newp);
            }
            db.persist();
        }
        return ok(req, json!({"ok": true}));
    }

    // GET /api/g/<token>
    if seg.len() == 3 && seg[1] == "g" {
        return match app.user_by_token(seg[2]) {
            Some(u) => ok(req, json!({"ok": true, "brand": u.brand})),
            None => fail(req, 404, "Link not active"),
        };
    }

    // POST /api/session/start
    if seg.len() == 3 && seg[1] == "session" && seg[2] == "start" && is_post {
        let body = body_json(&read_body(&mut req).unwrap_or_default());
        let link = sv(&body, "token");
        let owner = match app.user_by_token(&link) {
            Some(u) => u,
            None => return fail(req, 403, "Invalid link"),
        };
        let ip = client_ip(&req);
        let ua = header_val(&req, "user-agent");
        let device = format!(
            "{} | screen {} | {} | {}",
            sv(&body, "platform"),
            sv(&body, "screen"),
            sv(&body, "lang"),
            sv(&body, "tz")
        );
        let cap = Cap {
            id: rand_hex(8),
            owner: owner.id.clone(),
            owner_name: owner.username.clone(),
            created: now(),
            ip,
            ua,
            device,
            files: Vec::new(),
            done: false,
        };
        if let Ok(mut db) = app.db.lock() {
            db.caps.push(cap.clone());
            db.persist();
        }
        let _ = fs::create_dir_all(app.media_dir(&cap.id));
        return ok(req, json!({"ok": true, "sid": cap.id}));
    }

    // POST /api/session/<sid>/upload?k=front|back|video&ext=jpg|webm
    if seg.len() == 4 && seg[1] == "session" && seg[3] == "upload" && is_post {
        let cap_id = seg[2].to_string();
        let kind = match query_param(qs, "k").as_str() {
            "video" => "video",
            "back" => "back",
            _ => "front",
        }
        .to_string();
        let ext = match query_param(qs, "ext").to_ascii_lowercase().as_str() {
            "webm" => "webm",
            "mp4" => "mp4",
            "png" => "png",
            _ => "jpg",
        };
        let exists = app.db.lock().map(|db| db.caps.iter().any(|c| c.id == cap_id)).unwrap_or(false);
        if !exists {
            return fail(req, 404, "No such session");
        }
        let body = match read_body(&mut req) {
            Some(b) if !b.is_empty() => b,
            _ => return fail(req, 400, "Empty upload"),
        };
        let dir = app.media_dir(&cap_id);
        let _ = fs::create_dir_all(&dir);
        let mut n = 1;
        if let Ok(db) = app.db.lock() {
            if let Some(c) = db.caps.iter().find(|c| c.id == cap_id) {
                n = c.files.iter().filter(|f| f.kind == kind).count() + 1;
            }
        }
        let fname = format!("{}_{}.{}", kind, n, ext);
        let size = body.len() as u64;
        if fs::write(dir.join(&fname), &body).is_err() {
            return fail(req, 500, "Write failed");
        }
        if let Ok(mut db) = app.db.lock() {
            if let Some(c) = db.caps.iter_mut().find(|c| c.id == cap_id) {
                c.files.push(FRec { name: fname.clone(), kind: kind.clone(), size });
            }
            db.persist();
        }
        return ok(req, json!({"ok": true, "file": fname, "size": size}));
    }

    // POST /api/session/<sid>/finish
    if seg.len() == 4 && seg[1] == "session" && seg[3] == "finish" && is_post {
        let cap_id = seg[2].to_string();
        if let Ok(mut db) = app.db.lock() {
            if let Some(c) = db.caps.iter_mut().find(|c| c.id == cap_id) {
                c.done = true;
            }
            db.persist();
        }
        return ok(req, json!({"ok": true}));
    }

    let me = match me {
        Some(u) => u,
        None => return fail(req, 401, "Not signed in"),
    };

    // GET /api/captures
    if seg.len() == 2 && seg[1] == "captures" {
        let db = match app.db.lock() {
            Ok(d) => d,
            Err(_) => return fail(req, 500, "state"),
        };
        let mut list: Vec<Value> = db
            .caps
            .iter()
            .filter(|c| me.admin() || c.owner == me.id)
            .map(|c| cap_json(c, false))
            .collect();
        list.sort_by(|a, b| iv(b, "created").cmp(&iv(a, "created")));
        let total_media = db
            .caps
            .iter()
            .filter(|c| me.admin() || c.owner == me.id)
            .flat_map(|c| c.files.iter())
            .count();
        drop(db);
        return ok(
            req,
            json!({"ok": true, "captures": list, "total": list.len(), "total_media": total_media}),
        );
    }

    // GET /api/captures/<id> | POST /api/captures/<id>/delete
    if seg.len() >= 3 && seg[1] == "captures" {
        let cid = seg[2].to_string();
        if seg.len() == 4 && seg[3] == "delete" && is_post {
            let mut removed = false;
            if let Ok(mut db) = app.db.lock() {
                let allowed = db.caps.iter().find(|c| c.id == cid).map(|c| me.admin() || c.owner == me.id).unwrap_or(false);
                if allowed {
                    db.caps.retain(|c| c.id != cid);
                    db.persist();
                    removed = true;
                }
            }
            if !removed {
                return fail(req, 403, "Not allowed");
            }
            let _ = fs::remove_dir_all(app.media_dir(&cid));
            return ok(req, json!({"ok": true}));
        }
        let db = match app.db.lock() {
            Ok(d) => d,
            Err(_) => return fail(req, 500, "state"),
        };
        let found = db.caps.iter().find(|c| c.id == cid);
        return match found {
            Some(c) if me.admin() || c.owner == me.id => {
                let v = cap_json(c, true);
                drop(db);
                ok(req, json!({"ok": true, "capture": v}))
            }
            _ => fail(req, 404, "Not found"),
        };
    }

    if !me.admin() {
        return fail(req, 403, "Admin only");
    }

    // GET /api/admin/users
    if seg.len() == 3 && seg[1] == "admin" && seg[2] == "users" && !is_post {
        let db = match app.db.lock() {
            Ok(d) => d,
            Err(_) => return fail(req, 500, "state"),
        };
        let users: Vec<Value> = db
            .users
            .iter()
            .map(|u| {
                let mut v = public_user(u);
                v["captures"] = json!(db.caps.iter().filter(|c| c.owner == u.id).count());
                v["media"] = json!(db.caps.iter().filter(|c| c.owner == u.id).flat_map(|c| c.files.iter()).count());
                v
            })
            .collect();
        let allow = db.allow_register;
        drop(db);
        return ok(req, json!({"ok": true, "users": users, "allow_register": allow}));
    }

    // POST /api/admin/users
    if seg.len() == 3 && seg[1] == "admin" && seg[2] == "users" && is_post {
        let body = body_json(&read_body(&mut req).unwrap_or_default());
        let name = sv(&body, "username").trim().to_string();
        let pw = sv(&body, "password");
        let role = if sv(&body, "role") == "admin" { "admin" } else { "user" };
        let brand = {
            let b = sv(&body, "brand");
            if b.is_empty() { "Phantom Lens".to_string() } else { b }
        };
        if name.len() < 3 {
            return fail(req, 400, "Username too short");
        }
        if pw.len() < 5 {
            return fail(req, 400, "Password too short");
        }
        if app.find_user(&name).is_some() {
            return fail(req, 409, "Username already exists");
        }
        let u = new_user(&name, &pw, role, &brand);
        if let Ok(mut db) = app.db.lock() {
            db.users.push(u.clone());
            db.persist();
        }
        return ok(req, json!({"ok": true, "user": public_user(&u)}));
    }

    // POST /api/admin/users/<id>
    if seg.len() == 4 && seg[1] == "admin" && seg[2] == "users" && is_post {
        let uid = seg[3].to_string();
        let body = body_json(&read_body(&mut req).unwrap_or_default());
        let mut changed = false;
        let mut err: Option<String> = None;
        if let Ok(mut db) = app.db.lock() {
            let is_last_admin = {
                let target = db.users.iter().find(|u| u.id == uid);
                match target {
                    Some(u) => u.admin() && db.users.iter().filter(|x| x.admin() && x.active).count() <= 1,
                    None => false,
                }
            };
            if let Some(u) = db.users.iter_mut().find(|u| u.id == uid) {
                if let Some(a) = body.get("active").and_then(|x| x.as_bool()) {
                    if !a && is_last_admin {
                        err = Some("Cannot disable the last admin".into());
                    } else {
                        u.active = a;
                        changed = true;
                    }
                }
                let r = sv(&body, "role");
                if err.is_none() && (r == "admin" || r == "user") {
                    if r == "user" && u.admin() && is_last_admin {
                        err = Some("Cannot demote the last admin".into());
                    } else {
                        u.role = r;
                        changed = true;
                    }
                }
                let b = sv(&body, "brand");
                if !b.is_empty() {
                    u.brand = b;
                    changed = true;
                }
                let p = sv(&body, "password");
                if p.len() >= 5 {
                    let salt = rand_hex(8);
                    u.salt = salt.clone();
                    u.pass = hash_pw(&salt, &p);
                    changed = true;
                }
                if body.get("rotate_link").and_then(|x| x.as_bool()).unwrap_or(false) {
                    u.token = rand_hex(9);
                    changed = true;
                }
            }
            if changed {
                db.persist();
            }
        }
        if let Some(e) = err {
            return fail(req, 400, &e);
        }
        if !changed {
            return fail(req, 404, "User not found");
        }
        return ok(req, json!({"ok": true}));
    }

    // POST /api/admin/users/<id>/delete
    if seg.len() == 5 && seg[1] == "admin" && seg[2] == "users" && seg[4] == "delete" && is_post {
        let uid = seg[3].to_string();
        if uid == me.id {
            return fail(req, 400, "You cannot delete your own account");
        }
        let mut gone: Vec<String> = Vec::new();
        let mut done = false;
        let mut err: Option<String> = None;
        if let Ok(mut db) = app.db.lock() {
            let is_last_admin = db
                .users
                .iter()
                .find(|u| u.id == uid)
                .map(|u| u.admin() && db.users.iter().filter(|x| x.admin() && x.active).count() <= 1)
                .unwrap_or(false);
            if is_last_admin {
                err = Some("Cannot delete the last admin".into());
            } else if db.users.iter().any(|u| u.id == uid) {
                db.users.retain(|x| x.id != uid);
                db.sessions.retain(|s| s.uid != uid);
                gone = db.caps.iter().filter(|c| c.owner == uid).map(|c| c.id.clone()).collect();
                db.caps.retain(|c| c.owner != uid);
                db.persist();
                done = true;
            }
        }
        if let Some(e) = err {
            return fail(req, 400, &e);
        }
        if !done {
            return fail(req, 404, "User not found");
        }
        for c in gone {
            let _ = fs::remove_dir_all(app.media_dir(&c));
        }
        return ok(req, json!({"ok": true}));
    }

    // POST /api/admin/config
    if seg.len() == 3 && seg[1] == "admin" && seg[2] == "config" && is_post {
        let body = body_json(&read_body(&mut req).unwrap_or_default());
        let mut allow = true;
        if let Ok(mut db) = app.db.lock() {
            if let Some(a) = body.get("allow_register").and_then(|x| x.as_bool()) {
                db.allow_register = a;
                db.persist();
            }
            allow = db.allow_register;
        }
        return ok(req, json!({"ok": true, "allow_register": allow}));
    }

    // GET /api/admin/stats
    if seg.len() == 3 && seg[1] == "admin" && seg[2] == "stats" {
        let db = match app.db.lock() {
            Ok(d) => d,
            Err(_) => return fail(req, 500, "state"),
        };
        let media: u64 = db.caps.iter().flat_map(|c| c.files.iter()).map(|f| f.size).sum();
        let today = now() - 86400;
        let out = json!({
            "ok": true,
            "users": db.users.len(),
            "admins": db.users.iter().filter(|u| u.admin()).count(),
            "captures": db.caps.len(),
            "last24": db.caps.iter().filter(|c| c.created > today).count(),
            "media_bytes": media,
            "allow_register": db.allow_register
        });
        drop(db);
        return ok(req, out);
    }

    fail(req, 404, "Unknown endpoint");
}

fn main() {
    let port = std::env::var("PORT").unwrap_or_else(|_| "8080".to_string());
    let data = PathBuf::from(std::env::var("GHOST_DATA").unwrap_or_else(|_| "data".to_string()));
    let public = PathBuf::from(std::env::var("GHOST_PUBLIC").unwrap_or_else(|_| "public".to_string()));

    let _ = fs::create_dir_all(&data);
    let _ = fs::create_dir_all(data.join("media"));

    let mut db = Db::load(data.clone());
    if db.users.is_empty() {
        println!("[init] default admin created -> user: admin   pass: admin123  (change it after first login)");
        db.users.push(new_user("admin", "admin123", "admin", "Phantom Lens"));
    }
    db.sessions.retain(|s| s.exp > now());
    db.persist();

    let app = Arc::new(App { db: Mutex::new(db), public: public.clone(), data: data.clone() });

    let addr = format!("0.0.0.0:{}", port);
    let server = match Server::http(&addr) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("[fatal] cannot bind {}: {}", addr, e);
            std::process::exit(1);
        }
    };
    println!("[ghost-lens] listening on http://{}", addr);
    println!("[ghost-lens] data: {}", data.display());

    for req in server.incoming_requests() {
        let a = app.clone();
        thread::spawn(move || {
            let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| handle(req, a)));
        });
    }
}
