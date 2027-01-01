"use strict";

const get = (id) => document.getElementById(id);
const audio = get("audio");
const list = get("track-list");
const seek = get("seek");
const panel = get("lyrics-panel");
const shareDialog = get("share-dialog");
const publicRecords = new URL("https://bojigen-records.pages.dev/");
const icons = {
  play: "M7 4v16l13-8z",
  pause: "M6 4h4v16H6zm8 0h4v16h-4z",
  previous: "M5 5h2v14H5zm3 7 11-7v14z",
  next: "M17 5h2v14h-2zM5 5l11 7-11 7z",
  volume: "M3 9v6h4l5 4V5L7 9zm12-1.5a5 5 0 0 1 0 9l-.8-1.7a3.1 3.1 0 0 0 0-5.6zm2-3a8.5 8.5 0 0 1 0 15l-.8-1.7a6.6 6.6 0 0 0 0-11.6z",
  muted: "M3 9v6h4l5 4V5L7 9zm12 0 2.5 2.5L20 9l1 1-2.5 2.5L21 15l-1 1-2.5-2.5L15 16l-1-1 2.5-2.5L14 10z"
};
let tracks = [];
let current = null;
let loaded = null;
let playRequest = 0;
let downloadController = null;
let audioObjectUrl = null;
let streamLoading = false;
let pendingSeek = null;
let playbackMode = "catalog";
let repeatTimer = null;
let lastRewind = -Infinity;
const singleRepeatDelay = 2000;
const doubleClickWindow = 450;
let lyricsTrack = null;
let lyricsTrigger = null;
let noticeTimer;
let fallbackVolume = 1;
let volumeGain;

audio.volume = 0.5;
const nativeVolume = audio.volume === 0.5;
audio.volume = 1;

function icon(button, name) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  const path = document.createElementNS(ns, "path");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  path.setAttribute("d", icons[name]);
  svg.append(path);
  button.replaceChildren(svg);
}

function element(name, className, content) {
  const node = document.createElement(name);
  if (className) node.className = className;
  if (content) node.textContent = content;
  return node;
}

function button(label, className, action) {
  const node = element("button", className, label);
  node.type = "button";
  node.addEventListener("click", action);
  return node;
}

function normalize(value) {
  return value.normalize("NFKC").toLowerCase();
}

function showNotice(message) {
  clearTimeout(noticeTimer);
  get("notice").textContent = message;
  noticeTimer = setTimeout(() => { get("notice").textContent = ""; }, 4500);
}

function trackUrl(track) {
  const url = new URL(publicRecords);
  url.searchParams.set("track", track.id);
  url.hash = "tracks";
  return url;
}

let sharingTrack = null;
function share(track) {
  sharingTrack = track;
  const field = get("share-mp3-url");
  field.value = track.publishedMp3;
  get("open-mp3-url").href = track.publishedMp3;
  get("share-url").value = trackUrl(track).href;
  get("share-page-details").open = false;
  get("copy-status").textContent = "";
  const supported = typeof navigator.share === "function";
  get("native-share").hidden = !supported;
  shareDialog.showModal();
  field.focus();
  field.select();
}

function setLyrics(track, trigger = null) {
  lyricsTrack = track;
  lyricsTrigger = trigger;
  panel.hidden = !track;
  get("show-lyrics").setAttribute("aria-expanded", String(Boolean(track && track === current)));
  if (track) {
    get("lyrics-heading").textContent = track.title + " — 歌詞";
    get("lyrics-text").textContent = track.lyrics;
  }
  list.querySelectorAll("[data-lyrics]").forEach((control) => {
    control.setAttribute("aria-expanded", String(control.dataset.lyrics === track?.id));
  });
}

function toggleLyrics(track, trigger) {
  if (lyricsTrack === track) setLyrics(null);
  else setLyrics(track, trigger);
}

function trackCard(track) {
  const card = element("li", "track-card");
  card.dataset.track = track.id;
  const cover = element("div", "cover");
  const image = element("img");
  image.src = track.artwork;
  image.alt = "";
  image.loading = "lazy";
  const play = button("", "track-play", () => toggleCover(track));
  cover.append(image);
  const coverStage = element("div", "cover-stage");
  coverStage.append(cover, play);

  const info = element("div", "track-info");
  const meta = element("div", "track-meta");
  if (track.genre) meta.append(element("span", "", track.genre));
  if (track.releaseDate) {
    const date = element("time", "", track.releaseDate);
    date.dateTime = track.releaseDate;
    meta.append(date);
  }
  if (meta.childElementCount) info.append(meta);
  info.append(element("h3", "", track.title), element("p", "", track.artist));
  if (track.description) info.append(element("p", "description", track.description));

  const actions = element("div", "track-bottom");
  if (track.lyrics.trim()) {
    const lyrics = button("歌詞", "", () => toggleLyrics(track, lyrics));
    lyrics.dataset.lyrics = track.id;
    lyrics.setAttribute("aria-controls", "lyrics-panel");
    lyrics.setAttribute("aria-expanded", String(lyricsTrack === track));
    actions.append(lyrics);
  }
  const shareButton = button("共有", "", () => share(track));
  shareButton.setAttribute("aria-label", track.title + " を共有");
  actions.append(shareButton);
  info.append(actions);
  card.append(coverStage, info);
  return card;
}

function render() {
  const terms = normalize(get("query").value).trim().split(/\s+/).filter(Boolean);
  const genre = get("genre").value;
  const visible = tracks.filter((track) => {
    const searchable = normalize(track.title + " " + track.genre);
    return (!genre || track.genre === genre) && terms.every((term) => searchable.includes(term));
  });
  list.replaceChildren(...visible.map(trackCard));
  get("catalog-status").textContent = visible.length + " 曲";
  const message = get("catalog-message");
  message.hidden = visible.length > 0;
  message.textContent = tracks.length ? "条件に一致する楽曲はありません。" : "公開中の楽曲はありません。";
  updatePlayback();
}

function updatePlayback() {
  const playing = playbackActive();
  const loading = streamLoading || downloadController !== null;
  const toggle = get("toggle");
  icon(toggle, playing ? "pause" : "play");
  toggle.setAttribute("aria-label", loading ? "読み込みを中止" : playing ? "一時停止" : "全曲を順に再生");
  if (current) get("now-artist").textContent = loading ? "読み込み中…" : current.artist;
  for (const card of list.children) {
    const track = tracks.find((candidate) => candidate.id === card.dataset.track);
    const selected = track === current;
    const active = selected && playing;
    card.classList.toggle("selected", selected);
    const control = card.querySelector(".track-play");
    icon(control, active ? "pause" : "play");
    control.setAttribute("aria-label", track.title +
      (active ? loading ? " の読み込みを中止" : " を一時停止" : " を再生"));
  }
}

function selectTrack(track) {
  if (track === current) return;
  const followLyrics = lyricsTrack && lyricsTrigger === get("show-lyrics");
  cancelRepeat();
  lastRewind = -Infinity;
  ++playRequest;
  cancelDownload();
  releaseAudio();
  current = track;
  const art = get("now-art");
  art.src = track.artwork;
  art.hidden = false;
  get("now-title").textContent = track.title;
  get("now-artist").textContent = track.artist;
  get("toggle").disabled = false;
  get("previous").disabled = false;
  get("next").disabled = false;
  get("show-lyrics").disabled = !track.lyrics.trim();
  const nextLyrics = followLyrics && track.lyrics.trim() ? track : null;
  setLyrics(nextLyrics, nextLyrics ? get("show-lyrics") : null);
  updateTimeline();
  updatePlayback();
}

function publishMediaMetadata(track) {
  try {
    const session = navigator.mediaSession;
    if (!session || typeof window.MediaMetadata !== "function") return;
    session.metadata = new window.MediaMetadata({
      title: track.title,
      artist: track.artist,
      album: "Re;cords",
      artwork: [{ src: new URL(track.artwork, document.baseURI).href }],
    });
  } catch {
    // Optional system metadata must not interrupt audio playback.
  }
}

function cancelDownload() {
  downloadController?.abort();
  downloadController = null;
  pendingSeek = null;
}

function releaseAudio() {
  streamLoading = false;
  audio.pause();
  loaded = null;
  if (audio.hasAttribute("src")) {
    audio.removeAttribute("src");
    audio.load();
  }
  if (audioObjectUrl !== null) {
    URL.revokeObjectURL(audioObjectUrl);
    audioObjectUrl = null;
  }
}

async function playTrack(track, fromStart = false) {
  cancelRepeat();
  selectTrack(track);
  const request = ++playRequest;
  cancelDownload();
  prepareVolume();

  if (loaded !== track || audio.error) {
    releaseAudio();
    // Start the native progressive MP3 stream immediately. Only an explicit
    // seek needs the complete-file fallback on a host without HTTP Range.
    loaded = track;
    streamLoading = true;
    audio.src = track.mp3;
    publishMediaMetadata(track);
    updateTimeline();
    updatePlayback();
  } else if (fromStart || audio.ended) {
    audio.currentTime = 0;
  }
  try {
    await audio.play();
  } catch {
    if (request === playRequest && !audio.error) showNotice("再生できませんでした。もう一度お試しください。");
  } finally {
    if (request === playRequest) {
      streamLoading = false;
      updatePlayback();
    }
  }
}

async function seekTo(time) {
  if (!current || loaded !== current || !Number.isFinite(time)) return;
  if (downloadController) {
    pendingSeek = time;
    return;
  }
  if (audioObjectUrl) {
    audio.currentTime = time;
    return;
  }
  // A host which ignores byte ranges cannot reliably seek even within buffered
  // audio. Download just this track on demand, then seek the local Blob.
  const track = current;
  const resume = !audio.paused;
  const request = ++playRequest;
  const controller = new AbortController();
  pendingSeek = time;
  downloadController = controller;
  streamLoading = false;
  audio.pause();
  updatePlayback();
  try {
    const response = await fetch(track.mp3, { signal: controller.signal });
    if (!response.ok) throw new Error("HTTP " + response.status);
    const blob = await response.blob();
    if (request !== playRequest || controller.signal.aborted) return;
    if (!blob.size || /^text\//i.test(blob.type)) throw new Error("Invalid audio response");
    const target = pendingSeek;
    releaseAudio();
    audioObjectUrl = URL.createObjectURL(blob);
    loaded = track;
    audio.src = audioObjectUrl;
    audio.currentTime = target;
    if (resume) await audio.play();
    if (request === playRequest && pendingSeek !== target) audio.currentTime = pendingSeek;
  } catch {
    if (request === playRequest && !controller.signal.aborted) {
      showNotice("音声ファイルを読み込めませんでした。もう一度お試しください。");
      if (resume && loaded === track && !audio.error) void audio.play().catch(() => {});
    }
  } finally {
    if (downloadController === controller) {
      downloadController = null;
      pendingSeek = null;
      updateTimeline();
      updatePlayback();
    }
  }
}

function playbackActive() {
  return Boolean(current && (streamLoading || downloadController !== null ||
    (loaded === current && (repeatTimer !== null || (!audio.paused && !audio.ended)))));
}

function cancelRepeat() {
  if (repeatTimer !== null) clearTimeout(repeatTimer);
  repeatTimer = null;
}

function pausePlayback() {
  cancelRepeat();
  ++playRequest;
  cancelDownload();
  if (streamLoading) releaseAudio();
  else audio.pause();
  streamLoading = false;
  updatePlayback();
}

function toggleCatalog() {
  lastRewind = -Infinity;
  if (playbackActive()) {
    pausePlayback();
  } else {
    const target = current ?? tracks[0];
    if (!target) return;
    playbackMode = "catalog";
    void playTrack(target);
  }
}

function toggleCover(track) {
  lastRewind = -Infinity;
  if (track === current && playbackActive()) {
    pausePlayback();
  } else {
    playbackMode = "single";
    void playTrack(track);
  }
}

function handleEnded() {
  if (!current || loaded !== current || !audio.ended) return;
  if (playbackMode === "catalog") {
    move(1);
  } else if (repeatTimer === null) {
    const track = current;
    const request = playRequest;
    repeatTimer = setTimeout(() => {
      repeatTimer = null;
      if (request === playRequest && playbackMode === "single" && current === track && loaded === track) {
        void playTrack(track, true);
      } else {
        updatePlayback();
      }
    }, singleRepeatDelay);
  }
  updatePlayback();
}

function formatTime(seconds) {
  const whole = Math.floor(seconds);
  return Math.floor(whole / 60) + ":" + String(whole % 60).padStart(2, "0");
}

function updateTimeline() {
  const duration = loaded && Number.isFinite(audio.duration) ? audio.duration : 0;
  const elapsed = duration ? (pendingSeek ?? audio.currentTime) : 0;
  seek.max = String(duration);
  seek.value = String(elapsed);
  seek.disabled = duration <= 0;
  get("elapsed").textContent = formatTime(elapsed);
  get("duration").textContent = formatTime(duration);
  seek.setAttribute("aria-valuetext", formatTime(elapsed) + " / " + formatTime(duration));
}

function updateVolume() {
  const volume = nativeVolume ? audio.volume : fallbackVolume;
  const silent = audio.muted || volume === 0;
  get("volume").value = audio.muted ? "0" : String(volume);
  icon(get("mute"), silent ? "muted" : "volume");
  get("mute").setAttribute("aria-label", silent ? "ミュート解除" : "ミュート");
}

function prepareVolume() {
  if (nativeVolume) return;
  const Context = window.AudioContext || window.webkitAudioContext;
  if (!Context) return;
  if (!volumeGain) {
    const context = new Context();
    volumeGain = context.createGain();
    volumeGain.gain.value = fallbackVolume;
    volumeGain.connect(context.destination);
    context.createMediaElementSource(audio).connect(volumeGain);
  }
  // Resume during the playback gesture on browsers that suspend Web Audio.
  if (volumeGain.context.state !== "running") void volumeGain.context.resume().catch(() => {});
}

function setVolume(volume) {
  if (nativeVolume) audio.volume = volume;
  else {
    fallbackVolume = volume;
    if (volumeGain) volumeGain.gain.value = volume;
  }
}

function move(offset) {
  if (!tracks.length) return;
  const from = tracks.indexOf(current);
  const position = from < 0 ? (offset < 0 ? tracks.length - 1 : 0) :
    (from + offset + tracks.length) % tracks.length;
  lastRewind = -Infinity;
  playbackMode = "catalog";
  void playTrack(tracks[position], true);
}

function rewind(event) {
  const time = performance.now();
  const double = (event.detail === 2 && lastRewind !== -Infinity) ||
    time - lastRewind <= doubleClickWindow;
  if (double) {
    move(-1);
  } else {
    lastRewind = time;
    if (loaded === current && loaded && !audio.error) void seekTo(0);
  }
}

function readTrack(entry, ids) {
  const required = ["id", "title", "artist", "mp3", "artwork"];
  if (!entry || required.some((key) => typeof entry[key] !== "string" || !entry[key].trim())) {
    throw new Error("必須項目が不足しています。");
  }
  if (ids.has(entry.id)) throw new Error("楽曲 ID が重複しています。");
  ids.add(entry.id);

  const directory = new URL("./", location.href);
  const path = (value) => {
    const url = new URL(value, directory);
    if (!url.href.startsWith(directory.href)) throw new Error("素材にはサイト内の相対パスを指定してください。");
    return url.href;
  };
  const mp3 = path(entry.mp3);
  const publishedMp3 = new URL(mp3.slice(directory.href.length), publicRecords).href;
  return {
    ...entry,
    mp3,
    publishedMp3,
    artwork: path(entry.artwork),
    genre: typeof entry.genre === "string" ? entry.genre.trim() : "",
    releaseDate: typeof entry.releaseDate === "string" ? entry.releaseDate.trim() : "",
    lyrics: typeof entry.lyrics === "string" ? entry.lyrics : "",
    description: typeof entry.description === "string" ? entry.description : ""
  };
}

async function initialize() {
  try {
    const response = await fetch("tracks.json");
    if (!response.ok) throw new Error("HTTP " + response.status);
    const data = await response.json();
    const ids = new Set();
    tracks = data.map((entry) => readTrack(entry, ids)).reverse();
    const genres = [...new Set(tracks.map((track) => track.genre).filter(Boolean))];
    genres.sort((a, b) => a.localeCompare(b, "ja"));
    get("genre").append(...genres.map((genre) => new Option(genre, genre)));
    const requested = new URL(location.href).searchParams.get("track");
    const shared = tracks.find((track) => track.id === requested);
    if (shared) selectTrack(shared);
    get("toggle").disabled = tracks.length === 0;
    get("next").disabled = tracks.length === 0;
    render();
    if (requested && !shared) showNotice("共有された楽曲が見つかりませんでした。");
  } catch (error) {
    console.error(error);
    get("catalog-status").textContent = "楽曲データを読み込めませんでした。";
    const message = get("catalog-message");
    message.textContent = "時間をおいて、ページを再読み込みしてください。";
    message.hidden = false;
  }
}

icon(get("previous"), "previous");
icon(get("next"), "next");
icon(get("toggle"), "play");
updateVolume();

get("query").addEventListener("input", render);
get("genre").addEventListener("change", render);
get("toggle").addEventListener("click", toggleCatalog);
const rewindButton = get("previous");
rewindButton.style.touchAction = "manipulation";
rewindButton.addEventListener("click", rewind);
get("next").addEventListener("click", () => move(1));
get("show-lyrics").addEventListener("click", (event) => toggleLyrics(current, event.currentTarget));
get("close-lyrics").addEventListener("click", () => {
  const trigger = lyricsTrigger;
  setLyrics(null);
  if (trigger?.isConnected) trigger.focus();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !panel.hidden && !shareDialog.open) get("close-lyrics").click();
});
get("mute").addEventListener("click", () => {
  if ((nativeVolume ? audio.volume : fallbackVolume) === 0) {
    setVolume(0.5);
    audio.muted = false;
  } else {
    audio.muted = !audio.muted;
  }
  updateVolume();
});
get("volume").addEventListener("input", (event) => {
  setVolume(Number(event.target.value));
  audio.muted = false;
  updateVolume();
});
seek.addEventListener("input", () => {
  if (!seek.disabled) void seekTo(Number(seek.value));
});
for (const event of ["loadedmetadata", "durationchange", "timeupdate", "emptied"]) {
  audio.addEventListener(event, updateTimeline);
}
for (const event of ["play", "pause"]) {
  audio.addEventListener(event, updatePlayback);
}
audio.addEventListener("ended", handleEnded);
window.addEventListener("pagehide", (event) => {
  pausePlayback();
  if (!event.persisted) releaseAudio();
});
audio.addEventListener("volumechange", updateVolume);
audio.addEventListener("error", () => {
  streamLoading = false;
  cancelRepeat();
  if (loaded) showNotice("音声ファイルを読み込めませんでした。");
  updatePlayback();
});
async function copyShareUrl(field, name) {
  const status = get("copy-status");
  try {
    await navigator.clipboard.writeText(field.value);
    status.textContent = name + " をコピーしました。";
  } catch {
    field.focus();
    field.select();
    status.textContent = "選択した URL をコピーしてください。";
  }
}
get("copy-mp3-url").addEventListener("click", () => void copyShareUrl(get("share-mp3-url"), "MP3 URL"));
get("copy-url").addEventListener("click", () => void copyShareUrl(get("share-url"), "曲ページ URL"));
get("native-share").addEventListener("click", async () => {
  if (!sharingTrack) return;
  try {
    await navigator.share({
      title: sharingTrack.title,
      url: sharingTrack.publishedMp3
    });
  } catch (error) {
    if (error.name !== "AbortError" && shareDialog.open) {
      get("copy-status").textContent = "共有できませんでした。URLをコピーして共有してください。";
    }
  }
});

void initialize();
