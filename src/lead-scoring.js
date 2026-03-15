const config = require('./config');

const normalize = (value) => (value || '').toString().toLowerCase();

const countQuestionMarks = (text) => {
  const matches = (text || '').toString().match(/\?/g);
  return matches ? matches.length : 0;
};

const buildInstagramChatUrl = (userId, username) => {
  const id = (userId || '').toString();
  if (id && !id.startsWith('u:')) {
    return `https://www.instagram.com/direct/t/${encodeURIComponent(id)}/`;
  }

  const uname = (username || '').toString().trim().replace(/^@/, '');
  if (uname) {
    return `https://www.instagram.com/direct/new/?username=${encodeURIComponent(uname)}`;
  }

  return 'https://www.instagram.com/direct/inbox/';
};

const getSignals = ({ userText, lastUserText }) => {
  const text = `${userText} ${lastUserText}`.trim();

  const re = {
    alreadyOrdered: /\b(i\s*)?(already\s*)?(ordered|placed\s*order|order\s*done|payment\s*(done|completed)|paid|checkout\s*done)\b/i,
    explicitBuy: /\b(i\s*)?(want|wanna|would\s*like|need)\s*(to\s*)?(buy|order|purchase)\b/i,
    orderIntent: /\b(order|buy|checkout|place\s*order|purchase|book)\b/i,
    wantsLink: /\b(link|website|site|send\s*link|tricher\.in|cart|checkout\s*page)\b/i,
    priceAsk: /\b(price|cost|rate|mrp|how\s*much|kitna|kitne|amount|pricing)\b/i,
    discountAsk: /\b(discount|offer|coupon|promo|code|off\b|deal)\b/i,
    paymentDelivery: /\b(upi|gpay|phonepe|paytm|cod|cash\s*on\s*delivery|delivery|shipping|address)\b/i,
    futurePurchase: /\b(tomorrow|kal|day\s*after\s*tomorrow|parso|next\s*week|agle\s*hafte|agli\s*hafte|after\s*salary|salary|month\s*end|payday|get\s*paid|in\s*\d+\s*days?|in\s*\d+\s*weeks?)\b/i,
  };

  return {
    alreadyOrdered: re.alreadyOrdered.test(text),
    explicitBuy: re.explicitBuy.test(text),
    orderIntent: re.orderIntent.test(text),
    wantsLink: re.wantsLink.test(text),
    priceAsk: re.priceAsk.test(text),
    discountAsk: re.discountAsk.test(text),
    paymentDelivery: re.paymentDelivery.test(text),
    futurePurchase: re.futurePurchase.test(text),
  };
};

const scoreLead = (user, messages) => {
  const stage = Number(user?.conversation_stage) || 1;
  const username = (user?.username || '').toString();
  const userId = (user?.user_id || '').toString();

  const userMsgs = (messages || []).filter(m => m.role === 'user');
  const assistantMsgs = (messages || []).filter(m => m.role === 'assistant');

  const lastUserMsg = userMsgs.length ? userMsgs[userMsgs.length - 1] : null;
  const lastUserText = normalize(lastUserMsg?.content);
  const userText = normalize(userMsgs.map(m => m.content).join(' '));

  const signals = [];
  let buyScore = 0;
  let interestScore = 0;

  // Stage signal (already computed elsewhere from the chat)
  if (stage === 4) {
    buyScore += 8;
    signals.push('stage 4');
  } else if (stage === 3) {
    interestScore += 4;
    buyScore += 1;
    signals.push('stage 3');
  } else if (stage === 2) {
    interestScore += 3;
    signals.push('stage 2');
  }

  // Engagement signals
  const userMessageCount = userMsgs.length;
  const assistantMessageCount = assistantMsgs.length;

  if (userMessageCount >= 3) {
    interestScore += 2;
    signals.push('talked more');
  }
  if (userMessageCount >= 6) {
    interestScore += 2;
  }

  const questionMarks = userMsgs.reduce((acc, m) => acc + countQuestionMarks(m.content), 0);
  if (questionMarks >= 2) {
    interestScore += 2;
    signals.push('questions');
  }
  if (questionMarks >= 5) {
    interestScore += 1;
  }

  // Keyword / intent signals
  const s = getSignals({ userText, lastUserText });

  if (s.priceAsk) {
    buyScore += 2;
    interestScore += 1;
    signals.push('asked price');
  }
  if (s.discountAsk) {
    buyScore += 1;
    interestScore += 1;
    signals.push('asked discount');
  }
  if (s.wantsLink) {
    buyScore += 3;
    signals.push('asked link');
  }
  if (s.paymentDelivery) {
    buyScore += 4;
    signals.push('payment/delivery');
  }
  if (s.futurePurchase) {
    buyScore += 2;
    interestScore += 1;
    signals.push('buying later');
  }
  if (s.explicitBuy) {
    buyScore += 7;
    signals.push('wants to buy');
  } else if (s.orderIntent) {
    buyScore += 4;
    signals.push('order intent');
  }
  if (s.alreadyOrdered) {
    buyScore += 12;
    signals.push('ordered/paid');
  }

  const totalScore = buyScore + interestScore;

  const mostLikelyThreshold = 10;
  const interestedThreshold = 4;

  const isMostLikelyToBuy = s.alreadyOrdered || stage === 4 || buyScore >= mostLikelyThreshold;

  const isInterested = !isMostLikelyToBuy && (
    stage >= 2
    || interestScore >= interestedThreshold
    || userMessageCount >= 4
    || s.futurePurchase
    || s.priceAsk
  );

  const category = isMostLikelyToBuy
    ? 'most_likely_to_buy'
    : isInterested
      ? 'interested'
      : 'ignore';

  const uniqueSignals = Array.from(new Set(signals));

  return {
    userId,
    username,
    stage,
    lastUserMessage: (lastUserMsg?.content || '').toString(),
    lastUserMessageAt: lastUserMsg?.timestamp || user?.last_message_at || null,
    lastMessageAt: user?.last_message_at || null,
    lastBotReplyAt: user?.last_bot_reply_at || null,
    followupCount: Number(user?.followup_count) || 0,

    userMessageCount,
    assistantMessageCount,
    questionMarks,

    buyScore,
    interestScore,
    totalScore,
    signals: uniqueSignals,
    category,
    chatUrl: buildInstagramChatUrl(userId, username),

    // Expose knobs for callers
    _dashboardConfig: {
      host: config.dashboard?.host,
      port: config.dashboard?.port,
    },
  };
};

module.exports = {
  scoreLead,
  buildInstagramChatUrl,
};
