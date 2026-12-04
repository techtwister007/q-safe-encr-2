# Deploying VectorScale OS

One server runs the whole stack with Docker Compose:

- Postgres 16
- the app
- Caddy, for automatic HTTPS, including client custom domains
- a backup container that takes nightly backups and runs a weekly restore drill

This is enough for the first few hundred salons. The scaling notes at the end cover what to do after that.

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
