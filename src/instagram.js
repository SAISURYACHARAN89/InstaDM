const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const config = require('./config');
const logger = require('./logger');

class InstagramBrowser {
  constructor() {
    this.browser = null;
    this.context = null;
    this.page = null;
    this.isLoggedIn = false;
    this._operationQueue = Promise.resolve();
  }

  async runExclusive(operationName, fn) {
    const run = this._operationQueue.then(async () => {
      try {
        return await fn();
      } catch (error) {
        logger.error(`Instagram operation failed (${operationName}): ${error.message}`);
        throw error;
      }
    });

    // Keep queue alive even if an operation fails.
    this._operationQueue = run.catch(() => {});
    return run;
  }

  async launch() {
    const userDataDir = path.resolve(config.browser.userDataDir);
    fs.mkdirSync(userDataDir, { recursive: true });

    // Remove stale lock file that prevents browser from launching
    const lockFile = path.join(userDataDir, 'SingletonLock');
    try { fs.unlinkSync(lockFile); } catch {}
    const lockFile2 = path.join(userDataDir, 'lockfile');
    try { fs.unlinkSync(lockFile2); } catch {}

    this.context = await chromium.launchPersistentContext(userDataDir, {
      headless: config.browser.headless,
      viewport: { width: 1280, height: 900 },
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      locale: 'en-US',
      timezoneId: 'Asia/Kolkata',
      args: [
        '--disable-blink-features=AutomationControlled',
        '--no-sandbox',
      ],
    });

    this.page = this.context.pages()[0] || await this.context.newPage();

    // Remove automation indicators
    await this.page.addInitScript(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => false });
    });

    logger.info('Browser launched');
  }

  async navigateToInbox() {
    await this.page.goto('https://www.instagram.com/direct/inbox/', {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });
    await this._randomDelay(2000, 4000);

    // Check if we need to handle notification/cookie popups
    await this._dismissPopups();

    const url = this.page.url();
    if (url.includes('/accounts/login')) {
      logger.warn('Not logged in — run "npm run login" first to set up your session');
      this.isLoggedIn = false;
      return false;
    }

    this.isLoggedIn = true;
    logger.info('Navigated to Instagram inbox');
    return true;
  }

  async _dismissPopups() {
    try {
      // "Not Now" for notifications
      const notNowBtn = this.page.locator('button:has-text("Not Now")');
      if (await notNowBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
        await notNowBtn.click();
        await this._randomDelay(500, 1000);
      }
    } catch {
      // No popup to dismiss
    }

    try {
      // Cookie consent
      const acceptBtn = this.page.locator('button:has-text("Allow")');
      if (await acceptBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
        await acceptBtn.click();
        await this._randomDelay(500, 1000);
      }
    } catch {
      // No cookie popup
    }
  }

  async getConversationList() {
    try {
      await this.page.waitForTimeout(2000);

      const threads = await this.page.evaluate(() => {
        const items = [];
        const buttons = document.querySelectorAll('div[role="button"]');

        buttons.forEach((btn, index) => {
          const text = btn.innerText || '';
          const lines = text.split('\n').filter(l => l.trim());
          // Conversation buttons typically have: username, preview, timestamp
          // Filter out non-conversation buttons (short text, navigation items)
          if (lines.length < 2) return;
          const hasTimestamp = text.match(/·\s*\d+[mhdw]/);
          const hasPreview = lines.length >= 2;
          if (!hasTimestamp && !hasPreview) return;

          // First meaningful line is the username
          let username = 'unknown';
          for (const line of lines) {
            const trimmed = line.trim();
            if (trimmed && trimmed !== '·' && !trimmed.match(/^\d+[mhdw]$/) && trimmed !== 'Unread'
              && !trimmed.startsWith('Your note') && !trimmed.startsWith('Start your')) {
              username = trimmed;
              break;
            }
          }

          const isUnread = text.includes('Unread');
          const preview = lines.slice(1).filter(l => l.trim() && l.trim() !== '·' && l.trim() !== 'Unread').join(' ').substring(0, 100);

          items.push({
            index,
            username,
            preview,
            isUnread,
            buttonText: text.substring(0, 120),
          });
        });

        return items;
      });

      return threads;
    } catch (error) {
      logger.error(`Failed to get conversation list: ${error.message}`);
      return [];
    }
  }

  async getUnreadConversations() {
    try {
      await this.page.waitForTimeout(2000);

      const unread = await this.page.evaluate(() => {
        const items = [];
        const buttons = document.querySelectorAll('div[role="button"]');

        const extractNewMessageCount = (text) => {
          const t = (text || '').toString();
          const m = t.match(/\b(\d{1,4})\s+new\s+messages?\b/i);
          if (!m) return null;
          const n = parseInt(m[1], 10);
          return Number.isFinite(n) ? n : null;
        };

        const looksLikeUnreadDot = (btn) => {
          // Heuristic for the small blue unread dot shown on the right.
          // We avoid hard-coding colors and instead detect a small circular element near the right edge.
          try {
            const btnRect = btn.getBoundingClientRect();
            const candidates = btn.querySelectorAll('div, span');
            for (const el of candidates) {
              const rect = el.getBoundingClientRect();
              if (rect.width < 5 || rect.height < 5) continue;
              if (rect.width > 16 || rect.height > 16) continue;
              // Must be near the right edge of the conversation row
              if (rect.right < btnRect.right - 40) continue;
              if (rect.left < btnRect.left) continue;
              if (rect.top < btnRect.top - 4 || rect.bottom > btnRect.bottom + 4) continue;

              const style = window.getComputedStyle(el);
              const bg = style.backgroundColor;
              const br = style.borderRadius;
              const isTransparent = !bg || bg === 'transparent' || bg === 'rgba(0, 0, 0, 0)';
              if (isTransparent) continue;

              // Accept "50%" or a pixel radius large enough to appear circular.
              const brNum = parseFloat(br);
              const circular = br === '50%' || (Number.isFinite(brNum) && brNum >= Math.min(rect.width, rect.height) / 2 - 1);
              if (!circular) continue;

              return true;
            }
          } catch {
            // Ignore
          }
          return false;
        };

        const hasUnreadIndicator = (el) => {
          // Instagram uses a mix of visible text ("3 new messages") and accessibility labels
          // for unread indicators (blue dot). Try both.
          return Boolean(
            el.querySelector(
              '[aria-label*="unread" i], [aria-label*="new message" i], [title*="unread" i], [title*="new message" i]'
            )
          ) || looksLikeUnreadDot(el);
        };

        const isUnreadText = (text) => {
          const t = (text || '').toString();
          if (!t) return false;
          if (/\bunread\b/i.test(t)) return true;
          // e.g. "3 new messages" / "1 new message"
          if (/\b\d+\s+new\s+messages?\b/i.test(t)) return true;
          // fallback for variants where the count isn't present
          if (/\bnew\s+messages?\b/i.test(t)) return true;
          return false;
        };

        const looksLikeUsernameLine = (line) => {
          const trimmed = (line || '').trim();
          if (!trimmed) return false;
          if (trimmed === '·') return false;
          if (/^\d+[mhdw]$/i.test(trimmed)) return false;
          if (/^\d+\s+new\s+messages?$/i.test(trimmed)) return false;
          if (/^new\s+messages?$/i.test(trimmed)) return false;
          if (/^unread$/i.test(trimmed)) return false;
          if (trimmed.startsWith('Your note')) return false;
          if (trimmed.startsWith('Start your')) return false;
          if (trimmed.startsWith('You:')) return false;
          return trimmed.length < 80;
        };

        buttons.forEach((btn, index) => {
          const text = btn.innerText || '';
          const rawCount = extractNewMessageCount(text);
          const newMessageCount = Number.isFinite(rawCount) && rawCount > 0 ? rawCount : 1;
          const unreadByText = isUnreadText(text);
          const unreadByIndicator = hasUnreadIndicator(btn);
          if (!unreadByText && !unreadByIndicator) return;

          const lines = text.split('\n').filter(l => l.trim());

          // Conversation rows usually have at least two lines (name + preview/new messages)
          if (lines.length < 2) return;

          // Extract username (first meaningful line)
          let username = 'unknown';
          for (const line of lines) {
            if (!looksLikeUsernameLine(line)) continue;
            username = line.trim();
            break;
          }

          if (username === 'unknown') return;

          items.push({
            buttonIndex: index,
            username,
            threadId: null, // Will be resolved when we click
            newMessageCount,
          });
        });

        return items;
      });

      return unread;
    } catch (error) {
      logger.error(`Failed to get unread conversations: ${error.message}`);
      return [];
    }
  }

  async openConversationByClick(buttonIndex) {
    try {
      const clicked = await this.page.evaluate((idx) => {
        const buttons = document.querySelectorAll('div[role="button"]');
        if (buttons[idx]) {
          buttons[idx].click();
          return true;
        }
        return false;
      }, buttonIndex);

      if (!clicked) {
        logger.error(`Button at index ${buttonIndex} not found`);
        return false;
      }

      // Wait for the conversation to load: either URL changes to /direct/t/... or the message input becomes visible
      const input = this.page.locator(
        'textarea[placeholder*="Message"], div[role="textbox"][aria-label*="Message"], div[contenteditable="true"][role="textbox"]'
      ).first();

      await Promise.race([
        this.page.waitForURL(/\/direct\/t\//, { timeout: 12000 }).catch(() => null),
        input.waitFor({ state: 'visible', timeout: 12000 }).catch(() => null),
      ]);

      await this._randomDelay(600, 1200);

      const inputVisible = await input.isVisible({ timeout: 2000 }).catch(() => false);
      if (!inputVisible) {
        logger.warn('Conversation did not appear to open (message input not visible)');
        return false;
      }

      // Extract thread ID from the URL
      const url = this.page.url();
      const match = url.match(/\/direct\/t\/([^/?#]+)/);
      if (match) {
        logger.info(`Opened conversation, thread ID: ${match[1]}`);
        return match[1];
      }

      // Fallback: sometimes the SPA updates pathname without a full URL change
      const pathname = await this.page.evaluate(() => window.location.pathname).catch(() => '');
      const matchPath = pathname.match(/\/direct\/t\/([^/]+)/);
      if (matchPath) {
        logger.info(`Opened conversation, thread ID (from pathname): ${matchPath[1]}`);
        return matchPath[1];
      }

      logger.warn(`Could not extract thread ID from URL: ${url}`);
      return null;
    } catch (error) {
      logger.error(`Failed to open conversation by click: ${error.message}`);
      return null;
    }
  }

  async switchToTab(tabName) {
    const selectors = [
      `text=${tabName}`,
      `span:text-is("${tabName}")`,
      `[role="tab"]:has-text("${tabName}")`,
    ];
    for (const sel of selectors) {
      try {
        const tab = this.page.locator(sel).first();
        if (await tab.isVisible({ timeout: 2000 }).catch(() => false)) {
          await tab.click();
          await this._randomDelay(2000, 3000);
          logger.info(`Switched to ${tabName} tab`);
          return true;
        }
      } catch {}
    }
    logger.warn(`Could not switch to ${tabName} tab`);
    return false;
  }

  async findConversationButton(username) {
    try {
      const index = await this.page.evaluate((targetUsername) => {
        const target = (targetUsername || '').trim().toLowerCase();
        const targetNoAt = target.replace(/^@/, '');
        const buttons = document.querySelectorAll('div[role="button"]');
        for (let i = 0; i < buttons.length; i++) {
          const text = buttons[i].innerText || '';
          const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
          // Check if any line matches the username
          for (const line of lines) {
            const normalized = (line || '').trim().toLowerCase();
            if (!normalized) continue;
            const normalizedNoAt = normalized.replace(/^@/, '');
            if (normalized === target || normalizedNoAt === targetNoAt) {
              return i;
            }
          }
        }
        return null;
      }, username);

      return index;
    } catch (error) {
      logger.error(`Failed to find conversation button for ${username}: ${error.message}`);
      return null;
    }
  }

  async openConversation(threadId) {
    try {
      const threadKey = (threadId || '').toString();

      // Username-based fallback key: u:<urlencoded username>
      if (threadKey.startsWith('u:')) {
        const username = decodeURIComponent(threadKey.slice(2));
        // Try Primary first, then General
        await this.navigateToInbox();
        let idx = await this.findConversationButton(username);
        if (idx === null) {
          await this.switchToTab('General');
          idx = await this.findConversationButton(username);
        }
        if (idx === null) {
          logger.warn(`Could not find conversation by username: ${username}`);
          return false;
        }

        const openedId = await this.openConversationByClick(idx);
        return openedId !== false;
      }

      const url = `https://www.instagram.com/direct/t/${encodeURIComponent(threadKey)}/`;
      await this.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
      await this._randomDelay(1500, 3000);

      const currentUrl = this.page.url();
      if (currentUrl.includes('/accounts/login')) {
        logger.warn(`Open conversation redirected to login for thread ${threadKey}`);
        return false;
      }

      // Confirm the message box exists
      const input = this.page.locator(
        'textarea[placeholder*="Message"], div[role="textbox"][aria-label*="Message"], div[contenteditable="true"][role="textbox"]'
      ).first();
      const inputVisible = await input.isVisible({ timeout: 8000 }).catch(() => false);
      if (!inputVisible) {
        logger.warn(`Conversation ${threadKey} not open after navigation. Current URL: ${currentUrl}`);
        return false;
      }

      return true;
    } catch (error) {
      logger.error(`Failed to open conversation ${threadId}: ${error.message}`);
      return false;
    }
  }

  async getMessagesFromOpenChat() {
    try {
      await this._randomDelay(1000, 2000);

      const messages = await this.page.evaluate(() => {
        const msgs = [];
        // Instagram message containers
        const messageElements = document.querySelectorAll('[role="row"], div[class*="message"]');

        messageElements.forEach(el => {
          const text = el.innerText?.trim();
          if (!text || text.length === 0 || text.length > 2000) return;

          // Determine if the message is sent by us or received
          // Sent messages typically have a different background or alignment
          const isSent = el.querySelector('[style*="flex-end"], [class*="self-end"]') !== null
            || el.closest('[style*="flex-end"]') !== null;

          // Alternative detection: check alignment/position
          const rect = el.getBoundingClientRect();
          const parentRect = el.parentElement?.getBoundingClientRect();
          const isRightAligned = parentRect && (rect.right > parentRect.right - 100);

          msgs.push({
            content: text.substring(0, 1000),
            isSent: isSent || isRightAligned,
          });
        });

        return msgs;
      });

      return messages;
    } catch (error) {
      logger.error(`Failed to read messages: ${error.message}`);
      return [];
    }
  }

  async getLatestReceivedMessage() {
    try {
      const messages = await this.getMessagesFromOpenChat();
      // Get the last message that was received (not sent by us)
      const received = messages.filter(m => !m.isSent);
      return received.length > 0 ? received[received.length - 1] : null;
    } catch (error) {
      logger.error(`Failed to get latest received message: ${error.message}`);
      return null;
    }
  }

  async sendMessage(text) {
    try {
      // Find the message input box
      const input = this.page.locator(
        'textarea[placeholder*="Message"], div[role="textbox"][aria-label*="Message"], div[contenteditable="true"][role="textbox"]'
      );

      await input.waitFor({ state: 'visible', timeout: 10000 });
      await input.click();
      await this._randomDelay(300, 800);

      // Type with human-like delays
      await this._humanType(input, text);
      await this._randomDelay(500, 1500);

      // Press Enter to send
      await this.page.keyboard.press('Enter');
      await this._randomDelay(1000, 2000);

      logger.info(`Message sent: ${text.substring(0, 60)}...`);
      return true;
    } catch (error) {
      logger.error(`Failed to send message: ${error.message}`);
      return false;
    }
  }

  async _humanType(element, text) {
    // Type character by character with random delays to mimic human typing
    for (const char of text) {
      await element.type(char, { delay: 0 });
      // Random delay between keystrokes: 30-120ms
      const delay = Math.floor(Math.random() * 90) + 30;
      await this.page.waitForTimeout(delay);
    }
  }

  async _randomDelay(min, max) {
    const delay = Math.floor(Math.random() * (max - min)) + min;
    await this.page.waitForTimeout(delay);
  }

  async checkNewMessages() {
    // Navigate to inbox if not already there
    const currentUrl = this.page.url();
    if (!currentUrl.includes('/direct/inbox')) {
      await this.navigateToInbox();
    } else {
      await this.page.reload({ waitUntil: 'domcontentloaded', timeout: 20000 });
      await this._randomDelay(2000, 4000);
    }

    // Dismiss any popups that appeared
    await this._dismissPopups();

    // Check Primary tab first
    logger.info('Checking Primary tab...');
    const primaryUnread = await this.getUnreadConversations();
    primaryUnread.forEach(u => u.tab = 'primary');

    // Now switch to General tab and check there too
    logger.info('Checking General tab...');
    let generalUnread = [];
    try {
      // Try multiple selector strategies for the General tab
      const generalSelectors = [
        'text=General',
        'span:text-is("General")',
        'div:text-is("General")',
        'a:has-text("General")',
        '[role="tab"]:has-text("General")',
        'div[role="tablist"] >> text=General',
      ];

      let clicked = false;
      for (const sel of generalSelectors) {
        try {
          const tab = this.page.locator(sel).first();
          if (await tab.isVisible({ timeout: 2000 }).catch(() => false)) {
            await tab.click();
            await this._randomDelay(2000, 3500);
            clicked = true;
            logger.info(`Clicked General tab with: ${sel}`);
            break;
          }
        } catch {
          // Try next selector
        }
      }

      if (clicked) {
        generalUnread = await this.getUnreadConversations();
        generalUnread.forEach(u => u.tab = 'general');

        // Switch back to Primary tab
        const primarySelectors = [
          'text=Primary',
          'span:text-is("Primary")',
          'div:text-is("Primary")',
          'a:has-text("Primary")',
          '[role="tab"]:has-text("Primary")',
        ];
        for (const sel of primarySelectors) {
          try {
            const tab = this.page.locator(sel).first();
            if (await tab.isVisible({ timeout: 2000 }).catch(() => false)) {
              await tab.click();
              await this._randomDelay(1000, 2000);
              break;
            }
          } catch {}
        }
      } else {
        logger.info('General tab not found — only checking Primary');
      }
    } catch (error) {
      logger.warn(`Could not check General tab: ${error.message}`);
    }

    // Merge results, deduplicate by username
    const seen = new Set();
    const allUnread = [];
    for (const msg of [...primaryUnread, ...generalUnread]) {
      if (!seen.has(msg.username)) {
        seen.add(msg.username);
        allUnread.push(msg);
      }
    }

    logger.info(`Found ${primaryUnread.length} unread in Primary, ${generalUnread.length} in General (${allUnread.length} total)`);
    return allUnread;
  }

  async readConversationMessages(threadId) {
    // If threadId provided, navigate to it; otherwise assume conversation is already open
    if (threadId) {
      await this.openConversation(threadId);
    }

    await this._randomDelay(2000, 3500);

    const messages = await this.page.evaluate(() => {
      const msgs = [];

      // Step 1: Find the textbox to locate the chat panel
      const textbox = document.querySelector('[role="textbox"], textarea[placeholder*="Message"]');
      if (!textbox) return msgs;

      // Step 2: Walk up from the textbox to find the chat column container
      // The chat area is the panel that contains the textbox; the sidebar is separate.
      // We use the textbox's bounding rect to define the horizontal bounds of the chat column.
      const textboxRect = textbox.getBoundingClientRect();
      const chatLeftBound = textboxRect.left - 20;
      const chatRightBound = textboxRect.right + 20;
      const chatCenterX = (textboxRect.left + textboxRect.right) / 2;

      // Step 3: Find all div[dir="auto"] within the chat column only
      const dirAutoDivs = document.querySelectorAll('div[dir="auto"]');

      for (const div of dirAutoDivs) {
        const text = div.innerText?.trim();
        if (!text || text.length === 0 || text.length > 2000) continue;
        if (text.length < 2) continue;

        // Skip UI elements
        const closestUI = div.closest('[role="button"], [role="tab"], [role="tablist"], [role="navigation"], button, nav, header');
        if (closestUI) continue;

        // Skip known UI label texts
        if (/^(Seen|Active now|Typing\.\.\.|Online|Offline|\d+[mhdw]|·|Send|Message\.\.\.?|Search|Primary|General|Requests?|Start your first note|Your note|Unread|You sent an attachment|Liked a message|Audio|Video|Photo|Shared a story|Shared a reel|Shared a post|GIF|Sticker)$/i.test(text)) continue;

        // Position check: must be within the chat column horizontally
        const rect = div.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        if (rect.left < chatLeftBound) continue; // skip sidebar elements
        if (rect.right > chatRightBound + 50) continue; // skip off-screen

        // Skip elements above the chat area header or below the textbox
        if (rect.bottom > textboxRect.top) continue;
        if (rect.top < 80) continue; // skip header area

        // Skip username/header at top of chat (very close to top)
        // These are typically the display name and @handle right below the header

        // Step 4: Determine sent vs received using horizontal position
        // Sent messages (ours) are right-aligned, received messages are left-aligned
        const msgCenterX = (rect.left + rect.right) / 2;
        const isSent = msgCenterX > chatCenterX;

        msgs.push({
          content: text.substring(0, 1000),
          role: isSent ? 'assistant' : 'user',
          _x: Math.round(rect.left),
          _cx: Math.round(msgCenterX),
          _y: Math.round(rect.top),
        });
      }

      // Ensure chronological order: top -> bottom
      msgs.sort((a, b) => (a._y - b._y) || (a._x - b._x));

      // Deduplicate consecutive identical messages
      const deduped = [];
      for (const msg of msgs) {
        if (deduped.length === 0 || deduped[deduped.length - 1].content !== msg.content) {
          deduped.push(msg);
        }
      }

      return deduped;
    });

    logger.info(`Read ${messages.length} messages from conversation`);
    for (const m of messages.slice(-5)) {
      logger.info(`  [${m.role}] x=${m._x} cx=${m._cx} ${m.content.substring(0, 80)}`);
    }

    return messages;
  }

  async markAsRead() {
    try {
      // Click on the last message in the chat to trigger Instagram's "seen" event
      const lastMsg = this.page.locator('div[dir="auto"]').last();
      if (await lastMsg.isVisible({ timeout: 3000 }).catch(() => false)) {
        await lastMsg.click();
        await this._randomDelay(300, 600);
      }

      // Click the message input to ensure focus is in the chat
      const input = this.page.locator(
        'textarea[placeholder*="Message"], div[role="textbox"][aria-label*="Message"], div[contenteditable="true"][role="textbox"]'
      );
      if (await input.isVisible({ timeout: 3000 }).catch(() => false)) {
        await input.click();
        await this._randomDelay(500, 1000);
      }

      // Scroll to the bottom of the conversation to ensure all messages are "seen"
      await this.page.evaluate(() => {
        const chatContainers = document.querySelectorAll('[role="grid"], [role="list"], [style*="overflow"]');
        for (const container of chatContainers) {
          if (container.scrollHeight > container.clientHeight) {
            container.scrollTop = container.scrollHeight;
          }
        }
      });
      await this._randomDelay(800, 1500);

      logger.info('Marked conversation as read');
    } catch (error) {
      logger.warn(`Could not mark as read: ${error.message}`);
    }
  }

  async close() {
    if (this.context) {
      await this.context.close();
      logger.info('Browser closed');
    }
  }
}

module.exports = InstagramBrowser;
