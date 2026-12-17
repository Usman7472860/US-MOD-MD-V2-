import type { CommandCategory, CommandDefinition } from './types.ts';

export const COMMAND_CATEGORIES: CommandCategory[] = [
  'Core & Owner',
  'All Downloaders',
  'Privacy & Status',
  'Group Management',
  'Daily Utilities',
  'Islamic & Messaging',
];

export const COMMAND_CATALOG: CommandDefinition[] = [
  // ==================== 1. CORE & OWNER (18) ====================
  { name: 'menu', aliases: ['m'], category: 'Core & Owner', description: 'Open interactive menu cards for all categories', usage: '.menu [category]', example: '.menu group' },
  { name: 'allmenu', aliases: ['fullmenu'], category: 'Core & Owner', description: 'Show complete command list with menu cards', usage: '.allmenu', example: '.allmenu' },
  { name: 'help', aliases: ['h', 'cmd'], category: 'Core & Owner', description: 'Show usage syntax and example for any command', usage: '.help <command>', example: '.help dl' },
  { name: 'ping', aliases: ['p'], category: 'Core & Owner', description: 'Check ultra-fast bot latency and memory usage', usage: '.ping', example: '.ping' },
  { name: 'alive', category: 'Core & Owner', description: 'Check 24/7 bot online status with status cards', usage: '.alive', example: '.alive' },
  { name: 'owner', category: 'Core & Owner', description: 'Display US MOD MD V2 Owner card (M Usman Chachar)', usage: '.owner', example: '.owner' },
  { name: 'account', aliases: ['easypaisa', 'ep', 'pay', 'payment', 'acc'], category: 'Core & Owner', description: 'Send Official Easypaisa Account details & QR payment card', usage: '.account', example: '.account' },
  { name: 'uptime', aliases: ['runtime'], category: 'Core & Owner', description: 'Display continuous 24/7 server uptime', usage: '.uptime', example: '.uptime' },
  { name: 'info', aliases: ['botinfo'], category: 'Core & Owner', description: 'Show bot engine details, active prefix, and mode', usage: '.info', example: '.info' },
  { name: 'speed', category: 'Core & Owner', description: 'Check server RAM usage and response speed', usage: '.speed', example: '.speed' },
  { name: 'status', category: 'Core & Owner', description: 'Show current session health and command stats', usage: '.status', example: '.status' },
  { name: 'searchcmd', aliases: ['findcmd'], category: 'Core & Owner', description: 'Quickly search any command by keyword', usage: '.searchcmd <keyword>', example: '.searchcmd status' },
  { name: 'prefix', category: 'Core & Owner', description: 'View or change the bot command prefix', usage: '.prefix [newPrefix]', example: '.prefix .', ownerOnly: true },
  { name: 'mode', category: 'Core & Owner', description: 'Switch bot mode: public, private, or groups_only', usage: '.mode <public|private|groups_only>', example: '.mode public', ownerOnly: true },
  { name: 'setbotname', category: 'Core & Owner', description: 'Update the bot display name for this session', usage: '.setbotname <name>', example: '.setbotname US MOD MD V2', ownerOnly: true },
  { name: 'sessions', category: 'Core & Owner', description: 'List all connected multi-session WhatsApp accounts', usage: '.sessions', example: '.sessions', ownerOnly: true },
  { name: 'broadcast', aliases: ['bc'], category: 'Core & Owner', description: 'Format and prepare a broadcast notice for active chats', usage: '.broadcast <message>', example: '.broadcast US MOD MD V2 Online!', ownerOnly: true },
  { name: 'enablecmd', category: 'Core & Owner', description: 'Enable a previously disabled command', usage: '.enablecmd <command>', example: '.enablecmd dl', ownerOnly: true },
  { name: 'disablecmd', category: 'Core & Owner', description: 'Disable a specific command across chats', usage: '.disablecmd <command>', example: '.disablecmd broadcast', ownerOnly: true },

  // ==================== 2. ALL DOWNLOADERS (12) ====================
  { name: 'dl', aliases: ['download', 'alldl'], category: 'All Downloaders', description: 'Universal All-in-One downloader (TikTok, YT, IG, FB, Pin, X)', usage: '.dl <url>', example: '.dl https://www.tiktok.com/@user/video/123' },
  { name: 'tiktok', aliases: ['tt', 'ttdl'], category: 'All Downloaders', description: 'Download HD TikTok videos without watermark', usage: '.tiktok <tiktok_url>', example: '.tiktok https://vm.tiktok.com/example' },
  { name: 'ttmp3', aliases: ['ttaudio'], category: 'All Downloaders', description: 'Extract MP3 audio from any TikTok video', usage: '.ttmp3 <tiktok_url>', example: '.ttmp3 https://vm.tiktok.com/example' },
  { name: 'ytmp4', aliases: ['yt', 'ytv'], category: 'All Downloaders', description: 'Download YouTube video or Shorts in MP4', usage: '.ytmp4 <youtube_url>', example: '.ytmp4 https://youtu.be/dQw4w9WgXcQ' },
  { name: 'ytmp3', aliases: ['yta'], category: 'All Downloaders', description: 'Download YouTube video as MP3 audio', usage: '.ytmp3 <youtube_url>', example: '.ytmp3 https://youtu.be/dQw4w9WgXcQ' },
  { name: 'play', aliases: ['song', 'music'], category: 'All Downloaders', description: 'Search any song by name and fetch audio stream', usage: '.play <song name>', example: '.play Alan Walker Faded' },
  { name: 'instagram', aliases: ['ig', 'insta', 'reel'], category: 'All Downloaders', description: 'Download Instagram Reels, posts, and videos', usage: '.ig <instagram_url>', example: '.ig https://www.instagram.com/reel/example' },
  { name: 'facebook', aliases: ['fb', 'fbdl'], category: 'All Downloaders', description: 'Download public Facebook videos and reels', usage: '.fb <facebook_url>', example: '.fb https://fb.watch/example' },
  { name: 'pinterest', aliases: ['pin'], category: 'All Downloaders', description: 'Download HD Pinterest images and videos', usage: '.pin <pinterest_url>', example: '.pin https://pin.it/example' },
  { name: 'twitter', aliases: ['x', 'xdl'], category: 'All Downloaders', description: 'Download X (Twitter) videos and photos', usage: '.x <post_url>', example: '.x https://x.com/user/status/123456' },
  { name: 'statusdl', aliases: ['savestatus', 'getstatus', 'send'], category: 'All Downloaders', description: 'Download replied WhatsApp Status or latest cached status', usage: '.statusdl [index] (or reply to status)', example: '.statusdl' },
  { name: 'statuslist', aliases: ['statuses'], category: 'All Downloaders', description: 'List recent cached contact statuses ready to download', usage: '.statuslist', example: '.statuslist' },

  // ==================== 3. PRIVACY & STATUS (16) ====================
  { name: 'vv', aliases: ['rvo', 'viewonce', 'reveal'], category: 'Privacy & Status', description: 'Unlock & resend a replied View-Once photo, video, or audio', usage: '.vv [dm] (reply to view-once)', example: '.vv' },
  { name: 'vv2', aliases: ['rvodm'], category: 'Privacy & Status', description: 'Silently unlock a replied View-Once media to your own DM', usage: '.vv2 (reply to view-once)', example: '.vv2' },
  { name: 'antiviewonce', category: 'Privacy & Status', description: 'Auto-unlock incoming View-Once media to Owner DM', usage: '.antiviewonce <on|off>', example: '.antiviewonce on', ownerOnly: true },
  { name: 'antidelete', category: 'Privacy & Status', description: 'Recover deleted text & media in same chat or Owner DM', usage: '.antidelete <on|dm|chat|off>', example: '.antidelete on', ownerOnly: true },
  { name: 'statusview', aliases: ['autostatus', 'autostatusview'], category: 'Privacy & Status', description: 'Toggle automatic WhatsApp Status viewing', usage: '.statusview <on|off>', example: '.statusview on', ownerOnly: true },
  { name: 'statusreact', aliases: ['autoreactstatus', 'autostatusreact'], category: 'Privacy & Status', description: 'Toggle automatic emoji reactions on contact statuses', usage: '.statusreact <on|off>', example: '.statusreact on', ownerOnly: true },
  { name: 'setstatusemoji', aliases: ['statusemoji'], category: 'Privacy & Status', description: 'Customize emojis used for Auto Status React (💚 recommended for Status Like)', usage: '.setstatusemoji <emojis>', example: '.setstatusemoji 💚', ownerOnly: true },
  { name: 'statussave', aliases: ['autostatussave', 'autostatusdl'], category: 'Privacy & Status', description: 'Auto-save all contact statuses to Owner DM', usage: '.statussave <on|off>', example: '.statussave on', ownerOnly: true },
  { name: 'clearchannels', aliases: ['unfollowchannels', 'rmchannels', 'delchannels', 'channels'], category: 'Privacy & Status', description: 'List, mute, or unfollow all joined spam WhatsApp Channels in one tap', usage: '.clearchannels [list|all|mute|<keyword>]', example: '.clearchannels all', ownerOnly: true },
  { name: 'autoread', category: 'Privacy & Status', description: 'Toggle automatic blue-tick read receipts', usage: '.autoread <on|off>', example: '.autoread on', ownerOnly: true },
  { name: 'autotyping', category: 'Privacy & Status', description: 'Toggle live typing indicator while replying', usage: '.autotyping <on|off>', example: '.autotyping on', ownerOnly: true },
  { name: 'autorecord', category: 'Privacy & Status', description: 'Toggle voice-recording presence indicator', usage: '.autorecord <on|off>', example: '.autorecord off', ownerOnly: true },
  { name: 'anticall', category: 'Privacy & Status', description: 'Auto-reject incoming WhatsApp calls', usage: '.anticall <on|off>', example: '.anticall on', ownerOnly: true },
  { name: 'autoreconnect', category: 'Privacy & Status', description: 'Toggle 24/7 automatic reconnection on drop', usage: '.autoreconnect <on|off>', example: '.autoreconnect on', ownerOnly: true },
  { name: 'block', category: 'Privacy & Status', description: 'Block a phone number from messaging this bot', usage: '.block <number>', example: '.block 923001234567', ownerOnly: true },
  { name: 'unblock', category: 'Privacy & Status', description: 'Unblock a previously blocked number', usage: '.unblock <number>', example: '.unblock 923001234567', ownerOnly: true },
  { name: 'setbio', category: 'Privacy & Status', description: 'Update your WhatsApp About/Bio text directly', usage: '.setbio <text>', example: '.setbio Powered by US MOD MD V2', ownerOnly: true },

  // ==================== 4. GROUP MANAGEMENT (26 - ALL KEPT) ====================
  { name: 'kick', aliases: ['remove'], category: 'Group Management', description: 'Remove a mentioned or replied user from the group', usage: '.kick @user', example: '.kick @923001234567', groupOnly: true },
  { name: 'add', category: 'Group Management', description: 'Add a phone number to the current group', usage: '.add <number>', example: '.add 923001234567', groupOnly: true },
  { name: 'promote', category: 'Group Management', description: 'Promote a member to group admin', usage: '.promote @user', example: '.promote @923001234567', groupOnly: true },
  { name: 'demote', category: 'Group Management', description: 'Remove admin privileges from a member', usage: '.demote @user', example: '.demote @923001234567', groupOnly: true },
  { name: 'tagall', aliases: ['all'], category: 'Group Management', description: 'Mention every member in the group with an announcement', usage: '.tagall [message]', example: '.tagall Important update', groupOnly: true },
  { name: 'hidetag', aliases: ['htag'], category: 'Group Management', description: 'Send a silent mention to all group members', usage: '.hidetag <message>', example: '.hidetag Please read notice', groupOnly: true },
  { name: 'everyone', category: 'Group Management', description: 'Alert all group members with formatted notice', usage: '.everyone <text>', example: '.everyone Meeting at 8 PM', groupOnly: true },
  { name: 'groupinfo', aliases: ['ginfo'], category: 'Group Management', description: 'Show group title, members, admins, and creation date', usage: '.groupinfo', example: '.groupinfo', groupOnly: true },
  { name: 'setname', category: 'Group Management', description: 'Change the group subject/title', usage: '.setname <new title>', example: '.setname US MOD Official', groupOnly: true },
  { name: 'setdesc', category: 'Group Management', description: 'Update the group description', usage: '.setdesc <description>', example: '.setdesc Follow group rules', groupOnly: true },
  { name: 'mute', aliases: ['close'], category: 'Group Management', description: 'Restrict group chat to admins only', usage: '.mute', example: '.mute', groupOnly: true },
  { name: 'unmute', aliases: ['open'], category: 'Group Management', description: 'Allow all members to send messages in group', usage: '.unmute', example: '.unmute', groupOnly: true },
  { name: 'lock', category: 'Group Management', description: 'Lock group settings so only admins can edit info', usage: '.lock', example: '.lock', groupOnly: true },
  { name: 'unlock', category: 'Group Management', description: 'Allow all members to edit group info', usage: '.unlock', example: '.unlock', groupOnly: true },
  { name: 'link', aliases: ['gclink'], category: 'Group Management', description: 'Fetch the group invite link', usage: '.link', example: '.link', groupOnly: true },
  { name: 'revoke', aliases: ['resetlink'], category: 'Group Management', description: 'Revoke and reset the group invite link', usage: '.revoke', example: '.revoke', groupOnly: true },
  { name: 'antilink', category: 'Group Management', description: 'Toggle auto-removal of WhatsApp invite links', usage: '.antilink <on|off>', example: '.antilink on', groupOnly: true },
  { name: 'antispam', category: 'Group Management', description: 'Toggle spam flood protection in groups', usage: '.antispam <on|off>', example: '.antispam on', groupOnly: true },
  { name: 'antibadword', category: 'Group Management', description: 'Toggle profanity filter in group chats', usage: '.antibadword <on|off>', example: '.antibadword on', groupOnly: true },
  { name: 'welcome', category: 'Group Management', description: 'Toggle automatic welcome message for new members', usage: '.welcome <on|off>', example: '.welcome on', groupOnly: true },
  { name: 'goodbye', category: 'Group Management', description: 'Toggle farewell notice when a member leaves', usage: '.goodbye <on|off>', example: '.goodbye on', groupOnly: true },
  { name: 'warn', category: 'Group Management', description: 'Issue a warning strike to a member (3 = kick ready)', usage: '.warn @user [reason]', example: '.warn @user Spamming', groupOnly: true },
  { name: 'unwarn', category: 'Group Management', description: 'Remove one warning strike from a member', usage: '.unwarn @user', example: '.unwarn @user', groupOnly: true },
  { name: 'warnings', category: 'Group Management', description: 'Check current warning strikes of a member', usage: '.warnings [@user]', example: '.warnings @user', groupOnly: true },
  { name: 'admins', aliases: ['listadmin'], category: 'Group Management', description: 'List all admins in the current group', usage: '.admins', example: '.admins', groupOnly: true },
  { name: 'leave', category: 'Group Management', description: 'Make the bot leave the current group', usage: '.leave', example: '.leave', groupOnly: true, ownerOnly: true },

  // ==================== 5. DAILY UTILITIES (20) ====================
  { name: 'calc', aliases: ['math'], category: 'Daily Utilities', description: 'Fast calculator for daily arithmetic (+, -, *, /, ^, %)', usage: '.calc <expression>', example: '.calc (25 * 4) + 12.5' },
  { name: 'percent', aliases: ['pct'], category: 'Daily Utilities', description: 'Calculate percentage ratio quickly', usage: '.percent <part> <total>', example: '.percent 45 200' },
  { name: 'currency', aliases: ['fx'], category: 'Daily Utilities', description: 'Convert USD, PKR, INR, AED, SAR, GBP, EUR, CAD', usage: '.currency <amount> <FROM> <TO>', example: '.currency 100 USD PKR' },
  { name: 'discount', category: 'Daily Utilities', description: 'Calculate sale price and savings instantly', usage: '.discount <price> <off%>', example: '.discount 8500 25' },
  { name: 'emi', category: 'Daily Utilities', description: 'Calculate monthly installment (EMI) and interest', usage: '.emi <amount> <rate%> <months>', example: '.emi 500000 12 24' },
  { name: 'splitbill', category: 'Daily Utilities', description: 'Split an expense equally among friends', usage: '.splitbill <total> <people>', example: '.splitbill 12000 6' },
  { name: 'bmi', category: 'Daily Utilities', description: 'Calculate Body Mass Index and healthy weight range', usage: '.bmi <weight_kg> <height_cm>', example: '.bmi 70 175' },
  { name: 'age', category: 'Daily Utilities', description: 'Calculate exact age in years, months, and days', usage: '.age <YYYY-MM-DD>', example: '.age 2001-05-14' },
  { name: 'temp', category: 'Daily Utilities', description: 'Convert temperature between C, F, and K', usage: '.temp <value> <C|F|K>', example: '.temp 37 C' },
  { name: 'length', category: 'Daily Utilities', description: 'Convert meters, km, miles, feet, inches, cm', usage: '.length <val> <from> <to>', example: '.length 10 km mi' },
  { name: 'weight', category: 'Daily Utilities', description: 'Convert kg, g, lb, oz, ton', usage: '.weight <val> <from> <to>', example: '.weight 75 kg lb' },
  { name: 'area', category: 'Daily Utilities', description: 'Convert marla, kanal, sqft, sqm, acre', usage: '.area <val> <from> <to>', example: '.area 5 marla sqft' },
  { name: 'qr', category: 'Daily Utilities', description: 'Generate a scannable QR code image for any link/text', usage: '.qr <text or url>', example: '.qr https://whatsapp.com' },
  { name: 'worldclock', aliases: ['time'], category: 'Daily Utilities', description: 'Live current time for Karachi, Dubai, London, Riyadh, etc.', usage: '.worldclock [city]', example: '.worldclock Karachi' },
  { name: 'note', category: 'Daily Utilities', description: 'Save a quick personal note under a short key', usage: '.note <key> <content>', example: '.note wifi Pass@2026' },
  { name: 'notes', category: 'Daily Utilities', description: 'Read a saved note or list all saved notes', usage: '.notes [key]', example: '.notes wifi' },
  { name: 'delnote', category: 'Daily Utilities', description: 'Delete a saved note by key', usage: '.delnote <key>', example: '.delnote wifi' },
  { name: 'todo', category: 'Daily Utilities', description: 'Add a task to your daily to-do checklist', usage: '.todo <task>', example: '.todo Renew hosting plan' },
  { name: 'todos', category: 'Daily Utilities', description: 'View your open and completed to-do tasks', usage: '.todos', example: '.todos' },
  { name: 'done', category: 'Daily Utilities', description: 'Mark a to-do task completed by number', usage: '.done <number>', example: '.done 1' },
  { name: 'remind', category: 'Daily Utilities', description: 'Set a live WhatsApp reminder (10s / 5m / 1h)', usage: '.remind <10s|5m|1h> <message>', example: '.remind 10m Call client' },
  { name: 'poll', category: 'Daily Utilities', description: 'Create a clean multi-option poll for group decisions', usage: '.poll Question | Opt1 | Opt2', example: '.poll Meeting time? | 7 PM | 9 PM' },

  // ==================== 6. ISLAMIC & MESSAGING (18) ====================
  { name: 'ayat', aliases: ['ayah'], category: 'Islamic & Messaging', description: 'Daily Quranic verse with Arabic & translation', usage: '.ayat [number]', example: '.ayat' },
  { name: 'hadith', category: 'Islamic & Messaging', description: 'Authentic Hadith with source reference', usage: '.hadith', example: '.hadith' },
  { name: 'dua', category: 'Islamic & Messaging', description: 'Daily Masnoon Duas (morning, evening, travel, exam, sleep)', usage: '.dua [topic]', example: '.dua morning' },
  { name: 'sdua', aliases: ['safardua', 'safarkidua'], category: 'Islamic & Messaging', description: 'Safar Ki Dua (Arabic + Urdu) & daily 12:00 AM PKT group auto-send', usage: '.sdua [on|off|test|status]', example: '.sdua test' },
  { name: 'surah', category: 'Islamic & Messaging', description: 'Quick Surah info (verses, Makki/Madani, theme)', usage: '.surah <name or number>', example: '.surah 36' },
  { name: 'prayertime', aliases: ['namaztime', 'salah'], category: 'Islamic & Messaging', description: 'Daily 5-time Salah schedule for major cities', usage: '.prayertime <city>', example: '.prayertime Karachi' },
  { name: 'qibla', category: 'Islamic & Messaging', description: 'Qibla compass direction for city or coordinates', usage: '.qibla <city>', example: '.qibla Karachi' },
  { name: 'hijri', category: 'Islamic & Messaging', description: 'Display today’s Islamic Hijri date', usage: '.hijri', example: '.hijri' },
  { name: 'zakat', category: 'Islamic & Messaging', description: 'Calculate exact Zakat (2.5%) on wealth or gold', usage: '.zakat <amount>', example: '.zakat 500000' },
  { name: 'kalma', category: 'Islamic & Messaging', description: 'Read any of the Six Kalmas with translation', usage: '.kalma [1-6]', example: '.kalma 1' },
  { name: 'namaz', category: 'Islamic & Messaging', description: 'Quick Rakaat reference guide for all 5 daily prayers', usage: '.namaz', example: '.namaz' },
  { name: 'durood', category: 'Islamic & Messaging', description: 'Share Durood Ibrahim with translation', usage: '.durood', example: '.durood' },
  { name: 'vcard', aliases: ['contact'], category: 'Islamic & Messaging', description: 'Send a clickable WhatsApp contact card', usage: '.vcard <name> | <phone>', example: '.vcard M Usman Chachar | 923001234567' },
  { name: 'announce', category: 'Islamic & Messaging', description: 'Send a clean bordered announcement banner', usage: '.announce <title> | <body>', example: '.announce Notice | US MOD MD V2 Live' },
  { name: 'wame', category: 'Islamic & Messaging', description: 'Generate a direct wa.me click-to-chat link', usage: '.wame <phone> [message]', example: '.wame 923001234567 Salam' },
  { name: 'jid', category: 'Islamic & Messaging', description: 'Show the exact WhatsApp JID of this chat/sender', usage: '.jid', example: '.jid' },
  { name: 'react', category: 'Islamic & Messaging', description: 'React to a message with any emoji', usage: '.react <emoji>', example: '.react 💚' },
  { name: 'delete', aliases: ['del'], category: 'Islamic & Messaging', description: 'Delete the bot’s replied message in chat', usage: '.delete (reply to bot msg)', example: '.delete' },
  { name: 'say', aliases: ['echo'], category: 'Islamic & Messaging', description: 'Repeat a clean message via the bot', usage: '.say <message>', example: '.say US MOD MD V2 is fast!' },
];

export const COMMANDS_BY_CATEGORY: Record<CommandCategory, CommandDefinition[]> =
  COMMAND_CATEGORIES.reduce(
    (acc, cat) => {
      acc[cat] = COMMAND_CATALOG.filter((c) => c.category === cat);
      return acc;
    },
    {} as Record<CommandCategory, CommandDefinition[]>,
  );

export const COMMAND_MAP: Map<string, CommandDefinition> = (() => {
  const map = new Map<string, CommandDefinition>();
  for (const cmd of COMMAND_CATALOG) {
    map.set(cmd.name.toLowerCase(), cmd);
    if (cmd.aliases) {
      for (const alias of cmd.aliases) {
        map.set(alias.toLowerCase(), cmd);
      }
    }
  }
  return map;
})();
