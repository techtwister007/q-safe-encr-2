# Deploying VectorScale OS

One server runs the whole stack with Docker Compose:

- Postgres 16
- the app
- Caddy, for automatic HTTPS, including client custom domains
- a backup container that takes nightly backups and runs a weekly restore drill

This is enough for the first few hundred salons. The scaling notes at the end cover what to do after that.

There are two ways to run it:

- **Starter setup (recommended for the first clients):** Railway + Supabase + Cloudflare R2 + Cloudflare DNS. No server to look after, about $5–10 a month. See the next section.
- **Own server (sections 1–9 below):** one VPS in India with Docker Compose. Cheaper per salon at scale and keeps data in India, but you look after the server.

The code is the same for both; only environment variables differ. You can move between them later with a `pg_dump`/`pg_restore` and a copy of the media bucket.

## Starter setup: Railway + Supabase + Cloudflare R2

| Piece | Does | Plan to start | Cost |
|---|---|---|---|
| Railway (region: Singapore) | Runs the app container: API, sites, staff app, background jobs | Hobby | $5/mo, includes $5 of usage; a small app usually fits |
| Supabase (region: Singapore) | Postgres | Free, then Pro | $0, then $25/mo |
| Cloudflare R2 | Uploaded photos and Lottie files | Free tier (10 GB, no egress fees) | $0 at this size |
| Cloudflare DNS/proxy | Domains, HTTPS at the edge, caching, DDoS protection | Free | $0 |

**About $5–10 a month for the first 10 clients.** Move Supabase to Pro (about $35/mo in total) once salons depend on it: Pro has daily backups and is never paused.

Why these choices:

- **Not Vercel.** The app is a long-running server with background jobs (automations, reminders, WhatsApp queue), which Vercel's serverless functions don't run.
- **Singapore for both the app and the database.** Railway has no India region. Keeping the app and the database in the same region matters more than being close to India: every request makes several database queries, while the browser makes only one round trip (about 60–80 ms from India).
- **Data location.** Data lives in Singapore, not India. The DPDP Act allows this unless the government restricts a specific country. If a client insists on India-only hosting, use the own-server setup below in Mumbai.

### Supabase free plan: two things to know

1. **Pausing.** A free project is paused after about a week with no database activity. Once salons are using the app, its background jobs touch the database every few minutes, so it won't pause. It could pause during a quiet stretch before launch; resume it from the Supabase dashboard.
2. **No backups on the free plan.** The repository includes `.github/workflows/backup.yml`, which runs a nightly `pg_dump` to a **private** R2 bucket. It is switched off until you add its secrets (listed at the top of the file). Set it up before the first real client, or move to Pro.

### Steps

**1. Supabase**
1. Create a project in the **Southeast Asia (Singapore)** region and save the database password.
2. Go to **Connect → Session pooler** (port **5432**). Do not use the transaction pooler on port 6543: background jobs use session-level locks, which it doesn't support.
3. Build two connection strings from it:
   - `DATABASE_URL=postgresql://postgres.<project-ref>:<db-password>@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres`
   - `APP_DATABASE_URL=postgresql://vs_app.<project-ref>:<APP_DB_PASSWORD>@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres`

   Copy the host from the dashboard, because it can differ (`aws-0` or `aws-1`). The `vs_app` role doesn't exist yet: the app creates it on first start with `APP_DB_PASSWORD`.
4. Turn off the Data API: **Project Settings → Data API**. The app doesn't use it. The app also revokes the `anon` and `authenticated` roles from every table each time it starts, so leaving the Data API on exposes nothing; turning it off is extra safety.

**2. Cloudflare R2**
1. Create a bucket, e.g. `vectorscale-media`, with location hint **Asia-Pacific**.
2. **Settings → Public access → Custom domain:** connect `media.<your-domain>`. This becomes `MEDIA_CDN_URL`.
3. **R2 → Manage API tokens:** create a token with *Object Read & Write* on this bucket only. Note the Access Key ID, the Secret Access Key and the S3 endpoint `https://<account-id>.r2.cloudflarestorage.com`.
4. For backups, create a second, **private** bucket such as `vectorscale-backups` and a token for it. Add a lifecycle rule to delete objects after 30 days.

**3. Railway**
1. **New project → Deploy from GitHub repo**, choose this repository and the branch `ccr-8e08834e-qyo7ux` (or `main` once you merge). Railway reads `railway.json` and builds the `Dockerfile`.
2. In the service settings, set **Region: Southeast Asia (Singapore)**.
3. **Variables:** paste in the contents of `deploy/env.railway.example`, then fill in the values. Generate secrets with `openssl rand -hex 32`. Railway sets `PORT` itself.
4. Deploy. On first start the app runs the migrations, creates `vs_app` and serves `/api/v1/health`. Check the logs for `Production config:` warnings; the app lists anything that's missing.
5. **Settings → Networking → Custom domain:** add `app.<your-domain>` (and the short domain). Railway shows a CNAME target.

**4. Cloudflare DNS**
1. Add a `CNAME` record from `app` to the Railway target, **Proxied** (orange cloud). Set SSL/TLS mode to **Full**.
2. Keep `TRUSTED_IP_HEADER=cf-connecting-ip` so rate limits see the real visitor IP.
3. Clients' own domains (`www.glamoursalon.in`): Caddy's on-demand certificates aren't used on Railway. Use **Cloudflare for SaaS** (custom hostnames; the first 100 are free) with `CNAME_TARGET` set to your fallback origin, or start clients on `<slug>.<your-domain>` subdomains.

**5. First admin and checks**
- Create the first admin as in section 3 ("First admin"), using Railway's shell for the service.
- Upload a photo in the staff app, then confirm it opens from `media.<your-domain>`.
- Run the backup workflow by hand: **GitHub → Actions → Nightly database backup → Run workflow**.
- Set `ALERT_WEBHOOK_URL` so failures reach you.

### Growing from here (no code changes)

- **More traffic:** raise the Railway resources, or set replicas above 1. Rate limits and job locks live in Postgres, so instances share them. Keep `DB_POOL_MAX` × replicas under the Supabase pooler limit.
- **More data:** upgrade Supabase (Pro, then larger compute). It's the same connection string.
- **Moving to India later:** take a `pg_dump` from Supabase and restore it to Postgres in Mumbai (your own server per sections 1–9, or AWS RDS). Point the two URLs at it. Media stays on R2.

### Starter checklist
- [ ] Supabase project in Singapore; session pooler URLs on port 5432; Data API off
- [ ] R2 media bucket with a public custom domain; a scoped token
- [ ] Railway service in Singapore, every variable from `deploy/env.railway.example` set, health check green
- [ ] Cloudflare DNS proxied; SSL mode Full
- [ ] Backup workflow secrets added and one manual run succeeded (or Supabase Pro)
- [ ] `ALERT_WEBHOOK_URL` set; `HEALTH_TOKEN` set

## 1. Server in India

Data stays in India: the server, the database and the off-site backups all live in an Indian region.

Pick any provider with an Indian region, for example:

- **AWS** Mumbai (`ap-south-1`): EC2 or Lightsail
- **DigitalOcean** Bangalore (`BLR1`)
- **Azure** Central India (Pune)
- **Google Cloud** Mumbai (`asia-south1`)

Start with 2 vCPU, 4 GB RAM, 80 GB SSD and Ubuntu 24.04.

Open only ports 22 (SSH, key-only), 80 and 443.

Install Docker:

```bash
curl -fsSL https://get.docker.com | sh
```

## 2. DNS

Point these at the server's IP with A records (and AAAA if you have IPv6):

| Name | Purpose |
|---|---|
| `vectorscale.in` and `www.vectorscale.in` | Main site, staff app, API. `www` redirects to the apex. |
| short domain (e.g. `vsc.in` or `go.vectorscale.in`) | NFC/QR tap links. Must differ from the main domain. |
| `sites.vectorscale.in` | Target that clients CNAME their custom domain to. |

## 3. Configure and start

```bash
git clone <repo> vectorscale && cd vectorscale
cp deploy/env.production.example .env
# fill in .env: domains, ACME_EMAIL, and three secrets:
#   VS_SECRET, DB_OWNER_PASSWORD, APP_DB_PASSWORD  →  openssl rand -hex 32
docker compose up -d --build
docker compose logs -f app       # "VectorScale OS on http://localhost:3000"
```

In production the app **refuses to start** with unsafe settings and prints what to fix. It checks for:

- a default or short `VS_SECRET`;
- a non-https `PUBLIC_BASE_URL`;
- the development database passwords.

Database migrations run automatically on every start.

### First admin

The demo seed is for trying things out only. **Do not run it in production**: `--reset` wipes the database.

To create the real agency and its first admin, run this once:

```bash
docker compose exec -e ADMIN_PASSWORD='<strong password>' app \
  node node_modules/tsx/dist/cli.mjs packages/core/src/db/create-admin.ts --email you@vectorscale.in --name "Your Name"
```

Then log in at `https://vectorscale.in/app` and create businesses from the Control Centre.

## 4. HTTPS and client custom domains

Caddy gets Let's Encrypt certificates automatically for the main, `www` and short domains.

For a client domain:

1. The salon adds a CNAME (e.g. `www.mysalon.in → sites.vectorscale.in`) and the TXT record shown in the Control Centre.
2. You click **Verify**.
3. On the first visit, Caddy asks the app (`/internal/tls-ask`) whether the domain is verified, and only then gets a certificate.

Unknown domains never get a certificate. Old `vectorscale.in/<slug>` links 301-redirect to the custom domain.

## 5. Monitoring and alerts

Set up a free external uptime monitor (UptimeRobot, Better Stack and the like) with two checks:

| Check | URL | Healthy when |
|---|---|---|
| Up | `https://vectorscale.in/api/v1/health` | HTTP 200; the database is reachable |
| Working | `https://vectorscale.in/api/v1/health/deep?token=<HEALTH_TOKEN>` | HTTP 200. It returns 503 with a `problems` list when automations haven't run for 20+ minutes, messages have waited 2+ hours (WhatsApp system not pulling), or webhooks failed in the last day. |

**Error alerts:** set `ALERT_WEBHOOK_URL` to a Slack, Discord or Google Chat incoming webhook. It receives:

- server errors (500s);
- failed background jobs;
- crashes;
- failed backups or restore drills.

The same error alerts at most once every 10 minutes.

**Logs:** errors are written as one JSON line each. Read them with `docker compose logs app` or ship them to any log service.

## 6. Backups

The `backup` container:

- runs `scripts/backup.sh` every night at `BACKUP_HOUR_UTC` (default 21:00 UTC = 02:30 IST);
- dumps the database (`pg_dump` custom format, checked after writing) and archives uploaded images into `./deploy/backups` (or `BACKUP_HOST_DIR`);
- keeps `BACKUP_KEEP_DAYS` days of backups.

**Off-site copy (do this):**

1. Create a bucket in an Indian region, e.g. S3 Mumbai.
2. Write an `rclone.conf` with a remote named, say, `s3mumbai`. See `rclone config` and https://rclone.org/s3/.
3. Put the file in the backups folder.
4. Set `RCLONE_REMOTE=s3mumbai:vectorscale-backups`.

Each backup is then copied right after it is taken.

**Restore drill:** after every Sunday backup the container restores it into a scratch database and checks it:

- migrations are present;
- row-level security is on;
- row counts look right.

It then drops the scratch database. A failure is alerted. Run a drill any time with:

```bash
docker compose exec backup bash /scripts/restore-drill.sh
```

**Real restore (disaster recovery):**

```bash
docker compose stop app
docker compose exec backup bash /scripts/restore.sh /backups/vectorscale-YYYYmmdd-HHMMSS.dump /backups/media-YYYYmmdd-HHMMSS.tar.gz
docker compose start app
```

The script asks you to type the database name before it replaces anything.

## 7. Updating

```bash
git pull
docker compose up -d --build app   # migrations run on start; Caddy keeps serving during the restart
```

Take a manual backup first for big releases: `docker compose exec backup bash /scripts/backup.sh`.

## 8. Optional: CDN for images

Uploaded photos are already compressed to WebP in three sizes and served with year-long cache headers.

To serve them from a CDN:

1. Create a pull zone whose origin is `https://vectorscale.in/media` (any CDN: Cloudflare, Bunny, CloudFront Mumbai, …).
2. Set `MEDIA_CDN_URL=https://cdn.vectorscale.in/media`.

If the whole site sits behind Cloudflare, also set `TRUSTED_IP_HEADER=cf-connecting-ip` so rate limits see the real visitor IP.

## 9. Scaling later

- **More app servers:** run more `app` containers behind Caddy or a load balancer.
  - Rate limits are stored in Postgres, so all instances share them.
  - Background jobs take a Postgres lock, so each job runs on one instance at a time.
  - Media must then live on shared storage (a mounted volume or object storage via a CDN).
- **Managed Postgres:** set `DATABASE_URL` / `APP_DATABASE_URL` to it (e.g. AWS RDS Mumbai) and drop the `db` service. Keep the restore drill pointing at it.

## Checklist before the first client

- [ ] `.env` filled in, with secrets generated by `openssl rand -hex 32`; `.env` never committed
- [ ] DNS for the main, `www`, short and `sites.` hosts
- [ ] HTTPS works on all of them
- [ ] Uptime monitors on `/health` and `/health/deep`
- [ ] `ALERT_WEBHOOK_URL` set, and a test alert received
- [ ] Off-site backups configured (`RCLONE_REMOTE`)
- [ ] A manual restore drill passed
- [ ] SSH key-only login; firewall allows only 22, 80 and 443
- [ ] Data processing terms (DPDP) in client contracts
