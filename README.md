# InstaAI — AI-Powered Instagram DM Automation

Automated Instagram DM assistant that monitors your inbox, responds with AI-generated human-like replies, remembers per-user conversation context, and sends intelligent follow-ups to re-engage inactive users — all via browser automation (no official Meta API).

---

## Architecture

```
Instagram Web (Playwright browser)
        ↓
  Message Listener (inbox polling)
        ↓
  Conversation Memory (SQLite)
        ↓
  AI Response Generator (OpenAI)
        ↓
  Reply Sender (browser automation)
        ↓
  Follow-Up Scheduler (inactivity)
```

## Project Structure

```
InstaAI/
├── src/
│   ├── index.js              # Main orchestrator
│   ├── login.js              # One-time login helper
│   ├── config.js             # Configuration loader
│   ├── logger.js             # Winston logger
│   ├── database.js           # SQLite conversation memory
│   ├── ai-generator.js       # OpenAI response generation
│   ├── instagram.js          # Playwright browser automation
│   └── followup-scheduler.js # Inactivity follow-up engine
├── data/                     # (auto-created) DB + browser profile
├── .env.example              # Environment variable template
├── .env                      # Your credentials (not committed)
├── package.json
└── README.md
```

---

## Prerequisites

- **Node.js** 18+
- **OpenAI API key** (for GPT responses)
- An **Instagram account** with DM access

---

## Setup

### 1. Install dependencies

```bash
npm install
npx playwright install chromium
```

### 2. Create your `.env` file

Copy the example and fill in your values:

```bash
cp .env.example .env
```

Edit `.env`:

```env
INSTAGRAM_USERNAME=your_username
INSTAGRAM_PASSWORD=your_password
OPENAI_API_KEY=sk-your-key-here
PRODUCT_NAME=Your Product
PRODUCT_PRICE=₹3999
PRODUCT_DESCRIPTION=Description of your product.
```

### 3. Log in to Instagram

Run the login helper to authenticate and save your session:

```bash
npm run login
```

A browser window will open. Complete the login (including 2FA if required). The session is saved to `data/browser-profile/` so the bot can reuse it.

### 4. Start the bot

```bash
npm start
```

---

## Dashboard (Lead Lists)

This dashboard groups users into two lists:

- **Most likely to buy** (strong purchase intent)
- **Interested** (engaged, asking questions, might buy soon)

Run it:

```bash
npm run dashboard
```

Open:

- `http://127.0.0.1:3000/dashboard`

Mobile (same Wi‑Fi):

- Set `DASHBOARD_HOST=0.0.0.0` in your `.env`
- Allow the port in Windows Firewall if prompted
- Open `http://<your-pc-lan-ip>:3000/dashboard` on your phone

---

## Deploying Dashboard (Vercel UI + EC2 Bot)

Vercel cannot run your Playwright automation or read your EC2 local SQLite DB directly.
Recommended setup:

1. **EC2 runs the bot + dashboard API**

- Run the bot on EC2 as usual.
- Run the dashboard server on EC2 and expose the JSON endpoint: - `GET /api/leads` (returns both lists) - Optional protection via `DASHBOARD_API_KEY`

2. **Vercel hosts only the frontend**

- Your Vercel app fetches lead lists from `https://<your-ec2-domain>/api/leads`.
- If fetching from the browser, set `DASHBOARD_ALLOWED_ORIGINS=https://<your-vercel-domain>` on EC2.
- More secure option: have a Vercel Serverless Function proxy the request (keeps your EC2 API key secret and avoids CORS).

Security reminder:

- Don’t expose the dashboard/API publicly without auth (API key, basic auth, or Cloudflare Access).
- Never commit real secrets — keep them in `.env` on EC2 / Vercel environment variables.

---

## How It Works

### Message Detection

The bot polls the Instagram Web inbox every ~30 seconds (configurable). When it finds unread conversations, it opens each thread, reads the latest messages, and generates a reply.

### AI Responses

Messages are sent to OpenAI with the user's recent conversation history as context. The system prompt instructs the AI to behave like a friendly, casual human salesperson — short replies, occasional emojis, no robotic phrasing.

### Conversation Stages

The bot automatically detects where each user is in the sales funnel:

| Stage | Description     | Bot Behavior                         |
| ----- | --------------- | ------------------------------------ |
| 1     | Curiosity       | Warm welcome, spark interest         |
| 2     | Explanation     | Answer questions, explain features   |
| 3     | Trust Building  | Social proof, address concerns       |
| 4     | Purchase Intent | Guide to purchase, handle objections |

### Follow-Up Messages

If a user stops replying, the bot sends context-aware follow-ups:

| Follow-Up | After     | Style                                   |
| --------- | --------- | --------------------------------------- |
| #1        | ~10 min   | Casual check-in related to conversation |
| #2        | ~2 hours  | Helpful tip or product benefit          |
| #3        | ~24 hours | Playful/funny re-engagement message     |

After 3 follow-ups with no reply, the bot stops messaging that user.

### Anti-Detection

- **Random reply delays** (15–60 seconds)
- **Human-like typing** (character-by-character with random keystroke delays)
- **Daily reply limits** (default: 150/day)
- **Random interval jitter** between inbox checks
- **Persistent browser profile** (no fresh sessions)
- **Automation flag removal** (`navigator.webdriver = false`)

---

## Configuration

All settings are in `.env`:

| Variable                   | Default     | Description                     |
| -------------------------- | ----------- | ------------------------------- |
| `MIN_REPLY_DELAY_SEC`      | 15          | Minimum seconds before replying |
| `MAX_REPLY_DELAY_SEC`      | 60          | Maximum seconds before replying |
| `MAX_REPLIES_PER_DAY`      | 150         | Safety cap on daily messages    |
| `INBOX_CHECK_INTERVAL_SEC` | 30          | How often to poll inbox         |
| `FOLLOWUP_1_MINUTES`       | 10          | First follow-up delay           |
| `FOLLOWUP_2_MINUTES`       | 120         | Second follow-up delay          |
| `FOLLOWUP_3_MINUTES`       | 1440        | Third follow-up delay           |
| `HEADLESS`                 | false       | Run browser without UI          |
| `AI_MODEL`                 | gpt-4o-mini | OpenAI model                    |
| `AI_TEMPERATURE`           | 0.85        | Response creativity             |

---

## Running on a Server / VPS

For continuous operation:

```bash
# Using pm2
npm install -g pm2
pm2 start src/index.js --name insta-ai
pm2 save

# Or with systemd, screen, tmux, etc.
```

Set `HEADLESS=true` in `.env` when running on a headless server.

---

## Important Notes

- **Instagram may update its UI** — selectors in `instagram.js` may need updating if Instagram changes their DOM structure.
- **Use at your own risk** — browser automation violates Instagram's Terms of Service. Use responsibly.
- **Start conservatively** — begin with low reply limits, increase gradually.
- **Monitor the logs** — check `bot.log` for errors and activity.
