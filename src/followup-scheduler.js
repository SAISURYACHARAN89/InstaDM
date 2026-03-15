const config = require('./config');
const logger = require('./logger');

class FollowUpScheduler {
  constructor(db, aiGenerator, instagram) {
    this.db = db;
    this.ai = aiGenerator;
    this.instagram = instagram;
    this.intervalId = null;
    this._isChecking = false;
  }

  start() {
    // Check for follow-ups every 2 minutes
    const checkInterval = 2 * 60 * 1000;
    this.intervalId = setInterval(() => this.checkAndSendFollowups(), checkInterval);
    logger.info('Follow-up scheduler started');
  }

  stop() {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
      logger.info('Follow-up scheduler stopped');
    }
  }

  async checkAndSendFollowups() {
    if (this._isChecking) return;
    this._isChecking = true;
    try {
      const dailyCount = this.db.getDailyReplyCount();
      if (dailyCount >= config.bot.maxRepliesPerDay) {
        logger.info(`Daily reply limit reached (${dailyCount}/${config.bot.maxRepliesPerDay}), skipping follow-ups`);
        return;
      }

      // Check regular inactivity follow-ups (single 6hr message)
      const users = this.db.getUsersNeedingFollowup();
      logger.info(`Found ${users.length} users needing follow-up`);

      for (const user of users) {
        if (this.db.getDailyReplyCount() >= config.bot.maxRepliesPerDay) break;
        try {
          await this._sendFollowup(user);
        } catch (error) {
          logger.error(`Follow-up failed for ${user.username}: ${error.message}`);
        }
        await this._sleep(this._randomBetween(30000, 90000));
      }

      // Check scheduled follow-ups ("I'll buy in 2 days" etc)
      const scheduledUsers = this.db.getUsersWithScheduledFollowup();
      logger.info(`Found ${scheduledUsers.length} users with scheduled follow-ups due`);

      for (const user of scheduledUsers) {
        if (this.db.getDailyReplyCount() >= config.bot.maxRepliesPerDay) break;
        try {
          await this._sendScheduledFollowup(user);
        } catch (error) {
          logger.error(`Scheduled follow-up failed for ${user.username}: ${error.message}`);
        }
        await this._sleep(this._randomBetween(30000, 90000));
      } 
    } catch (error) {
      logger.error(`Follow-up check failed: ${error.message}`);
    } finally {
      this._isChecking = false;
    }
  }

  async _sendFollowup(user) {
    const followupCount = user.followup_count + 1;
    logger.info(`Sending follow-up #${followupCount} to ${user.username} (thread: ${user.user_id})`);

    // Get conversation context
    const messages = this.db.getRecentMessages(user.user_id, 8);
    if (messages.length === 0) {
      logger.info(`No message history for ${user.username}, skipping follow-up`);
      return;
    }

    // Generate follow-up message
    const stage = this.ai.detectConversationStage(messages);
    const reply = await this.ai.generateReply(messages, stage, followupCount);

    // Add human-like delay before sending
    const delaySec = this._randomBetween(config.bot.minReplyDelaySec, config.bot.maxReplyDelaySec);
    logger.info(`Waiting ${delaySec}s before sending follow-up to ${user.username}`);
    await this._sleep(delaySec * 1000);

    // Open conversation + send under exclusive browser lock
    const sent = await this.instagram.runExclusive(`followup-send:${user.username}`, async () => {
      const opened = await this.instagram.openConversation(user.user_id);
      if (!opened) return false;
      return await this.instagram.sendMessage(reply);
    });
    if (sent) {
      this.db.addMessage(user.user_id, 'assistant', reply);
      this.db.incrementFollowup(user.user_id);
      this.db.incrementDailyReplyCount();
      logger.info(`Follow-up #${followupCount} sent to ${user.username}: ${reply.substring(0, 60)}...`);
    }
  }

  async _sendScheduledFollowup(user) {
    logger.info(`Sending scheduled follow-up to ${user.username} (thread: ${user.user_id})`);

    const messages = this.db.getRecentMessages(user.user_id, 8);
    if (messages.length === 0) {
      this.db.clearScheduledFollowup(user.user_id);
      return;
    }

    const stage = this.ai.detectConversationStage(messages);
    const reply = await this.ai.generateScheduledFollowup(messages, stage);

    const delaySec = this._randomBetween(config.bot.minReplyDelaySec, config.bot.maxReplyDelaySec);
    await this._sleep(delaySec * 1000);

    const sent = await this.instagram.runExclusive(`scheduled-send:${user.username}`, async () => {
      const opened = await this.instagram.openConversation(user.user_id);
      if (!opened) return false;
      return await this.instagram.sendMessage(reply);
    });
    if (sent) {
      this.db.addMessage(user.user_id, 'assistant', reply);
      this.db.clearScheduledFollowup(user.user_id);
      this.db.incrementDailyReplyCount();
      logger.info(`Scheduled follow-up sent to ${user.username}: ${reply.substring(0, 60)}...`);
    }
  }

  _randomBetween(min, max) {
    return Math.floor(Math.random() * (max - min)) + min;
  }

  _sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

module.exports = FollowUpScheduler;
