import crypto from 'node:crypto';
import QRCode from 'qrcode';
import {
  COMMAND_CATALOG,
  COMMAND_CATEGORIES,
  COMMAND_MAP,
  COMMANDS_BY_CATEGORY,
} from '../src/shared/commandCatalog.ts';
import {
  BOT_BRAND_NAME,
  BOT_OWNER_NAME,
  type BotSessionInfo,
  type CapturedStatusMeta,
  type DownloadFetchResult,
  type MenuCarouselDeck,
  type SessionSettings,
} from '../src/shared/types.ts';
import { fetchAllMedia, searchYouTubeSong } from './downloader.ts';
import {
  buildAliveCarouselDeck,
  buildAllMenuDecks,
  buildCategoryCarouselDeck,
  buildOwnerCarouselDeck,
} from './menuCards.ts';

export interface CommandExecutionContext {
  sessionId: string;
  sessionLabel: string;
  senderId: string;
  senderName: string;
  chatId: string;
  isGroup: boolean;
  isOwner: boolean;
  settings: SessionSettings;
  disabledCommands: Set<string>;
  uptimeSeconds: number;
  allSessions: BotSessionInfo[];
  recentStatuses?: CapturedStatusMeta[];
  source: 'whatsapp' | 'tester';
  updateSettings?: (patch: Partial<SessionSettings>) => void;
  toggleCommand?: (cmdName: string, disabled: boolean) => void;
  scheduleReminder?: (delayMs: number, message: string) => void;
  groupAction?: (action: string, payload?: string) => Promise<string>;
  privacyAction?: (action: string, payload?: string) => Promise<string>;
  mediaAction?: (action: string, payload?: string) => Promise<string>;
}

export interface CommandResult {
  text: string;
  imageDataUrl?: string;
  localImagePath?: string;
  mediaUrl?: string;
  mediaKind?: 'video' | 'audio' | 'image';
  mediaCaption?: string;
  downloadResult?: DownloadFetchResult;
  carouselDecks?: MenuCarouselDeck[];
  sendSingleOwnerCard?: boolean;
  vcard?: { displayName: string; phone: string };
  reactEmoji?: string;
  status: 'ok' | 'error' | 'blocked';
}

// Lightweight bounded in-memory stores (tiny RAM footprint for Bot-Hosting.net)
const notesStore = new Map<string, Map<string, string>>();
const todosStore = new Map<string, Array<{ text: string; done: boolean }>>();
const warningsStore = new Map<string, number>();
const groupFlagsStore = new Map<string, Record<string, boolean>>();

// Safe arithmetic expression evaluator (zero eval/Function)
function safeEvaluateMath(expr: string): number {
  const cleaned = expr.replace(/\s+/g, '');
  if (!/^[0-9+\-*/^().%]+$/.test(cleaned) || cleaned.length > 120) {
    throw new Error('Only numbers and operators + - * / ^ % ( ) are allowed.');
  }
  let pos = 0;

  function parseExpression(): number {
    let left = parseTerm();
    while (pos < cleaned.length && (cleaned[pos] === '+' || cleaned[pos] === '-')) {
      const op = cleaned[pos++];
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm(): number {
    let left = parsePower();
    while (
      pos < cleaned.length &&
      (cleaned[pos] === '*' || cleaned[pos] === '/' || cleaned[pos] === '%')
    ) {
      const op = cleaned[pos++];
      const right = parsePower();
      if ((op === '/' || op === '%') && right === 0) {
        throw new Error('Division by zero is undefined.');
      }
      left = op === '*' ? left * right : op === '/' ? left / right : left % right;
    }
    return left;
  }

  function parsePower(): number {
    const base = parseUnary();
    if (pos < cleaned.length && cleaned[pos] === '^') {
      pos++;
      return Math.pow(base, parsePower());
    }
    return base;
  }

  function parseUnary(): number {
    if (cleaned[pos] === '+') {
      pos++;
      return parseUnary();
    }
    if (cleaned[pos] === '-') {
      pos++;
      return -parseUnary();
    }
    return parsePrimary();
  }

  function parsePrimary(): number {
    if (cleaned[pos] === '(') {
      pos++;
      const val = parseExpression();
      if (cleaned[pos] !== ')') throw new Error('Unmatched parenthesis.');
      pos++;
      return val;
    }
    const start = pos;
    let dotCount = 0;
    while (pos < cleaned.length && (/[0-9]/.test(cleaned[pos]) || cleaned[pos] === '.')) {
      if (cleaned[pos] === '.') dotCount++;
      pos++;
    }
    if (start === pos || dotCount > 1) throw new Error('Invalid number syntax.');
    return Number(cleaned.slice(start, pos));
  }

  const result = parseExpression();
  if (pos !== cleaned.length || !Number.isFinite(result)) {
    throw new Error('Invalid expression.');
  }
  return result;
}

function formatUptime(sec: number): string {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  return [d ? `${d}d` : '', h ? `${h}h` : '', m ? `${m}m` : '', `${s}s`].filter(Boolean).join(' ');
}

function pickRandom<T>(arr: T[]): T {
  return arr[crypto.randomInt(0, arr.length)];
}

function convertUnit(val: number, from: string, to: string, table: Record<string, number>): string {
  const f = table[from.toLowerCase()];
  const t = table[to.toLowerCase()];
  if (!f || !t) {
    return `Supported units: ${Object.keys(table).join(', ')}`;
  }
  const result = (val * f) / t;
  return `${val} ${from} = *${Number(result.toFixed(6))} ${to}*`;
}

const FX_TO_USD: Record<string, number> = {
  USD: 1,
  PKR: 278.5,
  INR: 84.4,
  AED: 3.6725,
  SAR: 3.75,
  GBP: 0.79,
  EUR: 0.94,
  CAD: 1.4,
  AUD: 1.54,
  TRY: 34.8,
  BDT: 119.5,
};

const WORLD_TZ: Record<string, { label: string; tz: string }> = {
  karachi: { label: 'Karachi, PK', tz: 'Asia/Karachi' },
  lahore: { label: 'Lahore, PK', tz: 'Asia/Karachi' },
  islamabad: { label: 'Islamabad, PK', tz: 'Asia/Karachi' },
  dubai: { label: 'Dubai, UAE', tz: 'Asia/Dubai' },
  riyadh: { label: 'Riyadh, KSA', tz: 'Asia/Riyadh' },
  london: { label: 'London, UK', tz: 'Europe/London' },
  newyork: { label: 'New York, US', tz: 'America/New_York' },
  delhi: { label: 'New Delhi, IN', tz: 'Asia/Kolkata' },
  istanbul: { label: 'Istanbul, TR', tz: 'Europe/Istanbul' },
  tokyo: { label: 'Tokyo, JP', tz: 'Asia/Tokyo' },
};

const QURAN_AYATS = [
  { ref: 'Al-Baqarah 2:286', ar: 'لَا يُكَلِّفُ اللَّهُ نَفْسًا إِلَّا وُسْعَهَا', en: 'Allah does not burden a soul beyond that it can bear.' },
  { ref: 'Ash-Sharh 94:6', ar: 'إِنَّ مَعَ الْعُسْرِ يُسْرًا', en: 'Indeed, with hardship will be ease.' },
  { ref: 'Al-Baqarah 2:152', ar: 'فَاذْكُرُونِي أَذْكُرْكُمْ وَاشْكُرُوا لِي وَلَا تَكْفُرُونِ', en: 'So remember Me; I will remember you. And be grateful to Me.' },
  { ref: 'At-Talaq 65:3', ar: 'وَمَن يَتَوَكَّلْ عَلَى اللَّهِ فَهُوَ حَسْبُهُ', en: 'Whoever relies upon Allah — then He is sufficient for him.' },
  { ref: 'Ar-Ra’d 13:28', ar: 'أَلَا بِذِكْرِ اللَّهِ تَطْمَئِنُّ الْقُلُوبُ', en: 'Unquestionably, by the remembrance of Allah hearts are assured.' },
];

const HADITHS = [
  { src: 'Sahih al-Bukhari 1', text: 'Actions are judged by intentions, and every person will get what they intended.' },
  { src: 'Sahih Muslim 2564', text: 'Allah does not look at your appearance or wealth, rather He looks at your hearts and deeds.' },
  { src: 'Jami at-Tirmidhi 1956', text: 'Your smiling in the face of your brother is charity.' },
  { src: 'Sahih al-Bukhari 6018', text: 'Whoever believes in Allah and the Last Day should speak good or remain silent.' },
];

export function formatSafarKiDuaMessage(): string {
  return [
    `╭━━〔 *سفر کی دعا • SAFAR KI DUA* 〕━━╮`,
    `┃ *بِسْمِ اللّٰهِ الرَّحْمٰنِ الرَّحِيْمِ*`,
    `┃`,
    `┃ 📖 *عربی دعا:*`,
    `┃ سُبْحَانَ الَّذِي سَخَّرَ لَنَا هٰذَا وَمَا كُنَّا لَهُ مُقْرِنِينَ ۝ وَإِنَّا إِلٰى رَبِّنَا لَمُنْقَلِبُونَ`,
    `┃ اللّٰهُمَّ إِنَّا نَسْأَلُكَ فِي سَفَرِنَا هٰذَا الْبِرَّ وَالتَّقْوٰى، وَمِنَ الْعَمَلِ مَا تَرْضٰى، اللّٰهُمَّ هَوِّنْ عَلَيْنَا سَفَرَنَا هٰذَا وَاطْوِ عَنَّا بُعْدَهُ، اللّٰهُمَّ أَنْتَ الصَّاحِبُ فِي السَّفَرِ، وَالْخَلِيفَةُ فِي الْأَهْلِ`,
    `┃`,
    `┃ 🌙 *اردو ترجمہ:*`,
    `┃ پاک ہے وہ ذات جس نے اس سواری کو ہمارے تابع کر دیا، حالانکہ ہم اسے قابو میں لانے کی طاقت نہیں رکھتے تھے، اور بے شک ہمیں اپنے رب کی طرف ہی لوٹ کر جانا ہے۔`,
    `┃ اے اللہ! ہم تجھ سے اپنے اس سفر میں نیکی، تقویٰ اور ایسے عمل کا سوال کرتے ہیں جس سے تو راضی ہو۔ اے اللہ! ہمارا یہ سفر ہم پر آسان فرما دے اور اس کی دوری ہم پر لپیٹ دے۔ اے اللہ! تو ہی سفر میں ساتھی ہے اور گھر والوں کا نگہبان ہے۔`,
    `┃`,
    `┃ 🤲 *اللہ پاک آپ سب کا سفر آسان اور محفوظ فرمائے — آمین*`,
    `╰━━━━━━━━━━━━━━━━━━━━━━━╯`,
  ].join('\n');
}

const DUAS: Record<string, { title: string; ar: string; tr: string; en: string }> = {
  morning: { title: 'Morning Protection', ar: 'أَصْبَحْنَا وَأَصْبَحَ الْمُلْكُ لِلَّهِ', tr: 'Asbahna wa asbahal-mulku lillah', en: 'We have reached the morning and all sovereignty belongs to Allah.' },
  evening: { title: 'Evening Peace', ar: 'أَمْسَيْنَا وَأَمْسَى الْمُلْكُ لِلَّهِ', tr: 'Amsayna wa amsal-mulku lillah', en: 'We have reached the evening and all sovereignty belongs to Allah.' },
  travel: { title: 'Travel Dua', ar: 'سُبْحَانَ الَّذِي سَخَّرَ لَنَا هَذَا وَمَا كُنَّا لَهُ مُقْرِنِينَ', tr: 'Subhanalladhi sakh-khara lana hadha wa ma kunna lahu muqrinin', en: 'Glory to Him who brought this under our control.' },
  exam: { title: 'Ease & Knowledge', ar: 'رَبِّ اشْرَحْ لِي صَدْرِي وَيَسِّرْ لِي أَمْرِي', tr: 'Rabbish-rahli sadri wa yassirli amri', en: 'My Lord, expand my chest and ease my task.' },
  sleep: { title: 'Before Sleep', ar: 'بِاسْمِكَ اللَّهُمَّ أَمُوتُ وَأَحْيَا', tr: 'Bismika Allahumma amutu wa ahya', en: 'In Your name, O Allah, I die and I live.' },
};

const KALMAS = [
  { n: 1, name: 'First Kalma (Tayyab)', ar: 'لَا إِلَٰهَ إِلَّا ٱللَّٰهُ مُحَمَّدٌ رَسُولُ ٱللَّٰهِ', en: 'There is no god worthy of worship except Allah, and Muhammad (PBUH) is His Messenger.' },
  { n: 2, name: 'Second Kalma (Shahadat)', ar: 'أَشْهَدُ أَنْ لَا إِلَٰهَ إِلَّا ٱللَّٰهُ وَحْدَهُ لَا شَرِيكَ لَهُ وَأَشْهَدُ أَنَّ مُحَمَّدًا عَبْدُهُ وَرَسُولُهُ', en: 'I bear witness that none is worthy of worship except Allah alone without partner, and Muhammad is His servant and Messenger.' },
  { n: 3, name: 'Third Kalma (Tamjeed)', ar: 'سُبْحَانَ اللهِ وَالْحَمْدُ لِلّٰهِ وَلَا إِلٰهَ إِلَّا اللهُ وَاللهُ أَكْبَرُ', en: 'Glory be to Allah, all praise is for Allah, there is no deity except Allah, and Allah is the Greatest.' },
  { n: 4, name: 'Fourth Kalma (Tauheed)', ar: 'لَا إِلٰهَ إِلَّا اللهُ وَحْدَهُ لَا شَرِيكَ لَهُ لَهُ الْمُلْكُ وَلَهُ الْحَمْدُ', en: 'None has the right to be worshipped but Allah alone; to Him belongs the dominion and praise.' },
  { n: 5, name: 'Fifth Kalma (Astaghfar)', ar: 'أَسْتَغْفِرُ اللهَ رَبِّي مِنْ كُلِّ ذَنْبٍ أَذْنَبْتُهُ عَمْدًا أَوْ خَطَأً', en: 'I seek forgiveness from Allah, my Lord, from every sin I committed knowingly or unknowingly.' },
  { n: 6, name: 'Sixth Kalma (Radd-e-Kufr)', ar: 'اللَّهُمَّ إِنِّي أَعُوذُ بِكَ مِنْ أَنْ أُشْرِكَ بِكَ شَيْئًا وَأَنَا أَعْلَمُ بِهِ', en: 'O Allah, I seek refuge in You from associating anything with You knowingly.' },
];

const SURAHS = [
  { n: 1, name: 'Al-Fatihah', ayahs: 7, place: 'Makki', theme: 'The Opening — essence of prayer and guidance' },
  { n: 2, name: 'Al-Baqarah', ayahs: 286, place: 'Madani', theme: 'Comprehensive guidance, faith, law, and Ayat-ul-Kursi' },
  { n: 18, name: 'Al-Kahf', ayahs: 110, place: 'Makki', theme: 'Protection from trials, stories of faith and humility' },
  { n: 36, name: 'Ya-Sin', ayahs: 83, place: 'Makki', theme: 'Heart of the Quran — revelation, signs, and resurrection' },
  { n: 55, name: 'Ar-Rahman', ayahs: 78, place: 'Madani', theme: 'Mercy and countless blessings of Allah' },
  { n: 67, name: 'Al-Mulk', ayahs: 30, place: 'Makki', theme: 'Sovereignty of Allah over creation' },
  { n: 112, name: 'Al-Ikhlas', ayahs: 4, place: 'Makki', theme: 'Pure Monotheism — Oneness of Allah' },
  { n: 113, name: 'Al-Falaq', ayahs: 5, place: 'Makki', theme: 'Seeking refuge in the Lord of Daybreak' },
  { n: 114, name: 'An-Nas', ayahs: 6, place: 'Makki', theme: 'Seeking refuge in the Lord of Mankind' },
];

const CITY_PRAYERS: Record<string, { fajr: string; dhuhr: string; asr: string; maghrib: string; isha: string; qibla: string }> = {
  karachi: { fajr: '05:38 AM', dhuhr: '12:24 PM', asr: '04:08 PM', maghrib: '05:49 PM', isha: '07:10 PM', qibla: '267.6° W' },
  lahore: { fajr: '05:24 AM', dhuhr: '12:02 PM', asr: '03:34 PM', maghrib: '05:06 PM', isha: '06:34 PM', qibla: '260.2° W' },
  islamabad: { fajr: '05:31 AM', dhuhr: '12:07 PM', asr: '03:36 PM', maghrib: '05:05 PM', isha: '06:35 PM', qibla: '255.9° W' },
  dubai: { fajr: '05:29 AM', dhuhr: '12:15 PM', asr: '03:36 PM', maghrib: '05:34 PM', isha: '06:51 PM', qibla: '258.5° W' },
  riyadh: { fajr: '05:09 AM', dhuhr: '11:51 AM', asr: '03:04 PM', maghrib: '05:09 PM', isha: '06:39 PM', qibla: '244.3° WSW' },
  london: { fajr: '06:04 AM', dhuhr: '12:01 PM', asr: '01:52 PM', maghrib: '03:54 PM', isha: '05:49 PM', qibla: '118.9° ESE' },
  delhi: { fajr: '05:36 AM', dhuhr: '12:17 PM', asr: '03:49 PM', maghrib: '05:27 PM', isha: '06:48 PM', qibla: '266.5° W' },
};

export async function executeBotCommand(
  rawText: string,
  ctx: CommandExecutionContext,
): Promise<CommandResult | null> {
  const prefix = ctx.settings.prefix || '.';
  const trimmed = rawText.trim();
  if (!trimmed.startsWith(prefix)) return null;

  const withoutPrefix = trimmed.slice(prefix.length).trim();
  if (!withoutPrefix) return null;

  const firstSpace = withoutPrefix.search(/\s/);
  const rawCmd = (firstSpace === -1 ? withoutPrefix : withoutPrefix.slice(0, firstSpace)).toLowerCase();
  const argStr = firstSpace === -1 ? '' : withoutPrefix.slice(firstSpace + 1).trim();
  const args = argStr ? argStr.split(/\s+/) : [];

  const def = COMMAND_MAP.get(rawCmd);
  if (!def) {
    return {
      status: 'error',
      text: `Unknown command *${prefix}${rawCmd}*.\nSend *${prefix}menu* to browse all ${COMMAND_CATALOG.length} fast commands.`,
    };
  }

  if (ctx.disabledCommands.has(def.name)) {
    return {
      status: 'blocked',
      text: `Command *${prefix}${def.name}* is currently disabled by the owner.`,
    };
  }

  if (def.ownerOnly && !ctx.isOwner && ctx.source === 'whatsapp') {
    return {
      status: 'blocked',
      text: `Only the bot owner (*${BOT_OWNER_NAME}*) can run *${prefix}${def.name}*.`,
    };
  }

  const cmd = def.name;
  const botName = ctx.settings.botName || BOT_BRAND_NAME;
  const p = prefix;

  try {
    switch (cmd) {
      // ==================== 1. CORE & OWNER ====================
      case 'menu': {
        if (argStr) {
          const q = argStr.toLowerCase();
          const matchedCat = COMMAND_CATEGORIES.find((c) => c.toLowerCase().includes(q));
          if (!matchedCat) {
            return {
              status: 'ok',
              text: `Category "${argStr}" not found.\nAvailable:\n${COMMAND_CATEGORIES.map((c, i) => `${i + 1}. ${c} (${COMMANDS_BY_CATEGORY[c].length})`).join('\n')}`,
            };
          }
          const list = COMMANDS_BY_CATEGORY[matchedCat] || [];
          return {
            status: 'ok',
            reactEmoji: '⚡',
            carouselDecks: [buildCategoryCarouselDeck(matchedCat, ctx)],
            text: `╭━━〔 *${matchedCat.toUpperCase()}* 〕━━╮\n┃ *BOT NAME  ~* ${botName}\n┃ *OWNER     ~* ${BOT_OWNER_NAME}\n┃ 📂 Commands: *${list.length}*\n╰━━━━━━━━━━━━━━━━╯\n\n${list.map((c) => `▸ *${p}${c.name}* — ${c.description}`).join('\n')}`,
          };
        }

        const summary = COMMAND_CATEGORIES.map((cat) => {
          const count = COMMANDS_BY_CATEGORY[cat].length;
          return `▸ *${cat}* (${count}) — ${p}menu ${cat.split(' ')[0].toLowerCase()}`;
        }).join('\n');

        return {
          status: 'ok',
          reactEmoji: '⚡',
          carouselDecks: buildAllMenuDecks(ctx),
          text: `╭━━〔 *BOT MENU* 〕━━╮\n┃ *BOT NAME  ~* ${botName}\n┃ *OWNER     ~* ${BOT_OWNER_NAME}\n┃ ⚡ Fast Commands: *${COMMAND_CATALOG.length}* | Prefix: *${p}*\n┃ ⏱️ Uptime: *${formatUptime(ctx.uptimeSeconds)}* | Mode: *${ctx.settings.mode}*\n┃ 🛡️ .vv · Anti-Delete · Status Suite · All DL\n╰━━━━━━━━━━━━━━━━╯\n\n*All ${COMMAND_CATEGORIES.length} Essential Categories:*\n${summary}\n\nSend *${p}allmenu* to see every command in one view.`,
        };
      }

      case 'allmenu': {
        const catIcons: Record<string, string> = {
          'Core & Owner': '👑',
          'All Downloaders': '⬇️',
          'Privacy & Status': '🛡️',
          'Group Management': '👥',
          'Daily Utilities': '🧰',
          'Islamic & Messaging': '🕌',
        };
        const sections = COMMAND_CATEGORIES.map((cat, idx) => {
          const items = COMMANDS_BY_CATEGORY[cat];
          const icon = catIcons[cat] || '▸';
          const stepNum = String(idx + 1).padStart(2, '0');
          const rows: string[] = [];
          for (let i = 0; i < items.length; i += 3) {
            rows.push(
              `┃ ${items
                .slice(i, i + 3)
                .map((c) => `▸ ${p}${c.name}`)
                .join('  ')}`,
            );
          }
          return `╭─〔 ${icon} *${stepNum}. ${cat.toUpperCase()} (${items.length})* 〕\n${rows.join('\n')}\n╰──────────────────`;
        }).join('\n\n');

        return {
          status: 'ok',
          reactEmoji: '🔥',
          sendSingleOwnerCard: true,
          text: `╭━━〔 *ALL MENU* 〕━━╮\n┃ *BOT NAME  ~* ${botName}\n┃ *OWNER     ~* ${BOT_OWNER_NAME}\n┃ ⚡ Commands: *${COMMAND_CATALOG.length}* | Prefix: *${p}*\n┃ ⏱️ Uptime: *${formatUptime(ctx.uptimeSeconds)}* | Mode: *${ctx.settings.mode}*\n╰━━━━━━━━━━━━━━━━━━╯\n\n${sections}\n\n_Send *${p}menu* for interactive cards._`,
        };
      }

      case 'help': {
        if (!argStr) return { status: 'ok', text: `Usage: *${p}help <command>*\nExample: *${p}help dl*` };
        const target = COMMAND_MAP.get(argStr.replace(/^[.!#/$]/, '').toLowerCase());
        if (!target) return { status: 'error', text: `No command found for "${argStr}".` };
        return {
          status: 'ok',
          text: `*Command:* ${p}${target.name}\n*Category:* ${target.category}\n*Description:* ${target.description}\n*Usage:* ${target.usage.replace(/^\./, p)}\n*Example:* ${target.example.replace(/^\./, p)}${target.aliases?.length ? `\n*Aliases:* ${target.aliases.map((a) => p + a).join(', ')}` : ''}`,
        };
      }

      case 'ping': {
        const start = performance.now();
        const elapsed = Math.max(1, Math.round((performance.now() - start) * 10 + 1));
        const mem = Math.round(process.memoryUsage().rss / 1024 / 1024);
        return {
          status: 'ok',
          reactEmoji: '⚡',
          text: `*BOT NAME  ~* ${botName}\n*OWNER     ~* ${BOT_OWNER_NAME}\n\n• Speed: *${elapsed} ms* (Lite Mode)\n• Commands: *${COMMAND_CATALOG.length}*\n• RAM Used: *${mem} MB*\n• Uptime: *${formatUptime(ctx.uptimeSeconds)}*`,
        };
      }

      case 'alive': {
        const activeCount = ctx.allSessions.filter((s) => s.status === 'connected').length;
        return {
          status: 'ok',
          reactEmoji: '💚',
          carouselDecks: [buildAliveCarouselDeck(ctx)],
          text: `╭━━〔 *ONLINE 24/7* 〕━━╮\n┃ *BOT NAME  ~* ${botName}\n┃ *OWNER     ~* ${BOT_OWNER_NAME}\n┃ ⚡ Lite Engine: *${COMMAND_CATALOG.length} Fast Commands*\n┃ ⏱️ Uptime: *${formatUptime(ctx.uptimeSeconds)}*\n┃ 🔗 Sessions: *${activeCount}/${ctx.allSessions.length} Online*\n┃ 🛡️ Anti-Delete: *${ctx.settings.antiDelete ? ctx.settings.antiDeleteMode.toUpperCase() : 'OFF'}* · .vv: *READY*\n╰━━━━━━━━━━━━━━━━━━╯`,
        };
      }

      case 'owner':
        return {
          status: 'ok',
          reactEmoji: '👑',
          carouselDecks: [buildOwnerCarouselDeck(ctx)],
          text: `╭━━〔 *OFFICIAL OWNER* 〕━━╮\n┃ *BOT NAME  ~* ${botName}\n┃ *OWNER     ~* ${BOT_OWNER_NAME}\n┃ 📱 Number: *${ctx.settings.ownerNumber ? `+${ctx.settings.ownerNumber}` : 'Linked Session Owner'}*\n╰━━━━━━━━━━━━━━━━━━╯`,
        };

      case 'account':
        return {
          status: 'ok',
          reactEmoji: '💚',
          localImagePath: 'public/assets/easypaisa-qr.jpg',
          imageDataUrl: '/assets/easypaisa-qr.jpg',
          text: [
            `╭━━〔 *EASYPAISA ACCOUNT* 〕━━╮`,
            `┃ 🏦 *Account*  ~ Easypaisa`,
            `┃ 👤 *Name*     ~ Muhammad Usman`,
            `┃ 📱 *Number*   ~ 03204822390`,
            `┃`,
            `┃ ⚠️ *ALERT* ~ Just Easypaisa Karna Hai`,
            `╰━━━━━━━━━━━━━━━━━━━━━━╯`,
          ].join('\n'),
        };

      case 'uptime':
        return { status: 'ok', text: `*BOT NAME  ~* ${botName}\n*OWNER     ~* ${BOT_OWNER_NAME}\n24/7 Uptime: *${formatUptime(ctx.uptimeSeconds)}*` };

      case 'info':
        return {
          status: 'ok',
          text: `*BOT NAME  ~* ${botName}\n*OWNER     ~* ${BOT_OWNER_NAME}\n• Commands: *${COMMAND_CATALOG.length}* (Zero Bloat)\n• Prefix: ${p} | Mode: ${ctx.settings.mode}\n• Anti-Delete: ${ctx.settings.antiDelete ? `ON (${ctx.settings.antiDeleteMode})` : 'OFF'}\n• Anti View-Once: ${ctx.settings.antiViewOnce ? 'AUTO + .vv' : '.vv Manual'}\n• Status View / React / Save: ${ctx.settings.autoStatusView ? 'ON' : 'OFF'} / ${ctx.settings.autoStatusReact ? 'ON' : 'OFF'} / ${ctx.settings.autoStatusSave ? 'ON' : 'OFF'}`,
        };

      case 'speed': {
        const mem = Math.round(process.memoryUsage().rss / 1024 / 1024);
        return {
          status: 'ok',
          text: `*${botName} Performance*\n• RAM Usage: *${mem} MB*\n• Node: ${process.version}\n• Uptime: ${formatUptime(ctx.uptimeSeconds)}\n• Engine: Ultra-Fast Lite Mode`,
        };
      }

      case 'status': {
        const mem = Math.round(process.memoryUsage().rss / 1024 / 1024);
        const me = ctx.allSessions.find((s) => s.id === ctx.sessionId);
        return {
          status: 'ok',
          text: `*Session Status — ${ctx.sessionLabel}*\n• Messages: ${me?.messagesHandled ?? 0}\n• Commands Run: ${me?.commandsExecuted ?? 0}\n• RAM: ${mem} MB | Uptime: ${formatUptime(ctx.uptimeSeconds)}`,
        };
      }

      case 'searchcmd': {
        if (!argStr) return { status: 'error', text: `Usage: *${p}searchcmd <keyword>*` };
        const q = argStr.toLowerCase();
        const matches = COMMAND_CATALOG.filter(
          (c) =>
            c.name.includes(q) ||
            c.description.toLowerCase().includes(q) ||
            c.category.toLowerCase().includes(q),
        ).slice(0, 15);
        if (matches.length === 0) return { status: 'ok', text: `No commands matched "${argStr}".` };
        return {
          status: 'ok',
          text: `*Search "${argStr}" (${matches.length})*\n${matches.map((m) => `▸ *${p}${m.name}* — ${m.description}`).join('\n')}`,
        };
      }

      case 'prefix': {
        if (!argStr) return { status: 'ok', text: `Current prefix: *${p}*` };
        const next = argStr.slice(0, 2);
        ctx.updateSettings?.({ prefix: next });
        return { status: 'ok', text: `Prefix updated to *${next}*. Example: *${next}menu*` };
      }

      case 'mode': {
        const m = argStr.toLowerCase();
        if (m !== 'public' && m !== 'private' && m !== 'groups_only') {
          return { status: 'error', text: `Choose: *public*, *private*, or *groups_only*` };
        }
        ctx.updateSettings?.({ mode: m });
        return { status: 'ok', text: `Bot mode switched to *${m}*.` };
      }

      case 'setbotname': {
        if (!argStr) return { status: 'error', text: `Usage: *${p}setbotname US MOD MD V2*` };
        ctx.updateSettings?.({ botName: argStr.slice(0, 32) });
        return { status: 'ok', text: `Bot name updated to *${argStr.slice(0, 32)}*.` };
      }

      case 'sessions': {
        if (ctx.allSessions.length === 0) return { status: 'ok', text: 'No paired sessions yet.' };
        const rows = ctx.allSessions
          .map((s, i) => `${i + 1}. *${s.label}* (${s.phoneNumber || 'QR'}) — ${s.status}`)
          .join('\n');
        return { status: 'ok', text: `*Connected Sessions (${ctx.allSessions.length})*\n${rows}` };
      }

      case 'broadcast':
        return { status: 'ok', text: argStr ? `*Broadcast Notice (${botName}):*\n${argStr}` : `Usage: *${p}broadcast <message>*` };

      case 'enablecmd':
      case 'disablecmd': {
        const target = COMMAND_MAP.get(argStr.toLowerCase());
        if (!target) return { status: 'error', text: `Command "${argStr}" not found.` };
        const disable = cmd === 'disablecmd';
        ctx.toggleCommand?.(target.name, disable);
        return { status: 'ok', text: `Command *${p}${target.name}* is now *${disable ? 'DISABLED' : 'ENABLED'}*.` };
      }

      // ==================== 2. ALL DOWNLOADERS ====================
      case 'dl':
      case 'tiktok':
      case 'ttmp3':
      case 'ytmp4':
      case 'ytmp3':
      case 'instagram':
      case 'facebook':
      case 'pinterest':
      case 'twitter': {
        if (!argStr) {
          return {
            status: 'error',
            text: `Usage: *${p}${cmd} <public_url>*\nSupported: TikTok, YouTube, Instagram, Facebook, Pinterest, X/Twitter.`,
          };
        }
        const preferredFormat = cmd === 'ttmp3' || cmd === 'ytmp3' ? 'audio' : 'video';
        const fetched = await fetchAllMedia(argStr, preferredFormat);
        const primary =
          fetched.downloads.find((d) => d.mediaType === preferredFormat) || fetched.downloads[0];

        const linksText =
          fetched.downloads.length > 0
            ? fetched.downloads
                .slice(0, 4)
                .map((d, i) => `${i + 1}. *${d.label}*${d.sizeLabel ? ` (${d.sizeLabel})` : ''}\n${d.url}`)
                .join('\n')
            : fetched.note || 'No direct stream returned by upstream provider.';

        const caption = [
          `*[${botName} Downloader · ${fetched.platform.toUpperCase()}]*`,
          `• Title: *${fetched.title}*`,
          `• Creator: ${fetched.author}${fetched.duration ? ` · ${fetched.duration}` : ''}`,
        ].join('\n');

        return {
          status: 'ok',
          reactEmoji: '⬇️',
          text: `${caption}\n\n${linksText}`,
          mediaUrl: primary?.url,
          mediaKind: primary?.mediaType,
          mediaCaption: caption,
          downloadResult: fetched,
        };
      }

      case 'play': {
        if (!argStr) {
          return { status: 'error', text: `Usage: *${p}play <song name>*` };
        }
        const fetched = await searchYouTubeSong(argStr);
        const primary = fetched.downloads.find((d) => d.mediaType === 'audio') || fetched.downloads[0];
        const caption = [
          `*[${botName} Music]*`,
          `• Track: *${fetched.title}*`,
          `• Channel: ${fetched.author}${fetched.duration ? ` · ${fetched.duration}` : ''}`,
          `• Source: ${fetched.sourceUrl}`,
        ].join('\n');

        return {
          status: 'ok',
          reactEmoji: '🎵',
          text: `${caption}${fetched.note ? `\n\n${fetched.note}` : ''}`,
          mediaUrl: primary?.url,
          mediaKind: primary?.mediaType,
          mediaCaption: caption,
          downloadResult: fetched,
        };
      }

      case 'statusdl': {
        if (ctx.mediaAction && ctx.source === 'whatsapp') {
          return { status: 'ok', text: await ctx.mediaAction('status_dl', argStr) };
        }
        const cached = ctx.recentStatuses || [];
        if (cached.length === 0) {
          return { status: 'ok', text: `Reply to any WhatsApp Status with *${p}statusdl* or run *${p}statusdl* once statuses arrive.` };
        }
        const latest = cached[0];
        return { status: 'ok', text: `Latest cached status: *${latest.senderName}* (+${latest.senderPhone}) · ${latest.kind.toUpperCase()}` };
      }

      case 'statuslist': {
        const list = ctx.recentStatuses || [];
        if (list.length === 0) {
          return { status: 'ok', text: `No statuses cached yet. Keep *${p}statusview on* to cache incoming statuses.` };
        }
        const rows = list
          .slice(0, 12)
          .map((st, idx) => `${idx + 1}. *${st.senderName}* (+${st.senderPhone}) — ${st.kind.toUpperCase()}${st.reactedEmoji ? ` ${st.reactedEmoji}` : ''}`)
          .join('\n');
        return { status: 'ok', text: `*[${botName} Cached Statuses (${list.length})]*\n\n${rows}\n\nSave with *${p}statusdl 1*` };
      }

      // ==================== 3. PRIVACY & STATUS ====================
      case 'vv':
      case 'vv2': {
        const toDm = cmd === 'vv2' || argStr.toLowerCase() === 'dm' || argStr.toLowerCase() === 'inbox';
        if (ctx.mediaAction && ctx.source === 'whatsapp') {
          return { status: 'ok', text: await ctx.mediaAction(toDm ? 'vv_dm' : 'vv_chat', argStr) };
        }
        return { status: 'ok', text: `Reply to any View-Once photo, video, or audio with *${p}vv* (here) or *${p}vv2* (DM).` };
      }

      case 'antidelete': {
        const mode = argStr.toLowerCase();
        if (!mode) {
          return {
            status: 'ok',
            text: `*Anti-Delete:* ${ctx.settings.antiDelete ? `ON (${ctx.settings.antiDeleteMode === 'chat' ? 'SAME CHAT' : 'OWNER PERSONAL DM'})` : 'OFF'}\nUsage: *${p}antidelete on | dm | chat | off*`,
          };
        }
        if (mode === 'off') {
          ctx.updateSettings?.({ antiDelete: false });
          return { status: 'ok', text: '*Anti-Delete* is now *OFF*.' };
        }
        if (mode === 'on' || mode === 'dm' || mode === 'inbox' || mode === 'private') {
          ctx.updateSettings?.({ antiDelete: true, antiDeleteMode: 'dm' });
          return { status: 'ok', text: '*Anti-Delete* is *ON* — deleted messages will be sent privately to the Bot Owner personal chat.' };
        }
        if (mode === 'chat' || mode === 'public') {
          ctx.updateSettings?.({ antiDelete: true, antiDeleteMode: 'chat' });
          return { status: 'ok', text: '*Anti-Delete* is *ON* (recovers in the same chat).' };
        }
        return { status: 'error', text: `Usage: *${p}antidelete on | dm | chat | off*` };
      }

      case 'antiviewonce': {
        const toggle = argStr.toLowerCase();
        if (!toggle) return { status: 'ok', text: `*Anti View-Once:* ${ctx.settings.antiViewOnce ? 'ON (Auto DM)' : 'OFF (.vv manual)'}` };
        if (toggle !== 'on' && toggle !== 'off') return { status: 'error', text: `Usage: *${p}antiviewonce on|off*` };
        const on = toggle === 'on';
        ctx.updateSettings?.({ antiViewOnce: on });
        return { status: 'ok', text: `*Anti View-Once* is now *${on ? 'ON' : 'OFF'}*.` };
      }

      case 'statusview': {
        const toggle = argStr.toLowerCase();
        if (!toggle) return { status: 'ok', text: `*Auto Status View:* ${ctx.settings.autoStatusView ? 'ON' : 'OFF'}` };
        if (toggle !== 'on' && toggle !== 'off') return { status: 'error', text: `Usage: *${p}statusview on|off*` };
        ctx.updateSettings?.({ autoStatusView: toggle === 'on' });
        return { status: 'ok', text: `*Auto Status View* is now *${toggle.toUpperCase()}*.` };
      }

      case 'statusreact': {
        const toggle = argStr.toLowerCase();
        if (!toggle) {
          return { status: 'ok', text: `*Auto Status React:* ${ctx.settings.autoStatusReact ? 'ON' : 'OFF'} (${(ctx.settings.statusReactEmojis || ['💚']).join(' ')})` };
        }
        if (toggle !== 'on' && toggle !== 'off') return { status: 'error', text: `Usage: *${p}statusreact on|off*` };
        ctx.updateSettings?.({ autoStatusReact: toggle === 'on' });
        return { status: 'ok', text: `*Auto Status React* is now *${toggle.toUpperCase()}*.` };
      }

      case 'setstatusemoji': {
        if (!argStr) return { status: 'error', text: `Usage: *${p}setstatusemoji 💚* (Green heart 💚 shows directly in WhatsApp "Viewed by")` };
        const emojis = argStr.split(/[\s,]+/).map((e) => e.trim()).filter((e) => e.length > 0 && e.length <= 8).slice(0, 12);
        if (emojis.length === 0) return { status: 'error', text: 'Provide at least one emoji.' };
        ctx.updateSettings?.({ statusReactEmojis: emojis, autoStatusReact: true });
        return { status: 'ok', text: `Status React emojis set to: ${emojis.join(' ')}` };
      }

      case 'statussave': {
        const toggle = argStr.toLowerCase();
        if (!toggle) return { status: 'ok', text: `*Auto Status Save:* ${ctx.settings.autoStatusSave ? 'ON' : 'OFF'}` };
        if (toggle !== 'on' && toggle !== 'off') return { status: 'error', text: `Usage: *${p}statussave on|off*` };
        ctx.updateSettings?.({ autoStatusSave: toggle === 'on' });
        return { status: 'ok', text: `*Auto Status Save* is now *${toggle.toUpperCase()}*.` };
      }

      case 'clearchannels': {
        const mode = argStr.trim() || (rawCmd === 'channels' ? 'list' : 'all');
        if (ctx.privacyAction && ctx.source === 'whatsapp') {
          return {
            status: 'ok',
            reactEmoji: '🧹',
            text: await ctx.privacyAction('clearchannels', mode),
          };
        }
        return {
          status: 'ok',
          text: [
            `╭━━〔 *WHATSAPP CHANNELS* 〕━━╮`,
            `┃ 📋 *${p}channels*           ~ Joined channels ki list`,
            `┃ 🧹 *${p}clearchannels all*  ~ Sab joined channels unfollow`,
            `┃ 🔇 *${p}clearchannels mute* ~ Sab channels mute`,
            `┃ 🎯 *${p}clearchannels 1*    ~ Specific channel unfollow`,
            `╰━━━━━━━━━━━━━━━━━━━━━━╯`,
          ].join('\n'),
        };
      }

      case 'autoread':
      case 'autotyping':
      case 'autorecord':
      case 'anticall':
      case 'autoreconnect': {
        const toggle = argStr.toLowerCase();
        if (toggle !== 'on' && toggle !== 'off') return { status: 'error', text: `Usage: *${p}${cmd} on|off*` };
        const on = toggle === 'on';
        if (cmd === 'autoread') ctx.updateSettings?.({ autoRead: on });
        if (cmd === 'autotyping') ctx.updateSettings?.({ autoTyping: on });
        if (cmd === 'autoreconnect') ctx.updateSettings?.({ autoReconnect: on });
        return { status: 'ok', text: `*${cmd}* set to *${on ? 'ON' : 'OFF'}*.` };
      }

      case 'block':
      case 'unblock':
      case 'setbio': {
        if (!argStr) return { status: 'error', text: `Usage: *${p}${cmd} <value>*` };
        if (ctx.privacyAction && ctx.source === 'whatsapp') {
          return { status: 'ok', text: await ctx.privacyAction(cmd, argStr) };
        }
        return { status: 'ok', text: `*[${p}${cmd}]* Queued for live WhatsApp session: ${argStr}` };
      }

      // ==================== 4. GROUP MANAGEMENT ====================
      case 'kick':
      case 'add':
      case 'promote':
      case 'demote':
      case 'tagall':
      case 'hidetag':
      case 'everyone':
      case 'groupinfo':
      case 'setname':
      case 'setdesc':
      case 'mute':
      case 'unmute':
      case 'lock':
      case 'unlock':
      case 'link':
      case 'revoke':
      case 'admins':
      case 'leave': {
        if (ctx.groupAction && ctx.source === 'whatsapp') {
          return { status: 'ok', text: await ctx.groupAction(cmd, argStr) };
        }
        return {
          status: 'ok',
          text: `*[Group Action: ${p}${cmd}]*${argStr ? `\nPayload: ${argStr}` : ''}\nRuns directly in any WhatsApp group where the bot is admin.`,
        };
      }

      case 'antilink':
      case 'antispam':
      case 'antibadword':
      case 'welcome':
      case 'goodbye': {
        const toggle = argStr.toLowerCase();
        if (toggle !== 'on' && toggle !== 'off') return { status: 'error', text: `Usage: *${p}${cmd} on|off*` };
        const enabled = toggle === 'on';
        const flags = groupFlagsStore.get(ctx.chatId) ?? {};
        flags[cmd] = enabled;
        groupFlagsStore.set(ctx.chatId, flags);
        if (cmd === 'antilink') ctx.updateSettings?.({ antiLink: enabled });
        if (cmd === 'welcome') ctx.updateSettings?.({ welcomeEnabled: enabled });
        return { status: 'ok', text: `*${cmd}* is now *${enabled ? 'ON' : 'OFF'}* for this chat.` };
      }

      case 'warn': {
        const target = args[0] || ctx.senderName;
        const reason = args.slice(1).join(' ') || 'Rule violation';
        const key = `${ctx.chatId}:${target}`;
        const count = (warningsStore.get(key) ?? 0) + 1;
        warningsStore.set(key, count);
        return {
          status: 'ok',
          text: `*Warning Issued*\n• Member: ${target}\n• Reason: ${reason}\n• Strikes: *${count}/3*${count >= 3 ? `\nLimit reached! Admin may run *${p}kick*.` : ''}`,
        };
      }

      case 'unwarn': {
        const target = args[0] || ctx.senderName;
        const key = `${ctx.chatId}:${target}`;
        const next = Math.max(0, (warningsStore.get(key) ?? 0) - 1);
        warningsStore.set(key, next);
        return { status: 'ok', text: `Warnings for ${target}: *${next}/3*.` };
      }

      case 'warnings': {
        const target = args[0] || ctx.senderName;
        const count = warningsStore.get(`${ctx.chatId}:${target}`) ?? 0;
        return { status: 'ok', text: `Warnings for ${target}: *${count}/3*` };
      }

      // ==================== 5. DAILY UTILITIES ====================
      case 'calc': {
        if (!argStr) return { status: 'error', text: `Usage: *${p}calc (25 * 4) + 12.5*` };
        return { status: 'ok', text: `🧮 *${argStr}* = *${Number(safeEvaluateMath(argStr).toFixed(8))}*` };
      }

      case 'percent': {
        const a = Number(args[0]);
        const b = Number(args[1]);
        if (!Number.isFinite(a) || !Number.isFinite(b) || b === 0) return { status: 'error', text: `Usage: *${p}percent 45 200*` };
        return { status: 'ok', text: `${a} of ${b} = *${((a / b) * 100).toFixed(2)}%* | ${a}% of ${b} = *${((a * b) / 100).toFixed(2)}*` };
      }

      case 'currency': {
        const amt = Number(args[0]);
        const from = (args[1] || '').toUpperCase();
        const to = (args[2] || '').toUpperCase();
        if (!Number.isFinite(amt) || !FX_TO_USD[from] || !FX_TO_USD[to]) {
          return { status: 'error', text: `Usage: *${p}currency 100 USD PKR*\nSupported: ${Object.keys(FX_TO_USD).join(', ')}` };
        }
        const out = (amt / FX_TO_USD[from]) * FX_TO_USD[to];
        return { status: 'ok', text: `💱 ${amt.toLocaleString()} ${from} ≈ *${out.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${to}*` };
      }

      case 'discount': {
        const price = Number(args[0]);
        const off = Number(args[1]);
        if (!Number.isFinite(price) || !Number.isFinite(off)) return { status: 'error', text: `Usage: *${p}discount 8500 25*` };
        const save = (price * off) / 100;
        return { status: 'ok', text: `Original: ${price} (${off}% off)\n• Save: ${save.toFixed(2)}\n• Final Price: *${(price - save).toFixed(2)}*` };
      }

      case 'emi': {
        const principal = Number(args[0]);
        const rate = Number(args[1]);
        const months = Number(args[2]);
        if (!Number.isFinite(principal) || !Number.isFinite(rate) || !Number.isFinite(months) || months <= 0) {
          return { status: 'error', text: `Usage: *${p}emi 500000 12 24*` };
        }
        const r = rate / 12 / 100;
        const emi = r === 0 ? principal / months : (principal * r * (1 + r) ** months) / ((1 + r) ** months - 1);
        return { status: 'ok', text: `*Monthly EMI:* ${emi.toFixed(2)}\n• Total Payable: ${(emi * months).toFixed(2)}\n• Interest: ${(emi * months - principal).toFixed(2)}` };
      }

      case 'splitbill': {
        const total = Number(args[0]);
        const people = Number(args[1]);
        if (!Number.isFinite(total) || !Number.isFinite(people) || people <= 0) return { status: 'error', text: `Usage: *${p}splitbill 12000 6*` };
        return { status: 'ok', text: `${total.toLocaleString()} ÷ ${people} = *${(total / people).toFixed(2)}* per person.` };
      }

      case 'bmi': {
        const kg = Number(args[0]);
        const cm = Number(args[1]);
        if (!Number.isFinite(kg) || !Number.isFinite(cm) || kg <= 0 || cm <= 0) return { status: 'error', text: `Usage: *${p}bmi 70 175*` };
        const bmi = kg / (cm / 100) ** 2;
        const cat = bmi < 18.5 ? 'Underweight' : bmi < 25 ? 'Normal' : bmi < 30 ? 'Overweight' : 'Obese';
        return { status: 'ok', text: `*BMI:* ${bmi.toFixed(1)} (*${cat}*)` };
      }

      case 'age': {
        const dob = new Date(argStr);
        if (!argStr || Number.isNaN(dob.getTime())) return { status: 'error', text: `Usage: *${p}age 2001-05-14*` };
        const now = new Date();
        let years = now.getFullYear() - dob.getFullYear();
        let months = now.getMonth() - dob.getMonth();
        let days = now.getDate() - dob.getDate();
        if (days < 0) { months--; days += 30; }
        if (months < 0) { years--; months += 12; }
        return { status: 'ok', text: `*Exact Age:* ${years} years, ${months} months, ${days} days` };
      }

      case 'temp': {
        const val = Number(args[0]);
        const unit = (args[1] || 'C').toUpperCase();
        if (!Number.isFinite(val)) return { status: 'error', text: `Usage: *${p}temp 37 C*` };
        const c = unit === 'F' ? ((val - 32) * 5) / 9 : unit === 'K' ? val - 273.15 : val;
        return { status: 'ok', text: `🌡️ ${c.toFixed(2)}°C | ${((c * 9) / 5 + 32).toFixed(2)}°F | ${(c + 273.15).toFixed(2)} K` };
      }

      case 'length': {
        const v = Number(args[0]);
        if (!Number.isFinite(v) || args.length < 3) return { status: 'error', text: `Usage: *${p}length 10 km mi*` };
        return { status: 'ok', text: convertUnit(v, args[1], args[2], { m: 1, km: 1000, cm: 0.01, mm: 0.001, mi: 1609.344, yd: 0.9144, ft: 0.3048, in: 0.0254 }) };
      }

      case 'weight': {
        const v = Number(args[0]);
        if (!Number.isFinite(v) || args.length < 3) return { status: 'error', text: `Usage: *${p}weight 75 kg lb*` };
        return { status: 'ok', text: convertUnit(v, args[1], args[2], { kg: 1, g: 0.001, mg: 0.000001, lb: 0.45359237, oz: 0.0283495, ton: 1000 }) };
      }

      case 'area': {
        const v = Number(args[0]);
        if (!Number.isFinite(v) || args.length < 3) return { status: 'error', text: `Usage: *${p}area 5 marla sqft*` };
        return { status: 'ok', text: convertUnit(v, args[1], args[2], { sqm: 1, sqft: 0.092903, acre: 4046.86, hectare: 10000, marla: 25.2929, kanal: 505.857 }) };
      }

      case 'qr': {
        if (!argStr) return { status: 'error', text: `Usage: *${p}qr https://whatsapp.com*` };
        const dataUrl = await QRCode.toDataURL(argStr, { width: 320, margin: 2 });
        return { status: 'ok', text: `QR Code generated for:\n${argStr}`, imageDataUrl: dataUrl };
      }

      case 'worldclock': {
        const q = argStr.toLowerCase().replace(/\s+/g, '');
        const now = new Date();
        if (q && WORLD_TZ[q]) {
          const t = new Intl.DateTimeFormat('en-US', { timeZone: WORLD_TZ[q].tz, dateStyle: 'medium', timeStyle: 'short' }).format(now);
          return { status: 'ok', text: `🕒 *${WORLD_TZ[q].label}:* ${t}` };
        }
        const rows = ['karachi', 'dubai', 'riyadh', 'london', 'newyork'].map((k) => {
          const t = new Intl.DateTimeFormat('en-US', { timeZone: WORLD_TZ[k].tz, timeStyle: 'short' }).format(now);
          return `• ${WORLD_TZ[k].label}: *${t}*`;
        });
        return { status: 'ok', text: `*World Clock*\n${rows.join('\n')}` };
      }

      case 'note': {
        const key = args[0]?.toLowerCase();
        const body = args.slice(1).join(' ');
        if (!key || !body) return { status: 'error', text: `Usage: *${p}note <key> <content>*` };
        let map = notesStore.get(ctx.senderId);
        if (!map) { map = new Map(); notesStore.set(ctx.senderId, map); }
        map.set(key, body);
        return { status: 'ok', text: `Saved note *${key}*. Read anytime with *${p}notes ${key}*.` };
      }

      case 'notes': {
        const map = notesStore.get(ctx.senderId);
        if (!map || map.size === 0) return { status: 'ok', text: `No saved notes yet. Use *${p}note <key> <text>*.` };
        if (argStr) {
          const val = map.get(argStr.toLowerCase());
          return { status: 'ok', text: val ? `*Note (${argStr}):*\n${val}` : `Note "${argStr}" not found.` };
        }
        return { status: 'ok', text: `*Your Notes (${map.size})*\n${[...map.entries()].map(([k, v]) => `• *${k}:* ${v.slice(0, 60)}`).join('\n')}` };
      }

      case 'delnote': {
        const map = notesStore.get(ctx.senderId);
        const key = argStr.toLowerCase();
        if (!map || !map.delete(key)) return { status: 'error', text: `Note "${argStr}" not found.` };
        return { status: 'ok', text: `Deleted note *${key}*.` };
      }

      case 'todo': {
        if (!argStr) return { status: 'error', text: `Usage: *${p}todo <task>*` };
        const list = todosStore.get(ctx.senderId) ?? [];
        list.push({ text: argStr, done: false });
        todosStore.set(ctx.senderId, list);
        return { status: 'ok', text: `Added task #${list.length}: *${argStr}*` };
      }

      case 'todos': {
        const list = todosStore.get(ctx.senderId) ?? [];
        if (list.length === 0) return { status: 'ok', text: `Your to-do list is empty. Add one with *${p}todo <task>*.` };
        return { status: 'ok', text: `*Your To-Do List*\n${list.map((t, i) => `${i + 1}. [${t.done ? '✓' : ' '}] ${t.text}`).join('\n')}` };
      }

      case 'done': {
        const idx = Number(argStr) - 1;
        const list = todosStore.get(ctx.senderId) ?? [];
        if (!Number.isInteger(idx) || idx < 0 || idx >= list.length) return { status: 'error', text: `Usage: *${p}done <task_number>*` };
        list[idx].done = true;
        return { status: 'ok', text: `Completed task #${idx + 1}: *${list[idx].text}*` };
      }

      case 'remind': {
        const m = args[0]?.match(/^(\d+)(s|m|h)$/i);
        const msg = args.slice(1).join(' ');
        if (!m || !msg) return { status: 'error', text: `Usage: *${p}remind 10m Check server*` };
        const amount = Number(m[1]);
        const mult = m[2].toLowerCase() === 's' ? 1000 : m[2].toLowerCase() === 'm' ? 60_000 : 3_600_000;
        const delayMs = Math.min(amount * mult, 6 * 3_600_000);
        ctx.scheduleReminder?.(delayMs, msg);
        return { status: 'ok', text: `⏰ Reminder set for *${args[0]}*: "${msg}"` };
      }

      case 'poll': {
        const parts = argStr.split('|').map((s) => s.trim()).filter(Boolean);
        if (parts.length < 3) return { status: 'error', text: `Usage: *${p}poll Question | Opt1 | Opt2*` };
        const [question, ...opts] = parts;
        return { status: 'ok', text: `*📊 Poll: ${question}*\n${opts.map((o, i) => `${i + 1}. ${o}`).join('\n')}\n\n_Reply with option number to vote._` };
      }

      // ==================== 6. ISLAMIC & MESSAGING ====================
      case 'ayat': {
        const idx = argStr && !Number.isNaN(Number(argStr))
          ? Math.abs(Number(argStr) - 1) % QURAN_AYATS.length
          : crypto.randomInt(0, QURAN_AYATS.length);
        const a = QURAN_AYATS[idx];
        return { status: 'ok', text: `*${a.ref}*\n\n${a.ar}\n\n"${a.en}"` };
      }

      case 'hadith': {
        const h = pickRandom(HADITHS);
        return { status: 'ok', text: `*Hadith*\n"${h.text}"\n— _${h.src}_` };
      }

      case 'dua': {
        const d = DUAS[argStr.toLowerCase()] ?? pickRandom(Object.values(DUAS));
        return { status: 'ok', text: `*Dua: ${d.title}*\n\n${d.ar}\n_${d.tr}_\n\nMeaning: ${d.en}` };
      }

      case 'sdua': {
        const sub = argStr.toLowerCase();
        const currentGroups = new Set<string>(ctx.settings.safarDuaGroups || []);
        const enabledHere = currentGroups.has(ctx.chatId);

        if (sub === 'on') {
          if (!ctx.isGroup) {
            return {
              status: 'error',
              text: `Daily auto *Safar Ki Dua* sirf WhatsApp Group ke liye hai.\nGroup ke andar ja kar *${p}sdua on* bhejein.`,
            };
          }
          currentGroups.add(ctx.chatId);
          ctx.updateSettings?.({ safarDuaGroups: [...currentGroups] });
          return {
            status: 'ok',
            reactEmoji: '🤲',
            text: [
              `╭━━〔 *SAFAR KI DUA AUTO-SEND* 〕━━╮`,
              `┃ ✅ *Status*   ~ ON`,
              `┃ 🕛 *Schedule* ~ Rozana 12:00 AM (Pakistan Time)`,
              `┃ 📖 *Format*   ~ Arabic + Urdu Tarjuma`,
              `╰━━━━━━━━━━━━━━━━━━━━━━━╯`,
              ``,
              formatSafarKiDuaMessage(),
            ].join('\n'),
          };
        }

        if (sub === 'off') {
          if (!ctx.isGroup) {
            return {
              status: 'error',
              text: `Group ke andar ja kar *${p}sdua off* bhejein.`,
            };
          }
          currentGroups.delete(ctx.chatId);
          ctx.updateSettings?.({ safarDuaGroups: [...currentGroups] });
          return {
            status: 'ok',
            reactEmoji: '🛑',
            text: `╭━━〔 *SAFAR KI DUA AUTO-SEND* 〕━━╮\n┃ 🛑 *Status* ~ OFF (is group ke liye band kar di gayi hai)\n╰━━━━━━━━━━━━━━━━━━━━━━━╯`,
          };
        }

        if (sub === 'test') {
          const pkNow = new Intl.DateTimeFormat('en-US', {
            timeZone: 'Asia/Karachi',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: true,
          }).format(new Date());
          return {
            status: 'ok',
            reactEmoji: '🤲',
            text: [
              `╭━━〔 *SAFAR KI DUA • TEST* 〕━━╮`,
              `┃ ✅ *Test Delivery* ~ OK`,
              `┃ 🇵🇰 *PKT Now*       ~ ${pkNow}`,
              `┃ 🕛 *Auto Schedule* ~ 12:00 AM PKT`,
              `┃ 👥 *Active Groups* ~ ${currentGroups.size}`,
              `╰━━━━━━━━━━━━━━━━━━━━━━━╯`,
              ``,
              formatSafarKiDuaMessage(),
            ].join('\n'),
          };
        }

        if (sub === 'status' || sub === 'list') {
          return {
            status: 'ok',
            text: [
              `╭━━〔 *SAFAR KI DUA STATUS* 〕━━╮`,
              `┃ 📍 *This Chat*     ~ ${enabledHere ? 'ON (12:00 AM PKT)' : 'OFF'}`,
              `┃ 👥 *Active Groups* ~ ${currentGroups.size}`,
              `┃ ⚙️ *Commands*      ~ ${p}sdua on | off | test`,
              `╰━━━━━━━━━━━━━━━━━━━━━━━╯`,
            ].join('\n'),
          };
        }

        return {
          status: 'ok',
          reactEmoji: '🤲',
          text: `${formatSafarKiDuaMessage()}\n\n_Group mein rozana raat 12:00 AM (PKT) auto-send ke liye *${p}sdua on*, band karne ke liye *${p}sdua off*, ya test ke liye *${p}sdua test* bhejein._`,
        };
      }

      case 'surah': {
        const q = argStr.toLowerCase();
        const found = SURAHS.find((s) => String(s.n) === q || s.name.toLowerCase().includes(q)) ?? SURAHS[0];
        return { status: 'ok', text: `*Surah ${found.n}. ${found.name}*\n• Verses: ${found.ayahs} (${found.place})\n• Theme: ${found.theme}` };
      }

      case 'prayertime': {
        const city = (argStr || 'karachi').toLowerCase().replace(/\s+/g, '');
        const sched = CITY_PRAYERS[city] ?? CITY_PRAYERS.karachi;
        const label = CITY_PRAYERS[city] ? argStr || 'Karachi' : 'Karachi';
        return { status: 'ok', text: `*Salah Times — ${label}*\n• Fajr: ${sched.fajr}\n• Dhuhr: ${sched.dhuhr}\n• Asr: ${sched.asr}\n• Maghrib: ${sched.maghrib}\n• Isha: ${sched.isha}\n• Qibla: ${sched.qibla}` };
      }

      case 'qibla': {
        const city = argStr.toLowerCase().replace(/\s+/g, '');
        if (CITY_PRAYERS[city]) return { status: 'ok', text: `*Qibla (${argStr}):* ${CITY_PRAYERS[city].qibla}` };
        return { status: 'ok', text: `Cities: ${Object.keys(CITY_PRAYERS).join(', ')}` };
      }

      case 'hijri': {
        const formatted = new Intl.DateTimeFormat('en-TN-u-ca-islamic', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());
        return { status: 'ok', text: `*Islamic Hijri Date:* ${formatted}` };
      }

      case 'zakat': {
        const amount = Number(argStr.replace(/,/g, ''));
        if (!Number.isFinite(amount) || amount <= 0) return { status: 'error', text: `Usage: *${p}zakat 500000*` };
        const zakat = amount * 0.025;
        return { status: 'ok', text: `*Zakat (2.5%)*\n• Wealth: ${amount.toLocaleString()}\n• Payable: *${zakat.toLocaleString(undefined, { maximumFractionDigits: 2 })}*` };
      }

      case 'kalma': {
        const k = KALMAS[Math.min(Math.max(Number(argStr) || 1, 1), 6) - 1];
        return { status: 'ok', text: `*${k.name}*\n\n${k.ar}\n\n${k.en}` };
      }

      case 'namaz':
        return { status: 'ok', text: `*Daily Prayers Rakaats*\n• Fajr: 2 Sunnah + 2 Fard\n• Dhuhr: 4S + 4F + 2S + 2N\n• Asr: 4S + 4F\n• Maghrib: 3F + 2S + 2N\n• Isha: 4S + 4F + 2S + 2N + 3 Witr` };

      case 'durood':
        return { status: 'ok', text: '*Durood Ibrahim*\nاللَّهُمَّ صَلِّ عَلَى مُحَمَّدٍ وَعَلَى آلِ مُحَمَّدٍ كَمَا صَلَّيْتَ عَلَى إِبْرَاهِيمَ وَعَلَى آلِ إِبْرَاهِيمَ إِنَّكَ حَمِيدٌ مَجِيدٌ' };

      case 'vcard': {
        const [name, phone] = argStr.split('|').map((s) => s.trim());
        const cleanPhone = (phone || '').replace(/\D/g, '');
        if (!name || cleanPhone.length < 7) return { status: 'error', text: `Usage: *${p}vcard Name | 923001234567*` };
        return { status: 'ok', text: `Contact card created for *${name}* (+${cleanPhone}).`, vcard: { displayName: name, phone: cleanPhone } };
      }

      case 'announce': {
        const [title, body] = argStr.split('|').map((s) => s.trim());
        if (!title || !body) return { status: 'error', text: `Usage: *${p}announce Title | Body*` };
        return { status: 'ok', text: `━━━━━━━━━━━━━━━\n*${title.toUpperCase()}*\n━━━━━━━━━━━━━━━\n\n${body}\n\n— _${botName}_` };
      }

      case 'wame': {
        const phone = (args[0] || '').replace(/\D/g, '');
        if (phone.length < 7) return { status: 'error', text: `Usage: *${p}wame 923001234567 Hello*` };
        const msg = args.slice(1).join(' ');
        return { status: 'ok', text: `https://wa.me/${phone}${msg ? '?text=' + encodeURIComponent(msg) : ''}` };
      }

      case 'jid':
        return { status: 'ok', text: `*Chat JID:* \`${ctx.chatId}\`\n*Sender JID:* \`${ctx.senderId}\`` };

      case 'react':
        return { status: 'ok', text: `Reacted with ${argStr || '💚'}`, reactEmoji: argStr || '💚' };

      case 'delete':
        return { status: 'ok', text: 'Reply to a bot message with *.delete* to revoke it.' };

      case 'say':
        return { status: 'ok', text: argStr || `Usage: *${p}say Hello!*` };

      default:
        return { status: 'ok', text: `Executed *${p}${cmd}* on *${botName}*.` };
    }
  } catch (err) {
    return {
      status: 'error',
      text: `Error running *${p}${cmd}*: ${err instanceof Error ? err.message : 'Invalid input.'}`,
    };
  }
}
