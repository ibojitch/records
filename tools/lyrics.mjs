// Local-only lyrics preflight for the two Re;cords catalogs. Never pushes.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, randomUUID } from "node:crypto";
import { parseArgs } from "node:util";

const labels = ["records", "op-rec"];
const fail = message => { throw new Error(message); };
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const clean = s => typeof s === "string" ? s.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").replace(/\0+$/, "").trim() : "";
const ss = (b, p) => {
  const v = b.subarray(p, p + 4);
  if (v.length !== 4 || v.some(x => x > 127)) fail("invalid ID3 length");
  return v.reduce((a, n) => a * 128 + n, 0);
};
const sized = n => {
  if (n < 0 || n >= 2**28) fail("invalid tag size");
  return Buffer.from([n >> 21 & 127, n >> 14 & 127, n >> 7 & 127, n & 127]);
};
const equal = (a, b) => a.equals(b);
const ascii = (b, start, end) => b.toString("ascii", start, end);

export function inspectTag(bytes) {
  let header = Buffer.from([73, 68, 51, 4, 0, 0, 0, 0, 0, 0]);
  let end = 0, p = 0;
  const frames = [], texts = new Set();
  if (ascii(bytes, 0, 3) === "ID3") {
    if (bytes.length < 10 || bytes[3] !== 4 || bytes[5] !== 0) fail("unsupported ID3 variant; no changes made");
    header = bytes.subarray(0, 10); end = 10 + ss(bytes, 6); p = 10;
    if (end > bytes.length) fail("truncated ID3 tag");
    while (p + 10 <= end && bytes[p]) {
      const id = ascii(bytes, p, p + 4), len = ss(bytes, p + 4), finish = p + 10 + len;
      if (!/^[A-Z0-9]{4}$/.test(id) || len === 0 || finish > end) fail("invalid ID3 frame");
      const raw = bytes.subarray(p, finish);
      frames.push({ id, raw });
      if (id === "USLT") {
        if (raw.readUInt16BE(8) !== 0) fail("unsupported USLT flags");
        const b = raw.subarray(10), enc = b[0], w = [1, 2].includes(enc) ? 2 : 1;
        if (b.length < 4 || enc > 3) fail("invalid USLT frame");
        let j = 4;
        while (j + w <= b.length && (b[j] !== 0 || w === 2 && b[j + 1] !== 0)) j += w;
        if (j + w > b.length) fail("invalid USLT description");
        const payload = b.subarray(j + w);
        const name = enc === 3 ? "utf-8" : enc === 2 || payload[0] === 254 && payload[1] === 255 || enc === 1 && b[4] === 254 && b[5] === 255 && !(payload[0] === 255 && payload[1] === 254) ? "utf-16be" : "utf-16le";
        const s = clean(enc === 0 ? payload.toString("latin1") : new TextDecoder(name, { fatal: true }).decode(payload));
        if (s) texts.add(s);
      }
      p = finish;
    }
    if (bytes.subarray(p, end).some(x => x !== 0)) fail("invalid ID3 padding");
  }
  const tail = bytes.subarray(end);
  if (tail.length < 4 || tail[0] !== 0xff || (tail[1] & 0xe0) !== 0xe0) fail("MP3 audio header not recognized");
  if (texts.size > 1) fail("MP3 has multiple different lyric texts");
  const words = [...texts][0] ?? "";
  if (!words && frames.some(f => f.id === "SYLT")) fail("timed-only lyrics need manual review");
  return { header, frames, tail, words, padding: end - p };
}

export function withLyrics(bytes, words, lang) {
  const a = inspectTag(bytes);
  if (a.words) return bytes; // Never replace an existing USLT.
  const body = Buffer.concat([Buffer.from([3]), Buffer.from(lang + "\0", "ascii"), Buffer.from(words, "utf8")]);
  const frame = Buffer.concat([Buffer.from("USLT"), sized(body.length), Buffer.alloc(2), body]);
  const frames = a.frames.map(f => f.raw);
  const existing = a.frames.findIndex(f => f.id === "USLT");
  if (existing < 0) frames.push(frame); else frames[existing] = frame;
  const joined = Buffer.concat(frames);
  const spare = Math.max(0, bytes.length - a.tail.length - 10 - joined.length);
  const tag = Buffer.concat([joined, Buffer.alloc(spare)]);
  const next = Buffer.concat([a.header.subarray(0, 6), sized(tag.length), tag, a.tail]);
  const b = inspectTag(next);
  const other = s => Buffer.concat(s.frames.filter(f => f.id !== "USLT").map(f => f.raw));
  if (b.words !== words || !equal(a.tail, b.tail) || !equal(other(a), other(b))) fail("tag write verification failed");
  return next;
}

function plain(root, rel) {
  const abs = path.join(root, rel), resolved = fs.realpathSync(abs);
  if (!fs.statSync(resolved).isFile() || path.relative(root, resolved).replaceAll("\\", "/") !== rel) fail("unsafe or case-mismatched path: " + rel);
  return abs;
}
function relative(raw) {
  if (typeof raw !== "string") fail("missing MP3 path");
  const rel = decodeURIComponent(raw);
  if (!rel.startsWith("assets/") || !/\.mp3$/i.test(rel) || /[\\:\u0000-\u001f]/.test(rel) || rel.split("/").some(x => !x || x === "." || x === "..")) fail("invalid asset path: " + rel);
  return rel;
}
function readRepo(base, label, track) {
  const parent = fs.realpathSync(base), root = fs.realpathSync(path.join(parent, label));
  if (path.relative(parent, root) !== label) fail(label + ": unsafe repository path");
  const file = plain(root, "tracks.json");
  const original = fs.readFileSync(file);
  const rows = JSON.parse(original.toString("utf8").replace(/^\uFEFF/, ""));
  if (!Array.isArray(rows)) fail(label + ": tracks.json must be an array");
  const seen = new Set(), ids = new Set();
  const list = rows.map(row => {
    const rel = relative(row?.mp3);
    if (!row.id || !row.title || ids.has(row.id) || seen.has(rel.toLowerCase())) fail(label + ": invalid or duplicate catalog entry");
    ids.add(row.id); seen.add(rel.toLowerCase());
    return { row, rel, label };
  });
  const records = track ? list.filter(x => x.row.id === track || x.row.title === track) : list;
  if (track && records.length > 1) fail(label + ": --track matches multiple entries; use a track ID");
  if (!track) {
    const asset = fs.realpathSync(path.join(root, "assets"));
    if (path.relative(root, asset) !== "assets") fail(label + ": unsafe assets directory");
    const unregistered = fs.readdirSync(asset, { recursive: true, withFileTypes: true }).filter(d => d.isFile() && /\.mp3$/i.test(d.name))
      .map(d => path.relative(root, path.join(d.parentPath ?? d.path, d.name)).replaceAll("\\", "/"))
      .filter(rel => !seen.has(rel.toLowerCase()));
    if (unregistered.length) fail(label + ": run sync-tracks.mjs first; unregistered assets: " + unregistered.join(", "));
  }
  for (const t of records) {
    try {
      t.file = plain(root, t.rel); t.before = fs.readFileSync(t.file);
      t.tag = inspectTag(t.before); t.key = hash(t.tag.tail);
    } catch (e) { t.error = e.message; }
  }
  return { label, file, original, rows, records };
}

function atomicWrite(patch) {
  // Prepare every replacement and rollback copy before altering any worktree file.
  const prepared = [];
  try {
    for (const change of patch) {
      const token = ".lyrics-" + randomUUID();
      const item = { ...change, temp: change.path + token, backup: change.path + token + ".bak" };
      prepared.push(item);
      if (!equal(fs.readFileSync(item.path), item.before)) fail("file changed during preflight: " + item.path);
      const options = { flag: "wx", mode: fs.statSync(item.path).mode };
      fs.writeFileSync(item.temp, item.after, options);
      fs.writeFileSync(item.backup, item.before, options);
      if (!equal(fs.readFileSync(item.temp), item.after)) fail("temporary write mismatch");
    }
    for (const item of prepared) {
      if (!equal(fs.readFileSync(item.path), item.before)) fail("file changed during write: " + item.path);
      fs.renameSync(item.temp, item.path);
      item.done = true;
      if (!equal(fs.readFileSync(item.path), item.after)) fail("saved file mismatch: " + item.path);
    }
  } catch (err) {
    const uncertain = [];
    for (const item of prepared.reverse()) if (item.done) {
      try { fs.renameSync(item.backup, item.path); }
      catch { item.keepBackup = true; uncertain.push(item.backup); }
    }
    if (uncertain.length) fail(err.message + "; rollback incomplete; recover from: " + uncertain.join(", "));
    throw err;
  } finally {
    for (const item of prepared) {
      fs.rmSync(item.temp, { force: true });
      if (!item.keepBackup) fs.rmSync(item.backup, { force: true });
    }
  }
}

function run() {
  const { values: v } = parseArgs({ options: {
    repo: { type: "string", default: "both" }, base: { type: "string" }, track: { type: "string" },
    lyrics: { type: "string" }, lang: { type: "string" }, check: { type: "boolean" }, apply: { type: "boolean" },
    instrumental: { type: "boolean" }, json: { type: "boolean" }, help: { type: "boolean" },
  } });
  if (v.help) {
    console.log('node tools/lyrics.mjs [--repo both|records|op-rec] [--track ID] [--lyrics file.txt | --instrumental] [--lang eng|jpn] [--check|--apply] [--json]');
    return;
  }
  if (v.check && v.apply || (v.lyrics || v.instrumental) && !v.track || v.lyrics && v.instrumental) fail("invalid option combination");
  if (v.lang && !/^[a-z]{3}$/.test(v.lang)) fail("--lang must be a three-letter code");
  if (![...labels, "both"].includes(v.repo)) fail("unknown --repo");
  const base = v.base ? path.resolve(v.base) : fileURLToPath(new URL("../../", import.meta.url));
  const text = v.lyrics ? clean(new TextDecoder("utf8", { fatal: true }).decode(fs.readFileSync(v.lyrics))) : "";
  if (v.lyrics && (!text || text.includes("\0"))) fail("--lyrics must be non-empty UTF-8 text");
  const repos = (v.repo === "both" ? labels : [v.repo]).map(label => readRepo(base, label, v.track));
  const records = repos.flatMap(r => r.records);
  if (v.track && !records.length) fail("track not found");
  if (records.length > 1 && (v.lyrics || v.instrumental) && new Set(records.map(t => t.key)).size !== 1) fail("selected tracks do not have identical audio; check one repo at a time");
  const report = [], patch = [];
  let blocked = false;
  for (const t of records) {
    try {
      if (t.error) fail(t.error);
      const own = clean(t.row.lyrics);
      const related = records.filter(u => u !== t && u.key === t.key);
      const candidates = [t.tag.words, own, ...related.flatMap(u => [clean(u.row.lyrics), u.tag.words]), text].filter(Boolean);
      const unique = [...new Set(candidates)];
      if (unique.length > 1) fail("lyric sources differ; no automatic overwrite");
      const words = unique[0] ?? "";
      if ((v.instrumental || t.row.instrumental === true) && words) fail("marked instrumental but lyrics exist");
      const instrumental = v.instrumental || t.row.instrumental === true;
      if (!words && !instrumental) fail("no lyrics; supply --lyrics FILE or explicitly mark --instrumental");
      const changes = [];
      if (words && !t.tag.words) {
        const lang = v.lang ?? (/[ぁ-ヿ㐀-鿿]/u.test(words) ? "jpn" : "eng");
        patch.push({ path: t.file, before: t.before, after: withLyrics(t.before, words, lang) });
        changes.push("mp3");
      }
      if (words && !own || instrumental && t.row.instrumental !== true) {
        if (instrumental) t.row.instrumental = true; else t.row.lyrics = words;
        changes.push("catalog");
      }
      report.push({ repo: t.label, track: t.row.title, status: changes.length ? "repairable" : instrumental ? "instrumental" : "ok", changes });
    } catch (err) {
      blocked = true;
      report.push({ repo: t.label, track: t.row.title, status: "blocked", reason: err.message });
    }
  }
  for (const r of repos) if (report.some(x => x.repo === r.label && x.changes?.includes("catalog"))) {
    patch.push({ path: r.file, before: r.original, after: Buffer.from(JSON.stringify(r.rows, null, 2) + "\n") });
  }
  const applied = v.apply && !blocked && patch.length > 0;
  if (applied) atomicWrite(patch);
  if (v.json) console.log(JSON.stringify({ applied: Boolean(applied), blocked, changedFiles: patch.length, tracks: report }, null, 2));
  else {
    for (const o of report) console.log(o.repo + " | " + o.track + " | " + (applied && o.status === "repairable" ? "applied" : o.status) + (o.reason ? ": " + o.reason : o.changes.length ? " (" + o.changes.join(", ") + ")" : ""));
    console.log(blocked ? "Blocked; no changes applied." : applied ? "Saved and verified locally. No Git operations." : patch.length ? "Dry run; use --apply to write." : "No changes needed.");
  }
  process.exitCode = blocked ? 2 : !v.apply && patch.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  try { run(); }
  catch (e) { console.error(e.message); process.exitCode = 2; }
}
