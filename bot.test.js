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
    if (previousEnabled === undefined) delete process.env.ADULT_DOWNLOADS_ENABLED;
    else process.env.ADULT_DOWNLOADS_ENABLED = previousEnabled;
    if (previousUsers === undefined) delete process.env.ADULT_DOWNLOADS_ALLOW_OTHER_USERS;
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
  const path = process.env.PATH;
  process.env.PATH = root;
  process.env.DOWNLOAD_API = "https://provider.invalid/api";
  t.mock.method(global, "fetch", async (url, opt) => {
    assert.equal(JSON.parse(opt.body).format, "mp3");
    return new Response("fixture", {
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
            assert.equal(fs.readFileSync(data.audio.url, "utf8"), "fixture"),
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
    return new Response("adult-fixture", { headers: { "Content-Type": "video/mp4" } });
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
          async (data) => assert.equal(fs.readFileSync(data.video.url, "utf8"), "adult-fixture"),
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
