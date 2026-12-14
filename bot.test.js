import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import { Readable } from "node:stream";
import { spawnSync } from "node:child_process";
import { link, detect, queue, streamTo, download, run } from "./download.js";
import { backup, restore } from "./session.js";
const original = process.cwd(),
  root = fs.mkdtempSync(os.tmpdir() + "/ram-test-");
process.chdir(root);
fs.mkdirSync(".work");
fs.mkdirSync("media");
test.after(() => {
  process.chdir(original);
  fs.rmSync(root, { recursive: true, force: true });
});
const { handle, cfg, phone, menu } = await import("./commands.js");
const sent = [],
  sender = "14155552671@s.whatsapp.net";
const sock = {
  sendPresenceUpdate: async () => {},
  user: { id: sender },
  sendMessage: async (j, data) => sent.push(data),
  groupMetadata: async () => ({
    participants: [{ id: sender, admin: "admin" }],
  }),
};
let seq = 0;
function message(text, fromMe = true, remoteJid = sender) {
  return {
    key: { remoteJid, id: String(++seq), fromMe },
    message: { conversation: text },
  };
}
const ask = async (...args) => {
  await handle(sock, message(...args));
  return sent.at(-1);
};
test("international validation", () => {
  assert.equal(phone("+14155552671"), "14155552671");
  for (const bad of [
    "+999000000000",
    "+01234",
    "123not456",
    "1234567890123456",
  ])
    assert.equal(phone(bad), undefined);
});
test("supported links, hostile lookalikes and embedded link detection", () => {
  for (const host of [
    "youtu.be",
    "www.youtube.com",
    "instagram.com",
    "facebook.com",
    "fb.watch",
    "tiktok.com",
    "twitter.com",
    "x.com",
    "www.mediafire.com",
  ])
    assert.ok(link("https://" + host + "/abc"));
  for (const input of [
    "https://x.com.example.org",
    "https://x.com@localhost",
    "file:///etc/passwd",
    "https://a@x.com",
    "https://x.com:8443",
  ])
    assert.ok(!link(input));
  assert.equal(detect("See https://x.com/a!"), "https://x.com/a");
  assert.equal(detect("See https://xnxx.com/example"), undefined);
});
test("menu, duplicate suppression and status with media", async () => {
  const m = message(".menu");
  await handle(sock, m);
  const count = sent.length;
  await handle(sock, m);
  assert.equal(sent.length, count);
  assert.equal(sent.at(-1).text, menu());
  assert.match(menu(), /Adult · opt-in/);
  for (const name of ["xnxx", "xvideo", "jilhub", "anyxxx"])
    assert.ok(menu().includes(cfg.prefix + name));
  assert.match(menu(), /18\+ AGE NOTICE/);
  const previousMode = cfg.mode;
  cfg.mode = "public";
  await handle(sock, message(".menu", false));
  assert.match(sent.at(-1).text, /Adult · opt-in/);
  cfg.mode = previousMode;
  for (const name of ["menu", "alive"]) {
    fs.writeFileSync("media/" + name + ".mp4", "fixture");
    const r = await ask("." + name);
    assert.equal(r.video.url, "media/" + name + ".mp4");
    if (name === "alive")
      for (const metric of [
        "CPU",
        "RAM",
        "Disk",
        "Uptime",
        "Ping",
        "Node.js",
        "IST",
      ])
        assert.ok(r.caption.includes(metric));
  }
});
test("private mode, admin checks, toggles and prefix", async () => {
  process.env.OWNER_NUMBER = "";
  const n = sent.length;
  await ask(".menu", false);
  assert.equal(sent.length, n);
  await ask(".public");
  assert.match((await ask(".restart", false)).text, /Owner/);
  for (const cmd of [
    "autoread",
    "autotyping",
    "autoreact",
    "autostatus",
    "welcome",
    "goodbye",
    "antispam",
    "antilink",
  ]) {
    await ask("." + cmd + " on");
    assert.equal(cfg[cmd], true);
    await ask("." + cmd + " off");
  }
  const group = "123@g.us";
  assert.deepEqual((await ask(".hidetag hi", true, group)).mentions, [sender]);
  sock.groupMetadata = async () => ({ participants: [] });
  assert.match((await ask(".add +14155552671", true, group)).text, /admins/);
  await ask(".setprefix !");
  assert.ok(menu().includes("!alive"));
  await ask("!setprefix .");
});
test("Adult delivery remains blocked in groups", async () => {
  const previousMode = cfg.mode;
  const previousEnabled = process.env.ADULT_DOWNLOADS_ENABLED;
  const previousUsers = process.env.ADULT_DOWNLOADS_ALLOW_OTHER_USERS;
  cfg.mode = "public";
  process.env.ADULT_DOWNLOADS_ENABLED = "true";
  process.env.ADULT_DOWNLOADS_ALLOW_OTHER_USERS = "true";
  try {
    const result = await ask(".xnxx sample", false, "123@g.us");
    assert.match(result.text, /private-chat only/);
  } finally {
    cfg.mode = previousMode;
    if (previousEnabled === undefined)
      delete process.env.ADULT_DOWNLOADS_ENABLED;
    else process.env.ADULT_DOWNLOADS_ENABLED = previousEnabled;
    if (previousUsers === undefined)
      delete process.env.ADULT_DOWNLOADS_ALLOW_OTHER_USERS;
    else process.env.ADULT_DOWNLOADS_ALLOW_OTHER_USERS = previousUsers;
  }
});
test("owner can explicitly toggle Adult group opt-in", async () => {
  const previous = cfg.adultGroups;
  try {
    assert.match((await ask(".adultgroup on")).text, /Adult group use · on/);
    assert.equal(cfg.adultGroups, true);
    assert.match((await ask(".adultgroup off")).text, /Adult group use · off/);
    assert.equal(cfg.adultGroups, false);
  } finally {
    if (previous === undefined) delete cfg.adultGroups;
    else cfg.adultGroups = previous;
  }
});
test("queue serializes jobs and cleans after failure", async () => {
  const order = [],
    reply = async () => {};
  await Promise.all([
    queue("a", reply, async (dir) => {
      order.push(1);
      await new Promise((r) => setTimeout(r, 20));
      order.push(2);
      throw Error("fixture");
    }).catch(() => {}),
    queue("b", reply, async () => order.push(3)),
  ]);
  assert.deepEqual(order, [1, 2, 3]);
  assert.deepEqual(fs.readdirSync(".work"), []);
  await assert.rejects(streamTo(Readable.from([Buffer.alloc(8)]), "over", 4));
});
test("session backup recovery and revoked session guard", () => {
  restore();
  const c = {
    account: {},
    me: { id: sender },
    noiseKey: { private: "fake" },
    signedIdentityKey: { private: "fake" },
  };
  fs.writeFileSync("session/creds.json", JSON.stringify(c));
  backup();
  fs.writeFileSync("session/creds.json", "broken");
  restore();
  assert.deepEqual(JSON.parse(fs.readFileSync("session/creds.json")), c);
  fs.writeFileSync("session/revoked", "");
  assert.throws(restore);
});
test("API fallback after extractor failure", async (t) => {
  cinemaEnv(t, { LIGHT_MODE: "false" });
  const path = process.env.PATH;
  process.env.PATH = root;
  process.env.DOWNLOAD_API = "https://provider.invalid/api";
  t.mock.method(global, "fetch", async (url, opt) => {
    assert.equal(JSON.parse(opt.body).format, "mp3");
    return new Response("ID3fixture", {
      headers: { "Content-Type": "audio/mpeg" },
    });
  });
  try {
    await queue(
      "c",
      async () => {},
      (dir) =>
        download(
          "song",
          "sample",
          dir,
          async () => {},
          async (data) =>
            assert.equal(fs.readFileSync(data.audio.url, "utf8"), "ID3fixture"),
        ),
    );
    assert.equal(fetch.mock.callCount(), 1);
  } finally {
    process.env.PATH = path;
    delete process.env.DOWNLOAD_API;
  }
});
test("Adult downloader accepts the xnxx_downlode_api alias", async (t) => {
  process.env.xnxx_downlode_api = "https://adult-provider.invalid/api";
  t.mock.method(global, "fetch", async (url, opt) => {
    assert.equal(url, process.env.xnxx_downlode_api);
    assert.equal(JSON.parse(opt.body).format, "mp4");
    return new Response("adult-fixture", {
      headers: { "Content-Type": "video/mp4" },
    });
  });
  try {
    await queue(
      "adult-alias",
      async () => {},
      (dir) =>
        download(
          "xnxx",
          "authorized sample",
          dir,
          async () => {},
          async (data) =>
            assert.equal(
              fs.readFileSync(data.video.url, "utf8"),
              "adult-fixture",
            ),
        ),
    );
    assert.equal(fetch.mock.callCount(), 1);
  } finally {
    delete process.env.xnxx_downlode_api;
  }
});
test(
  "real FFmpeg conversion of generated tone",
  { skip: spawnSync("ffmpeg", ["-version"]).status !== 0 },
  async () => {
    await run(
      "ffmpeg",
      ["-f", "lavfi", "-i", "sine=frequency=440:duration=0.2", "tone.mp3"],
      root,
    );
    assert.ok(fs.statSync("tone.mp3").size > 100);
  },
);
test("MediaFire page and file with mocked HTTP responses", async (t) => {
  cinemaEnv(t, { LIGHT_MODE: "false" });
  t.mock.method(global, "fetch", async (url) =>
    String(url).includes("download42.")
      ? new Response("data")
      : new Response(
          '<a href="https://download42.mediafire.com/path/example.pdf">',
        ),
  );
  let result;
  await queue(
    "d",
    async () => {},
    (dir) =>
      download(
        "mediafire",
        "https://www.mediafire.com/file/id/example.pdf/file",
        dir,
        async () => {},
        async (data) => {
          result = data.fileName;
          assert.equal(fs.readFileSync(data.document.url, "utf8"), "data");
        },
      ),
  );
  assert.equal(result, "example.pdf");
});
test("moderation deletes invites from non-admins and repeated spam", async () => {
  const group = "321@g.us",
    user = "123@lid";
  sock.groupMetadata = async () => ({
    participants: [{ id: sender, admin: "admin" }, { id: user }],
  });
  cfg.antilink = true;
  cfg.antispam = true;
  for (let i = 0; i < 7; i++) {
    const m = message(
      i ? "test" : "https://chat.whatsapp.com/example",
      false,
      group,
    );
    m.key.participant = user;
    await handle(sock, m);
    if (i === 0 || i === 6) assert.equal(sent.at(-1).delete, m.key);
  }
});
test("admin actions and utilities", async (t) => {
  const group = "321@g.us";
  let action;
  sock.groupParticipantsUpdate = async (j, ids, op) => {
    action = op;
    return [{ status: "200" }];
  };
  sock.groupSettingUpdate = async (j, op) => (action = op);
  await ask(".add +14155552671", true, group);
  assert.equal(action, "add");
  for (const cmd of ["kick", "promote", "demote"]) {
    const m = message("", true, group);
    m.message = {
      extendedTextMessage: {
        text: "." + cmd,
        contextInfo: { mentionedJid: ["123@lid"] },
      },
    };
    await handle(sock, m);
    assert.equal(action, cmd === "kick" ? "remove" : cmd);
  }
  await ask(".group close", true, group);
  assert.equal(action, "announcement");
  assert.match((await ask(".tagall", true, group)).text, /@14155552671/);
  assert.ok((await ask(".qr test")).image.length);
  for (const c of ["google", "ytsearch", "github"])
    assert.match((await ask("." + c + " example")).text, /https:/);
  t.mock.method(
    global,
    "fetch",
    async (url) =>
      new Response(
        String(url).includes("lrclib")
          ? '[{"plainLyrics":"example"}]'
          : String(url).includes("translated")
            ? '{"responseData":{"translatedText":"example"}}'
            : "example",
      ),
  );
  for (const c of [
    "lyrics title",
    "weather city",
    "shorturl https://example.org",
    "translate en sample",
  ])
    assert.match((await ask("." + c)).text, /example/);
});
test(
  "yt-dlp selects and extracts audio from a local authorized fixture",
  {
    skip: ["ffmpeg", "yt-dlp"].some(
      (x) =>
        spawnSync(x, [x === "ffmpeg" ? "-version" : "--version"]).status !== 0,
    ),
  },
  async () => {
    await run(
      "ffmpeg",
      ["-f", "lavfi", "-i", "sine=frequency=330:duration=0.3", "fixture.m4a"],
      root,
    );
    fs.writeFileSync(
      "info.json",
      JSON.stringify({
        id: "fixture",
        title: "fixture",
        extractor: "generic",
        extractor_key: "Generic",
        webpage_url: "https://example.invalid",
        formats: [
          {
            format_id: "audio",
            ext: "m4a",
            vcodec: "none",
            acodec: "aac",
            url: "file://" + root + "/fixture.m4a",
          },
        ],
      }),
    );
    await run(
      "yt-dlp",
      [
        "--ignore-config",
        "--enable-file-urls",
        "--load-info-json",
        "info.json",
        "--format-sort",
        "filesize:67108864",
        "--postprocessor-args",
        "ffmpeg:-threads 1",
        "--js-runtimes",
        "node",
        "-f",
        "ba/b",
        "-x",
        "--audio-format",
        "mp3",
        "-o",
        "result.%(ext)s",
      ],
      root,
    );
    assert.ok(fs.statSync("result.mp3").size > 100);
  },
);

import { createHash } from "node:crypto";
import { deliver, rights } from "./cinema.js";
import { movieCommand } from "./movies.js";
function cinemaEnv(t, values) {
  for (const [key, val] of Object.entries(values)) {
    const previous = process.env[key];
    process.env[key] = val;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
}
function fixture() {
  const r = spawnSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=size=128x96:duration=0.4",
    "-movflags",
    "frag_keyframe+empty_moov",
    "-f",
    "mp4",
    "pipe:1",
  ]);
  assert.equal(r.status, 0);
  const data = r.stdout;
  return {
    data,
    pin: {
      bytes: data.length,
      height: 96,
      sha256: createHash("sha256").update(data).digest("hex"),
    },
  };
}
const needsFFmpeg = { skip: spawnSync("ffmpeg", ["-version"]).status !== 0 };
test("movie commands are public without enabling other private commands", async (t) => {
  cinemaEnv(t, { MOVIES_PUBLIC: "true" });
  const before = cfg.mode;
  cfg.mode = "private";
  try {
    for (const c of ["movie", "tv", "anime", "animemovie", "episode"])
      assert.match((await ask("." + c, false)).text, /Use .movie/);
    const n = sent.length;
    await ask(".system", false);
    assert.equal(sent.length, n);
  } finally {
    cfg.mode = before;
  }
});
test(
  "approved primary picks best fitting quality and retries incomplete body",
  needsFFmpeg,
  async (t) => {
    const { data, pin } = fixture();
    const files = [
      { ...pin, id: "a", url: "https://primary.invalid/file", height: 720 },
      { ...pin, id: "b", url: "https://primary.invalid/small", height: 360 },
      {
        ...pin,
        id: "c",
        url: "https://primary.invalid/huge",
        height: 1080,
        bytes: 9999999999,
      },
    ];
    fs.writeFileSync(
      "resolver",
      "#!/bin/sh\necho '" + JSON.stringify(files) + "'\n",
      { mode: 0o700 },
    );
    cinemaEnv(t, {
      LIGHT_MODE: "false",
      MOVIEBOX_ENABLED: "true",
      MOVIEBOX_PYTHON: root + "/resolver",
    });
    let hits = 0,
      uploads = 0;
    t.mock.method(global, "fetch", async (u) => {
      assert.equal(u.href, files[0].url);
      return new Response(++hits === 1 ? data.subarray(0, 100) : data, {
        headers: { "content-type": "video/mp4" },
      });
    });
    await deliver({
      entry: {
        subject: "100",
        files: files.map((f) => ({ ...f, host: "primary.invalid" })),
      },
      title: "Sample",
      sender: "p",
      reply: async () => {},
      send: async (d) => {
        assert.deepEqual(fs.readFileSync(d.document.url), data);
        uploads++;
      },
      stream: () => assert.fail(),
    });
    assert.equal(hits, 2);
    assert.equal(uploads, 1);
    assert.deepEqual(fs.readdirSync(".work"), []);
  },
);
test(
  "unavailable Movie Box automatically returns only fully verified fallback URL",
  needsFFmpeg,
  async (t) => {
    cinemaEnv(t, {
      LIGHT_MODE: "false",
      MOVIEBOX_ENABLED: "true",
      MOVIEBOX_PYTHON: root + "/missing",
    });
    const { data, pin } = fixture();
    const url = "https://archive.invalid/sample.mp4";
    const replies = [];
    t.mock.method(
      global,
      "fetch",
      async () =>
        new Response(data, { headers: { "content-type": "video/mp4" } }),
    );
    await deliver({
      entry: {
        subject: "100",
        files: [{ id: "missing" }],
        alternatives: [{ ...pin, url, public: true }],
      },
      title: "Sample",
      sender: "f",
      reply: async (x) => replies.push(x),
      send: async () => {},
      stream: () => assert.fail(),
    });
    assert.ok(replies.some((m) => m.includes("Movie Box")));
    assert.ok(replies.at(-1).includes(url));
    assert.deepEqual(fs.readdirSync(".work"), []);
  },
);
test(
  "HTML, 404, truncated, wrong digest and malformed MP4 are never shared",
  needsFFmpeg,
  async (t) => {
    const { data, pin } = fixture();
    const invalid = Buffer.alloc(data.length);
    const variants = ["html", "404", "short", "digest", "malformed"].map(
      (name) => ({
        ...pin,
        url: "https://bad.invalid/" + name,
        public: true,
        ...(name === "malformed"
          ? { sha256: createHash("sha256").update(invalid).digest("hex") }
          : {}),
      }),
    );
    t.mock.method(
      global,
      "fetch",
      async (u) =>
        new Response(u.pathname === "/short" ? data.subarray(0, 20) : invalid, {
          status: u.pathname === "/404" ? 404 : 200,
          headers: {
            "content-type": u.pathname === "/html" ? "text/html" : "video/mp4",
          },
        }),
    );
    let fallback = 0,
      uploads = 0;
    await deliver({
      entry: { alternatives: variants },
      title: "Sample",
      sender: "bad",
      reply: async (x) => assert.ok(!x.includes("https:")),
      send: async () => uploads++,
      stream: async () => fallback++,
    });
    assert.equal(fallback, 1);
    assert.equal(uploads, 0);
    assert.deepEqual(fs.readdirSync(".work"), []);
  },
);
test("TMDB series and episode use season availability, omitting a broken watch URL", async (t) => {
  cinemaEnv(t, {
    TMDB_TOKEN: "fixture",
    WATCH_REGION: "IN",
    ENABLE_AUTHORIZED_MEDIA: "false",
  });
  const replies = [];
  t.mock.method(global, "fetch", async (u) => {
    if (String(u).includes("www.themoviedb.org"))
      return new Response("", { status: 404 });
    if (String(u).endsWith("/season/2/watch/providers"))
      return Response.json({
        results: {
          IN: {
            link: "https://www.themoviedb.org/missing",
            flatrate: [{ provider_name: "Example Service" }],
          },
        },
      });
    return Response.json({ id: 123, name: "Title" });
  });
  for (const [cmd, arg] of [
    ["tv", "123 | 2 | 3"],
    ["episode", "123 2 3"],
  ]) {
    await movieCommand(
      cmd,
      arg,
      async (x) => replies.push(x),
      async () => {},
      "user",
    );
    assert.match(replies.at(-1), /Example Service/);
    assert.doesNotMatch(replies.at(-1), /https/);
  }
});
test("AniList streaming links are checked and episode bounds enforced", async (t) => {
  cinemaEnv(t, { ENABLE_AUTHORIZED_MEDIA: "false" });
  const replies = [];
  t.mock.method(global, "fetch", async (u) =>
    String(u).includes("graphql")
      ? Response.json({
          data: {
            Media: {
              id: 9,
              title: { english: "Test" },
              episodes: 4,
              externalLinks: [
                {
                  type: "STREAMING",
                  url: "https://www.crunchyroll.com/test",
                  site: "Crunchyroll",
                },
              ],
            },
          },
        })
      : new Response("ok", { headers: { "content-type": "text/html" } }),
  );
  for (const [cmd, arg] of [
    ["anime", "Test | 2"],
    ["animemovie", "Test"],
  ]) {
    await movieCommand(
      cmd,
      arg,
      async (x) => replies.push(x),
      async () => {},
      "user",
    );
    assert.match(replies.at(-1), /Crunchyroll/);
  }
  await movieCommand(
    "anime",
    "Test | 5",
    async (x) => replies.push(x),
    async () => {},
    "user",
  );
  assert.match(replies.at(-1), /exceeds/);
});
test("rights are per edition and expired entries fail closed", (t) => {
  cinemaEnv(t, {
    ENABLE_AUTHORIZED_MEDIA: "true",
    MOVIE_RIGHTS_FILE: "rights.json",
  });
  const entry = { authorized: true, rights: "Test permission" };
  fs.writeFileSync(
    "rights.json",
    JSON.stringify({
      "tv:1:1:2": entry,
      "movie:1": { ...entry, expires: "2020-01-01" },
    }),
  );
  assert.deepEqual(rights("tv:1:1:2"), entry);
  assert.deepEqual(rights("tv:1:1:3"), {});
  assert.deepEqual(rights("movie:1"), {});
});

import { generateWAMessageContent, proto } from "@whiskeysockets/baileys";
import { sendReply, rememberPost, forwardPost } from "./channel.js";
const channelSettings = {
  CHANNEL_JID: "120000001@newsletter",
  CHANNEL_NAME: "RAM MINI BOT",
  CHANNEL_URL: "https://whatsapp.com/channel/TestCode",
  CHANNEL_FORWARD: "true",
};
test("generated replies retain original data and quotes without claiming channel provenance", async (t) => {
  cinemaEnv(t, channelSettings);
  const quoted = message(".menu");
  for (const type of ["image", "video", "document"]) {
    const data = {
      [type]: { url: "input" },
      caption: "Original",
      mentions: [sender],
    };
    await sendReply(sock, sender, data, { quoted });
    const result = sent.at(-1);
    assert.equal(
      result.caption,
      "Original\n\nRAM MINI BOT · " + channelSettings.CHANNEL_URL,
    );
    assert.equal(result[type], data[type]);
    assert.equal(data.caption, "Original");
    assert.equal(result.contextInfo, undefined);
    assert.deepEqual(result.mentions, [sender]);
  }
  const audio = { audio: { url: "track.mp3" }, mimetype: "audio/mpeg" };
  await sendReply(sock, sender, audio);
  assert.equal(sent.at(-2), audio);
  assert.ok(sent.at(-1).text.includes(channelSettings.CHANNEL_URL));
  const long = { video: { url: "input" }, caption: "x".repeat(1020) };
  await sendReply(sock, sender, long);
  assert.equal(sent.at(-2).video, long.video);
  assert.equal(sent.at(-2).caption, long.caption);
  assert.ok(sent.at(-1).text.includes(channelSettings.CHANNEL_URL));
  for (const command of [".menu", ".alive", ".qr test", ".uptime"]) {
    const data = await ask(command);
    assert.ok(
      (data.caption || data.text).includes(channelSettings.CHANNEL_URL),
    );
    assert.equal(data.contextInfo, undefined);
  }
});
test("installed Baileys serializes genuine newsletter metadata for all six message types", async (t) => {
  cinemaEnv(t, channelSettings);
  const jid = channelSettings.CHANNEL_JID;
  for (const [i, type] of [
    "conversation",
    "extendedTextMessage",
    "imageMessage",
    "videoMessage",
    "audioMessage",
    "documentMessage",
  ].entries()) {
    const id = String(400 + i);
    const payload =
      type === "conversation"
        ? "Post"
        : type === "extendedTextMessage"
          ? { text: "Post" }
          : type === "audioMessage"
            ? { seconds: 3 }
            : { caption: "Post" };
    rememberPost({
      key: { remoteJid: jid, server_id: id, id: "client-id" },
      message: { [type]: payload },
    });
    const result = await ask(".channel " + id);
    assert.ok(result.forward);
    const encoded = await generateWAMessageContent(result, {});
    const decoded = proto.Message.decode(
      proto.Message.encode(encoded).finish(),
    );
    const content =
      decoded[type === "conversation" ? "extendedTextMessage" : type];
    assert.equal(
      content.text || content.caption || content.seconds,
      type === "audioMessage" ? 3 : "Post",
    );
    assert.equal(content.contextInfo.isForwarded, true);
    assert.deepEqual(
      content.contextInfo.forwardedNewsletterMessageInfo.toJSON(),
      {
        newsletterJid: jid,
        newsletterName: "RAM MINI BOT",
        serverMessageId: Number(id),
      },
    );
  }
});
test("forged attribution, wrong source, missing server ID and non-owner are rejected", async (t) => {
  cinemaEnv(t, channelSettings);
  for (const key of [
    { remoteJid: sender, server_id: "802" },
    { remoteJid: "999@newsletter", server_id: "802" },
    { remoteJid: channelSettings.CHANNEL_JID, id: "802" },
  ]) {
    rememberPost({
      key,
      message: {
        extendedTextMessage: {
          text: "wrong",
          contextInfo: {
            forwardedNewsletterMessageInfo: {
              newsletterJid: channelSettings.CHANNEL_JID,
              serverMessageId: 802,
            },
          },
        },
      },
    });
  }
  assert.match((await ask(".channel 802")).text, /Could not verify/);
  const previous = cfg.mode;
  try {
    cfg.mode = "public";
    assert.match((await ask(".channel 400", false)).text, /Owner only/);
  } finally {
    cfg.mode = previous;
  }
  process.env.CHANNEL_FORWARD = "false";
  assert.match((await ask(".channel 400")).text, /unavailable/);
  process.env.CHANNEL_URL = "https://whatsapp.com.evil.example/channel/a";
  await sendReply(sock, sender, { text: "plain" });
  assert.deepEqual(sent.at(-1), { text: "plain" });
});
test("lookup matches server ID, retries a rejected channel forward once and preserves the post", async (t) => {
  cinemaEnv(t, channelSettings);
  const attempts = [];
  const s = {
    newsletterFetchMessages: async (jid) => ({
      tag: "messages",
      attrs: { jid },
      content: [
        {
          tag: "message",
          attrs: { server_id: "803" },
          content: [
            {
              tag: "plaintext",
              content: proto.Message.encode({
                conversation: "Verified",
              }).finish(),
            },
          ],
        },
      ],
    }),
    sendMessage: async (j, data) => {
      attempts.push(data);
      if (data.contextInfo) throw Error("metadata rejected");
    },
  };
  await forwardPost(s, sender, "803", () => assert.fail());
  assert.equal(attempts.length, 3);
  assert.equal(attempts[1].forward.message.conversation, "Verified");
  assert.equal(attempts[1].contextInfo, undefined);
  assert.ok(attempts[2].text.includes(channelSettings.CHANNEL_URL));
});

const lightSettings = {
  LIGHT_MODE: "true",
  DOWNLOAD_API: "https://primary.invalid/convert",
  DOWNLOAD_KEY: "first",
  BACKUP_DOWNLOAD_API: "https://backup.invalid/convert",
  BACKUP_DOWNLOAD_KEY: "second",
  PATH: root,
};
test("light downloads retry only the backup after bad, partial or oversized responses", async (t) => {
  cinemaEnv(t, lightSettings);
  const mock = t.mock.method(global, "fetch", async (url, opt) => {
    const isPrimary = url === lightSettings.DOWNLOAD_API;
    assert.equal(
      opt.headers.authorization,
      isPrimary ? "Bearer first" : "Bearer second",
    );
    assert.equal(opt.redirect, "error");
    const body = JSON.parse(opt.body);
    assert.equal(body.quality, "auto");
    assert.equal(body.format, "mp3");
    const headers = { "content-type": "audio/mpeg" };
    if (isPrimary) {
      switch (body.query) {
        case "network":
          throw Error("offline");
        case "server":
          return new Response(null, { status: 503 });
        case "partial":
          return new Response("ID3fixture", { status: 206, headers });
        case "truncated":
          return new Response("ID3fixture", {
            headers: { ...headers, "content-length": "100" },
          });
        case "oversize":
          return new Response(null, {
            headers: {
              ...headers,
              "content-length": String(body.maxBytes + 1),
            },
          });
        case "invalid":
          return new Response("<html>oops</html>", { headers });
        default:
          return new Response("not media");
      }
    }
    assert.equal(url, lightSettings.BACKUP_DOWNLOAD_API);
    return new Response("ID3fixture", { headers });
  });
  const failures = [
    "network",
    "server",
    "partial",
    "truncated",
    "oversize",
    "invalid",
    "wrong type",
  ];
  let delivered = 0;
  for (const query of failures) {
    await queue(
      "audio",
      async () => {},
      (dir) =>
        download(
          "song",
          query,
          dir,
          async () => {},
          async (data) => {
            assert.equal(fs.readFileSync(data.audio.url, "utf8"), "ID3fixture");
            delivered++;
          },
        ),
    );
    assert.deepEqual(fs.readdirSync(".work"), []);
  }
  assert.equal(mock.mock.callCount(), 2 * failures.length);
  assert.equal(delivered, failures.length);
});
test("automatic links reach the API in light mode and do not contact local extractors", async (t) => {
  cinemaEnv(t, { ...lightSettings, BACKUP_DOWNLOAD_API: "" });
  const sources = [
    "youtube.com",
    "instagram.com",
    "facebook.com",
    "tiktok.com",
    "x.com",
    "mediafire.com",
  ];
  const seen = [];
  const previous = cfg.mode;
  cfg.mode = "public";
  t.after(() => {
    cfg.mode = previous;
  });
  t.mock.method(global, "fetch", async (url, opt) => {
    assert.equal(url, lightSettings.DOWNLOAD_API);
    const body = JSON.parse(opt.body);
    seen.push([new URL(body.url).hostname, body.format, body.quality]);
    return new Response("bad media", {
      headers: { "content-type": "video/mp4" },
    });
  });
  for (const host of sources)
    await ask("see https://" + host + "/example", false);
  assert.deepEqual(
    seen,
    sources.map((h) => [h, h === "mediafire.com" ? "file" : "mp4", "auto"]),
  );
  assert.deepEqual(fs.readdirSync(".work"), []);
  assert.match((await ask(".tomp3")).text, /light mode/);
});
test("MediaFire streams a multi-chunk document to disk, with cleanup on send failure", async (t) => {
  cinemaEnv(t, lightSettings);
  let chunks = 0;
  const mock = t.mock.method(
    global,
    "fetch",
    async () =>
      new Response(
        new ReadableStream({
          pull(controller) {
            if (chunks === 128) return controller.close();
            controller.enqueue(new Uint8Array(65536));
            chunks++;
          },
        }),
        {
          headers: {
            "content-type": "application/octet-stream",
            "content-disposition": 'attachment; filename="example.pdf"',
          },
        },
      ),
  );
  await assert.rejects(
    queue(
      "doc",
      async () => {},
      (dir) =>
        download(
          "mediafire",
          "https://mediafire.com/file/1",
          dir,
          async () => {},
          async (data) => {
            assert.equal(data.fileName, "example.pdf");
            assert.equal(fs.statSync(data.document.url).size, 8388608);
            throw Error("send failed");
          },
        ),
    ),
    /send failed/,
  );
  assert.equal(mock.mock.callCount(), 1);
  assert.deepEqual(fs.readdirSync(".work"), []);
});
import { diagnostics } from "./check.js";
test("light startup bypasses tool probes, even with automatic installation enabled", (t) => {
  cinemaEnv(t, { ...lightSettings, AUTO_INSTALL: "true" });
  const calls = [];
  t.mock.method(console, "info", (...args) => calls.push(args.join(" ")));
  diagnostics();
  const output = calls.join("\n");
  assert.match(output, /Light mode/);
  assert.doesNotMatch(
    output,
    /ffmpeg|yt-dlp|Installing|primary.invalid|backup.invalid/,
  );
});
test(
  "light movie verification reads MP4 metadata without an external tool",
  needsFFmpeg,
  async (t) => {
    const { data, pin } = fixture();
    cinemaEnv(t, {
      ...lightSettings,
      MOVIEBOX_ENABLED: "true",
      MOVIEBOX_PYTHON: "missing",
    });
    t.mock.method(
      global,
      "fetch",
      async () =>
        new Response(data, { headers: { "content-type": "video/mp4" } }),
    );
    let sent = 0;
    await deliver({
      entry: {
        subject: "1",
        files: [{ id: "1" }],
        alternatives: [{ ...pin, url: "https://archive.invalid/a.mp4" }],
      },
      title: "Demo",
      sender: "light",
      reply: async (text) => assert.doesNotMatch(text, /Movie Box/),
      send: async (d) => {
        assert.deepEqual(fs.readFileSync(d.document.url), data);
        sent++;
      },
      stream: () => assert.fail(),
    });
    assert.equal(sent, 1);
  },
);
test("KnightBot fallback keeps its API key off media requests", async (t) => {
  cinemaEnv(t, { ...lightSettings, KNIGHTBOT_API_KEY: "knight-test" });
  const calls = [];
  t.mock.method(global, "fetch", async (url, opt) => {
    calls.push(String(url));
    if (calls.length < 3) return new Response(null, { status: 503 });
    if (calls.length === 3) {
      assert.equal(opt.headers["X-API-Key"], "knight-test");
      return Response.json({
        success: true,
        result: { download: "https://knightbotapi.stream/download/sample" },
      });
    }
    assert.equal(opt.headers, undefined);
    return new Response("ID3fixture", {
      headers: { "content-type": "audio/mpeg" },
    });
  });
  let delivered = false;
  await queue(
    "knight",
    async () => {},
    (dir) =>
      download(
        "song",
        "example",
        dir,
        async () => {},
        async (data) => {
          delivered = fs.existsSync(data.audio.url);
        },
      ),
  );
  assert.ok(delivered);
  assert.equal(calls.length, 4);
  assert.deepEqual(fs.readdirSync(".work"), []);
});
