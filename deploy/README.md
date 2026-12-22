# Deploying SpeakSetu on Azure (Azure for Students)

One Ubuntu VM runs everything in Docker: the web app and HTTPS (Caddy), the
API, Postgres, Redis and the captions worker. Video and audio go through
**LiveKit Cloud** (free plan), so the VM only opens ports 22, 80 and 443.
The address is the VM's free Azure DNS name, e.g.
`speaksetu.centralindia.cloudapp.azure.com` — no domain to buy.

## 0. On your Mac first

Commit and push, so the server can download the code:

```bash
cd ~/Desktop/SpeakSetu
git add -A && git commit -m "Add production deployment" && git push
```

## 1. LiveKit Cloud

1. Sign up at https://cloud.livekit.io (free, no card) and create a project.
2. **Settings → Keys**: note the **WebSocket URL** (`wss://….livekit.cloud`),
   **API key** and **API secret**. You'll put them in `deploy/.env`.
   (Step 5 adds the webhook once the server has an address.)

## 2. Create the VM (portal.azure.com)

**Create a resource → Virtual machine**:

| Setting | Value |
|---|---|
| Subscription | Azure for Students |
| Resource group | Create new: `speaksetu` |
| VM name | `speaksetu` |
| Region | Central India (if it's not allowed for your subscription, pick another allowed one) |
| Image | Ubuntu Server 24.04 LTS — x64 Gen2 |
| Size | **B2s** (2 vCPU, 4 GiB) — check the monthly estimate it shows against your credit |
| Authentication | SSH public key → generate new key pair, username `azureuser` |
| Inbound ports | SSH (22), HTTP (80), HTTPS (443) |

**Review + create → Create**, and download the private key (`.pem`) when asked.

Then give it a name: open the VM → **Overview → DNS name → Not configured**
→ **DNS name label** `speaksetu` (any unique name) → **Save**. Your address
is now `speaksetu.<region>.cloudapp.azure.com` — that's `SITE_HOST` below.

## 3. Set up the server

```bash
chmod 400 ~/Downloads/speaksetu_key.pem
ssh -i ~/Downloads/speaksetu_key.pem azureuser@SITE_HOST
```

On the server:

```bash
# Docker
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER

# 2 GB of swap: building the images on a 4 GB machine is tight without it
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab

exit   # log out and back in so the docker group applies
```

```bash
ssh -i ~/Downloads/speaksetu_key.pem azureuser@SITE_HOST
git clone https://github.com/DrishtiSh/SpeakSetu.git
cd SpeakSetu/deploy
cp .env.example .env
nano .env        # fill it in (next section); Ctrl+O, Enter, Ctrl+X to save
```

## 4. Fill in `deploy/.env`

- `SITE_HOST` — your Azure DNS name (no `https://`).
- `POSTGRES_PASSWORD`, `JWT_SECRET` — `openssl rand -hex 32` each.
- `CALENDAR_TOKEN_ENCRYPTION_KEY` — `openssl rand -base64 32`.
- `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` — from step 1.
- `SARVAM_API_KEY` — needed for Hindi/Hinglish captions (see the README's
  Caption accuracy section).
- Optional: `GEMINI_API_KEY` (summaries), `SMTP_*` (emails), Google/Microsoft
  sign-in. With Google/Microsoft, add these redirect URIs in their consoles:
  `https://SITE_HOST/api/auth/google/callback` and
  `https://SITE_HOST/api/auth/microsoft/callback`.

Never set `DISABLE_RATE_LIMITS` here (it's ignored in production anyway).

## 5. Start it

```bash
docker compose up -d --build     # first build takes ~10–20 minutes
docker compose ps                # everything should be "running"/"healthy"
docker compose logs -f api       # Ctrl+C to stop watching
```

Open `https://SITE_HOST`. Caddy gets the HTTPS certificate on the first visit
(it can take ~30 seconds).

Then, in **LiveKit Cloud → Settings → Webhooks**, add
`https://SITE_HOST/api/webhooks/livekit` with your API key — this is what
marks calls as ended (and triggers the summary) when everyone leaves.

## 6. Backups

```bash
crontab -e
# add this line:
0 3 * * * /home/azureuser/SpeakSetu/deploy/backup.sh >> /home/azureuser/backup.log 2>&1
```

Keeps 14 nightly database dumps in `deploy/backups/`.

## Everyday tasks

| Task | Command (on the server, in `~/SpeakSetu/deploy`) |
|---|---|
| Update to the latest code | `git pull && docker compose up -d --build` |
| See logs | `docker compose logs -f api` (or `web`, `captions`) |
| Caption delay numbers | `docker compose logs captions \| grep caption_delay` |
| Restart one service | `docker compose restart captions` |
| Stop everything | `docker compose down` (data is kept) |

**Save credit:** when you're not demoing, **Stop** the VM in the Azure portal
(make sure it says *Stopped (deallocated)*). The DNS name stays the same, and
everything starts again by itself when you **Start** the VM.

## Limits of this setup

- One API process (call state lives in its memory — see the main README).
- Each live call runs its own captions process that loads Whisper `base.en`
  (~0.2 GB; the Hindi model isn't loaded while Sarvam is configured). A B2s
  comfortably handles a few calls at once.
- LiveKit Cloud's free plan has monthly quotas; captions count as an agent
  participant in each call.
