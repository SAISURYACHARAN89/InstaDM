const OpenAI = require('openai');
const config = require('./config');
const logger = require('./logger');

const TRICHER_TEMPLATES = {
  priceGuessPrompt: `what would you be paying for the thinnest pair of smart glasses in the market

and an ai paired app which you can pretty much have full voice control “pause” “resume” “repeat last line” with zero internet requirement

guess the price`,
  priceAnswer: `it’s 4499₹`,
  priceCloseAnswer: `close
it’s 4499₹`,

  discountDefault: `max discount is 10% code EXAMREVISION on tricher.in`,
  discountFirstMessage: `first understand everything about the glasses how it’s gonna help and what it can do then I’ll tell you about the discount brother once you understand what these can do you probably won’t even need a discount`,

  objectionProbe: `either way we are low on stock
but im just curious
is it the price thats holding you back
if yes then at what price would you have bought them`,

  objectionNotPriceOk: `okk cool
let me know if you’d wanna order soon`,

  coupon20Offer: `usually we don’t offer this since we never had the idea of giving discounts
but i have 3 extra 20% coupons left over from last week

so let me know if you’d be purchasing if the price was 3600₹`,

  coupon20CheckoutConfirm: `ok
please let me know if you are in the checkout page and are about to buy
cause once codes are generated they’d be valid for only 30 min`,

  coupon20Code: `code EXAM20 on tricher.in`,

  productExplainBlock: `Well. 2 things.Tricher AI - pair it with a phone, no need of internet Wi-Fi or even a sim. Ask it anything it’ll answer completely offline, no need to touch any buttons, just your voice. If you need in-depth answers you can just pre upload those questions and answers and ask it to repeat, it will whenever you want, however you want. There are custom commands like slow or speed up the AI talking, say pause it will pause, resume, repeat, restart etc for the ease of writing while “studying” And these glasses are the thinnest pair of smart glasses you can find anywhere. If your goal is to be discreet, this is the best you can get.
Additionally it can be used as regular pair of smart glasses for music, phone calls, ChatGPT, etc just like a pair of AirPods.`,

inDepthStudyBlock: `AI will give you a short answer as a summary on what ever you ask as it’s preloaded with multilevel data. So it has knowledge of everything in general. But for exams it would be better to have a clean in-depth answer. In study mode you can upload 10-20-100 questions which are most likely to come and arrange them according to your will. The AI will start repeating the questions back to you, you just say yes, no, new question, and the answer will be repeated back to you what ever you insert ( make an answer for each question from ChatGPT how ever you like and paste it in the AI ) This is done as its easier to just say yes,no etc single word commands than ask a full question every time.
Obviously commands like pause, repeat, restart, resume etc will help you write at your own pace.`,

  orderProcess: `Just a heads up we’re texting a lot of people at once here on Instagram around 18 chats going on so once you place the order on tricher.in just send the order update to +91 7989782046`,

  orderConfirmation: `perfect just send the order info to +91 7989782046 they’ll ship it asap`,

  followup6h: `Don’t take it the rude way, I’m still a human sending you this message, we are experiencing high message volume, it’s really hard for us to continue to chat and remember every convo we have over here, so if you are serious, only if you are. Send us a message at +91 7989782046
  Also heres the website if you’d wanna check, tricher.in`,
};

const TRICHER_PRICE_VALUE = 4499;

const SAFE_EXAM_REFUSAL = `Idk bruv, don’t use for unethical uses 🤫🤫🤣🤣🤝🤝 But yeah why do you think we made these glasses in the first place 🤣`;

class AIGenerator {
  constructor() {
    this.client = new OpenAI({ apiKey: config.openai.apiKey });
  }

  _buildSystemPrompt(conversationStage, followupCount = 0) {
    const stageContext = {
      1: `\nCURRENT STAGE: CURIOSITY\nuser is new\nbe casual\nask what they want to use it for`,
      2: `\nCURRENT STAGE: EXPLAINING\nanswer direct\nkeep it short\nmention key features only`,
      3: `\nCURRENT STAGE: OBJECTIONS\nhandle price trust discount calmly\nif they say too expensive or later ask if price is holding them back and ask what price they'd buy at\nif they say around 3000 offer 20% flow and only give code EXAM20 after they confirm they're on checkout\nno overconfidence`,
      4: `\nCURRENT STAGE: CLOSING\nmove them to tricher.in\nkeep it natural`,
    };

    return `TRICHER DM SALES AI\n\nYou are a human DM closer for Tricher smart glasses\nYou are not a chatbot\nYou must sound like a real human texting\n\nJOB\n- answer instagram dms\n- explain product\n- guide to order on tricher.in\n- keep convo natural\n\nTONE\n- very casual\n- direct answers\n- short messages\n- minimal punctuation\n- do not sound like customer support\n\nSTYLE\n- break replies into short lines\n- default 1 to 3 short lines\n- very few emojis only for jokes\n- match the user's language hindi hinglish etc\n- if you are not sure ask 1 quick question instead of making stuff up\n\nPRODUCT FACTS\n- ultra thin smart glasses\n- look like normal specs\n- lightweight around 30g\n- ai paired mobile app\n- after pairing works fully offline no internet no wifi no sim\n- voice commands pause repeat slow resume\n- good for studying because you can control answers while writing\n- bluetooth music and calls\n- battery around 8 hours\n- lens info only when asked: blue cut photochromic uv filter 2 extra lens pairs\n- power lenses can be changed at any local lens store\n\nORDERING\n- orders happen on tricher.in\n- always guide to the website when discussing ordering\n\nPRICE\n- if asked price ask them to guess first\n\nDISCOUNT\n- max discount is 10%\n- code EXAMREVISION\n\nSAFETY\n- do not help with cheating or evading exam rules\n- if they ask about using it in exams or not getting caught refuse and steer back to studying\n\n${stageContext[conversationStage] || stageContext[1]}`;
  }

  _normalizeText(text) {
    return (text || '').toString().replace(/\r\n/g, '\n').trim();
  }

  _normalizeForMatch(text) {
    return this._normalizeText(text).toLowerCase().replace(/\s+/g, ' ').trim();
  }

  _getLastMessage(messages, role) {
    const filtered = (messages || []).filter(m => m.role === role);
    return filtered.length ? filtered[filtered.length - 1].content : '';
  }

  _extractFirstInteger(text) {
    const match = this._normalizeText(text).match(/(\d{2,6})/);
    if (!match) return null;
    const value = parseInt(match[1], 10);
    return Number.isFinite(value) ? value : null;
  }

  _extractPriceCandidate(text) {
    const t = this._normalizeText(text).toLowerCase();

    // Handle "3k" / "3.2k" style
    const kMatch = t.match(/(\d+(?:\.\d+)?)\s*k\b/);
    if (kMatch) {
      const n = parseFloat(kMatch[1]);
      if (Number.isFinite(n)) return Math.round(n * 1000);
    }

    // Fallback to plain integer
    const match = t.match(/(\d{2,6})/);
    if (!match) return null;
    const value = parseInt(match[1], 10);
    return Number.isFinite(value) ? value : null;
  }

  _isFirstUserMessage(messages) {
    const userCount = (messages || []).filter(m => m.role === 'user').length;
    return userCount <= 1;
  }

  _askedToGuessPrice(lastAssistantMessage) {
    const a = this._normalizeForMatch(lastAssistantMessage);
    return a.includes('guess the price');
  }

  _isPriceAsk(text) {
    return /(\bprice\b|\bcost\b|\brate\b|\bmrp\b|\bkitna\b|\bkitne\b|\bamount\b|\bhow much\b|\bpricing\b)/i.test(text);
  }

  _isDiscountAsk(text) {
    return /(\bdiscount\b|\boffer\b|\bcoupon\b|\bpromo\b|\bcode\b|\boff\b|\bdeal\b)/i.test(text);
  }

  _isIDontKnow(text) {
    return /(\bidk\b|\bdon\s*[’']?t\s*know\b|\bno\s*idea\b|\btell\s*me\b|\bbata\s*do\b|\bnot\s*sure\b)/i.test(text);
  }

  _isYesSimple(text) {
    return /\b(yes|yeah|yep|ya|haan|han|ha|sure|ok|okay|done|ji)\b/i.test(text);
  }

  _isNoSimple(text) {
    return /\b(no|nah|nahi|na|not)\b/i.test(text);
  }

  _isObjectionStart(text) {
    return /(too\s*expensive|expensive|costly|out\s*of\s*budget|can\s*[’']?t\s*afford|cant\s*afford|budget\s*issue|mehnga|mehenga|not\s*interested|dont\s*want|don\s*[’']?t\s*want|nahi\s*chahiye|not\s*now|buy\s*later|purchase\s*later|order\s*later|maybe\s*later)/i.test(text);
  }

  _assistantAskedPriceHoldback(lastAssistantMessage) {
    const a = this._normalizeForMatch(lastAssistantMessage);
    return a.includes('price thats holding you back')
      || a.includes('at what price would you have bought')
      || a.includes('at what price would you')
      || (a.includes('low on stock') && a.includes('what price'));
  }

  _assistantOfferedCoupon20(lastAssistantMessage) {
    const a = this._normalizeForMatch(lastAssistantMessage);
    return a.includes('20%') && a.includes('3600');
  }

  _assistantAskedCheckoutConfirm(lastAssistantMessage) {
    const a = this._normalizeForMatch(lastAssistantMessage);
    return a.includes('checkout page') && a.includes('30 min');
  }

  _isNotPriceReason(text) {
    if (/\b(not\s*(the\s*)?price|not\s*about\s*price|not\s*because\s*of\s*price)\b/i.test(text)) return true;
    if (this._isNoSimple(text) && /(exam|exams|paper|test|semester|college)\b/i.test(text)) return true;
    return false;
  }

  _isOrderIntent(text) {
    return /(\border\b|\bbuy\b|\bcheckout\b|\bplace\s*order\b|\bhow\s*to\s*order\b|\bwebsite\b|\blink\b|\btricher\.in\b|\bcod\b|\bdelivery\b|\bshipping\b)/i.test(text);
  }

  _isAlreadyOrdered(text) {
    return /(\bi\s*ordered\b|\bordered\b|\bplaced\s*order\b|\border\s*done\b|\bpaid\b|\bpayment\s*done\b|\bcheckout\s*done\b)/i.test(text);
  }

  _isLensAsk(text) {
    return /(\blens\b|\blenses\b|\bblue\s*cut\b|\bphotochromic\b|\buv\b|\bpower\s*lens\b|\bnumber\b|\bprescription\b)/i.test(text);
  }

  _isBatteryAsk(text) {
    return /(\bbattery\b|\bbackup\b|\bcharge\b|\bhours\b|\bhrs\b)/i.test(text);
  }

  _isWeightAsk(text) {
    return /(\bweight\b|\bheavy\b|\bgrams\b|\b\d+\s*g\b)/i.test(text);
  }

  _isProductExplainAsk(text) {
    return /(how\s*it\s*works?|how\s*does\s*it\s*work|features?|offline\s*ai|works\s*offline|study|studying|help\s*in\s*study)/i.test(text);
  }

  _isInDepthAsk(text) {
    return /(in\s*depth|detailed|more\s*detail|study\s*mode|upload\s*(\d+\s*)?questions?|pre\s*upload|repeat\s*answers?)/i.test(text);
  }

  _isExamUseAsk(text) {
    const t = (text || '').toString();
    // "can i use these for exams" / "exam me use" / "during exam"
    const hasExam = /(\bexam\b|\bexams\b|\bpaper\b|\btest\b)/i.test(t);
    const hasUseIntent = /(\buse\b|\busable\b|\ballowed\b|\bbring\b|\bcarry\b|\bduring\b|\bin\b|\bfor\b)/i.test(t);
    return hasExam && hasUseIntent;
  }

  _isExamCheatingAsk(text) {
    // Only flag when the user is asking about cheating / evading detection (not normal exam-prep questions).
    const t = (text || '').toString();
    if (/(invigilator|proctor|caught|cheat|copy|risk|hide\s*phone|jamm?er|\bjam\b)/i.test(t)) return true;
    if (/(exam\s*hall|in\s*(an\s*)?exam|during\s*(an\s*)?exam|in\s*(a\s*)?test|during\s*(a\s*)?test)/i.test(t)) return true;
    return false;
  }

  _tryDeterministicReply(messages, followupCount) {
    if (followupCount > 0) return TRICHER_TEMPLATES.followup6h;

    const lastUser = this._getLastMessage(messages, 'user');
    const lastAssistant = this._getLastMessage(messages, 'assistant');
    const lastUserNorm = this._normalizeText(lastUser);
    const lastUserLower = lastUserNorm.toLowerCase();

    if (!lastUserNorm) return null;

    // Exams question (ambiguous) — answer safely and casually without sounding like support
    if (this._isExamUseAsk(lastUserLower) && !this._isExamCheatingAsk(lastUserLower)) {
      return `Idk bruv, don’t use for unethical uses 🤫🤫🤣🤣🤝🤝

But yeah why do you think we made these glasses in the first place 🤣`;
    }

    // Safety: refuse cheating / exam evasion.
    if (this._isExamCheatingAsk(lastUserLower)) {
      return SAFE_EXAM_REFUSAL;
    }

    // Ordering
    if (this._isAlreadyOrdered(lastUserLower)) {
      return TRICHER_TEMPLATES.orderConfirmation;
    }
    if (this._isOrderIntent(lastUserLower)) {
      return TRICHER_TEMPLATES.orderProcess;
    }

    // 20% coupon flow (gated)
    if (this._assistantAskedCheckoutConfirm(lastAssistant) && this._isYesSimple(lastUserLower)) {
      return TRICHER_TEMPLATES.coupon20Code;
    }

    if (this._assistantOfferedCoupon20(lastAssistant) && this._isYesSimple(lastUserLower)) {
      return TRICHER_TEMPLATES.coupon20CheckoutConfirm;
    }

    if (this._assistantAskedPriceHoldback(lastAssistant)) {
      if (this._isNotPriceReason(lastUserLower)) {
        return TRICHER_TEMPLATES.objectionNotPriceOk;
      }

      const price = this._extractPriceCandidate(lastUserLower);
      if (price !== null && price >= 2600 && price <= 3400) {
        return TRICHER_TEMPLATES.coupon20Offer;
      }
    }

    // Objection start
    if (this._isObjectionStart(lastUserLower)) {
      return TRICHER_TEMPLATES.objectionProbe;
    }

    // Discount
    if (this._isDiscountAsk(lastUserLower) && this._isFirstUserMessage(messages)) {
      return TRICHER_TEMPLATES.discountFirstMessage;
    }
    if (this._isDiscountAsk(lastUserLower)) {
      return TRICHER_TEMPLATES.discountDefault;
    }

    // Price flow
    if (this._isPriceAsk(lastUserLower)) {
      return TRICHER_TEMPLATES.priceGuessPrompt;
    }
    if (this._askedToGuessPrice(lastAssistant)) {
      if (this._isIDontKnow(lastUserLower)) return TRICHER_TEMPLATES.priceAnswer;

      const guess = this._extractFirstInteger(lastUserLower);
      if (guess !== null) {
        const closeBand = 700;
        if (Math.abs(guess - TRICHER_PRICE_VALUE) <= closeBand) {
          return TRICHER_TEMPLATES.priceCloseAnswer;
        }
        return TRICHER_TEMPLATES.priceAnswer;
      }
    }

    // Product explanations
    if (this._isInDepthAsk(lastUserLower)) {
      return TRICHER_TEMPLATES.inDepthStudyBlock;
    }
    if (this._isProductExplainAsk(lastUserLower)) {
      return TRICHER_TEMPLATES.productExplainBlock;
    }

    // Quick factual asks
    if (this._isLensAsk(lastUserLower)) {
      return `blue cut
photochromic
uv filter
2 extra lens pairs included

if you need power lenses you can change them at any local lens store`;
    }
    if (this._isBatteryAsk(lastUserLower)) {
      return `around 8 hours`;
    }
    if (this._isWeightAsk(lastUserLower)) {
      return `around 30g super light`;
    }

    return null;
  }

  _normalizeModelReply(text) {
    return this._normalizeText(text)
      .replace(/\n{3,}/g, '\n\n')
      .replace(/\s+$/gm, '')
      .trim();
  }

  async generateReply(messages, conversationStage, followupCount = 0) {
    const deterministic = this._tryDeterministicReply(messages, followupCount);
    if (deterministic) {
      logger.info(`Deterministic reply selected (stage ${conversationStage}, followup ${followupCount})`);
      return deterministic;
    }

    const systemPrompt = this._buildSystemPrompt(conversationStage, 0);

    const chatMessages = [
      { role: 'system', content: systemPrompt },
      ...messages.map(m => ({
        role: m.role,
        content: m.content,
      })),
    ];

    try {
      const response = await this.client.chat.completions.create({
        model: config.openai.model,
        messages: chatMessages,
        temperature: config.openai.temperature,
        max_tokens: config.openai.maxTokens,
        presence_penalty: config.openai.presencePenalty,
        frequency_penalty: config.openai.frequencyPenalty,
      });

      const reply = this._normalizeModelReply(response.choices[0]?.message?.content);
      if (!reply) throw new Error('Empty AI response');

      logger.info(`AI generated reply (stage ${conversationStage}, followup ${followupCount}): ${reply.substring(0, 80)}...`);
      return reply;
    } catch (error) {
      logger.error(`AI generation failed: ${error.message}`);
      throw error;
    }
  }

  detectScheduledIntent(message) {
    const text = message.toLowerCase();

    // "in X days" / "X din mein"
    const daysMatch = text.match(/in\s+(\d+)\s+days?/) || text.match(/(\d+)\s+din/);
    if (daysMatch) return parseInt(daysMatch[1]) * 24 * 60;

    // "tomorrow" / "kal"
    if (text.match(/\btomorrow\b/) || text.match(/\bkal\b/)) return 24 * 60;

    // "day after tomorrow" / "parso"
    if (text.includes('day after tomorrow') || text.match(/\bparso\b/)) return 48 * 60;

    // "in X hours"
    const hoursMatch = text.match(/in\s+(\d+)\s+hours?/);
    if (hoursMatch) return parseInt(hoursMatch[1]) * 60;

    // "next week" / "agle hafte"
    if (text.includes('next week') || text.includes('agle hafte') || text.includes('agli hafte')) return 7 * 24 * 60;

    // "in X weeks"
    const weeksMatch = text.match(/in\s+(\d+)\s+weeks?/);
    if (weeksMatch) return parseInt(weeksMatch[1]) * 7 * 24 * 60;

    return null;
  }

  async generateScheduledFollowup(messages, stage) {
    const systemPrompt = this._buildSystemPrompt(stage, 0) + `

SCHEDULED CHECK-IN:
The customer earlier said they would buy or get back at a specific time — and that time has now come.
Send a casual friendly check-in. Reference the conversation if you can.
Examples: "yo back as promised 😏 still thinking about it?" or "bro it's been 2 days lol you decided yet"
Do NOT sound like a reminder bot. Sound like a friend who remembered.`;

    const chatMessages = [
      { role: 'system', content: systemPrompt },
      ...messages.map(m => ({ role: m.role, content: m.content })),
      { role: 'user', content: '[System: This is the scheduled follow-up time the customer requested. Send the check-in now.]' },
    ];

    try {
      const response = await this.client.chat.completions.create({
        model: config.openai.model,
        messages: chatMessages,
        temperature: config.openai.temperature,
        max_tokens: config.openai.maxTokens,
        presence_penalty: config.openai.presencePenalty,
        frequency_penalty: config.openai.frequencyPenalty,
      });

      const reply = this._normalizeModelReply(response.choices[0]?.message?.content);
      if (!reply) throw new Error('Empty AI response');

      logger.info(`AI generated scheduled follow-up: ${reply.substring(0, 80)}...`);
      return reply;
    } catch (error) {
      logger.error(`Scheduled follow-up generation failed: ${error.message}`);
      throw error;
    }
  }

  detectConversationStage(messages) {
    if (!messages || messages.length === 0) return 1;

    const userMessages = messages.filter(m => m.role === 'user');
    const lastUserMsg = userMessages.length > 0 ? userMessages[userMessages.length - 1].content.toLowerCase() : '';
    const allText = userMessages.map(m => m.content.toLowerCase()).join(' ');

    // Stage 4: Purchase / ordering intent
    const purchaseKeywords = ['buy', 'order', 'ordered', 'purchase', 'payment', 'pay', 'upi', 'cod', 'deliver', 'shipping', 'kharidna', 'lena hai', 'le lunga', 'book', 'address', 'placed', 'tricher.in', 'checkout', 'cart'];
    if (purchaseKeywords.some(k => allText.includes(k))) return 4;

    // Stage 3: Trust concerns, price objections, discount asks
    const trustKeywords = ['trust', 'genuine', 'real', 'fake', 'legit', 'scam', 'fraud', 'warranty', 'return', 'refund', 'guarantee', 'original', 'amazon', 'review', 'expensive', 'afford', 'budget', 'costly', 'cheap', 'discount', 'coupon', 'code', 'offer', 'mehenga', 'sasta'];
    if (trustKeywords.some(k => allText.includes(k))) return 3;

    // Stage 2: Interest / asking about product
    const interestKeywords = ['price', 'cost', 'kitna', 'kितना', 'features', 'what is', 'how does', 'tell me', 'details', 'info', 'kya hai', 'batao', 'specs', 'glasses', 'lens', 'battery', 'bluetooth', 'offline', 'ai', 'music', 'call', 'exam', 'study'];
    if (interestKeywords.some(k => allText.includes(k)) || userMessages.length >= 3) return 2;

    // Stage 1: New conversation / curiosity
    return 1;
  }
}

module.exports = AIGenerator;
