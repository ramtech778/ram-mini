# RAM MINI BOT

**𝗦𝗮𝗻𝗷𝗼𝘆 𝗧𝗲𝗰𝗵𝗫 ⚡** · Node.js 22 · default prefix `.`

This is an unofficial WhatsApp client. Linking a personal account can lead to account restrictions. Only save media you own or have permission to download. The bot cannot verify licensing. Keep private mode enabled unless you trust the people who can send it messages.

## Bot-Hosting.net • 256–512 MB

1. Select Node.js 22. Extract the project files in the server root so `package.json` sits beside `start.js`. Preserve existing session folders and settings. Install dependencies with `npm ci --omit=dev`.
2. Copy `.env.example` to `.env` on the host or use private panel variables. If you already have a configuration, merge the following settings and enter your provider details. Never commit private keys.
3. Run `npm run check` to check configuration without contacting providers. Select `start.js` as the main file or use `node start.js`. Run one instance. This enables restart supervision without keeping npm running. Enter your WhatsApp number at the prompt or set `PAIR_NUMBER` privately if stdin is unavailable.
4. Try `.menu`, `.alive` and an authorized `.video` link. Supported incoming links from permitted users trigger downloads automatically. Use explicit commands for your own outgoing messages. Private mode and the cinema access setting still apply.

```dotenv
LIGHT_MODE=true
AUTO_INSTALL=false
MAX_FILE_MB=32
DOWNLOAD_TIMEOUT_MS=120000
DOWNLOAD_API=
DOWNLOAD_KEY=
BACKUP_DOWNLOAD_API=
BACKUP_DOWNLOAD_KEY=
```

Light mode skips FFmpeg, Python, yt-dlp, local tool installation, video thumbnail generation and WhatsApp history sync. The supervisor sets a 96 MiB V8 old-space limit for the worker. The supervisor, native memory and media buffers use additional RAM. Monitor actual panel usage and prefer 512 MB for busy groups.

Menu, Alive, group management, TMDB, AniList and authorized direct movie sources remain available. The Python Movie Box resolver is skipped. Cinema files retain size and SHA-256 checks and use Baileys for MP4 metadata. Local conversions `.sticker`, `.toimg` and `.tomp3` require full mode. Use `.play` or `.ytmp3` for provider-supported audio.

### Download API contract

Configure at least one trusted HTTPS endpoint. No provider account or API keys are bundled. Both endpoints must accept an HTTPS POST with a JSON body. Each key is sent only to its own endpoint as `Authorization: Bearer …`. Leave it blank if the endpoint requires no authentication. Redirects are rejected.

| Field | Meaning |
| --- | --- |
| `url` or `query` | Supported media link or title search |
| `format` | `mp4` for video, `mp3` for audio or `file` for MediaFire |
| `quality` | `auto` asks for the best compatible quality within the size limit |
| `maxBytes` | Maximum response size in bytes |

YouTube, Instagram, Facebook, TikTok, X/Twitter and MediaFire depend on provider support and authorization. Return HTTP 200 with raw bytes of type `video/mp4`, `audio/mpeg` or `application/octet-stream` respectively. MediaFire may include a filename via Content-Disposition. JSON link responses, HTML and partial responses are unsupported. Include an accurate Content-Length when available.

The bot streams the response to a private temporary file and checks transfer size, declared length and MP4 video metadata or MP3 header. Failed requests, timeouts and invalid media trigger backup automatically. Timeout applies per provider. A WhatsApp send failure does not repeat the download. Job files are removed after success or failure. Both providers may receive the link or search. A missing length and checksum can prevent detection of a truncated response.

Set `KNIGHTBOT_API_KEY` only to opt into the existing KnightBot adapter as a final fallback for supported MP3 and MP4 requests. It sends the link or audio search to knightbotapi.stream, accepts only same-origin download URLs and keeps the key off the media request. MediaFire uses the two configured POST providers only.

## Full mode • Pterodactyl and NobleHost JavaScript panels

Set `LIGHT_MODE=false` for the local tool workflow. Existing installations without this variable retain full mode.

1. Select Node.js 22, 4096 MB RAM, 100% CPU and 25 GB storage. Deploy the root of `ramtech778/ram-mini` from `main` with persistent storage. Run **one instance**. No inbound port is needed.
2. Set install command `npm ci`. Set startup file `start.js` or startup command `npm start`. If only a shell command is available use `node start.js` after installation. Use a restart delay for panel crash recovery. Avoid endless restarts on exit code 2.
3. Provide current FFmpeg and yt-dlp on PATH. Set `AUTO_INSTALL=true` for an installation attempt on startup when missing. This needs write access, outbound package access, npm install scripts, Python 3.10+ with venv and pip. Some panels block binary downloads. In that case request host installation or use the optional API for downloads. FFmpeg is required for local conversions. Check versions with `npm run check`.
4. The linked account can issue owner commands. Optionally set `OWNER_NUMBER` in private panel variables for another trusted owner. Include the country code and digits only. Leave `PAIR_NUMBER` blank for interactive pairing. Where stdin is disabled, set this private variable to the number being linked.
5. Start the server. Enter the number at the prompt. On the phone open WhatsApp → Linked devices → Link a device → Link with phone number instead. Enter the private code from the console. Restrict console access and never share the code. Wait for “WhatsApp connected” and send `.menu` from the owner account.
6. Preserve `session/`, `session-backup/`, `session-old/`, `settings.json` and `media/` across updates. Keep authentication folders private, outside web roots and version control. They contain sensitive keys protected by local file permissions, without application-level encryption. Backups rotate on connection and every ten minutes. Missing or malformed credentials trigger local recovery. For logout, stop the bot and move all session folders to secure storage before relinking. Remove obsolete copies securely.

For a local setup run `npm ci`, optionally copy `.env.example` to `.env`, then run `npm run check`, `npm test` and `npm start`. The supervisor monitors worker heartbeats, logs health every five minutes and applies bounded exponential backoff to unexpected exits including connection closures. Error 428 can still occur if WhatsApp closes the connection. Check network access and linked devices before retrying. Repeated failures, logout and conflicting connections need operator attention.

## Commands

- `.menu` / `.help`, `.alive`, `.system`, `.uptime` / `.runtime`, `.ping`. Ping measures WhatsApp send latency. CPU is sampled process usage. Filesystem and RAM readings can differ from panel quotas.
- `.play`, `.song` and `.video` accept a title or link. `.searchvideo` searches YouTube for a title or downloads a permitted link. `.lyrics` searches LRCLIB by title and artist. Use `.ytmp3`, `.ytmp4`, `.ig`, `.fb`, `.twitter`, `.tiktok` or `.mediafire` with a link. Incoming eligible messages containing supported links start downloads automatically. MediaFire public /file/ links send the original as a document.
- `.google`, `.github`, `.ytsearch`, `.weather`, `.qr`, `.shorturl`, `.translate en Bengali-text`. Reply to media with `.sticker`, `.toimg` or `.tomp3` (20 MiB input).
- Both owner and bot must be group admins for `.add 14155552671`, `.kick`, `.promote`, `.demote`, `.group open|close`, `.tagall` and `.hidetag`. Mention or reply to a member for role changes and removal.
- Owner toggles take `on` or `off` and apply globally. Use `.welcome`, `.goodbye`, `.autoreact`, `.autotyping`, `.autostatus`, `.autoread`, `.antilink` (WhatsApp invites) and `.antispam` (over six messages in ten seconds). Moderation requires bot admin rights and exempts owners and admins.
- Owner controls include `.private`, `.public`, `.restart`, `.setname`, `.setprefix`, `.block` and `.unblock` (direct chats). Reply to an MP4 with `.setmenu` or `.setalive`. See [media setup](media/README.md).
- The separate **Adult · opt-in** menu contains `.xnxx`, `.xvideo`, `.jilhub` and `.anyxxx`. The category is visible in the menu for all users, including Public Mode, with an 18+ warning. Requests are never automatic: commands are disabled by default, adults-only, owner-only and private-chat-only unless explicitly enabled; group delivery is blocked by default. The owner may explicitly use `.adultgroup on`/`.adultgroup off`, or set `ADULT_DOWNLOADS_ALLOW_GROUPS=true`, to control group use. Configure an authorized HTTPS POST provider with `DOWNLOAD_API` or the backward-compatible `xnxx_downlode_api` alias; no provider or secret is bundled.

## Download limits and privacy

One media job runs at a time, up to ten total in full mode or three in light mode including waiting jobs and one per sender. Low disk or memory can reject a job. There is no daily quota or media duration cap. The full-mode default 64 MiB transfer ceiling and 30-minute extractor timeout are configurable via `MAX_FILE_MB` and `DOWNLOAD_TIMEOUT_MS`. Adjust for host and WhatsApp limits. Downloads report queue, download, fallback and upload stages. Provider restrictions, sign-in requirements, changed HTML, network limits and unsupported codecs can prevent delivery. No DRM or login bypass is provided.

Full mode first tries local extraction, then the same primary and backup API contract. Commands can send links, searches and text to external services.

Tests use simulated WhatsApp messages and HTTP responses. Local tool-dependent tests skip when tools are absent. Verify pairing, reconnection, actual videos, group permissions and each provider with authorized samples on the host before enabling public mode.

## Cinema and anime

| Command | Example |
| --- | --- |
| Movie | `.movie The Morning Alarm` |
| TV | `.tv Series Name \| 1 \| 2` |
| TV by TMDB ID | `.episode 123 1 2` |
| Anime | `.anime Anime Name \| 2` |
| Anime film | `.animemovie Anime Movie Name` |

The cinema commands are public even in private mode. Set `MOVIES_PUBLIC=false` to follow the normal bot mode. Movie access does not grant any administrative permissions. There is no extra daily quota. The shared download queue still applies.

**Pterodactyl in full mode** — Use a Node 22 egg with persistent storage and FFmpeg on PATH. Run `npm ci` in the project root, then use `node start.js` as the startup command or `start.js` as the main file. Use the panel's private variables or a protected `.env` file. Run `npm run check` and `npm test`. The Python adapter is optional. The built-in public-domain files and other direct sources work without Python.

Two Library of Congress editions with the Public Domain Mark are bundled as verified catalog entries. Try `.movie The Morning Alarm` (1896) or `.movie Newark Athlete No. 1` (1891). Both use the [Internet Archive](https://archive.org/) and need outbound HTTPS. No files are stored permanently.

Set `TMDB_TOKEN` to a TMDB API read access token for other movie and TV searches. AniList uses its public GraphQL endpoint. When no approved download works, the bot checks TMDB watch-provider listings for `WATCH_REGION` (two-letter country code, default IN), or checks streaming links returned by AniList. TV results describe the season. Access, payment and local availability depend on the service. Unreachable links are omitted. TMDB data is used without endorsement or certification by TMDB. Watch-provider availability is supplied by JustWatch.

### Approved providers

[Movie Box at 51b8e46](https://github.com/parthmax2/movie-box/tree/51b8e4648cca6d7a3e4da25d93ebacbb9d028f82) is an unofficial Python client. Its file metadata does not establish rights. Its [disclaimer](https://github.com/parthmax2/movie-box/blob/51b8e4648cca6d7a3e4da25d93ebacbb9d028f82/DISCLAIMER.md) assigns that responsibility to the operator. Enable a source only after checking both download and redistribution rights for the exact edition, territory and audience.

For Movie Box, install Python 3.10+ and the inspected revision in a virtual environment on a panel that allows Python and Git.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install 'git+https://github.com/parthmax2/movie-box.git@51b8e4648cca6d7a3e4da25d93ebacbb9d028f82'
```

Set `MOVIEBOX_PYTHON=.venv/bin/python` and `MOVIEBOX_ENABLED=true`. Set `ENABLE_AUTHORIZED_MEDIA=true` for operator-approved sources. Store permissions in the ignored `movie-rights.json` or point `MOVIE_RIGHTS_FILE` to a private file outside the checkout. Keep secrets out of URLs shared publicly.

The following template uses placeholders. Replace every value with verified records from the rights holder. Omit unused fields.

```json
{
  "movie:TMDB_ID": {
    "authorized": true,
    "rights": "Permission reference and scope",
    "expires": "2030-01-01T00:00:00Z",
    "subject": "MOVIE_BOX_SUBJECT_ID",
    "files": [
      {"id":"FILE_ID","host":"APPROVED_CDN_HOST","bytes":12345,"sha256":"EXPECTED_SHA256"}
    ],
    "alternatives": [
      {"url":"PUBLIC_HTTPS_MP4_URL","height":720,"bytes":12345,"sha256":"EXPECTED_SHA256","public":true}
    ],
    "provider": {"height":720,"bytes":12345,"sha256":"EXPECTED_SHA256","public":false}
  }
}
```

- Keys use `movie:TMDB_ID`, `tv:TMDB_ID:SEASON:EPISODE`, `anime:ANILIST_ID:EPISODE`, `anime:ANILIST_ID` for films or `archive:ARCHIVE_IDENTIFIER` for the two built-in editions. Each episode requires its own approval. Hashes are lowercase hexadecimal. Use trusted original files and `sha256sum` to check them.
- Movie Box runs first for approved subjects with pinned file IDs, hosts, sizes and hashes. Missing dependencies, restrictions, timeouts, mismatches and incomplete files trigger fallback. The existing `MEDIA_PROVIDER_URL` setting supplies the base for `/embed/download/{kind}/{id}/…` when the entry includes `provider`. It must return a direct MP4 matching the recorded size and digest. HTML embeds and unverified default domains are excluded.
- Within a provider, the bot prefers the highest resolution that fits `MAX_FILE_MB`. It checks transfer size, SHA-256 and either Baileys video metadata in light mode or FFmpeg video packet parsing in full mode before delivery. Each failed transfer gets one retry with a fresh file. `DOWNLOAD_TIMEOUT_MS` applies to each transfer. Only fallback URLs explicitly marked public and free of query strings and fragments are shared. Signed URLs stay private. Oversized public files require enough temporary space for verification and are delivered by link only.
- Confirm the exact ID before adding a title. Title searches can return similarly named releases. On a blocked metadata endpoint, use the numeric ID for an already approved entry. Retain the catalog and virtual environment across redeployments.

## WhatsApp Channel replies

Set these values in the hosting panel or private `.env` file and restart the bot.

```dotenv
CHANNEL_JID=
CHANNEL_NAME=RAM MINI BOT
CHANNEL_URL=
CHANNEL_FORWARD=true
```

Use the channel's numeric JID ending in `@newsletter` and its official HTTPS WhatsApp channel invite URL. Copy the channel link itself without tracking parameters or a post number. Use the actual channel name. The JID and invite code are different identifiers. Confirm they belong to the same channel before enabling forwarding.

- Generated replies such as menu, alive, text, images, videos, documents and download updates include the configured name and link. Audio, stickers and long captions use a separate link message. A missing or invalid URL leaves ordinary replies unchanged. Reactions and moderation actions do not receive links.
- To forward a real post, the owner can send `.channel 123` in the destination chat, replacing 123 with the numeric server post ID from the channel post link. The linked account must have access to the channel. The bot checks up to 24 (four in light mode) recent direct channel posts held in memory, then requests up to 50 channel updates from WhatsApp. Only a matching server ID and supported post content can be forwarded. Quoted messages and user-supplied forwarding labels cannot supply attribution.
- Set `CHANNEL_FORWARD=false` to disable channel forwarding while retaining the link on generated replies. Leave `CHANNEL_URL` blank to remove that link. If a channel-attributed send fails, the bot retries once as an ordinary forward and sends the configured link separately. If the original post cannot be verified, the bot sends a text notice instead.
- Baileys 7.2.2 serialization is covered by `npm test`. Client rendering, access to channel history and delivery of older media depend on WhatsApp. After setup, check `.menu`, `.alive`, an audio download and a known `.channel` post in a private test chat.
