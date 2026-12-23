// Preview worker: the web version of worker.rs. A module worker; wasm lives in pkg/.
//
// In (settings is the Settings object; bytes is a Uint8Array):
//   {type:'open', seq, kind:'image'|'text'|'script', bytes, settings}
//   {type:'open', seq, kind:'video', frame:{rgba,width,height}, settings}   (frame 0)
//   {type:'render', seq, settings, t?, frame?}
//   {type:'thumbnails', seq, settings}
//   {type:'close', seq}
//   {type:'export', settings}
// Out:
//   {type:'opened', seq, animated}
//   {type:'frame', seq, pixels, width, height}
//   {type:'thumbnails', seq, pixels, width, height}   (4 images: Green, White, Grey, Color)
//   {type:'failed', seq, error, line}
//   {type:'exported', blob}  /  {type:'exportFailed', error}
//   {type:'fatal', error}   the worker has closed itself: start a new one and open again
import init, { Engine } from './pkg/asciify_wasm.js';

const BIG_W = 960, BIG_H = 540, THUMB_W = 288, THUMB_H = 162;

const ready = init();
let engine = null;
let loaded = false;
let first = null, current = null; // video frames only
let key = null;                   // settings the thumbnails were last drawn with
let queue = [];

// Queue, then drain on a later task, so a burst of requests arrives before any work starts.
self.onmessage = ({ data }) => {
  if (queue.push(data) === 1) setTimeout(flush, 0);
};

function fatal(error) {
  self.postMessage({ type: 'fatal', error });
  self.close();
}

// A trap (Rust panic, out of memory, stack overflow) leaves the wasm unusable.
const isTrap = (e) => e instanceof WebAssembly.RuntimeError || e instanceof RangeError;

function message(e) {
  if (isTrap(e)) throw e;
  return e.message ?? String(e);
}

function failed(seq, error) {
  const line = /\(line (\d+)/.exec(error)?.[1];
  self.postMessage({ type: 'failed', seq, error, line: line ? Number(line) : null });
}

function reset() {
  engine?.free();
  engine = new Engine();
  loaded = false;
  first = current = key = null;
}

const useFrame = (f) => f && engine.load_frame(f.rgba, f.width, f.height);

// Everything that changes the ASCII grid. Style and resolution don't.
function gridKey({ style, resolution, ...rest }) {
  return JSON.stringify(rest);
}

function open({ seq, kind, bytes, frame }) {
  let animated = false;
  if (kind === 'image') engine.load_image(bytes);
  else if (kind === 'text') engine.load_text(bytes);
  else if (kind === 'script') animated = engine.load_script(bytes);
  else if (kind === 'video') { useFrame(frame); first = current = frame; }
  else throw new Error('Unsupported file type.');
  loaded = true;
  self.postMessage({ type: 'opened', seq, animated });
}

async function exportPng(settings) {
  try {
    if (!loaded) throw new Error('No image is loaded.');
    useFrame(first); // like the desktop app: a video exports its first frame
    const json = JSON.stringify(settings);
    const [w, h] = engine.output_size(json);
    const pixels = engine.render(json, 0, w, h);
    const canvas = new OffscreenCanvas(w, h);
    canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer), w, h), 0, 0);
    self.postMessage({ type: 'exported', blob: await canvas.convertToBlob({ type: 'image/png' }) });
  } catch (e) {
    if (isTrap(e)) fatal(String(e));
    else self.postMessage({ type: 'exportFailed', error: e.message ?? String(e) });
  }
}

function draw(seq, render, thumbs) {
  let big = null, small = null, newKey = key;
  if (render) {
    useFrame(current);
    big = engine.render(JSON.stringify(render.settings), render.t ?? 0, BIG_W, BIG_H);
    if (gridKey(render.settings) !== key) thumbs = render;
  }
  if (thumbs) {
    useFrame(first); // thumbnails always show the first frame
    small = engine.thumbnails(JSON.stringify(thumbs.settings));
    newKey = gridKey(thumbs.settings);
  }
  key = newKey;
  if (big) self.postMessage({ type: 'frame', seq, pixels: big, width: BIG_W, height: BIG_H }, [big.buffer]);
  if (small) self.postMessage({ type: 'thumbnails', seq, pixels: small, width: THUMB_W, height: THUMB_H }, [small.buffer]);
}

async function flush() {
  try {
    await ready;
  } catch (e) {
    return fatal(`Couldn't load the converter: ${e.message ?? e}`);
  }
  const jobs = queue;
  queue = [];
  let seq = 0, render = null, thumbs = null, error = null;
  try {
    if (!engine) reset();
    for (const job of jobs) {
      if (job.type !== 'export') seq = Math.max(seq, job.seq);
      switch (job.type) {
        case 'open':
        case 'close':
          render = thumbs = error = null;
          reset(); // frees the old file before decoding the next
          if (job.type === 'close') break;
          try { open(job); render = job; } catch (e) { error = message(e); reset(); }
          break;
        case 'render':
          if (!loaded) break;
          if (job.frame) current = job.frame;
          render = job; // only the newest is drawn
          break;
        case 'thumbnails':
          if (loaded) thumbs = job;
          break;
        case 'export':
          exportPng(job.settings); // renders now; only the PNG encoding is async
          break;
      }
    }
    if (error !== null) failed(seq, error);
    else try { draw(seq, render, thumbs); } catch (e) { failed(seq, message(e)); }
  } catch (e) {
    fatal(String(e));
  }
}
