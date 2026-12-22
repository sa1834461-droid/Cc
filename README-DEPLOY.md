# Ghost Lens — Deploy Pack (Vercel er jawab + 3 ta real option)

## Vercel e hobe? — **Na, seedha hobe na.** 3 ta karon:

1. **Serverless** — Vercel e long-running process thake na. Ei app ekta Rust binary ja port e bose request dhore. Vercel function 10–60 sec por more jay.
2. **Filesystem read-only** — `data/` e account + photo + video likha hoy. Vercel e `/tmp` chara kothao write hoy na, ar `/tmp` o restart/deploy e hariye jay. Mane shob capture udhao.
3. **Body limit ~4.5 MB** — phone theke video upload oi limit e dhukbe na, fail korbe.

Vercel ekta jinis thik kore: **HTTPS** (camera er jonno lagbei) — kintu oi ekta jinis.

---

## Option 1 — Fly.io (sobcheye kombo, HTTPS free)

```bash
cd ghost-lens-deploy
curl -L https://fly.io/install.sh | sh     # age install na thakle
./deploy/fly-setup.sh ghost-lens-tomarnam
```

Script nijei: app create → 3GB volume `/data` → `fly deploy`.
Sesh e: `https://ghost-lens-tomarnam.fly.dev`

- `fly.toml` e region `sin` (Singapore) — Bangladesh er jonno kache. Change korte: `REGION=sin` env.
- Volume thakar karone **1 machine e cholbe** — scale out koro na, data split hoye jabe.
- Card lagbe account e (free allowance ache, tarpor ~$2–3/mash).

---

## Option 2 — VPS (Hetzner €4 / Contabo) — pura control

**Docker diye (recommended, HTTPS auto):**

```bash
# server e upload koro, tarpor:
cd ghost-lens-deploy
SITE_DOMAIN=lens.yourdomain.com ./deploy/vps-docker-setup.sh
```

`docker-compose.yml` e 2 ta service: `app` + `caddy`. Caddy nijei Let's Encrypt cert ney, ar `client_max_body_size` 200MB set kora ache.

**Docker chara (systemd + nginx + certbot):**

```bash
DOMAIN=lens.yourdomain.com ./deploy/vps-binary-setup.sh
```

ETA rust install kore build kore, systemd service + nginx + certbot — sob ek shot e.

---

## Option 3 — Render / Railway

- **Render**: repo push koro → Blueprint hishebe `render.yaml` detect korbe → Docker + 5GB disk mount `/data`. Starter plan e disk support ache.
- **Railway**: `Dockerfile` auto detect. **Volume must** — Settings → Volumes → mount `/data`, na hole proti deploy e data chole jabe.

---

## Ghatiye rakho (jante hobe)

| Bishoy | Ki korte hobe |
|---|---|
| Camera permission | **HTTPS chara cholbe na** — 3 ta option ei HTTPS dey (Fly/Render free, VPS e Caddy/certbot) |
| Data persist | Volume/disk must, mount path `/data`, env `GHOST_DATA=/data` |
| Scale | `GHOST_DATA` file-based — **ek machine e rakho**, 2+ instance e data bhenge jabe |
| Body size | nginx/Caddy e 200MB set kora ache — na hole video upload e 413 |
| Default admin | `admin / admin123` — login kore sathe sathe password change |
| Env vars | `PORT`, `GHOST_DATA`, `GHOST_PUBLIC` (default `/app/public`) |
| Health | `GET /health` → `{"ok":true}` |

## Folder e ki ki ache

```
ghost-lens-deploy/
├── Dockerfile               # multi-stage rust build
├── docker-compose.yml       # app + caddy (auto HTTPS)
├── Caddyfile
├── fly.toml                 # volume + https + 8080
├── render.yaml              # render blueprint + disk
├── .dockerignore
├── deploy/
│   ├── fly-setup.sh         # one-shot fly deploy
│   ├── vps-docker-setup.sh  # VPS + docker + caddy
│   └── vps-binary-setup.sh  # VPS + systemd + nginx + certbot
├── Cargo.toml, main.rs, shim/, public/
```

Source ta oi eki — deploy pack e puro code rakha ache, tai `docker build` locally o cholbe:

```bash
docker compose up --build      # localhost:8080 e test (camera localhost e kaj kore)
```
