require('dotenv').config();

const toFloat = (value, fallback) => {
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : fallback;
};

const toInt = (value, fallback) => {
  const n = parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
};

const config = {
  instagram: {
    username: process.env.INSTAGRAM_USERNAME,
    password: process.env.INSTAGRAM_PASSWORD,
  },

  openai: {
    apiKey: process.env.OPENAI_API_KEY,
    model: process.env.AI_MODEL || 'gpt-4o-mini',
    temperature: toFloat(process.env.AI_TEMPERATURE, 0.2),
    maxTokens: toInt(process.env.AI_MAX_TOKENS, 200),
    presencePenalty: toFloat(process.env.AI_PRESENCE_PENALTY, 0.0),
    frequencyPenalty: toFloat(process.env.AI_FREQUENCY_PENALTY, 0.0),
  },

  bot: {
    minReplyDelaySec: toInt(process.env.MIN_REPLY_DELAY_SEC, 5),
    maxReplyDelaySec: toInt(process.env.MAX_REPLY_DELAY_SEC, 15),
    maxRepliesPerDay: toInt(process.env.MAX_REPLIES_PER_DAY, 150),
    inboxCheckIntervalSec: toInt(process.env.INBOX_CHECK_INTERVAL_SEC, 30),
  },

  followUp: {
    stage1Minutes: toInt(process.env.FOLLOWUP_1_MINUTES, 360),
    stage2Minutes: toInt(process.env.FOLLOWUP_2_MINUTES, 1440),
  },

  database: {
    path: process.env.DATABASE_PATH || './data/conversations.db',
  },

  browser: {
    headless: process.env.HEADLESS === 'true',
    userDataDir: process.env.USER_DATA_DIR || './data/browser-profile',
  },

  dashboard: {
    host: process.env.DASHBOARD_HOST || '127.0.0.1',
    port: toInt(process.env.DASHBOARD_PORT, 3000),
    maxUsers: toInt(process.env.DASHBOARD_MAX_USERS, 500),
    messagesPerUser: toInt(process.env.DASHBOARD_MESSAGES_PER_USER, 40),
    apiKey: process.env.DASHBOARD_API_KEY || '',
    allowedOrigins: (process.env.DASHBOARD_ALLOWED_ORIGINS || '')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean),
  },

  product: {
    name: process.env.PRODUCT_NAME || 'Tricher Smart Glasses',
    price: process.env.PRODUCT_PRICE || '₹4499',
    description: process.env.PRODUCT_DESCRIPTION || 'Ultra thin smart glasses with offline AI, voice control, bluetooth music, phone calls, 8hr battery, directional speakers, blue cut + photochromic lenses. Order at tricher.in',
  },
};

module.exports = config;
