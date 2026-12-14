import { lightMode } from "./check.js";
import { proto, getContentType } from "@whiskeysockets/baileys";

function config() {
  const {
    CHANNEL_JID: jid = "",
    CHANNEL_URL: url = "",
    CHANNEL_NAME: name = "",
    CHANNEL_FORWARD: enabled = "true",
  } = process.env;
  return {
    jid: /^[1-9]\d*@newsletter$/.test(jid) ? jid : null,
    name:
      name
        .trim()
        .replace(/[\r\n]+/g, " ")
        .slice(0, 100) || "RAM MINI BOT",
    url: /^https:\/\/(?:www\.)?whatsapp\.com\/channel\/[a-zA-Z0-9_-]+\/?$/.test(
      url,
    )
      ? url
      : "",
    enabled: enabled.toLowerCase() === "true",
  };
}

async function followUp(sock, to, text) {
  if (text)
    await sock
      .sendMessage(to, { text })
      .catch(() => console.warn("Channel link unavailable"));
}

// Generated content never inherits attribution from a command, quote or download.
export async function sendReply(sock, to, data, options) {
  // Supplying a thumbnail field prevents Baileys from invoking FFmpeg.
  if (lightMode() && data.video && data.jpegThumbnail === undefined)
    data = { ...data, jpegThumbnail: Buffer.alloc(0) };
  const { url, name } = config();
  const send = (content) => sock.sendMessage(to, content, options);
  if (!url) return send(data);
  const field =
    typeof data.text === "string"
      ? "text"
      : "image" in data || "video" in data || "document" in data
        ? "caption"
        : null;
  const footer = name + " · " + url;
  if (field) {
    const original = data[field] ?? "";
    if (original.includes(url)) return send(data);
    const value = original ? original + "\n\n" + footer : footer;
    if (value.length <= (field === "text" ? 65536 : 1024))
      return send({ ...data, [field]: value });
  } else if (!("audio" in data || "sticker" in data)) return send(data);
  const result = await send(data);
  await followUp(sock, to, footer);
  return result;
}

const allowed = new Set([
  "conversation",
  "extendedTextMessage",
  "imageMessage",
  "videoMessage",
  "audioMessage",
  "documentMessage",
]);
const recent = new Map();
function validId(id) {
  return /^[1-9]\d{0,9}$/.test(String(id)) && Number(id) <= 2147483647;
}
// Only the socket's direct newsletter upserts enter this cache. Never use a
// chat participant's quoted message, forwarded context or client message ID.
export function rememberPost(post) {
  const jid = config().jid;
  const id = post.key?.server_id;
  if (!jid || post.key?.remoteJid !== jid || !validId(id) || !post.message)
    return;
  const key = jid + "/" + id;
  recent.delete(key);
  if (!allowed.has(getContentType(post.message))) return;
  const bytes = proto.Message.encode(post.message).finish();
  if (bytes.length > 512 * 1024) return;
  if (recent.size >= (lightMode() ? 4 : 24))
    recent.delete(recent.keys().next().value);
  recent.set(key, bytes);
}

function findPost(node, jid, id) {
  if (!node || typeof node !== "object") return;
  const attrs = node.attrs || {};
  if (attrs.jid && attrs.jid !== jid) return;
  if (node.tag === "message") {
    if (String(attrs.server_id) !== id || (attrs.from && attrs.from !== jid))
      return;
    const bytes =
      Array.isArray(node.content) &&
      node.content.find((x) => x.tag === "plaintext")?.content;
    if (bytes instanceof Uint8Array && bytes.length <= 512 * 1024) {
      const message = proto.Message.decode(bytes);
      if (allowed.has(getContentType(message))) return message;
    }
    return;
  }
  if (Array.isArray(node.content))
    for (const child of node.content) {
      const found = findPost(child, jid, id);
      if (found) return found;
    }
}

export async function forwardPost(sock, to, id, reply) {
  const { jid, name, url, enabled } = config();
  if (!enabled || !jid) return reply("Channel forwarding is unavailable.");
  if (!validId(id)) return reply("Enter a numeric channel post ID.");
  let message;
  try {
    const cached = recent.get(jid + "/" + id);
    message = cached
      ? proto.Message.decode(cached)
      : findPost(await sock.newsletterFetchMessages(jid, 50, 0, 0), jid, id);
  } catch {
    console.warn("Channel post lookup failed");
  }
  if (!message) return reply("Could not verify that channel post.");
  const forward = {
    key: { remoteJid: jid, id, server_id: id, fromMe: false },
    message,
  };
  const contextInfo = {
    forwardedNewsletterMessageInfo: {
      newsletterJid: jid,
      newsletterName: name,
      serverMessageId: Number(id),
    },
  };
  try {
    return await sock.sendMessage(to, { forward, contextInfo });
  } catch {
    // Baileys regenerates standard forward metadata from the original content.
    const result = await sock.sendMessage(to, { forward });
    await followUp(sock, to, url && name + " · " + url);
    return result;
  }
}
