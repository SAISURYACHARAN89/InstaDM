# InstaAI Dashboard Frontend (Vercel)

This folder is a deployable Vercel frontend that shows two lead lists:

- Most likely to buy
- Interested (might buy soon)

It does **not** contain the bot/automation. Your bot + SQLite stay on EC2.

## How it works

- Browser loads `index.html`
- Frontend calls `GET /api/leads` on Vercel
- Vercel function `api/leads.js` proxies your EC2 API (`/api/leads`) and injects the API key (kept secret in Vercel env)

## Vercel environment variables

Set these in Vercel → Project → Settings → Environment Variables:

- `EC2_LEADS_URL` = `https://<your-ec2-domain>/api/leads`
- `EC2_LEADS_API_KEY` = (optional) your EC2 `DASHBOARD_API_KEY`

## EC2 backend requirements

On EC2, run the dashboard server (`node src/dashboard-server.js`) and expose:

- `GET /api/leads`

Recommended EC2 env vars:

- `DASHBOARD_HOST=0.0.0.0`
- `DASHBOARD_PORT=3000`
- `DASHBOARD_API_KEY=<same value as EC2_LEADS_API_KEY>`

Then put EC2 behind HTTPS (Nginx/Caddy) and forward `https://<your-domain>/api/leads` to `http://127.0.0.1:3000/api/leads`.

## Deploy steps

1. Push this repo to GitHub
2. In Vercel: **New Project** → import repo
3. Set **Root Directory** to `dashboard-frontend`
4. Add env vars above
5. Deploy

Open your Vercel URL.
