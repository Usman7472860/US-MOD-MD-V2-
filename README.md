# US MOD MD V2 — Fast Multi-Session WhatsApp MD Bot

<p align="center">
  <img src="./public/assets/us-mod-md-v2-owner-pic.jpg" alt="US MOD MD V2 — Owner M Usman Chachar" width="320" />
</p>

```text
BOT NAME  ~ US MOD MD V2
OWNER     ~ M USMAN CHACHAR
```

**US MOD MD V2** is a lightweight, ultra-fast **Multi-Session WhatsApp Multi-Device (MD) Bot** created by **M Usman Chachar**. Powered by Node.js, Express, `@whiskeysockets/baileys`, React, and Tailwind CSS, it is optimized for **low RAM, tiny disk storage, instant response**, and seamless deployment on **Bot-Hosting.net**, VPS, or cloud panels.

---

## Key Features

- **Multi-Session Pairing Portal**: Connect multiple WhatsApp numbers at once using **8-Digit Pairing Code** or **QR Code**.
- **Interactive Menu Cards**: `.menu`, `.allmenu`, `.alive`, and `.owner` send styled WhatsApp cards with the official **US MOD MD V2** Owner PNG artwork.
- **112 Essential Daily Commands (Zero Bloat)**:
  - **Core & Owner Control**: `.menu`, `.allmenu`, `.owner`, `.alive`, `.ping`, `.uptime`, `.info`, `.speed`, `.prefix`, `.mode`, `.setbotname`, `.sessions`, `.broadcast`
  - **Privacy & Status Automation**: `.vv`, `.vv2`, `.antiviewonce`, `.antidelete`, `.statusview`, `.statusreact`, `.setstatusemoji`, `.statussave`, `.autoread`, `.autotyping`, `.anticall`, `.block`, `.unblock`, `.setbio`
  - **All Group Management Commands**: `.kick`, `.add`, `.promote`, `.demote`, `.tagall`, `.hidetag`, `.everyone`, `.groupinfo`, `.setname`, `.setdesc`, `.mute`, `.unmute`, `.lock`, `.unlock`, `.link`, `.revoke`, `.antilink`, `.antispam`, `.antibadword`, `.welcome`, `.goodbye`, `.warn`, `.unwarn`, `.warnings`, `.admins`, `.leave`
  - **All-in-One Media Downloaders**: `.dl`, `.tiktok`, `.ttmp3`, `.ytmp4`, `.ytmp3`, `.play`, `.ig`, `.fb`, `.pin`, `.x`, `.statusdl`, `.statuslist`
  - **Daily Utilities & Islamic Essentials**: `.calc`, `.currency`, `.discount`, `.emi`, `.bmi`, `.age`, `.temp`, `.length`, `.weight`, `.area`, `.qr`, `.worldclock`, `.note`, `.todo`, `.remind`, `.poll`, `.ayat`, `.hadith`, `.dua`, `.prayertime`, `.qibla`, `.hijri`, `.zakat`, `.kalma`, `.vcard`, `.wame`

---

## Deploying on Bot-Hosting.net (Ultra-Light ~60 MB Storage)

1. Click **Download ZIP** in the US MOD MD V2 dashboard to download the pre-built `us-mod-md-v2.zip` (includes compiled `dist/` + lean 6-package `package.json` — no Vite, no Firebase SDK, no esbuild needed!).
2. In your **Bot-Hosting.net** panel → **Files**, delete old `node_modules` and old files first (keep `.wa_sessions` if you want to preserve paired sessions), then upload & **Unarchive** the new ZIP.
3. In the **Startup** tab, select **Node.js 22+**.
4. Keep the default start command (`npm install --no-fund --no-audit --legacy-peer-deps && exec npm start`) — installs only 6 tiny packages in ~10 seconds and boots `node server.ts` instantly on `0.0.0.0:$SERVER_PORT` with under 100 MB storage.
5. Open your `*.apps.bot-hosting.cloud` URL to pair via **8-Digit Pair Code** or **QR Code**.

---

## Google Search & GitHub Visibility Tips

To make your **US MOD MD V2** repository appear in Google Search:
- Keep the repository visibility set to **Public** on GitHub.
- In your GitHub repo **About** section (top-right gear icon), set the **Description** to:
  `US MOD MD V2 — Fast Multi-Session WhatsApp MD Bot by M Usman Chachar with 8-Digit Pairing Code, .vv View-Once Unlock, Anti-Delete, Group Management & Media Downloader.`
- Add these **GitHub Topics**:
  `us-mod-md-v2`, `whatsapp-bot`, `whatsapp-md-bot`, `baileys-whatsapp-bot`, `m-usman-chachar`, `bot-hosting-net`, `whatsapp-multi-device`, `whatsapp-downloader`
- Paste your live Bot-Hosting.net URL in the repo **Website** field and star/share the repo link so Google indexes it quickly.
