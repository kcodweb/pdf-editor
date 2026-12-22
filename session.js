'use strict';

// Keeps work safe.
//  - Workspaces: tool pages (Merge, Compress…) load files into the same engine as the editor, so the
//    editor's document is set aside while a tool runs and comes back untouched afterwards.
//  - Autosave: the editor's document is kept in this browser (IndexedDB), so a refresh, a crash or
//    the phone closing the tab doesn't lose anything. Copies expire after KEEP_DAYS, "Close file"
//    deletes them, and password-protected documents are never stored.

/* ---------------- workspaces ---------------- */

const blankDocument = () => ({
  sources: [], pages: [], images: {}, forms: {}, formDefaults: {}, formOptions: {}, decor: null, ocr: {},
  selected: null, current: 0, pageSel: new Set(), fileName: 'document',
});
let workspace = 'editor';
let shelvedEditor = null; // the editor's document while a tool page is using the engine

function useWorkspace(name) {
  if (name === workspace) return;
  finishEdit();
  if (!$('searchbar').hidden) closeSearch();
  if (name === 'tool') {
    if (state.pages.length) saveSession();
    shelvedEditor = { undo: undoStack.splice(0), redo: redoStack.splice(0), dirty, scroll: viewer.scrollTop, zoom: state.zoom };
    for (const key of Object.keys(blankDocument())) shelvedEditor[key] = state[key];
    Object.assign(state, blankDocument());
    dirty = false;
  } else {
    state.sources.forEach((s) => s.pdf.destroy());
    const { undo, redo, dirty: wasDirty, scroll, zoom, ...doc } = shelvedEditor;
    Object.assign(state, doc, { zoom });
    undoStack.splice(0, Infinity, ...undo);
    redoStack.splice(0, Infinity, ...redo);
    dirty = wasDirty;
    shelvedEditor = null;
    requestAnimationFrame(() => { viewer.scrollTop = scroll; });
  }
  workspace = name;
  clearDocCaches();
  pagesEl.replaceChildren();
  renderAll();
}

// The editor's document, wherever it currently is.
const editorDoc = () => (workspace === 'editor' ? state : shelvedEditor);

/* ---------------- storage ---------------- */

const KEEP_DAYS = 7;
const MAX_SAVED_BYTES = 250 * 1024 * 1024;
const TAB_KEY = 'pdf-worker:open-doc'; // sessionStorage: the document open in this tab

let dbOpening = null;
function sessionDb() {
  if (!dbOpening) {
    dbOpening = new Promise((resolve, reject) => {
      const req = indexedDB.open('pdf-worker', 1);
      req.onupgradeneeded = () => { req.result.createObjectStore('docs', { keyPath: 'id' }); req.result.createObjectStore('parts'); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('Storage is busy'));
    });
    dbOpening.catch(() => { dbOpening = null; });
  }
  return dbOpening;
}
const dbResult = (req) => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
const dbDone = (tx) => new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = tx.onabort = () => reject(tx.error); });
const partsOf = (id) => IDBKeyRange.bound(`${id}/`, `${id}/\uffff`);

const session = { id: null, written: new Set(), saved: '', timer: 0, saving: null, release: null };
const tabDoc = {
  get() { try { return sessionStorage.getItem(TAB_KEY); } catch { return null; } },
  set(id) { try { if (id) sessionStorage.setItem(TAB_KEY, id); else sessionStorage.removeItem(TAB_KEY); } catch { /* private mode */ } },
};

// Holding a lock marks a document as open in a tab, so other tabs don't offer to restore it.
async function claimSession(id) {
  session.release?.();
  session.release = null;
  session.id = id;
  tabDoc.set(id);
  if (!id || !navigator.locks) return true;
  return new Promise((resolve) => {
    navigator.locks.request(`pdf-worker:${id}`, { ifAvailable: true }, (lock) => {
      resolve(!!lock);
      return lock ? new Promise((release) => { session.release = release; }) : undefined;
    }).catch(() => resolve(true));
  });
}

async function deleteSession(id) {
  if (!id) return;
  const db = await sessionDb();
  const tx = db.transaction(['docs', 'parts'], 'readwrite');
  tx.objectStore('docs').delete(id);
  tx.objectStore('parts').delete(partsOf(id));
  await dbDone(tx);
}

// A different document is about to be opened in the editor: forget the stored copy of this one.
function startSession() {
  clearTimeout(session.timer);
  const old = session.id;
  Object.assign(session, { written: new Set(), saved: '' });
  claimSession(null);
  if (old) (session.saving || Promise.resolve()).then(() => deleteSession(old)).catch((err) => console.warn(err));
  setSaveState('');
}

const sessionContent = (doc) => JSON.stringify({
  pages: doc.pages, forms: doc.forms, formDefaults: doc.formDefaults, formOptions: doc.formOptions,
  decor: doc.decor, ocr: doc.ocr, fileName: doc.fileName,
});

function setSaveState(text, title = '') {
  $('saveState').textContent = text;
  $('saveState').title = title;
}

function scheduleSave() {
  if (workspace !== 'editor') return;
  clearTimeout(session.timer);
  if (state.pages.length) session.timer = setTimeout(saveSession, 900);
}

async function saveSession() {
  clearTimeout(session.timer);
  if (session.saving) { await session.saving; await saveSession(); return; }
  const doc = { ...editorDoc() }; // a copy: the engine may switch documents while this is writing
  if (!doc.pages.length) return;
  if (doc.sources.some((s) => s.encrypted)) { setSaveState('Not autosaved', 'Documents opened with a password are never stored in the browser.'); return; }
  if (doc.sources.reduce((n, s) => n + s.bytes.length, 0) > MAX_SAVED_BYTES) { setSaveState('Not autosaved', 'This document is too big to autosave. Download it to keep your changes.'); return; }
  const content = sessionContent(doc);
  if (content === session.saved) return;
  session.saving = (async () => {
    try {
      if (!session.id) await claimSession(uid());
      const { id, written } = session;
      if (!id) return; // the document was closed meanwhile
      const db = await sessionDb();
      const tx = db.transaction(['docs', 'parts'], 'readwrite');
      const parts = tx.objectStore('parts');
      const fresh = [];
      // Source files and images never change, so each is written once.
      doc.sources.forEach((s, i) => {
        const key = `${id}/src/${String(i).padStart(4, '0')}`;
        if (!written.has(key)) { parts.put({ bytes: s.bytes, name: s.name, hasForm: s.hasForm }, key); fresh.push(key); }
      });
      for (const [imageId, image] of Object.entries(doc.images)) {
        const key = `${id}/img/${imageId}`;
        if (!written.has(key)) { parts.put(image, key); fresh.push(key); }
      }
      tx.objectStore('docs').put({ id, savedAt: Date.now(), fileName: doc.fileName, pages: doc.pages.length, content });
      await dbDone(tx);
      if (session.id !== id) return; // another document was opened meanwhile
      fresh.forEach((key) => written.add(key));
      session.saved = content;
      setSaveState('Saved in this browser', `Your work is kept on this device for ${KEEP_DAYS} days, in case the page closes. Use More → Close file to delete it.`);
    } catch (err) {
      console.warn('Autosave failed', err);
      setSaveState('Not autosaved', 'The browser is out of storage or blocks it. Download your PDF to keep your changes.');
    } finally {
      session.saving = null;
    }
  })();
  await session.saving;
}

// True when closing the page would lose something.
function hasUnsavedWork() {
  const doc = editorDoc();
  const changed = workspace === 'editor' ? dirty : shelvedEditor.dirty;
  return changed && doc.pages.length > 0 && sessionContent(doc) !== session.saved;
}

/* ---------------- restoring ---------------- */

// Documents left behind by closed tabs, newest first. Old ones are deleted.
async function savedSessions() {
  try {
    const db = await sessionDb();
    const docs = await dbResult(db.transaction('docs').objectStore('docs').getAll());
    const held = navigator.locks ? new Set((await navigator.locks.query()).held.map((l) => l.name)) : new Set();
    const oldest = Date.now() - KEEP_DAYS * 864e5;
    const list = [];
    for (const d of docs) {
      if (d.id === session.id || held.has(`pdf-worker:${d.id}`)) continue;
      if (d.savedAt < oldest) deleteSession(d.id).catch(() => {});
      else list.push(d);
    }
    return list.sort((a, b) => b.savedAt - a.savedAt);
  } catch {
    return []; // storage blocked (private windows)
  }
}

async function restoreSession(id) {
  useWorkspace('editor');
  if (state.pages.length) return false;
  busy(true, 'Restoring your document…');
  try {
    const db = await sessionDb();
    const tx = db.transaction(['docs', 'parts']);
    const [record, keys, values] = await Promise.all([
      dbResult(tx.objectStore('docs').get(id)),
      dbResult(tx.objectStore('parts').getAllKeys(partsOf(id))),
      dbResult(tx.objectStore('parts').getAll(partsOf(id))),
    ]);
    if (!record) { if (tabDoc.get() === id) tabDoc.set(null); return false; }
    const doc = { ...blankDocument(), ...JSON.parse(record.content) };
    for (const [i, key] of keys.entries()) {
      const [, kind, name] = key.split('/');
      if (kind === 'img') doc.images[name] = values[i];
      else doc.sources.push({ ...values[i], encrypted: false, pdf: await openSourcePdf(values[i].bytes) });
    }
    resetDocument(record.fileName);
    Object.assign(state, doc);
    // A duplicated browser tab shares the id: give this copy its own.
    if (await claimSession(id)) { session.written = new Set(keys); session.saved = record.content; } else await claimSession(null);
    dirty = true;
    renderAll();
    autoFit();
    viewer.scrollTop = 0;
    updateUI();
    setSaveState('Saved in this browser');
    return true;
  } catch (err) {
    console.error(err);
    toast("Your last document couldn't be restored.");
    return false;
  } finally {
    busy(false);
  }
}

const agoText = (t) => {
  const min = Math.round((Date.now() - t) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} minute${min === 1 ? '' : 's'} ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? '' : 's'} ago`;
};

// The "Continue where you left off" list, on the home page and in the empty editor.
async function renderResume() {
  const doc = editorDoc();
  const open = doc.pages.length > 0;
  const list = open ? [] : (await savedSessions()).slice(0, 3);
  const row = (id, name, count, when) => `
    <div class="resume-row" data-session="${escapeHtml(id)}">
      <button type="button" class="resume-open" data-act="open"><b>${escapeHtml(name)}</b><span>${count} page${count === 1 ? '' : 's'} · ${when}</span></button>
      ${id ? `<button type="button" class="file-remove" data-act="discard" title="Delete this saved copy" aria-label="Delete the saved copy of ${escapeHtml(name)}">&times;</button>` : ''}
    </div>`;
  const html = open ? row('', doc.fileName, doc.pages.length, 'open in the editor')
    : list.map((s) => row(s.id, s.fileName, s.pages, `edited ${agoText(s.savedAt)}`)).join('');
  for (const box of document.querySelectorAll('.resume')) {
    box.hidden = !html;
    box.innerHTML = html ? `<div class="resume-title">Continue where you left off</div>${html}` : '';
  }
}

// Coming back to the editor in the same tab (refresh, or via another page) reopens the document.
async function resumeEditor() {
  if (state.pages.length || job.depth) return;
  const id = tabDoc.get();
  if (id && !session.id && await restoreSession(id)) return;
  renderResume();
}

function closeDocument() {
  if (hasEdits() && !confirm('Close this file? Your edits will be deleted. (Download the PDF first if you want to keep them.)')) return;
  resetDocument('document');
  dirty = false;
  renderAll();
  renderResume();
}
const hasEdits = () => dirty && state.pages.length > 0;

function initSession() {
  document.addEventListener('click', async (e) => {
    const act = e.target.closest('.resume [data-act]')?.dataset.act;
    if (!act) return;
    const { session: id } = e.target.closest('[data-session]').dataset;
    if (act === 'discard') { await deleteSession(id).catch(() => {}); renderResume(); return; }
    if (id) tabDoc.set(id);
    if (inEditor()) await restoreSession(id);
    else goTo('edit');
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden && !drag) saveSession(); });
}
