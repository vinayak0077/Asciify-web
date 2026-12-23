// Video decode and export: the web version of video.rs and export.rs.
import {
  ALL_FORMATS, AudioSampleSink, AudioSampleSource, BlobSource, BufferTarget, CanvasSink, CanvasSource,
  EncodedAudioPacketSource, EncodedPacketSink, Input, Mp4OutputFormat, Output, QUALITY_HIGH,
  WebMOutputFormat, canEncodeAudio, canEncodeVideo,
} from './vendor/mediabunny.min.mjs';

// Boomerang plays forward then backward, without repeating either end frame.
export const period = (n, boomerang) => (boomerang && n > 2 ? 2 * n - 2 : n);
export const frameAt = (k, n) => (k < n ? k : 2 * n - 2 - k);
console.assert([0, 1, 2, 3, 4, 5].map((k) => frameAt(k, 4)).join() === '0,1,2,3,2,1' && period(4, true) === 6 && period(2, true) === 2, 'boomerang');

const open = (blob) => new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
const isGif = (blob) => /\.gif$/i.test(blob.name);

function reader(width, height) {
  const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  return (source) => {
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(source, 0, 0, width, height);
    return ctx.getImageData(0, 0, width, height).data;
  };
}
const rowsFor = (cols, w, h) => Math.max(1, Math.round((cols * h) / w));

/** Yields {rgba, width, height, n, capped}, one per 1/fps, at the character-grid width. */
export async function* frames(blob, cols, fps, limit = Infinity) {
  if (isGif(blob)) return yield* gifFrames(blob, cols, fps, limit);
  const input = open(blob);
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error('This file has no video track.');
    if (!(await track.canDecode())) throw new Error("This browser can't decode this video's codec.");
    const rows = rowsFor(cols, await track.getDisplayWidth(), await track.getDisplayHeight());
    const start = await track.getFirstTimestamp();
    const all = Math.max(1, Math.round(((await track.computeDuration()) - start) * fps));
    const n = Math.min(all, limit);
    const times = (function* () { for (let i = 0; i < n; i++) yield start + i / fps; })();
    const read = reader(cols, rows);
    let rgba = null;
    for await (const wrapped of new CanvasSink(track).canvasesAtTimestamps(times)) {
      if (wrapped) rgba = read(wrapped.canvas);
      if (rgba) yield { rgba, width: cols, height: rows, n, capped: all > limit };
    }
  } finally {
    input.dispose();
  }
}

async function* gifFrames(blob, cols, fps, limit) {
  if (!self.ImageDecoder) throw new Error("This browser can't decode GIFs.");
  const decoder = new ImageDecoder({ data: await blob.arrayBuffer(), type: 'image/gif' });
  try {
    await decoder.tracks.ready;
    await decoder.completed;
    const ends = []; // seconds at which each GIF frame stops showing
    let total = 0, width = 0, height = 0;
    for (let i = 0; i < decoder.tracks.selectedTrack.frameCount; i++) {
      const { image } = await decoder.decode({ frameIndex: i });
      total += (image.duration || 100000) / 1e6;
      ends.push(total);
      width = image.displayWidth;
      height = image.displayHeight;
      image.close();
    }
    const rows = rowsFor(cols, width, height);
    const all = Math.max(1, Math.round(total * fps));
    const n = Math.min(all, limit);
    const read = reader(cols, rows);
    let at = -1, j = 0, rgba;
    for (let i = 0; i < n; i++) {
      while (j < ends.length - 1 && ends[j] <= i / fps) j++;
      if (j !== at) {
        const { image } = await decoder.decode({ frameIndex: j });
        rgba = read(image);
        image.close();
        at = j;
      }
      yield { rgba, width: cols, height: rows, n, capped: all > limit };
    }
  } finally {
    decoder.close();
  }
}

// What to draw for each output frame.
async function* sources({ kind, file, settings, fps, cached }) {
  if (kind === 'video' && !cached) return yield* frames(file, settings.width, fps);
  const n = cached?.length ?? Math.round(settings.duration * fps);
  const total = period(n, settings.boomerang);
  for (let k = 0; k < total; k++) {
    const i = frameAt(k, n);
    yield cached ? { ...cached[i], n: total } : { t: i / fps, n: total };
  }
}

// Source audio: converted to the container's usual codec if the browser can, copied otherwise.
async function openAudio(file, format) {
  if (isGif(file)) return {};
  const input = open(file);
  const track = await input.getPrimaryAudioTrack();
  if (!track) return {};
  const codec = await track.getCodec();
  const want = format instanceof Mp4OutputFormat ? 'aac' : 'opus';
  const transcode = codec !== want && (await track.canDecode()) && (await canEncodeAudio(want, {
    numberOfChannels: await track.getNumberOfChannels(), sampleRate: await track.getSampleRate(), bitrate: QUALITY_HIGH,
  }));
  if (!transcode && !format.getSupportedAudioCodecs().includes(codec)) {
    return { note: "This browser can't keep the sound, so the video is silent." };
  }
  const source = transcode ? new AudioSampleSource({ codec: want, bitrate: QUALITY_HIGH }) : new EncodedAudioPacketSource(codec);
  const items = transcode ? new AudioSampleSink(track).samples() : new EncodedPacketSink(track).packets();
  const meta = transcode ? null : { decoderConfig: await track.getDecoderConfig() };
  let next;
  // Writes audio up to `until` seconds, so it stays interleaved with the video and is trimmed to its length.
  const pump = async (start, until) => {
    next ??= await items.next();
    while (!next.done && next.value.timestamp - start < until) {
      const item = next.value;
      const ts = item.timestamp - start;
      if (ts + item.duration > 0) {
        if (transcode) {
          item.setTimestamp(Math.max(0, ts));
          await source.add(item);
        } else await source.add(item.clone({ timestamp: Math.max(0, ts) }), meta);
      }
      if (transcode) item.close();
      next = await items.next();
    }
  };
  return { source, pump, start: await (await input.getPrimaryVideoTrack()).getFirstTimestamp() };
}

async function pickFormat(width, height) {
  const can = (codec) => canEncodeVideo(codec, { width, height, bitrate: QUALITY_HIGH });
  if (await can('avc')) return { format: new Mp4OutputFormat(), codec: 'avc' };
  for (const codec of ['vp9', 'vp8']) {
    if (await can(codec)) return { format: new WebMOutputFormat(), codec, note: "This browser can't encode H.264 MP4, so it was saved as WebM." };
  }
  throw new Error("This browser can't export video. Try a recent Chrome or Edge.");
}

/** Renders every frame through `engine` and returns {blob, ext, note}. Call from a worker; terminate it to cancel. */
export async function exportVideo(engine, job, progress) {
  const { kind, file, settings, fps } = job;
  const json = JSON.stringify(settings);
  if (kind !== 'video') engine.load_script(new Uint8Array(await file.arrayBuffer()));
  let output, video, canvas, ctx, audio, picked, w, h, i = 0;
  // shortcut: the encoded file is held in memory; use a file-system StreamTarget if exports outgrow it
  for await (const src of sources(job)) {
    if (src.rgba) engine.load_frame(src.rgba, src.width, src.height);
    if (!output) {
      const tall = { P720: 720, P1080: 1080, P1440: 1440 }[settings.resolution];
      [w, h] = kind === 'video' ? engine.output_size(json) : [(tall * 16) / 9, tall];
      picked = await pickFormat(w, h);
      canvas = new OffscreenCanvas(w, h);
      ctx = canvas.getContext('2d');
      output = new Output({ format: picked.format, target: new BufferTarget() });
      video = new CanvasSource(canvas, { codec: picked.codec, bitrate: QUALITY_HIGH });
      output.addVideoTrack(video, { frameRate: fps });
      audio = kind === 'video' ? await openAudio(file, picked.format) : {};
      if (audio.source) output.addAudioTrack(audio.source);
      await output.start();
    }
    const pixels = engine.render(json, src.t ?? 0, w, h);
    ctx.putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, w * h * 4), w, h), 0, 0);
    await video.add(i / fps, 1 / fps);
    i++;
    await audio.pump?.(audio.start, i / fps);
    progress(i, src.n);
  }
  if (!output) throw new Error('No frames to export.');
  await output.finalize();
  return {
    blob: new Blob([output.target.buffer], { type: await output.getMimeType() }),
    ext: picked.format.fileExtension,
    note: [picked.note, audio.note].filter(Boolean).join(' '),
  };
}
