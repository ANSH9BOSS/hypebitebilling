# HypeBite Hosting — Authentication Deployment Guide

Canonical public URL: **`https://billing.hypebite.host`**

Exact Discord OAuth2 callback URL (register in **Discord Developer Portal → OAuth2 → Redirects**):
```text
https://billing.hypebite.host/api/auth/callback/discord
```
Requested OAuth2 scopes: `identify email` only.

## 1. Required Environment Variables

Copy `.env.example` to `.env` on the server (never commit `.env`):

| Variable | Required | Notes |
| --- | --- | --- |
| `APP_URL` | Yes | `https://billing.hypebite.host` |
| `BETTER_AUTH_SECRET` | Yes | `openssl rand -base64 48` |
| `POSTGRES_PASSWORD` | Yes | Strong random password (DB stays private on Docker network) |
| `DISCORD_CLIENT_ID` | For Discord OAuth | From Discord Developer Portal |
| `DISCORD_CLIENT_SECRET` | For Discord OAuth | From Discord Developer Portal |
| `DISCORD_REDIRECT_URI` | Yes | `https://billing.hypebite.host/api/auth/callback/discord` |
| `DISCORD_BOT_TOKEN` | For Discord DMs | Bot token for REST v10 DM notifications |
| `EMAIL_FROM` | Yes | Sender address e.g. `HypeBite Hosting <no-reply@hypebite.host>` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` (or `RESEND_API_KEY`) | For Email | Email verification, welcome, password reset, security alerts & DM fallback |

## 2. Deploy Isolated Docker Compose Stack

```bash
docker compose build
docker compose up -d
docker compose ps
```

The app binds only to `127.0.0.1:${APP_HOST_PORT:-3080}` so existing VPS services and reverse proxy routes remain untouched. PostgreSQL is **not** exposed on any host port.

## 3. Reverse Proxy & HTTPS

### Nginx
```nginx
server {
    listen 80;
    server_name billing.hypebite.host;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name billing.hypebite.host;

    # Managed by Certbot or Cloudflare Origin Certificate
    ssl_certificate /etc/letsencrypt/live/billing.hypebite.host/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/billing.hypebite.host/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:3080;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
    }
}
```

### Cloudflare Proxy Note
If `billing.hypebite.host` is proxied through Cloudflare (orange cloud), use **Full (strict)** SSL/TLS mode with either a Cloudflare Origin Certificate or a Let's Encrypt certificate on the VPS. The backend honors `CF-Connecting-IP` and `TRUST_PROXY=1`.

## 4. Bootstrap the First Owner Account (Deployment-Only CLI)

Public signup only creates `customer` accounts. To create (or promote) the first `owner` account without exposing secrets in shell arguments or HTTP endpoints:

```bash
# Create a temporary root-only env file (mode 600), run, then delete immediately:
cat <<'EOF' > /tmp/owner.env
OWNER_EMAIL=owner@hypebite.host
OWNER_NAME="HypeBite Owner"
OWNER_PASSWORD=REPLACE_WITH_STRONG_PASSWORD_12_PLUS_CHARS
EOF
chmod 600 /tmp/owner.env

docker compose exec --env-file /tmp/owner.env app node dist-server/scripts/bootstrap-owner.js
shred -u /tmp/owner.env
```

After bootstrapping:
1. Sign in at `https://billing.hypebite.host/login`.
2. Enroll your 6-digit authenticator MFA app (mandatory for all staff roles).
3. Link your Discord account.
