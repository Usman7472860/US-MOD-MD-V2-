# US MOD MD V2 — Lite Fast Multi-Session WhatsApp Bot

**Owner:** M Usman Chachar  
**Engine:** Node.js + Express + Baileys (`@whiskeysockets/baileys`) + React + Tailwind CSS

Built specifically for **low RAM, tiny disk storage, and ultra-fast response on Bot-Hosting.net**.

## Essential Command Suite (~112 Fast Commands, Zero Bloat)
- **Core & Owner Control**: `.menu`, `.allmenu`, `.owner`, `.alive`, `.ping`, `.uptime`, `.info`, `.speed`, `.prefix`, `.mode`, `.setbotname`, `.sessions`, `.broadcast`
- **Horizontal Interactive Menu Cards**: `.menu`, `.allmenu`, `.alive`, and `.owner` deliver horizontal swipeable WhatsApp cards featuring the official **US MOD MD V2** Owner PNG artwork.
- **Privacy & Status Suite**: `.vv`, `.vv2`, `.antiviewonce`, `.antidelete`, `.statusview`, `.statusreact`, `.setstatusemoji`, `.statussave`, `.autoread`, `.autotyping`, `.anticall`, `.block`, `.unblock`, `.setbio`
- **All Group Management Commands**: `.kick`, `.add`, `.promote`, `.demote`, `.tagall`, `.hidetag`, `.everyone`, `.groupinfo`, `.setname`, `.setdesc`, `.mute`, `.unmute`, `.lock`, `.unlock`, `.link`, `.revoke`, `.antilink`, `.antispam`, `.antibadword`, `.welcome`, `.goodbye`, `.warn`, `.unwarn`, `.warnings`, `.admins`, `.leave`
- **All Media Downloaders**: `.dl`, `.tiktok`, `.ttmp3`, `.ytmp4`, `.ytmp3`, `.play`, `.ig`, `.fb`, `.pin`, `.x`, `.statusdl`, `.statuslist`
- **Daily Utilities & Islamic Essentials**: `.calc`, `.currency`, `.discount`, `.emi`, `.bmi`, `.age`, `.temp`, `.length`, `.weight`, `.area`, `.qr`, `.worldclock`, `.note`, `.todo`, `.remind`, `.poll`, `.ayat`, `.hadith`, `.dua`, `.prayertime`, `.qibla`, `.hijri`, `.zakat`, `.kalma`, `.vcard`, `.wame`

## Deploying on Bot-Hosting.net (Pterodactyl Node.js Panel)
1. Click **Download ZIP** in the dashboard to download `us-mod-md-v2.zip`.
2. Open your **Bot-Hosting.net** panel → **Files** → upload and **Unarchive** the ZIP in the root folder.
3. In the **Startup** tab select **Node.js 22+**.
4. Set the startup command to:
   ```bash
   npm install && npm run build && NODE_ENV=production npx tsx server.ts
   ```
5. The server automatically binds `process.env.SERVER_PORT` or `process.env.PORT` (defaults to `3000` locally).
6. Open your Bot-Hosting.net IP:Port in your browser to pair via **8-Digit Pair Code** or **QR Code**!
