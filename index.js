require("dotenv").config();

const TelegramBot = require("node-telegram-bot-api");
const { GoogleGenerativeAI } = require("@google/generative-ai");
const connectDB = require("./db");
const Query = require("./models/Query");
const RhymeCache = require("./models/RhymeCache");

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const bot = new TelegramBot(BOT_TOKEN, { polling: true });

const genAI = new GoogleGenerativeAI(process.env.GOOGLE_API_KEY);
const model = genAI.getGenerativeModel({ model: "gemini-2.5-flash" });

const USER_COOLDOWN_MS = 3000;
const userLastRequest = new Map();

const MAX_WORD_LENGTH = 100;
const RUSSIAN_LETTERS = /^[а-яё\s-?!,.]+$/i;

const commands = ["/start", "/help"];

connectDB();

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function getRussianRhymes(phrase) {
  const MAX_RETRIES = 5;
  const INITIAL_DELAY_MS = 3000;

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    try {
      const prompt = `
Твоя задача — найти 10-15 **естественных, логичных и грамматически верных** стихотворных строк, которые рифмуются с фразой: "${phrase}".
Строки должны иметь хороший смысл и легко читаться.
**ВНИМАНИЕ: В ответах строго запрещено повторять слово или фразу "${phrase}".**
Каждая строка должна быть отделена знаком новой строки.
Не используй никаких пояснений, только строки рифм.
      `;

      const result = await model.generateContent(prompt);
      const text = result.response.text();

      return text
        .split(/\n/)
        .map((s) => s.trim())
        .filter(Boolean);
    } catch (err) {
      if (err.status === 503 && attempt < MAX_RETRIES - 1) {
        const delay = Math.pow(2, attempt) * INITIAL_DELAY_MS;
        console.warn(
          `[Gemini API] 503 Error. Retrying in ${delay / 1000}s... (Attempt ${
            attempt + 1
          }/${MAX_RETRIES})`
        );
        await wait(delay);
        continue;
      }

      console.error(
        `Gemini API error (Attempt ${attempt + 1}/${MAX_RETRIES}):`,
        err
      );
      break;
    }
  }

  console.error(
    `[Gemini API] Failed to get rhymes for "${phrase}" after ${MAX_RETRIES} attempts.`
  );
  return [];
}

bot.on("message", async (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  const text = msg.text?.trim().toLowerCase();

  if (!text) return;

  if (commands.includes(text)) {
    return bot.sendMessage(
      chatId,
      "Привет! Отправь слово или фразу — я подберу рифмы для русского языка."
    );
  }

  const word = text;

  const now = Date.now();
  if (
    userLastRequest.has(userId) &&
    now - userLastRequest.get(userId) < USER_COOLDOWN_MS
  ) {
    return bot.sendMessage(
      chatId,
      `⏳ Слишком быстро! Пожалуйста, подождите ${
        USER_COOLDOWN_MS / 1000
      } секунды перед следующим запросом.`
    );
  }
  userLastRequest.set(userId, now);

  if (word.length > MAX_WORD_LENGTH) {
    return bot.sendMessage(
      chatId,
      `❌ Текст слишком длинный! Пожалуйста, используйте не более ${MAX_WORD_LENGTH} символов.`
    );
  }

  if (!RUSSIAN_LETTERS.test(word)) {
    return bot.sendMessage(
      chatId,
      "❌ Введите текст на кириллице без специальных символов или эмодзи."
    );
  }

  try {
    const cachedEntry = await RhymeCache.findOne({ word: word });

    if (cachedEntry) {
      console.log(`[Cache] HIT for: "${word}"`);
      const rhymeList = cachedEntry.rhymes.slice(0, 10).join("\n");

      return bot.sendMessage(
        chatId,
        `✨ *Рифмы к фразе "${word}" (Кэш)*:\n\n${rhymeList}`,
        { parse_mode: "Markdown" }
      );
    }
  } catch (err) {
    console.error("Cache lookup error:", err);
  }

  try {
    await Query.create({ userId: chatId, word });
  } catch (err) {
    console.error("Mongo save error:", err);
  }

  bot.sendMessage(chatId, "🔍 Ищу рифмы...");

  try {
    const rhymes = await getRussianRhymes(word);

    if (rhymes.length === 0) {
      return bot.sendMessage(chatId, `❌ Не нашёл рифм для фразы *${word}*`, {
        parse_mode: "Markdown",
      });
    }

    try {
      await RhymeCache.create({ word: word, rhymes: rhymes });
      console.log(`[Cache] SAVED for: "${word}"`);
    } catch (cacheErr) {
      if (cacheErr.code !== 11000) {
        console.error("Cache save error:", cacheErr);
      }
    }

    const rhymeList = rhymes.slice(0, 10).join("\n");

    bot.sendMessage(chatId, `✨ *Рифмы к фразе "${word}"*:\n\n${rhymeList}`, {
      parse_mode: "Markdown",
    });
  } catch (err) {
    console.error("Bot error:", err);
    bot.sendMessage(chatId, "⚠ Произошла ошибка при поиске рифм.");
  }
});
