/**
 * Login helper — run this once to authenticate your Instagram session.
 * The session is saved in the browser profile so the main bot can reuse it.
 *
 * Usage: npm run login
 */
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const readline = require('readline');
require('dotenv').config();

const config = require('./config');
const logger = require('./logger');

async function askQuestion(query) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(resolve => rl.question(query, ans => { rl.close(); resolve(ans); }));
}

async function dismissPopups(page) {
  const popupSelectors = [
    // Cookie consent buttons
    'button:has-text("Allow all cookies")',
    'button:has-text("Allow essential and optional cookies")',
    'button:has-text("Accept All")',
    'button:has-text("Accept")',
    'button:has-text("Only allow essential cookies")',
    // Instagram-specific popups
    'button:has-text("Not Now")',
    'button:has-text("Not now")',
    'button:has-text("Decline")',
    'button:has-text("Cancel")',
    // "Turn on Notifications" dialog
    'button:has-text("Maybe Later")',
    // "Save Login Info" dialog
    'button:has-text("Save Info")',
  ];

  for (const sel of popupSelectors) {
    try {
      const btn = page.locator(sel).first();
      if (await btn.isVisible({ timeout: 1500 }).catch(() => false)) {
        await btn.click();
        logger.info(`Dismissed popup: ${sel}`);
        await page.waitForTimeout(1000);
      }
    } catch {
      // Ignore — popup not present
    }
  }
}

async function login() {
  const userDataDir = path.resolve(config.browser.userDataDir);
  fs.mkdirSync(userDataDir, { recursive: true });

  logger.info('Launching browser for login...');

  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    viewport: { width: 1280, height: 900 },
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    args: ['--disable-blink-features=AutomationControlled'],
  });

  const page = context.pages()[0] || await context.newPage();

  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
  });

  // Navigate to Instagram login
  await page.goto('https://www.instagram.com/accounts/login/', {
    waitUntil: 'domcontentloaded',
    timeout: 30000,
  });

  // Wait for page to settle
  await page.waitForTimeout(3000);

  // Dismiss cookie consent / "Allow cookies" dialogs (common in EU and other regions)
  await dismissPopups(page);

  // Check if already logged in (redirected away from login page)
  if (!page.url().includes('/accounts/login')) {
    logger.info('Already logged in! Navigating to inbox...');
    await page.goto('https://www.instagram.com/direct/inbox/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(3000);
    await dismissPopups(page);
    console.log('\n✅ Session is valid. You can close this browser and run "npm start".\n');
    await askQuestion('Press Enter to close the browser...');
    await context.close();
    return;
  }

  const { username, password } = config.instagram;

  if (username && password) {
    logger.info('Filling in credentials from .env...');

    // Try multiple selectors for the username field (Instagram changes these)
    const usernameSelectors = [
      'input[name="username"]',
      'input[aria-label="Phone number, username, or email"]',
      'input[aria-label*="username" i]',
      'input[aria-label*="phone" i]',
      'input[type="text"]',
    ];

    let usernameField = null;
    for (const sel of usernameSelectors) {
      try {
        await page.waitForSelector(sel, { timeout: 5000, state: 'visible' });
        usernameField = sel;
        logger.info(`Found username field with selector: ${sel}`);
        break;
      } catch {
        // Try next selector
      }
    }

    if (usernameField) {
      // Type with human-like delays instead of instant fill
      await page.click(usernameField);
      await page.waitForTimeout(300);
      await page.fill(usernameField, '');
      await page.type(usernameField, username, { delay: 80 });
      await page.waitForTimeout(500);

      // Find password field
      const passwordSelectors = [
        'input[name="password"]',
        'input[aria-label="Password"]',
        'input[aria-label*="password" i]',
        'input[type="password"]',
      ];

      for (const sel of passwordSelectors) {
        try {
          await page.waitForSelector(sel, { timeout: 3000, state: 'visible' });
          await page.click(sel);
          await page.waitForTimeout(300);
          await page.fill(sel, '');
          await page.type(sel, password, { delay: 80 });
          logger.info(`Found password field with selector: ${sel}`);
          break;
        } catch {
          // Try next selector
        }
      }

      await page.waitForTimeout(800);

      // Click login button
      const loginSelectors = [
        'button[type="submit"]',
        'button:has-text("Log in")',
        'button:has-text("Log In")',
        'div[role="button"]:has-text("Log in")',
      ];

      for (const sel of loginSelectors) {
        try {
          const btn = page.locator(sel).first();
          if (await btn.isVisible({ timeout: 2000 }).catch(() => false)) {
            await btn.click();
            logger.info(`Clicked login button: ${sel}`);
            break;
          }
        } catch {
          // Try next selector
        }
      }

      await page.waitForTimeout(5000);
    } else {
      logger.warn('Could not find username field automatically.');
      console.log('\n⚠️  Could not locate the login form automatically.');
      console.log('   Please type your credentials manually in the browser.\n');
    }
  } else {
    console.log('\n⚠️  No credentials in .env file.');
    console.log('Please log in manually in the browser window.\n');
  }

  // Dismiss any post-login popups
  await dismissPopups(page);

  // Check if login succeeded automatically
  const currentUrl = page.url();
  const loggedIn = !currentUrl.includes('/accounts/login');

  if (loggedIn) {
    console.log('\n✅ Login appears successful!');
    // Navigate to inbox
    await page.goto('https://www.instagram.com/direct/inbox/', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(3000);
    await dismissPopups(page);
    console.log('   Session saved. You can now run "npm start".\n');
  } else {
    // Wait for user to complete login manually (2FA, challenges, etc.)
    console.log('\n🔐 Login not yet complete. Please finish in the browser window.');
    console.log('   - If you see a 2FA / verification code prompt, enter the code.');
    console.log('   - If you see a "Suspicious Login" challenge, verify it.');
    console.log('   - Once you see the Instagram home feed or inbox, come back here.\n');

    await askQuestion('Press Enter once you are fully logged in...');

    // Verify login by navigating to inbox
    await page.goto('https://www.instagram.com/direct/inbox/', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(3000);

    const url = page.url();
    if (url.includes('/accounts/login')) {
      console.log('\n❌ Login failed — still on login page. Try again.\n');
    } else {
      console.log('\n✅ Login successful! Session saved.');
      console.log('   You can now run "npm start" to start the bot.\n');
    }
  }

  // Final popup dismissal
  await dismissPopups(page);

  await askQuestion('Press Enter to close the browser...');
  await context.close();
}

login().catch(err => {
  logger.error(`Login failed: ${err.message}`);
  process.exit(1);
});
