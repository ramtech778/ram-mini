import fs from "node:fs";
export function valid(dir) {
  try {
    const c = JSON.parse(fs.readFileSync(dir + "/creds.json"));
    return !!(
      c.me?.id &&
      c.account &&
      c.noiseKey?.private &&
      c.signedIdentityKey?.private
    );
  } catch {
    return false;
  }
}
export function restore() {
  if (fs.existsSync("session/revoked")) throw Error("Session revoked");
  if (!valid("session")) {
    const source = ["session-backup", "session-old"].find(valid);
    if (source) {
      if (fs.existsSync("session"))
        fs.renameSync("session", "session-damaged-" + Date.now());
      fs.cpSync(source, "session", { recursive: true });
      console.warn("Recovered local session");
    } else if (fs.existsSync("session/creds.json")) {
      const c = JSON.parse(fs.readFileSync("session/creds.json"));
      if (c.account || c.registered) throw Error("Incomplete session");
      fs.renameSync("session", "session-incomplete-" + Date.now());
    }
  }
  fs.mkdirSync("session", { recursive: true, mode: 0o700 });
  fs.chmodSync("session", 0o700);
}
export function backup() {
  if (!valid("session") || fs.existsSync("session/revoked")) return;
  fs.rmSync("session-next", { recursive: true, force: true });
  fs.cpSync("session", "session-next", {
    recursive: true,
    filter: (f) => !f.endsWith(".tmp"),
  });
  if (!valid("session-next")) return;
  fs.rmSync("session-old", { recursive: true, force: true });
  if (fs.existsSync("session-backup"))
    fs.renameSync("session-backup", "session-old");
  fs.renameSync("session-next", "session-backup");
}
