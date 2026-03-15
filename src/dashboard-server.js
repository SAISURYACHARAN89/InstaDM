const http = require('http');
const os = require('os');
const { URL } = require('url');

const config = require('./config');
const logger = require('./logger');
const ConversationDB = require('./database');
const { scoreLead } = require('./lead-scoring');

const escapeHtml = (value) => {
  return (value || '')
    .toString()
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
};

const truncate = (text, maxLen) => {
  const t = (text || '').toString().replace(/\s+/g, ' ').trim();
  if (t.length <= maxLen) return t;
  return t.slice(0, Math.max(0, maxLen - 1)) + '…';
};

const getLanIps = () => {
  try {
    const nets = os.networkInterfaces();
    const ips = [];
    for (const name of Object.keys(nets)) {
      for (const net of nets[name] || []) {
        if (!net || net.internal) continue;
        if (net.family === 'IPv4') ips.push(net.address);
      }
    }
    return Array.from(new Set(ips));
  } catch {
    return [];
  }
};

const renderBadge = (text) => {
  const t = (text || '').toString().trim();
  if (!t) return '';
  return `<span class="badge">${escapeHtml(t)}</span>`;
};

const renderSignals = (signals) => {
  const list = (signals || []).filter(Boolean).slice(0, 4);
  if (!list.length) return '';
  const chips = list.map(s => `<span class="chip">${escapeHtml(s)}</span>`).join('');
  return `<div class="chips">${chips}</div>`;
};

const renderLeadList = (title, leads) => {
  const items = leads.map(l => {
    const usernameLabel = l.username ? (l.username.startsWith('@') ? l.username : `@${l.username}`) : '(unknown)';
    const lastMsg = truncate(l.lastUserMessage, 180);

    const badges = [
      typeof l.totalScore === 'number' ? `score ${l.totalScore}` : '',
      l.stage ? `stage ${l.stage}` : '',
    ].filter(Boolean).map(renderBadge).join('');

    return `
      <li class="lead">
        <div class="leadTop">
          <div class="leadName">
            <a class="username" href="${escapeHtml(l.chatUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(usernameLabel)}</a>
            <div class="badges">${badges}</div>
          </div>
          <a class="openBtn" href="${escapeHtml(l.chatUrl)}" target="_blank" rel="noopener noreferrer">Open</a>
        </div>
        ${renderSignals(l.signals)}
        ${lastMsg ? `<div class="lastMsg">${escapeHtml(lastMsg)}</div>` : ''}
      </li>`;
  }).join('\n');

  return `
    <section class="card">
      <div class="cardHeader">
        <h2>${escapeHtml(title)}</h2>
        <div class="count">${leads.length}</div>
      </div>
      ${leads.length ? `<ul class="leadList">${items}\n</ul>` : '<p class="empty">No users yet.</p>'}
    </section>`;
};

const renderDashboardHtml = ({ mostLikely, interested }) => {
  const now = new Date();
  const lastUpdated = Number.isFinite(now.getTime()) ? now.toLocaleString() : '';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="color-scheme" content="light dark" />
  <title>InstaAI Dashboard</title>
  <style>
    :root {
      --border: color-mix(in srgb, CanvasText 14%, transparent);
      --muted: color-mix(in srgb, CanvasText 68%, transparent);
      --muted2: color-mix(in srgb, CanvasText 55%, transparent);
      --cardBg: color-mix(in srgb, Canvas 92%, CanvasText 8%);
    }

    * { box-sizing: border-box; }

    body {
      margin: 0;
      padding: 16px;
      background: Canvas;
      color: CanvasText;
      font-family: system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, "Apple Color Emoji", "Segoe UI Emoji";
      line-height: 1.35;
    }

    .container {
      max-width: 960px;
      margin: 0 auto;
    }

    header {
      position: sticky;
      top: 0;
      background: Canvas;
      padding: 12px 0;
      border-bottom: 1px solid var(--border);
      backdrop-filter: blur(8px);
    }

    .titleRow {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 12px;
    }

    h1 {
      margin: 0;
      font-size: 18px;
      letter-spacing: 0.2px;
    }

    .subtitle {
      margin: 6px 0 0 0;
      color: var(--muted);
      font-size: 12px;
    }

    .updated {
      color: var(--muted);
      font-size: 12px;
      white-space: nowrap;
    }

    .grid {
      display: grid;
      grid-template-columns: 1fr;
      gap: 12px;
      padding: 14px 0 18px 0;
    }

    @media (min-width: 920px) {
      .grid { grid-template-columns: 1fr 1fr; }
    }

    .card {
      background: var(--cardBg);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 12px;
    }

    .cardHeader {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 10px;
    }

    h2 {
      margin: 0;
      font-size: 14px;
    }

    .count {
      min-width: 28px;
      text-align: center;
      padding: 2px 8px;
      border-radius: 999px;
      border: 1px solid var(--border);
      font-size: 12px;
      color: var(--muted);
    }

    .leadList {
      list-style: none;
      padding: 0;
      margin: 0;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .lead {
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 10px;
      background: color-mix(in srgb, Canvas 90%, CanvasText 10%);
    }

    .leadTop {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }

    .leadName {
      min-width: 0;
    }

    .username {
      display: inline-block;
      font-weight: 650;
      text-decoration: none;
      color: LinkText;
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .username:active, .username:hover { text-decoration: underline; }

    .openBtn {
      flex: 0 0 auto;
      text-decoration: none;
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 6px 10px;
      color: CanvasText;
      background: Canvas;
      font-size: 12px;
    }

    .badges {
      margin-top: 6px;
      display: flex;
      gap: 6px;
      flex-wrap: wrap;
    }

    .badge {
      border: 1px solid var(--border);
      border-radius: 999px;
      padding: 2px 8px;
      font-size: 12px;
      color: var(--muted);
      background: Canvas;
    }

    .chips {
      margin-top: 8px;
      display: flex;
      gap: 6px;
      flex-wrap: wrap;
    }

    .chip {
      border: 1px dashed var(--border);
      border-radius: 999px;
      padding: 2px 8px;
      font-size: 12px;
      color: var(--muted2);
      background: Canvas;
    }

    .lastMsg {
      margin-top: 8px;
      font-size: 12px;
      color: var(--muted);
      display: -webkit-box;
      -webkit-line-clamp: 3;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }

    .empty {
      margin: 0;
      color: var(--muted);
      font-size: 12px;
    }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div class="titleRow">
        <h1>InstaAI Dashboard</h1>
        ${lastUpdated ? `<div class="updated">Updated: ${escapeHtml(lastUpdated)}</div>` : ''}
      </div>
      <p class="subtitle">Tap a username to open the Instagram chat.</p>
    </header>

    <main class="grid">
      ${renderLeadList('Most likely to buy', mostLikely)}
      ${renderLeadList('Interested (might buy soon)', interested)}
    </main>
  </div>
</body>
</html>`;
};

const buildLeads = (db) => {
  const maxUsers = Number(config.dashboard?.maxUsers) || 500;
  const messagesPerUser = Number(config.dashboard?.messagesPerUser) || 40;

  const users = db.getAllUsers(maxUsers);

  const mostLikely = [];
  const interested = [];

  for (const user of users) {
    const messages = db.getRecentMessages(user.user_id, messagesPerUser);
    const scored = scoreLead(user, messages);

    if (scored.category === 'most_likely_to_buy') mostLikely.push(scored);
    else if (scored.category === 'interested') interested.push(scored);
  }

  mostLikely.sort((a, b) => (b.totalScore || 0) - (a.totalScore || 0));
  interested.sort((a, b) => (b.totalScore || 0) - (a.totalScore || 0));

  return { mostLikely, interested };
};

const isAuthorized = (req, url) => {
  const apiKey = (config.dashboard?.apiKey || '').toString();
  if (!apiKey) return true;

  const headerKey = (req.headers['x-api-key'] || '').toString();
  if (headerKey && headerKey === apiKey) return true;

  const queryKey = (url.searchParams.get('key') || '').toString();
  if (queryKey && queryKey === apiKey) return true;

  return false;
};

const getCorsHeaders = (req) => {
  const origin = (req.headers.origin || '').toString();
  const allowed = config.dashboard?.allowedOrigins || [];
  const allowOrigin = allowed.length === 0
    ? '*'
    : (origin && allowed.includes(origin) ? origin : '');

  const headers = {
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-API-Key',
    'Access-Control-Max-Age': '86400',
  };

  if (allowOrigin) headers['Access-Control-Allow-Origin'] = allowOrigin;
  return headers;
};

const toApiLead = (l) => ({
  userId: l.userId,
  username: l.username,
  stage: l.stage,
  lastUserMessage: l.lastUserMessage,
  lastUserMessageAt: l.lastUserMessageAt,
  lastMessageAt: l.lastMessageAt,
  lastBotReplyAt: l.lastBotReplyAt,
  followupCount: l.followupCount,
  userMessageCount: l.userMessageCount,
  assistantMessageCount: l.assistantMessageCount,
  questionMarks: l.questionMarks,
  buyScore: l.buyScore,
  interestScore: l.interestScore,
  totalScore: l.totalScore,
  signals: l.signals,
  category: l.category,
  chatUrl: l.chatUrl,
});

const start = () => {
  const host = config.dashboard?.host || '127.0.0.1';
  const port = Number(config.dashboard?.port) || 3000;

  const db = new ConversationDB();

  const server = http.createServer((req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

      if (url.pathname === '/api/leads') {
        const corsHeaders = getCorsHeaders(req);

        if (req.method === 'OPTIONS') {
          res.writeHead(204, corsHeaders);
          res.end();
          return;
        }

        if (req.method !== 'GET') {
          res.writeHead(405, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            ...corsHeaders,
          });
          res.end(JSON.stringify({ error: 'Method Not Allowed' }));
          return;
        }

        if (!isAuthorized(req, url)) {
          res.writeHead(401, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            ...corsHeaders,
          });
          res.end(JSON.stringify({ error: 'Unauthorized' }));
          return;
        }

        const { mostLikely, interested } = buildLeads(db);
        const payload = {
          updatedAt: new Date().toISOString(),
          mostLikely: mostLikely.map(toApiLead),
          interested: interested.map(toApiLead),
        };

        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          ...corsHeaders,
        });
        res.end(JSON.stringify(payload));
        return;
      }

      if (req.method !== 'GET') {
        res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Method Not Allowed');
        return;
      }

      if (url.pathname === '/' ) {
        res.writeHead(302, { Location: '/dashboard' });
        res.end();
        return;
      }

      if (url.pathname !== '/dashboard') {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }

      const { mostLikely, interested } = buildLeads(db);
      const html = renderDashboardHtml({ mostLikely, interested });

      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(html);
    } catch (error) {
      logger.error(`Dashboard request error: ${error.message}`);
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Internal Server Error');
    }
  });

  server.on('error', (err) => {
    logger.error(`Dashboard server error: ${err.message}`);
    process.exitCode = 1;
  });

  server.listen(port, host, () => {
    logger.info(`Dashboard listening on http://${host}:${port}/dashboard`);

    if (host === '0.0.0.0' || host === '::') {
      const ips = getLanIps();
      for (const ip of ips) {
        logger.info(`Mobile/LAN: http://${ip}:${port}/dashboard`);
      }
    }
  });

  const shutdown = () => {
    logger.info('Shutting down dashboard...');
    try { server.close(); } catch {}
    try { db.close(); } catch {}
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
};

start();
