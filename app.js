// Editor logic: the web version of app.rs. ui.js owns screens, readouts and motion.
import { reveal, setKind } from './ui.js';
import { frames, frameAt, period } from './video.js';
import { initLibrary } from './library.js';

const $ = (id) => document.getElementById(id);
const radios = (name) => [...document.querySelectorAll(`input[name=${name}]`)];
const STORE = 'asciify.settings';
const MAX_FRAMES = 900;
const FPS = { Low: 6, Med: 12, High: 24, Extreme: 30 };
const PRESETS = ['Low', 'Med', 'High', 'Extreme', 'Custom'];
const STYLES = ['Green', 'White', 'Grey', 'Color'];
const RES = ['P720', 'P1080', 'P1440'];
const CHARSETS = ['Classic', 'Blocks', 'Minimal'];
const ADJUST = { brightness: 0, contrast: 0, saturation: 0, boost: 0.7 };
const EXTS = {
  image: ['png', 'jpg', 'jpeg', 'webp', 'bmp'],
  video: ['mp4', 'mov', 'webm', 'gif', 'mkv'],
  text: ['txt'],
  rhai: ['rhai'],
};

function classify(name) {
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  const kind = Object.keys(EXTS).find((k) => EXTS[k].includes(ext));
  if (kind) return { kind };
  if (ext === 'py') return { error: "Python generators aren't supported. Use the Copy AI Prompt button to get a .rhai generator." };
  if (!ext) return { error: 'That file has no extension. Drop an image, video, .txt or .rhai file.' };
  return { error: `".${ext}" files aren't supported. Drop an image, video, .txt or .rhai file.` };
}
console.assert(classify('a.PNG').kind === 'image' && classify('x.rhai').kind === 'rhai' && classify('.txt').error, 'classify');

// ---- settings (same names and limits as settings.rs) ----
const num = (v, lo, hi, d) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const int = (v, lo, hi, d) => Math.round(num(v, lo, hi, d));
const one = (v, list, d) => (list.includes(v) ? v : d);
function sanitize(s) {
  const a = s?.adjust ?? {};
  return {
    fps_preset: one(s?.fps_preset, PRESETS, 'Med'),
    fps_manual: int(s?.fps_manual, 1, 60, 12),
    style: one(s?.style, STYLES, 'Green'),
    resolution: one(s?.resolution, RES, 'P1080'),
    boomerang: s?.boomerang === true,
    width: int(s?.width, 40, 240, 120),
    charset: one(s?.charset, CHARSETS, 'Classic'),
    invert: s?.invert === true,
    duration: num(s?.duration, 1, 30, 3),
    text_px: num(s?.text_px, 16, 200, 64),
    text_wrap: int(s?.text_wrap, 400, 3000, 1200),
    adjust: Object.fromEntries(Object.entries(ADJUST).map(([k, d]) => [k, num(a[k], k === 'boost' ? 0 : -1, 1, d)])),
  };
}

let settings;
try { settings = sanitize(JSON.parse(localStorage.getItem(STORE))); } catch { settings = sanitize(); }

const fps = () => FPS[settings.fps_preset] ?? settings.fps_manual;
const persist = () => { try { localStorage.setItem(STORE, JSON.stringify(settings)); } catch {} };

function showSettings() {
  const check = (name, i) => { radios(name)[i].checked = true; };
  check('style', STYLES.indexOf(settings.style));
  check('fps', PRESETS.indexOf(settings.fps_preset));
  check('res', RES.indexOf(settings.resolution));
  const set = (id, v) => { $(id).value = v; $(id).dispatchEvent(new Event('input')); };
  set('fpsManual', settings.fps_manual);
  set('width', settings.width);
  set('textPx', settings.text_px);
  set('textWrap', settings.text_wrap);
  set('duration', settings.duration.toFixed(1));
  for (const k in ADJUST) set(k, Math.round(settings.adjust[k] * 100));
  $('charset').value = settings.charset;
  $('invert').checked = settings.invert;
  $('boomerang').checked = settings.boomerang;
}

function readSettings() {
  const at = (name) => radios(name).findIndex((r) => r.checked);
  const val = (id, old) => ($(id).value === '' ? old : Number($(id).value));
  settings = sanitize({
    fps_preset: PRESETS[at('fps')],
    fps_manual: val('fpsManual', settings.fps_manual),
    style: STYLES[at('style')],
    resolution: RES[at('res')],
    boomerang: $('boomerang').checked,
    width: val('width'),
    charset: $('charset').value,
    invert: $('invert').checked,
    duration: val('duration', settings.duration),
    text_px: val('textPx'),
    text_wrap: val('textWrap'),
    adjust: Object.fromEntries(Object.keys(ADJUST).map((k) => [k, val(k) / 100])),
  });
}

// ---- state and worker ----
let file = null; // { name, kind, blob, handle, modified, frames?, key? }
let worker, seq = 0, openSeq = 0, opens = 0;
let busy = false, dirty = false, drawn = false, animated = false, playing = false, exporting = false;
let exporter = null, decoding = false, redecode = 0;
let notice = ''; // a message that stays up until the next change
let pos = 0; // playback steps since the start of the loop; one step per frame

// The page has no loop toggle yet: add one beside the time readout.
const loop = Object.assign(document.createElement('input'), { type: 'checkbox', id: 'loop', checked: true });
const loopLabel = document.createElement('label');
loopLabel.append(loop, ' Loop');
$('time').after(loopLabel);
const exportLabel = $('export').innerHTML;
$('export').dataset.label = '';
$('seek').step = 1; // one frame per arrow press

const status = (text) => { $('status').value = text; };
const say = (text) => { notice = text; status(text); };
const count = () => (!animated ? 0 : file.kind === 'video' ? file.frames.length : Math.round(settings.duration * fps()));
const steps = () => period(count(), settings.boomerang);
const index = () => (animated ? frameAt(Math.floor(pos) % steps(), count()) : 0);
const mmss = (i) => { const s = Math.floor(i / fps()); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };

function refresh() {
  const video = file?.kind === 'video';
  const movie = video || animated;
  $('customRow').hidden = settings.fps_preset !== 'Custom';
  $('reset').disabled = Object.keys(ADJUST).every((k) => settings.adjust[k] === ADJUST[k]);
  $('export').disabled = !exporter && (!drawn || exporting || decoding);
  const label = exporter ? 'Cancel' : movie ? 'Export video' : '';
  if ($('export').dataset.label !== label) {
    $('export').dataset.label = label;
    if (label) $('export').textContent = label;
    else $('export').innerHTML = exportLabel;
  }
  $('save').disabled = !file;
  $('clear').hidden = !file;
  $('drop').hidden = !!file;
  $('play').disabled = $('seek').disabled = loop.disabled = count() < 2;
  $('play').textContent = playing ? 'Pause' : 'Play';
  const n = count(), i = index();
  $('seek').max = Math.max(1, n - 1);
  $('seek').value = i;
  $('time').value = video ? `${mmss(i)} / ${mmss(n)}`
    : `${(i / fps()).toFixed(1)} / ${(animated ? settings.duration : 0).toFixed(1)} s`;
}

function render() {
  if (!file || (file.kind === 'video' && !file.frames)) return;
  if (busy) { dirty = true; return; }
  busy = true;
  const i = index();
  worker.postMessage({ type: 'render', seq: ++seq, settings, t: i / fps(), frame: file.frames?.[i] });
}

function paint(canvas, pixels, width, height, offset = 0) {
  canvas.width = width;
  canvas.height = height;
  const data = new Uint8ClampedArray(pixels.buffer, pixels.byteOffset + offset, width * height * 4);
  canvas.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0);
}

function blank() {
  for (const id of ['canvas', 'thumb0', 'thumb1', 'thumb2', 'thumb3']) $(id).width = $(id).width;
  $('empty').hidden = false;
}

function download(blob, name) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

// While the library wants the rendered output, it takes the blob instead of a download.
let sink = null;
function deliver(blob, name) {
  const take = sink;
  sink = null;
  if (take) take({ blob, name });
  else download(blob, name);
}
const dropSink = () => { sink?.(null); sink = null; };

function onMessage({ data: m }) {
  if (m.type === 'fatal') {
    // Don't reopen: the same file would likely crash again.
    startWorker();
    clear();
    status(m.error);
    return;
  }
  if (m.type === 'exported' || m.type === 'exportFailed') {
    exporting = false;
    if (m.blob) {
      const name = `${(file?.name ?? 'image').replace(/\.[^.]*$/, '')}_ascii.png`;
      deliver(m.blob, name);
      say(`Exported ${name}`);
    } else { dropSink(); say(m.error); }
    return refresh();
  }
  if (!file || m.seq < openSeq) return; // reply for an earlier file
  if (m.type === 'opened') {
    const was = animated;
    animated = file.kind === 'video' ? file.frames.length > 1 : m.animated;
    if (!animated) playing = false;
    else if (!was) playing = file.kind !== 'video' && !$('calm').checked; // videos start paused
  } else if (m.type === 'thumbnails') {
    for (let i = 0; i < 4; i++) paint($(`thumb${i}`), m.pixels, m.width, m.height, i * m.width * m.height * 4);
  } else {
    if (m.type === 'frame') {
      paint($('canvas'), m.pixels, m.width, m.height);
      if (!drawn) reveal();
      drawn = true;
      if (!exporter && !decoding) status(notice || file.name + (file.frames?.[0].capped ? ` (preview: first ${MAX_FRAMES} frames)` : ''));
    } else status(m.error); // the last good image stays on screen
    busy = false;
    if (dirty) { dirty = false; render(); }
  }
  refresh();
}

function startWorker() {
  worker?.terminate();
  worker = new Worker('./worker.js', { type: 'module' });
  worker.onmessage = onMessage;
  worker.onerror = () => { startWorker(); clear(); status("Couldn't load the converter."); };
  exporting = false;
}

async function send(blob, kind) {
  const token = ++opens;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (token !== opens) return false;
  openSeq = ++seq;
  busy = true;
  dirty = false;
  worker.postMessage({ type: 'open', seq, kind: kind === 'rhai' ? 'script' : kind, bytes, settings }, [bytes.buffer]);
  return true;
}

// Frames are kept at grid width, so a new width or FPS means decoding again.
async function decodeVideo() {
  const f = file, token = ++opens;
  const width = settings.width, rate = fps();
  f.key = `${width}/${rate}`;
  decoding = true;
  refresh();
  try {
    const list = [];
    for await (const frame of frames(f.blob, width, rate, MAX_FRAMES)) {
      if (token !== opens) return;
      list.push(frame);
      if (!exporter) status(`Decoding video… ${list.length} / ${frame.n} frames`);
    }
    if (token !== opens) return;
    if (!list.length) throw new Error('No frames found.');
    f.frames = list;
    decoding = false;
    pos = 0;
    openSeq = ++seq;
    busy = true;
    dirty = false;
    worker.postMessage({ type: 'open', seq, kind: 'video', frame: list[0], settings });
  } catch (e) {
    if (token !== opens) return;
    decoding = false;
    if (!f.frames) clear();
    say(`Couldn't read the video: ${e.message}`);
  }
  refresh();
}

async function load(blob, handle) {
  const { kind, error } = classify(blob.name);
  if (error) return say(error);
  clear();
  file = { name: blob.name, kind, blob, handle, modified: blob.lastModified };
  setKind(kind);
  refresh();
  if (kind === 'video') return decodeVideo();
  try {
    await send(blob, kind);
  } catch (e) {
    clear();
    say(`Couldn't read the file: ${e.message}`);
  }
}

function stopExport() {
  exporter?.terminate();
  exporter = null;
  dropSink();
}

function exportMovie() {
  const name = `${file.name.replace(/\.[^.]*$/, '')}_ascii`;
  // Boomerang needs the frames in reverse, so it uses the preview's (at most MAX_FRAMES). Otherwise they stream.
  const cached = file.kind === 'video' && settings.boomerang ? file.frames : null;
  const capped = cached?.[0].capped ? `Boomerang covers the first ${MAX_FRAMES} frames.` : '';
  const done = (text) => { stopExport(); say(text); refresh(); };
  exporter = new Worker('./export-worker.js', { type: 'module' });
  exporter.onerror = () => done("Couldn't load the exporter.");
  exporter.onmessage = ({ data: m }) => {
    if (m.type === 'progress') return status(`Exporting… ${m.i} / ${m.n}`);
    if (m.type === 'error') return done(`Export failed: ${m.error}`);
    deliver(m.blob, name + m.ext);
    done([`Exported ${name}${m.ext}.`, m.note, capped].filter(Boolean).join(' '));
  };
  exporter.postMessage({ kind: file.kind, file: file.blob, settings, fps: fps(), cached });
  status('Exporting…');
  refresh();
}

function clear() {
  opens++;
  stopExport();
  clearTimeout(redecode);
  if (file) worker.postMessage({ type: 'close', seq: ++seq });
  file = null;
  busy = dirty = drawn = animated = playing = decoding = false;
  pos = 0;
  notice = '';
  delete document.body.dataset.kind;
  $('textSettings').hidden = true;
  $('file').value = '';
  blank();
  status('Choose a file to begin.');
  refresh();
}

// ---- input ----
const supported = Object.values(EXTS).flat().map((e) => `.${e}`);
$('file').addEventListener('click', async (e) => {
  if (!window.showOpenFilePicker) return; // the plain file input does the job
  e.preventDefault();
  try {
    const [handle] = await showOpenFilePicker({ types: [{ description: 'Supported files', accept: { '*/*': supported } }] });
    await load(await handle.getFile(), handle);
  } catch (err) {
    if (err.name !== 'AbortError') status(`Couldn't open the file: ${err.message}`);
  }
});
$('file').addEventListener('change', () => { const f = $('file').files[0]; if (f) load(f); });

addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', async (e) => {
  e.preventDefault();
  const dropped = e.dataTransfer.files[0];
  if (!dropped) return;
  // Must be requested before the first await.
  const pending = e.dataTransfer.items[0]?.getAsFileSystemHandle?.();
  location.hash = '#editor';
  const handle = await pending?.catch(() => null);
  load(dropped, handle?.kind === 'file' ? handle : undefined);
});

// Live reload: poll the script's modified time every 500 ms.
let polling = false;
setInterval(async () => {
  const f = file;
  if (polling || f?.kind !== 'rhai' || !f.handle) return;
  polling = true;
  try {
    const next = await f.handle.getFile();
    if (f === file && next.lastModified !== f.modified && await send(next, f.kind)) {
      f.modified = next.lastModified;
      f.blob = next; // export uses the newest script
    }
  } catch {} // mid-save or moved: try again next tick
  polling = false;
}, 500);

function changed() {
  readSettings();
  persist();
  notice = '';
  if (file?.kind === 'video') {
    clearTimeout(redecode);
    if (file.key !== `${settings.width}/${fps()}`) redecode = setTimeout(decodeVideo, 300);
  }
  if (animated) pos %= steps();
  refresh();
  render();
}
for (const id of ['settings', 'styles']) {
  $(id).addEventListener('input', (e) => { if (e.isTrusted && e.target.id !== 'calm') changed(); });
  // write clamped values back once typing is finished
  $(id).addEventListener('change', (e) => { if (e.target.type === 'number') showSettings(); });
}
$('reset').onclick = () => {
  settings.adjust = { ...ADJUST };
  showSettings();
  changed();
};

$('clear').onclick = clear;

function toggle() {
  if (count() < 2) return;
  if (!playing && !loop.checked && Math.floor(pos) >= steps() - 1) pos = 0;
  playing = !playing;
  refresh();
}
function seek(i) {
  pos = Math.min(count() - 1, Math.max(0, i));
  refresh();
  render();
}
$('play').onclick = toggle;
$('seek').oninput = () => { playing = false; seek(Number($('seek').value)); };

// Space / Left / Right, ignored while another control has focus.
addEventListener('keydown', (e) => {
  const focus = document.activeElement;
  if (!animated || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
  if (focus && focus !== document.body && focus !== $('seek')) return;
  if (e.code === 'Space') {
    e.preventDefault();
    if (!e.repeat) toggle();
  } else if (focus !== $('seek') && !playing && file.kind === 'video' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    e.preventDefault(); // a focused slider handles the arrows itself
    seek(index() + (e.key === 'ArrowLeft' ? -1 : 1));
  }
});

let last = performance.now();
requestAnimationFrame(function tick(now) {
  requestAnimationFrame(tick);
  const dt = Math.max(0, now - last) / 1000;
  last = now;
  if (!playing) return;
  const before = Math.floor(pos);
  pos += dt * fps();
  if (pos >= steps()) {
    if (loop.checked) pos %= steps();
    else { pos = steps() - 1; playing = false; }
  }
  if (Math.floor(pos) !== before || !playing) { refresh(); render(); }
});

$('export').onclick = () => {
  if (exporter) {
    stopExport();
    say('Export cancelled.');
    return refresh();
  }
  if (file.kind === 'video' || animated) return exportMovie();
  exporting = true;
  status('Exporting…');
  refresh();
  worker.postMessage({ type: 'export', settings });
};

// ---- AI prompts (fetched up front so the clipboard write stays inside the click) ----
const prompts = {};
for (const n of ['core', 'still', 'live']) {
  fetch(`./ai_prompt_${n}.txt`).then((r) => (r.ok ? r.text() : null)).then((t) => { prompts[n] = t; }).catch(() => {});
}
for (const [id, mode] of [['copyImage', 'still'], ['copyVideo', 'live']]) {
  $(id).onclick = async () => {
    try {
      if (!prompts.core || !prompts[mode]) throw new Error('not loaded');
      const tail = prompts[mode].replace(/LOOP LENGTH \(seconds\): .*/, `LOOP LENGTH (seconds): ${settings.duration}`);
      await navigator.clipboard.writeText(prompts.core + tail);
      $(id).textContent = 'Copied';
      setTimeout(() => { $(id).textContent = 'Copy'; }, 1500);
    } catch {
      status("Couldn't copy the prompt.");
    }
  };
}

$('charset').replaceChildren(...CHARSETS.map((c) => new Option(c)));
showSettings();
startWorker();
refresh();
initLibrary({
  current: () => file,
  settings: () => structuredClone(settings),
  ready: () => !exporter && !$('export').disabled,
  say,
  open(blob, saved, id) {
    settings = sanitize(saved);
    persist();
    showSettings();
    load(blob);
    if (file) file.libraryId = id;
  },
  exportOutput: () => new Promise((ok) => {
    if (exporter || $('export').disabled) return ok(null);
    sink = ok;
    $('export').onclick();
  }),
});
