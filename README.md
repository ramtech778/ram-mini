# RAM MINI BOT

**𝗦𝗮𝗻𝗷𝗼𝘆 𝗧𝗲𝗰𝗵𝗫 ⚡** · Node.js 22 · default prefix `.`

This is an unofficial WhatsApp client. Linking a personal account can lead to account restrictions. Only save media you own or have permission to download. The bot cannot verify licensing. Keep private mode enabled unless you trust the people who can send it messages.

## NobleHost JavaScript panel

1. Select Node.js 22, 4096 MB RAM, 100% CPU and 25 GB storage. Deploy the root of `ramtech778/ram-mini` from `main` with persistent storage. Run **one instance**. No inbound port is needed.
2. Set install command `npm ci`. Set startup file `start.js` or startup command `npm start`. If only a shell command is available use `node start.js` after installation. Use a restart delay for panel crash recovery. Avoid endless restarts on exit code 2.
3. Provide current FFmpeg and yt-dlp on PATH. Set `AUTO_INSTALL=true` for an installation attempt on startup when missing. This needs write access, outbound package access, npm install scripts, Python 3.10+ with venv and pip. Some panels block binary downloads. In that case request host installation or use the optional API for downloads. FFmpeg is required for local conversions. Check versions with `npm run check`.
4. The linked account can issue owner commands. Optionally set `OWNER_NUMBER` in private panel variables for another trusted owner. Include the country code and digits only. Leave `PAIR_NUMBER` blank for interactive pairing. Where stdin is disabled, set this private variable to the number being linked.
5. Start the server. Enter the number at the prompt. On the phone open WhatsApp → Linked devices → Link a device → Link with phone number instead. Enter the private code from the console. Restrict console access and never share the code. Wait for “WhatsApp connected” and send `.menu` from the owner account.
6. Preserve `session/`, `session-backup/`, `session-old/`, `settings.json` and `media/` across updates. Keep authentication folders private, outside web roots and version control. They contain sensitive keys protected by local file permissions, without application-level encryption. Backups rotate on connection and every ten minutes. Missing or malformed credentials trigger local recovery. For logout, stop the bot and move all session folders to secure storage before relinking. Remove obsolete copies securely.

For a local setup run `npm ci`, optionally copy `.env.example` to `.env`, then run `npm run check`, `npm test` and `npm start`. The supervisor monitors worker heartbeats, logs health every five minutes and applies bounded exponential backoff to unexpected exits including connection closures. Error 428 can still occur if WhatsApp closes the connection. Check network access and linked devices before retrying. Repeated failures, logout and conflicting connections need operator attention.

## Commands

- `.menu` / `.help`, `.alive`, `.system`, `.uptime` / `.runtime`, `.ping`. Ping measures WhatsApp send latency. CPU is sampled process usage. Filesystem and RAM readings can differ from panel quotas.
- `.play`, `.song` and `.video` accept a title or link. `.movie` searches YouTube for a title or downloads a permitted link. `.lyrics` searches LRCLIB by title and artist. Use `.ytmp3`, `.ytmp4`, `.ig`, `.fb`, `.twitter`, `.tiktok` or `.mediafire` with a link. Incoming eligible messages containing supported links start downloads automatically. MediaFire public /file/ links send the original as a document.
- `.google`, `.github`, `.ytsearch`, `.weather`, `.qr`, `.shorturl`, `.translate en Bengali-text`. Reply to media with `.sticker`, `.toimg` or `.tomp3` (20 MiB input).
- Both owner and bot must be group admins for `.add 14155552671`, `.kick`, `.promote`, `.demote`, `.group open|close`, `.tagall` and `.hidetag`. Mention or reply to a member for role changes and removal.
- Owner toggles take `on` or `off` and apply globally. Use `.welcome`, `.goodbye`, `.autoreact`, `.autotyping`, `.autostatus`, `.autoread`, `.antilink` (WhatsApp invites) and `.antispam` (over six messages in ten seconds). Moderation requires bot admin rights and exempts owners and admins.
- Owner controls include `.private`, `.public`, `.restart`, `.setname`, `.setprefix`, `.block` and `.unblock` (direct chats). Reply to an MP4 with `.setmenu` or `.setalive`. See [media setup](media/README.md).
- The separate **Adult · opt-in** menu contains `.xnxx`, `.xvideo`, `.jilhub` and `.anyxxx`. The category is visible in the menu for all users, including Public Mode, with an 18+ warning. Requests are never automatic: commands are disabled by default, adults-only, owner-only and private-chat-only unless explicitly enabled; group delivery is blocked by default. The owner may explicitly use `.adultgroup on`/`.adultgroup off`, or set `ADULT_DOWNLOADS_ALLOW_GROUPS=true`, to control group use. Configure an authorized HTTPS POST provider with `DOWNLOAD_API` or the backward-compatible `xnxx_downlode_api` alias; no provider or secret is bundled.

## Download limits and privacy

One media job runs at a time, up to ten total including waiting jobs and one per sender. Low disk or memory can reject a job. There is no daily quota or media duration cap. The default 64 MiB transfer ceiling and 30-minute extractor timeout are configurable via `MAX_FILE_MB` and `DOWNLOAD_TIMEOUT_MS`. Adjust for host and WhatsApp limits. Downloads report queue, download, fallback and upload stages. Provider restrictions, sign-in requirements, changed HTML, network limits and unsupported codecs can prevent delivery. No DRM or login bypass is provided.

Optional fallback sends an HTTPS POST to `DOWNLOAD_API` with JSON fields `url` or `query`, `format` (mp3, mp4 or file) and `maxBytes`. Set `DOWNLOAD_KEY` for bearer authentication. The provider must return raw audio/mpeg, video/mp4 or application/octet-stream bytes without redirects. Use a trusted provider only. Commands can send links, searches and text to external services.

Tests use simulated WhatsApp messages and HTTP responses. The two local media tests skip when tools are absent. Verify pairing, reconnection, actual videos, group permissions and each provider with authorized samples on the host before enabling public mode.
