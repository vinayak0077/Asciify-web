// Video export, off the UI thread and apart from the preview engine. Cancel = terminate().
import init, { Engine } from './pkg/asciify_wasm.js';
import { exportVideo } from './video.js';

self.onmessage = async ({ data: job }) => {
  try {
    await init();
    const done = await exportVideo(new Engine(), job, (i, n) => self.postMessage({ type: 'progress', i, n }));
    self.postMessage({ type: 'done', ...done });
  } catch (e) {
    self.postMessage({ type: 'error', error: e.message ?? String(e) });
  }
};
