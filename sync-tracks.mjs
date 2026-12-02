import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { posix as path } from "node:path";

const root = new URL("./", import.meta.url);
const catalogFile = new URL("tracks.json", root);
const imageExtensions = new Set([".jpg", ".jpeg", ".png", ".webp"]);

function scan(directory) {
  return readdirSync(new URL(encodedPath(directory) + "/", root), { withFileTypes: true }).flatMap((entry) => {
    const file = directory + "/" + entry.name;
    if (entry.isDirectory()) return scan(file);
    return entry.isFile() ? [file] : [];
  });
}

function encodedPath(file) {
  return file.split("/").map((part) => encodeURIComponent(part)).join("/");
}

function catalogPath(file) {
  // Keep Japanese filenames readable while escaping characters that affect URL resolution.
  return file.replace(/[%#?]/g, (character) => encodeURIComponent(character));
}

function matchKey(file) {
  return file.normalize("NFC").toLowerCase();
}

function withoutExtension(file) {
  return file.slice(0, -path.extname(file).length);
}

function decodeText(bytes, encoding) {
  const encodings = ["latin1", "utf16le", "utf-16be", "utf8"];
  if (!encodings[encoding]) return "";
  if (encoding === 1 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return decodeText(bytes.subarray(2), 2);
  }
  const value = encoding === 2
    ? new TextDecoder("utf-16be").decode(bytes)
    : bytes.toString(encodings[encoding]);
  return value.replace(/^\uFEFF/, "").replace(/\0+$/, "").trim();
}

function readLyrics(bytes, encoding) {
  const width = encoding === 1 || encoding === 2 ? 2 : 1;
  for (let offset = 0; offset + width <= bytes.length; offset += width) {
    if (bytes[offset] !== 0 || (width === 2 && bytes[offset + 1] !== 0)) continue;
    let lyrics = bytes.subarray(offset + width);
    if (encoding === 1 && bytes[0] === 0xfe && bytes[1] === 0xff &&
        !(lyrics[0] === 0xff && lyrics[1] === 0xfe) &&
        !(lyrics[0] === 0xfe && lyrics[1] === 0xff)) {
      return decodeText(lyrics, 2);
    }
    return decodeText(lyrics, encoding);
  }
  return "";
}

function syncSafe(bytes, offset) {
  return (bytes[offset] << 21) | (bytes[offset + 1] << 14) | (bytes[offset + 2] << 7) | bytes[offset + 3];
}

function readTags(file) {
  const descriptor = openSync(new URL(encodedPath(file), root), "r");
  try {
    const header = Buffer.alloc(10);
    if (readSync(descriptor, header, 0, 10, 0) !== 10 || header.toString("ascii", 0, 3) !== "ID3") return {};
    const version = header[3];
    const flags = header[5];
    const length = syncSafe(header, 6);
    // Skip uncommon encodings and bound how much of a track we read for tags.
    if (![3, 4].includes(version) || (flags & 0x80) || length > 16 * 1024 * 1024) return {};
    const bytes = Buffer.alloc(length);
    if (readSync(descriptor, bytes, 0, length, 10) !== length) return {};
    let offset = flags & 0x40 && length >= 4
      ? (version === 4 ? syncSafe(bytes, 0) : 4 + bytes.readUInt32BE(0))
      : 0;
    const tags = {};
    const fields = { TIT2: "title", TPE1: "artist", TCON: "genre", TDRL: "releaseDate", USLT: "lyrics" };
    while (offset + 10 <= length) {
      const frame = bytes.toString("ascii", offset, offset + 4);
      const size = version === 4 ? syncSafe(bytes, offset + 4) : bytes.readUInt32BE(offset + 4);
      const start = offset + 10;
      offset = start + size;
      if (size === 0 || offset > length) break;
      if (!Object.hasOwn(fields, frame) || bytes[start - 1]) continue;
      const encoding = bytes[start];
      const value = frame === "USLT"
        ? readLyrics(bytes.subarray(start + 4, offset), encoding)
        : decodeText(bytes.subarray(start + 1, offset), encoding);
      if (value) tags[fields[frame]] ??= value;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(tags.releaseDate ?? "")) delete tags.releaseDate;
    if (/^(?:\d+|\(\d+\))$/.test(tags.genre ?? "")) delete tags.genre;
    return tags;
  } finally {
    closeSync(descriptor);
  }
}

function synchronize() {
  const original = readFileSync(catalogFile, "utf8");
  const tracks = JSON.parse(original.replace(/^\uFEFF/, ""));
  if (!Array.isArray(tracks)) throw new Error("tracks.json は配列にしてください。");
  const files = scan("assets");
  const sounds = files.filter((file) => path.extname(file).toLowerCase() === ".mp3").sort();
  const byPath = new Map();
  const byStem = new Map();
  for (const file of files) {
    if (byPath.has(matchKey(file))) throw new Error("同じパスとして扱われる素材があります: " + file);
    byPath.set(matchKey(file), file);
    if (!imageExtensions.has(path.extname(file).toLowerCase())) continue;
    const key = matchKey(withoutExtension(file));
    byStem.set(key, [...(byStem.get(key) ?? []), file]);
  }

  const knownIds = new Set();
  const registered = new Map();
  for (const track of tracks) {
    if (!track?.id || typeof track.mp3 !== "string" || typeof track.artwork !== "string") {
      throw new Error("tracks.json に ID または素材パスのない曲があります。");
    }
    const key = matchKey(decodeURIComponent(track.mp3));
    if (knownIds.has(track.id) || registered.has(key)) throw new Error("tracks.json に重複登録があります。");
    knownIds.add(track.id);
    registered.set(key, track);
  }

  function pickArtwork(file, previous) {
    const oldPath = previous && decodeURIComponent(previous.artwork);
    if (oldPath && byPath.has(matchKey(oldPath))) return byPath.get(matchKey(oldPath));
    const candidates = byStem.get(matchKey(withoutExtension(file))) ?? [];
    if (candidates.length === 1) return candidates[0];
    const problem = candidates.length ? "ジャケット候補が複数あります" : "同じ名前のジャケットがありません";
    throw new Error(problem + ": " + file);
  }

  const updated = new Map();
  let added = 0;
  for (const file of sounds) {
    const key = matchKey(file);
    const previous = registered.get(key);
    const artwork = catalogPath(pickArtwork(file, previous));
    const mp3 = catalogPath(file);
    if (previous) {
      updated.set(key, previous.mp3 === mp3 && previous.artwork === artwork ? previous : { ...previous, mp3, artwork });
      continue;
    }
    const stem = path.basename(withoutExtension(file));
    let id = stem.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
    if (!id || knownIds.has(id)) {
      const hash = createHash("sha256").update(key).digest("hex").slice(0, 12);
      id = "track-" + hash;
      while (knownIds.has(id)) id += "-new";
    }
    knownIds.add(id);
    const tags = readTags(file);
    updated.set(key, { id, ...tags, title: tags.title || stem, artist: tags.artist || "アーティスト未登録", mp3, artwork });
    added++;
  }

  const next = [];
  let removed = 0;
  for (const [key, track] of registered) {
    if (updated.has(key)) {
      next.push(updated.get(key));
      updated.delete(key);
    } else if (!key.startsWith("assets/")) {
      next.push(track);
    } else {
      removed++;
    }
  }
  next.push(...updated.values());
  if (JSON.stringify(tracks) === JSON.stringify(next)) {
    console.log("tracks.json に変更はありません。");
    return;
  }
  const temporary = new URL(".tracks-" + randomUUID() + ".tmp", root);
  try {
    writeFileSync(temporary, JSON.stringify(next, null, 2) + "\n", { flag: "wx" });
    renameSync(temporary, catalogFile);
  } finally {
    rmSync(temporary, { force: true });
  }
  console.log(`tracks.json を更新しました。追加 ${added} 曲、削除 ${removed} 曲、全 ${next.length} 曲。`);
}

try {
  synchronize();
} catch (error) {
  console.error("同期できませんでした。 " + error.message);
  process.exitCode = 1;
}
