# Ghost Lens — Admin Panel v3 (user detail + photo gallery + bulk actions)

Repo: `github.com/sa1834461-droid/Cc`
Age v2 er `/admin` fix er upor ekhon **admin panel er notun feature** shoho.

---

## 1. Notun ki ki holо

### Accounts list (admin er prothom page)

- **Avatar / thumbnail** — prottek account er pashe tar **latest photo** er choto thumbnail dekhay (photo na thakle letter).
- **Photo / video count** ar **storage** — koto photo, koto clip, koto MB.
- **Last activity + IP** — shesh capture kobe, kon IP theke.
- **Search box** — naam ba ID diye khujo.
- **Sort** — Newest / Name / Most photos / Recently active.
- **Bulk select** — checkbox diye onek account ek sathe **Enable / Disable / Delete**.
- Role, status badge, join date — ageo chilo, ekhon aro parisarchar.

### User detail page — **naam e click korlei khulbe**

Kono account er naam (jemon `hasib`) e click korle:

- **Header** — boro avatar (latest photo), role, active/disabled, join date, last login, last capture time.
- **Stats** — koto session, koto photo, koto video, total storage.
- **Detector link** — Copy / Open button.
- **IP list** — oi account je je IP theke capture koreche.
- **PHOTOS gallery** — oi account er **shob photo** grid akare (shob session mile).
  - Photo e click → **fullscreen lightbox**, `←` `→` arrow diye next/prev, `Esc` diye bondho.
  - Prottek photo er upore `×` button — **single photo delete**.
- **VIDEO CLIPS** — shob video, play kora jay, delete kora jay.
- **SESSIONS table** — session ID, time, IP, file count, device, View / Delete.

### Actions (user detail page e)

| Button | Ki kore |
|---|---|
| **Download all (.zip)** | oi account er **shob photo + video ek zip** e download (400MB porjonto) |
| **Disable / Enable** | account off / on |
| **Reset PW** | notun password |
| **New link** | notun detector link (purano link bondho) |
| **Make admin / Make user** | role toggle |
| **Delete all captures** | account thake, shob photo/video muchhe jay |
| **Delete account** | account + tar shob capture muchhe jay |

### Session modal (All captures tab)

- Modal er vitore o prottek photo / video te `delete` button ache — ekta ekta file mucha jay.
- Shesh photo delete kore dile o session ta "empty" hisebe thake (history thake) — puro session muchhte "Delete session".

### Backend notun / update kora endpoint

| Method | Path | Ki kore |
|---|---|---|
| GET | `/api/admin/users` | age + `photos, videos, bytes, last, last_ip, thumb, last_login` |
| GET | `/api/admin/users/<id>` | puro profile + `sessions, photos, videos, ips` |
| GET | `/api/admin/users/<id>/zip` | shob media zip download |
| POST | `/api/admin/users/<id>/clear` | capture shob muchhe dey, account rakhe |
| POST | `/api/admin/users/bulk` | `{ids:[...], action:"enable"|"disable"|"delete"}` |
| POST | `/api/captures/<id>/files/<name>/delete` | single photo/video delete (admin ba owner) |
| GET | `/api/admin/stats` | age + `photos, videos` total |

Security: age er moto e — admin chara kono admin API e dhukte parbe na (403), owner chara tar media e o na.
Self-delete / last admin delete block kora ache (bulk delete e o skip hoy).

---

## 2. Ki ki file change hoyeche

- `main.rs` — notun endpoint + `last_login` field + zip writer (kono notun crate lagbe na)
- `public/admin.html` — notun UI structure + lightbox
- `public/assets/admin.js` — notun admin logic
- `public/assets/app.css` — notun style (toolbar, user head, gallery, lightbox)
- `ghost-lens` — **ready binary** (Linux x86-64, static — rebuild lagbe na)

`users.json` e ekta notun field `last_login` add hoy — purano data automatically compatible, kichu moche na.

---

## 3. Server e lagano

### Way A — VPS + systemd (sobcheye fast) ⭐

Server e zip upload koro, tarpor:

```bash
cd /tmp && unzip ghost-lens-admin-v3.zip && cd ghost-lens-admin-v3

sh fix-on-server.sh
# default path na hole:
# APP=/root/ghost-lens sh fix-on-server.sh
```

Script nijei:
1. service stop
2. purano `ghost-lens`, `main.rs`, `admin.html`, `admin.js`, `app.css` er backup (`*.bak-DATE`)
3. notun file copy (binary + main.rs + public/)
4. service start
5. `/health`, `/admin`, `admin.js` check — `v3 frontend: OK` dekhabe

MANUAL korte chaile:

```bash
sudo systemctl stop ghost-lens
sudo cp /opt/ghost-lens/ghost-lens /opt/ghost-lens/ghost-lens.bak-$(date +%s)
sudo cp ghost-lens /opt/ghost-lens/ghost-lens && chmod +x /opt/ghost-lens/ghost-lens
sudo cp main.rs    /opt/ghost-lens/main.rs
sudo cp public/admin.html        /opt/ghost-lens/public/admin.html
sudo cp public/assets/admin.js   /opt/ghost-lens/public/assets/admin.js
sudo cp public/assets/app.css    /opt/ghost-lens/public/assets/app.css
sudo systemctl start ghost-lens
```

> `uname -m` e `x86_64` na dile (ARM server) binary ta cholbe na — Way B koro.

### Way B — GitHub / Docker / Fly / Render

1. Repo e **4 ta file replace** koro (Add file → Upload files):
   - `main.rs`
   - `public/admin.html`
   - `public/assets/admin.js`
   - `public/assets/app.css`
2. Redeploy:
   - **Docker / VPS**: `docker compose up -d --build`
   - **Fly**: `fly deploy`
3. Browser e **hard refresh** (Ctrl+F5) — na hole purano `admin.js` cache theke cholbe.

---

## 4. Verify (2 minute)

1. `https://<domain>/admin` → Accounts tab.
2. Prottek account er pashe thumbnail / photo count / last activity dekhba.
3. `hasib` (ba je account er capture ache) e click → PHOTOS gallery khulbe.
4. Photo e click → fullscreen lightbox, arrow diye navigate.
5. "Download all (.zip)" → zip download hobe (khule dekho vitore session folder ache).
6. Checkbox diye 2 ta account select → Enable / Disable / Delete bar.
7. Session modal e photo delete.

---

## 5. Test kora hoyeche (local, tomar server e na)

Local test server e (mock data diye):

- **39 API checks pass** — login/last_login, admin users enrich, user detail (photos/videos/sessions/ips), zip valid + CRC ok, single file delete, clear captures, bulk enable/disable/delete (self + last-admin skip), permission checks (non-admin 403, other user media 403).
- **28 UI checks pass** (real headless Chromium) — list render + thumbnail load, search, sort, bulk bar, user detail (4 photos / 2 videos / 2 sessions), lightbox open + arrow + Esc, photo delete → 3 remain, back, captures tab + modal, mobile 390px (no horizontal overflow), zero JS errors.

Tomar server e ami langsung test kori ni — install kore uporer 7 ta step dekhe nishchit koro.
Kono step e atke gele `fix-on-server.sh` er output paste koro, dekhe bole debo.

---

## 6. Rollback

```bash
sudo systemctl stop ghost-lens
sudo cp /opt/ghost-lens/ghost-lens.bak-<DATE> /opt/ghost-lens/ghost-lens
sudo cp /opt/ghost-lens/main.rs.bak-<DATE>    /opt/ghost-lens/main.rs
sudo cp /opt/ghost-lens/public/admin.html.bak-<DATE>      /opt/ghost-lens/public/admin.html
sudo cp /opt/ghost-lens/public/assets/admin.js.bak-<DATE> /opt/ghost-lens/public/assets/admin.js
sudo cp /opt/ghost-lens/public/assets/app.css.bak-<DATE>  /opt/ghost-lens/public/assets/app.css
sudo systemctl start ghost-lens
```

Data (`users.json`, `captures.json`, `media/`) er kichu change hoy na — v2 e ferot gele o data thik thakbe.
