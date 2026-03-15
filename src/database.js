const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const logger = require('./logger');
const config = require('./config');

class ConversationDB {
  constructor() {
    const dbPath = path.resolve(config.database.path);
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this._initialize();
  }

  _initialize() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        user_id TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        conversation_stage INTEGER DEFAULT 1,
        last_message_at TEXT,
        last_bot_reply_at TEXT,
        followup_count INTEGER DEFAULT 0,
        created_at TEXT DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
        content TEXT NOT NULL,
        timestamp TEXT DEFAULT (datetime('now')),
        FOREIGN KEY (user_id) REFERENCES users(user_id)
      );

      CREATE TABLE IF NOT EXISTS daily_stats (
        date TEXT PRIMARY KEY,
        replies_sent INTEGER DEFAULT 0
      );

      CREATE INDEX IF NOT EXISTS idx_messages_user ON messages(user_id, timestamp);
      CREATE INDEX IF NOT EXISTS idx_users_last_message ON users(last_message_at);
    `);

    // Add last_seen_user_message column if it doesn't exist
    try {
      this.db.exec(`ALTER TABLE users ADD COLUMN last_seen_user_message TEXT DEFAULT ''`);
    } catch {
      // Column already exists
    }

    // Add scheduled_followup_at column if it doesn't exist
    try {
      this.db.exec(`ALTER TABLE users ADD COLUMN scheduled_followup_at TEXT DEFAULT NULL`);
    } catch {
      // Column already exists
    }

    logger.info('Database initialized');
  }

  getAllUsers(limit = 500) {
    const lim = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 500;
    return this.db.prepare(`
      SELECT *
      FROM users
      ORDER BY COALESCE(datetime(last_message_at), datetime(last_bot_reply_at), datetime(created_at)) DESC
      LIMIT ?
    `).all(lim);
  }

  setScheduledFollowup(userId, isoDatetime) {
    this.db.prepare('UPDATE users SET scheduled_followup_at = ? WHERE user_id = ?').run(isoDatetime, userId);
  }

  clearScheduledFollowup(userId) {
    this.db.prepare('UPDATE users SET scheduled_followup_at = NULL WHERE user_id = ?').run(userId);
  }

  getUsersWithScheduledFollowup() {
    return this.db.prepare(`
      SELECT u.*,
        (SELECT content FROM messages WHERE user_id = u.user_id ORDER BY timestamp DESC LIMIT 1) as last_message,
        (SELECT role FROM messages WHERE user_id = u.user_id ORDER BY timestamp DESC LIMIT 1) as last_role
      FROM users u
      WHERE u.scheduled_followup_at IS NOT NULL
        AND u.scheduled_followup_at <= datetime('now')
        AND (
          SELECT role FROM messages WHERE user_id = u.user_id ORDER BY timestamp DESC LIMIT 1
        ) = 'assistant'
    `).all();
  }

  getLastSeenUserMessage(userId) {
    const row = this.db.prepare('SELECT last_seen_user_message FROM users WHERE user_id = ?').get(userId);
    return row ? row.last_seen_user_message : null;
  }

  setLastSeenUserMessage(userId, message) {
    this.db.prepare('UPDATE users SET last_seen_user_message = ? WHERE user_id = ?').run(message, userId);
  }

  getLastMessageRole(userId) {
    const row = this.db.prepare(
      'SELECT role FROM messages WHERE user_id = ? ORDER BY timestamp DESC LIMIT 1'
    ).get(userId);
    return row ? row.role : null;
  }

  upsertUser(userId, username) {
    const stmt = this.db.prepare(`
      INSERT INTO users (user_id, username, last_message_at)
      VALUES (?, ?, datetime('now'))
      ON CONFLICT(user_id) DO UPDATE SET
        username = excluded.username,
        last_message_at = datetime('now')
    `);
    stmt.run(userId, username);
  }

  getUser(userId) {
    return this.db.prepare('SELECT * FROM users WHERE user_id = ?').get(userId);
  }

  addMessage(userId, role, content) {
    this.db.prepare(`
      INSERT INTO messages (user_id, role, content) VALUES (?, ?, ?)
    `).run(userId, role, content);

    if (role === 'user') {
      this.db.prepare(`
        UPDATE users SET last_message_at = datetime('now'), followup_count = 0 WHERE user_id = ?
      `).run(userId);
    } else {
      this.db.prepare(`
        UPDATE users SET last_bot_reply_at = datetime('now') WHERE user_id = ?
      `).run(userId);
    }
  }

  getRecentMessages(userId, limit = 10) {
    return this.db.prepare(`
      SELECT role, content, timestamp FROM messages
      WHERE user_id = ?
      ORDER BY timestamp DESC
      LIMIT ?
    `).all(userId, limit).reverse();
  }

  updateConversationStage(userId, stage) {
    this.db.prepare('UPDATE users SET conversation_stage = ? WHERE user_id = ?').run(stage, userId);
  }

  incrementFollowup(userId) {
    this.db.prepare(`
      UPDATE users SET followup_count = followup_count + 1, last_bot_reply_at = datetime('now') WHERE user_id = ?
    `).run(userId);
  }

  getInactiveUsers() {
    const { stage1Minutes, stage2Minutes, stage3Minutes } = config.followUp;
    return this.db.prepare(`
      SELECT * FROM users
      WHERE last_message_at > last_bot_reply_at
        OR last_bot_reply_at IS NULL
        OR (
          followup_count < 3
          AND (
            (followup_count = 0 AND datetime(last_message_at, '+${stage1Minutes} minutes') < datetime('now'))
            OR (followup_count = 1 AND datetime(last_bot_reply_at, '+${stage2Minutes} minutes') < datetime('now'))
            OR (followup_count = 2 AND datetime(last_bot_reply_at, '+${stage3Minutes} minutes') < datetime('now'))
          )
        )
    `).all();
  }

  getUsersNeedingFollowup() {
    const { stage1Minutes } = config.followUp;
    return this.db.prepare(`
      SELECT u.*, 
        (SELECT content FROM messages WHERE user_id = u.user_id ORDER BY timestamp DESC LIMIT 1) as last_message,
        (SELECT role FROM messages WHERE user_id = u.user_id ORDER BY timestamp DESC LIMIT 1) as last_role
      FROM users u
      WHERE u.followup_count = 0
        AND u.scheduled_followup_at IS NULL
        AND (
          SELECT role FROM messages WHERE user_id = u.user_id ORDER BY timestamp DESC LIMIT 1
        ) = 'assistant'
        AND (
          datetime(u.last_bot_reply_at, '+' || ? || ' minutes') < datetime('now')
        )
    `).all(stage1Minutes);
  }

  getDailyReplyCount() {
    const today = new Date().toISOString().split('T')[0];
    const row = this.db.prepare('SELECT replies_sent FROM daily_stats WHERE date = ?').get(today);
    return row ? row.replies_sent : 0;
  }

  incrementDailyReplyCount() {
    const today = new Date().toISOString().split('T')[0];
    this.db.prepare(`
      INSERT INTO daily_stats (date, replies_sent) VALUES (?, 1)
      ON CONFLICT(date) DO UPDATE SET replies_sent = replies_sent + 1
    `).run(today);
  }

  close() {
    this.db.close();
  }
}

module.exports = ConversationDB;
