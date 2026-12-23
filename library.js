// Web version of library.rs + library_view.rs + save_dialog.rs. One IndexedDB record per item: meta + files{name: Blob}.
const $ = (id) => document.getElementById(id);
const KINDS = ['Image', 'Video', 'Text', 'Rhai'];
const WARN = 200 * 1024 * 1024;
const el = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const button = (text, onclick) => el('button', { type: 'button', textContent: text, onclick });

// ---- storage ----
let db;
async function run(mode, fn) {
  db ??= await new Promise((ok, no) => {
    const r = indexedDB.open('asciify', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('items', { keyPath: 'id' });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
  return new Promise((ok, no) => {
    const tx = db.transaction('items', mode);
    const req = fn(tx.objectStore('items'));
    tx.oncomplete = () => ok(req.result);
    tx.onabort = () => no(req.error ?? tx.error);
  });
}
const byNewest = (a, b) => b.created - a.created || b.id.length - a.id.length || b.id.localeCompare(a.id);
const list = async () => (await run('readonly', (s) => s.getAll())).sort(byNewest);
const put = (item) => run('readwrite', (s) => s.put(item));
const get = async (id) => {
  const item = await run('readonly', (s) => s.get(id));
  if (!item) throw new Error("That library item can't be read.");
  return item;
};
// A taken id is bumped, never overwritten.
async function add(item, want) {
  for (let n = BigInt(want); ; n++) {
    try { return await run('readwrite', (s) => s.add({ ...item, id: String(n) })); }
    catch (e) { if (e.name !== 'ConstraintError') throw e; }
  }
}
const metaOf = ({ files, ...meta }) => meta;
const metaJson = (item) => JSON.stringify(metaOf(item), null, 2);
const sizeOf = (i) => Object.values(i.files).reduce((n, b) => n + b.size, new Blob([metaJson(i)]).size);

// ---- validation (same rules as library.rs) ----
const plain = (f) => typeof f === 'string' && f !== '' && f !== '.' && f !== '..' && !/[/\\]/.test(f);
const whole = (n) => Number.isInteger(n) && n >= 0;
function checkMeta(m, has, now) {
  if (!m || typeof m.id !== 'string' || typeof m.name !== 'string' || !KINDS.includes(m.kind)
    || !whole(m.created) || !whole(m.source_bytes)
    || (m.settings !== undefined && (typeof m.settings !== 'object' || !m.settings))) throw new Error('not a library item');
  if (!plain(m.source_file) || !has(m.source_file)) throw new Error('source file missing');
  const present = (f) => (plain(f) && has(f) ? f : null);
  const id = /^\d+$/.test(m.id) && BigInt(m.id) < 2n ** 64n ? m.id : String(now);
  return { ...m, id, settings: m.settings ?? {}, thumb_file: present(m.thumb_file), output_file: present(m.output_file) };
}
const sample = { id: '../x', name: 'a', kind: 'Image', created: 1, source_bytes: 1, source_file: 'source.png', thumb_file: '../t' };
console.assert(checkMeta(sample, () => true, 7).id === '7' && checkMeta(sample, () => true, 7).thumb_file === null, 'checkMeta');

// ---- zip and folder import/export ----
let zipLib;
const jszip = () => (zipLib ??= new Promise((ok, no) => {
  document.head.append(el('script', {
    src: '../fold/lib/jszip.min.js',
    onload: () => ok(window.JSZip),
    onerror: () => { zipLib = null; no(new Error("Couldn't load the zip library.")); },
  }));
}));

async function exportAll() {
  const zip = new (await jszip())();
  for (const item of await list()) {
    const dir = zip.folder(item.id);
    dir.file('meta.json', metaJson(item));
    for (const [name, blob] of Object.entries(item.files)) dir.file(name, blob);
  }
  download(await zip.generateAsync({ type: 'blob' }), 'asciify-library.zip');
}

// entries: Map of "folder/file" -> () => Promise<Blob>
async function importEntries(entries) {
  let paths = [...entries.keys()].map((p) => [p.split('/'), p]);
  // A wrapper folder (the picked or zipped "library" folder) is stripped.
  const roots = new Set(paths.map(([parts]) => parts[0]));
  const [root] = roots;
  const wrapped = roots.size === 1 && !entries.has(`${root}/meta.json`);
  if (wrapped) paths = paths.map(([parts, p]) => [parts.slice(1), p]);
  const dirs = new Map();
  for (const [parts, p] of paths) {
    if (parts.length < 2 || !parts[0]) continue;
    if (!dirs.has(parts[0])) dirs.set(parts[0], new Map());
    if (parts.length === 2) dirs.get(parts[0]).set(parts[1], entries.get(p));
  }
  const now = Date.now();
  let imported = 0, skipped = 0;
  for (const name of [...dirs.keys()].sort()) {
    const files = dirs.get(name);
    try {
      const meta = checkMeta(JSON.parse(await (await files.get('meta.json')()).text()), (f) => files.has(f), now);
      const kept = {};
      for (const f of [meta.source_file, meta.thumb_file, meta.output_file]) if (f) kept[f] = await files.get(f)();
      await add({ ...meta, files: kept }, meta.id);
      imported++;
    } catch { skipped++; }
  }
  return `Imported ${imported} item(s), skipped ${skipped}.`;
}

async function importZip(file) {
  const zip = await (await jszip()).loadAsync(file);
  const files = Object.values(zip.files).filter((f) => !f.dir);
  return importEntries(new Map(files.map((f) => [f.name, () => f.async('blob')])));
}
const importFolder = (files) => importEntries(new Map([...files].map((f) => [f.webkitRelativePath, async () => f])));

// ---- helpers ----
function download(blob, name) {
  const a = el('a', { href: URL.createObjectURL(blob), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
const bytes = (b) => (b < 1024 ? `${b} B` : b < 1024 ** 2 ? `${(b / 1024).toFixed(0)} KB`
  : b < 1024 ** 3 ? `${(b / 1024 ** 2).toFixed(1)} MB` : `${(b / 1024 ** 3).toFixed(2)} GB`);
const date = (s) => new Date(s * 1000).toISOString().slice(0, 10);
const ext = (name) => name.split('.').pop().toLowerCase();

// PNG, max 256px, from the source. Null for text/rhai or a format the browser can't decode.
async function makeThumb(blob, kind) {
  if (kind !== 'Image' && kind !== 'Video') return null;
  let url;
  try {
    let src = await createImageBitmap(blob).catch(() => null); // images and GIF
    if (!src) {
      url = URL.createObjectURL(blob);
      src = el('video', { muted: true, preload: 'auto', src: url });
      await new Promise((ok, no) => { src.onloadeddata = ok; src.onerror = no; setTimeout(no, 10000); });
    }
    const w = src.videoWidth ?? src.width, h = src.videoHeight ?? src.height;
    const k = Math.min(1, 256 / Math.max(w, h));
    const c = el('canvas', { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) });
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    return await new Promise((ok) => c.toBlob(ok, 'image/png'));
  } catch { return null; } finally { if (url) URL.revokeObjectURL(url); }
}

export function initLibrary(app) {
  const note = el('output');
  const total = el('small');
  const gallery = el('ul', { id: 'gallery' });
  gallery.className = 'grid';
  const guard = async (fn) => {
    try { const text = await fn(); if (text) note.value = text; }
    catch (e) { note.value = e.name === 'QuotaExceededError' ? 'Not enough browser storage.' : e.message; app.say(note.value); }
    await refresh();
  };

  // ---- open and download ----
  const source = async (item, base) => (base ? await fetched(base, item.source_file) : item.files[item.source_file]);
  async function fetched(base, name) {
    const r = await fetch(base + encodeURIComponent(name));
    if (!r.ok) throw new Error(`Couldn't load ${name}.`);
    return r.blob();
  }
  async function open(item, base) {
    const blob = await source(item, base);
    const file = new File([blob], `${item.name}.${ext(item.source_file)}`, { type: blob.type });
    location.hash = '#editor';
    app.open(file, item.settings, base ? null : item.id);
    return file;
  }
  async function save(item, base) {
    const out = item.output_file;
    if (out) return download(base ? await fetched(base, out) : item.files[out], `${item.name}.${ext(out)}`);
    const file = await open(item, base); // no kept output: render it again
    for (let i = 0; i < 1500 && app.current()?.blob === file; i++) {
      if (app.ready()) return void $('export').click();
      await new Promise((ok) => setTimeout(ok, 200));
    }
  }

  // ---- cards ----
  async function card(item, base) {
    const li = $('cardTemplate').content.firstElementChild.cloneNode(true);
    li.querySelector('strong').textContent = item.name;
    li.querySelector('small').textContent = `${item.kind} · ${date(item.created)} · ${bytes(item.source_bytes)}`;
    const bar = el('div', { className: 'bar' });
    const actions = () => bar.replaceChildren(
      button('Open', () => guard(async () => { await open(item, base); })),
      button('Download', () => guard(async () => { await save(item, base); })),
      ...(base ? [] : [button('Rename', rename), button('Delete', confirmDelete)]),
    );
    function rename() {
      const input = el('input', { value: item.name, maxLength: 80, ariaLabel: 'Name' });
      const commit = () => guard(async () => {
        if (!input.value.trim()) throw new Error("Name can't be empty.");
        await put({ ...await get(item.id), name: input.value.trim() });
      });
      input.onkeydown = (e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') actions(); };
      bar.replaceChildren(input, button('Save', commit), button('Cancel', actions));
      input.focus();
    }
    function confirmDelete() {
      bar.replaceChildren('Delete this item permanently?',
        button('Delete', () => guard(async () => { await run('readwrite', (s) => s.delete(item.id)); })),
        button('Cancel', actions));
      bar.lastChild.focus();
    }
    actions();
    li.append(bar);
    try {
      if (item.thumb_file) {
        const img = await createImageBitmap(base ? await fetched(base, item.thumb_file) : item.files[item.thumb_file]);
        const c = li.querySelector('canvas');
        const k = Math.max(c.width / img.width, c.height / img.height);
        c.getContext('2d').drawImage(img, (c.width - img.width * k) / 2, (c.height - img.height * k) / 2, img.width * k, img.height * k);
      }
    } catch {} // no preview
    return li;
  }

  let turn = 0;
  async function refresh() {
    const mine = ++turn;
    try {
      const items = await list();
      const cards = await Promise.all(items.map((i) => card(i)));
      if (mine !== turn) return;
      $('grid').replaceChildren(...cards);
      $('libraryEmpty').hidden = items.length > 0;
      total.textContent = `${items.length} item${items.length === 1 ? '' : 's'} · ${bytes(items.reduce((n, i) => n + sizeOf(i), 0))}`;
    } catch (e) { note.value = `Couldn't open the library: ${e.message}`; }
  }

  // Read-only gallery; hidden if there is no manifest.
  const heading = el('h2', { textContent: 'Gallery', hidden: true });
  (async () => {
    const r = await fetch('wallpapers/manifest.json');
    if (!r.ok) return;
    for (const raw of await r.json()) {
      try {
        const item = checkMeta(raw, () => true, 0);
        gallery.append(await card(item, `wallpapers/${item.id}/`));
        heading.hidden = false;
      } catch {} // bad entry
    }
  })().catch(() => {});

  // ---- header ----
  const picker = (accept, folder, fn) => {
    const input = el('input', { type: 'file', accept, hidden: true, webkitdirectory: folder });
    input.onchange = () => { const files = [...input.files]; input.value = ''; if (files.length) guard(() => fn(files)); };
    $('library').append(input);
    return () => input.click();
  };
  $('grid').before(el('div', { className: 'bar' }, total,
    button('Export library', () => guard(exportAll)),
    button('Import zip', picker('.zip', false, (f) => importZip(f[0]))),
    button('Import folder', picker('', true, importFolder))), note);
  $('library').append(heading, gallery);

  // ---- save dialog ----
  const dialog = $('saveDialog');
  const keep = el('input', { type: 'checkbox', id: 'keepOutput' });
  const warn = el('p');
  const update = el('button', { textContent: 'Update', value: 'update' });
  $('saveName').parentElement.after(el('label', { className: 'row' }, 'Also keep rendered output', keep), warn);
  $('saveConfirm').before(update);
  $('save').onclick = () => {
    const file = app.current();
    if (!file || dialog.open) return;
    update.hidden = !file.libraryId;
    $('saveConfirm').textContent = file.libraryId ? 'Save as new' : 'Save';
    $('saveName').value = file.name.replace(/\.[^.]*$/, '');
    keep.checked = false;
    warn.hidden = !(file.kind === 'video' && file.blob.size > WARN);
    warn.textContent = `Large video: ${(file.blob.size / 1048576).toFixed(0)} MB will be copied into the library.`;
    dialog.returnValue = '';
    dialog.showModal();
  };
  $('saveName').onkeydown = (e) => { // Enter would otherwise press Cancel
    if (e.key === 'Enter') { e.preventDefault(); if ($('saveName').value.trim()) dialog.close('save'); }
  };
  dialog.addEventListener('close', () => {
    const choice = dialog.returnValue, file = app.current();
    if (!file || (choice !== 'save' && choice !== 'update')) return;
    const { blob, libraryId } = file;
    const kind = file.kind[0].toUpperCase() + file.kind.slice(1);
    const settings = app.settings();
    const name = $('saveName').value.trim() || 'Untitled';
    guard(async () => {
      navigator.storage?.persist?.();
      const thumb = await makeThumb(blob, kind);
      if (choice === 'update') {
        const item = await get(libraryId);
        delete item.files[item.output_file]; // rendered with the old settings
        if (thumb) { item.thumb_file = 'thumb.png'; item.files['thumb.png'] = thumb; }
        await put({ ...item, output_file: null, settings: { ...item.settings, ...settings } });
        app.say('Library item updated.');
        return 'Library item updated.';
      }
      const source_file = `source.${ext(blob.name)}`;
      const item = {
        name, kind, created: Math.floor(Date.now() / 1000), source_file, thumb_file: thumb ? 'thumb.png' : null,
        output_file: null, settings, source_bytes: blob.size, files: { [source_file]: blob },
      };
      if (thumb) item.files['thumb.png'] = thumb;
      if (keep.checked) {
        const out = await app.exportOutput();
        if (!out) throw new Error('Not saved: the output could not be rendered.');
        item.output_file = `output.${ext(out.name)}`;
        item.files[item.output_file] = out.blob;
      }
      await add(item, Date.now());
      app.say(`Saved "${name}" to the library.`);
      return `Saved "${name}".`;
    });
  });

  addEventListener('hashchange', refresh);
  refresh();
}
