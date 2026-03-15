const config = require('./config');
const logger = require('./logger');
const ConversationDB = require('./database');
const AIGenerator = require('./ai-generator');
const InstagramBrowser = require('./instagram');
const FollowUpScheduler = require('./followup-scheduler');

class InstaAIBot {
  constructor() {
    this.db = new ConversationDB();
    this.ai = new AIGenerator();
    this.instagram = new InstagramBrowser();
    this.scheduler = new FollowUpScheduler(this.db, this.ai, this.instagram);
    this.isRunning = false;
  }

  async start() {
    logger.info('=== InstaAI Bot Starting ===');

    // Launch browser and navigate to inbox
    await this.instagram.launch();
    const loggedIn = await this.instagram.navigateToInbox();

    if (!loggedIn) {
      logger.error('Not logged in. Please run "npm run login" first to authenticate.');
      await this.instagram.close();
      process.exit(1);
    }

    logger.info('Successfully logged into Instagram');

    // Start follow-up scheduler
    this.scheduler.start();

    // Start main message loop
    this.isRunning = true;
    this._mainLoop();

    // Handle graceful shutdown
    process.on('SIGINT', () => this.stop());
    process.on('SIGTERM', () => this.stop());

    logger.info('=== InstaAI Bot Running ===');
    logger.info(`Checking inbox every ${config.bot.inboxCheckIntervalSec}s`);
    logger.info(`Reply delay: ${config.bot.minReplyDelaySec}-${config.bot.maxReplyDelaySec}s`);
    logger.info(`Max replies/day: ${config.bot.maxRepliesPerDay}`);
  }

  async _mainLoop() {
    while (this.isRunning) {
      try {
        await this._checkAndReply();
      } catch (error) {
        logger.error(`Main loop error: ${error.message}`);
      }

      // Wait before next check
      const interval = config.bot.inboxCheckIntervalSec * 1000;
      const jitter = Math.floor(Math.random() * 10000); // 0-10s jitter
      await this._sleep(interval + jitter);
    }
  }

  async _checkAndReply() {
    // Check daily limit
    const dailyCount = this.db.getDailyReplyCount();
    if (dailyCount >= config.bot.maxRepliesPerDay) {
      logger.info(`Daily reply limit reached (${dailyCount}/${config.bot.maxRepliesPerDay})`);
      return;
    }

    // Check for unread conversations (both tabs are checked inside)
    const unread = await this.instagram.checkNewMessages();

    if (unread.length === 0) {
      logger.info('No new messages');
      return;
    }

    logger.info(`Found ${unread.length} unread conversations`);

    // We need to re-navigate to the correct tab and re-scan before clicking,
    // because clicking a conversation leaves the inbox.
    // Process each unread one at a time, re-navigating to inbox between each.
    for (const thread of unread) {
      if (!this.isRunning) break;
      if (this.db.getDailyReplyCount() >= config.bot.maxRepliesPerDay) break;

      try {
        await this._processThread(thread);
      } catch (error) {
        logger.error(`Error processing thread (${thread.username}): ${error.message}`);
      }
    }

    // Navigate back to inbox after processing
    await this.instagram.navigateToInbox();
  }

  async _processThread(thread) {
    const { username } = thread;
    logger.info(`Processing thread: ${username}`);

    // Open + read chat under an exclusive browser lock so nothing else (scheduler)
    // can navigate away mid-read.
    const { threadId, chatMessages } = await this.instagram.runExclusive(`open-and-read:${username}`, async () => {
      await this.instagram.navigateToInbox();

      if (thread.tab === 'general') {
        await this.instagram.switchToTab('General');
      }

      let index = await this.instagram.findConversationButton(username);
      if (index === null && typeof thread.buttonIndex === 'number') {
        index = thread.buttonIndex;
      }
      if (index === null) {
        return { threadId: null, chatMessages: [] };
      }

      const openedThreadId = await this.instagram.openConversationByClick(index);
      if (openedThreadId === false) {
        return { threadId: null, chatMessages: [] };
      }

      await this.instagram.markAsRead();
      const chatMessages = await this.instagram.readConversationMessages();
      if (chatMessages.length === 0) {
        return { threadId: null, chatMessages: [] };
      }

      const threadKey = openedThreadId || `u:${encodeURIComponent(username)}`;
      return { threadId: threadKey, chatMessages };
    });

    if (!threadId) {
      logger.error(`Could not open conversation for ${username}`);
      return;
    }

    if (chatMessages.length === 0) {
      logger.info(`No messages found in thread ${threadId}`);
      return;
    }

    // If the last message in the chat is from us, we already replied.
    const lastChatMsg = chatMessages[chatMessages.length - 1];
    if (lastChatMsg && lastChatMsg.role === 'assistant') {
      logger.info(`Last message in ${username}'s chat is from us — no new message, skipping`);
      return;
    }

    // Ensure user exists in database
    this.db.upsertUser(threadId, username);

    // Determine how many new user messages to consider.
    // - If inbox shows "N new messages", use N.
    // - Otherwise (blue dot / generic unread), use 1.
    const desiredCount = Number.isFinite(thread.newMessageCount) && thread.newMessageCount > 0
      ? thread.newMessageCount
      : 1;

    // Collect trailing user messages (messages after the last assistant message).
    const trailingUser = [];
    for (let i = chatMessages.length - 1; i >= 0; i--) {
      const msg = chatMessages[i];
      if (!msg) continue;
      if (msg.role === 'assistant') break;
      if (msg.role === 'user') trailingUser.unshift(msg);
    }

    if (trailingUser.length === 0) {
      logger.info(`No trailing user messages in ${username}'s chat, skipping`);
      return;
    }

    // Select the last N user messages if we have a count; otherwise just the last one.
    const selectedUserMessages = desiredCount > 1
      ? trailingUser.slice(-desiredCount)
      : trailingUser.slice(-1);

    const lastReceived = selectedUserMessages[selectedUserMessages.length - 1];

    // Check if we already replied to this exact message (persisted in DB)
    const lastSeen = this.db.getLastSeenUserMessage(threadId);
    if (lastSeen === lastReceived.content) {
      // Double-check: did we already reply after this message?
      const lastRole = this.db.getLastMessageRole(threadId);
      if (lastRole === 'assistant') {
        logger.info(`Already replied to "${lastReceived.content.substring(0, 40)}..." from ${username}, skipping`);
        return;
      }
    }

    // Persist only the messages we haven't persisted yet.
    let startIdx = 0;
    if (lastSeen) {
      for (let i = selectedUserMessages.length - 1; i >= 0; i--) {
        if (selectedUserMessages[i].content === lastSeen) {
          startIdx = i + 1;
          break;
        }
      }
    }

    const newMessagesToStore = selectedUserMessages.slice(startIdx);
    for (const m of newMessagesToStore) {
      this.db.addMessage(threadId, 'user', m.content);
    }
    this.db.setLastSeenUserMessage(threadId, lastReceived.content);

    if (selectedUserMessages.length > 1) {
      logger.info(`New messages from ${username} (${selectedUserMessages.length}): ${lastReceived.content.substring(0, 80)}`);
    } else {
      logger.info(`New message from ${username}: ${lastReceived.content.substring(0, 80)}`);
    }

    // Check if user mentioned a specific time to follow up ("I'll buy in 2 days", "remind me tomorrow")
    let scheduledMinutes = null;
    for (const m of selectedUserMessages) {
      const minutes = this.ai.detectScheduledIntent(m.content);
      if (minutes !== null) {
        scheduledMinutes = minutes;
        break;
      }
    }
    if (scheduledMinutes !== null) {
      const scheduledAt = new Date(Date.now() + scheduledMinutes * 60 * 1000)
        .toISOString().replace('T', ' ').split('.')[0];
      this.db.setScheduledFollowup(threadId, scheduledAt);
      logger.info(`Scheduled follow-up for ${username} in ${scheduledMinutes} min (at ${scheduledAt})`);
    } else {
      // Clear any previous scheduled follow-up since they're messaging now
      this.db.clearScheduledFollowup(threadId);
    }

    // Get conversation history for context
    const history = this.db.getRecentMessages(threadId, 10);

    // Detect conversation stage
    const stage = this.ai.detectConversationStage(history);
    this.db.updateConversationStage(threadId, stage);
    logger.info(`Conversation stage for ${username}: ${stage}`);

    // Generate AI reply
    const reply = await this.ai.generateReply(history, stage);

    // Human-like delay before replying
    const delaySec = this._randomBetween(config.bot.minReplyDelaySec, config.bot.maxReplyDelaySec);
    logger.info(`Waiting ${delaySec}s before replying to ${username}`);
    await this._sleep(delaySec * 1000);

    // Send reply under exclusive lock and re-open threadId to avoid sending into
    // the wrong chat if something navigated the page while we waited.
    const sent = await this.instagram.runExclusive(`send-reply:${username}`, async () => {
      const opened = await this.instagram.openConversation(threadId);
      if (!opened) return false;
      return await this.instagram.sendMessage(reply);
    });
    if (sent) {
      this.db.addMessage(threadId, 'assistant', reply);
      this.db.incrementDailyReplyCount();
      logger.info(`Replied to ${username}: ${reply.substring(0, 60)}...`);
    } else {
      logger.error(`Failed to send reply to ${username}`);
    }
  }

  async stop() {
    logger.info('=== Shutting down InstaAI Bot ===');
    this.isRunning = false;
    this.scheduler.stop();
    this.db.close();
    await this.instagram.close();
    logger.info('=== InstaAI Bot Stopped ===');
    process.exit(0);
  }

  _randomBetween(min, max) {
    return Math.floor(Math.random() * (max - min)) + min;
  }

  _sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

// Start the bot
const bot = new InstaAIBot();
bot.start().catch(error => {
  logger.error(`Fatal error: ${error.message}`);
  process.exit(1);
});
