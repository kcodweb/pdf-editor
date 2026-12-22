'use strict';

// Editor tools on top of the basics in app.js: pop-up menus (right-click, "+" between pages),
// highlighting/underlining/striking out text, resizing from any corner, arranging items,
// going to a page, and printing.

/* ---------------- pop-up menu ---------------- */

const popup = document.createElement('div');
popup.className = 'menu popup-menu';
popup.setAttribute('role', 'menu');
popup.hidden = true;
document.body.append(popup);
const closePopup = () => { popup.hidden = true; };

// items: { label, run, key?, danger?, disabled? }, or null for a divider.
// at: a button to open next to, or a point { x, y }.
function showPopup(items, at) {
  popup.replaceChildren(...items.filter((item, i, all) => item || (i && all[i - 1])).map((item) => {
    if (!item) return document.createElement('hr');
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    b.textContent = item.label;
    b.disabled = !!item.disabled;
    if (item.danger) b.className = 'danger';
    if (item.key) b.append(Object.assign(document.createElement('kbd'), { textContent: item.key }));
    b.addEventListener('click', () => { closePopup(); item.run(); });
    return b;
  }));
  popup.hidden = false;
  const { offsetWidth: w, offsetHeight: h } = popup;
  const r = at.getBoundingClientRect ? at.getBoundingClientRect() : { left: at.x, width: 0, top: at.y, bottom: at.y };
  const left = at.getBoundingClientRect ? r.left + r.width / 2 - w / 2 : r.left;
  popup.style.left = `${clamp(left, 8, Math.max(8, window.innerWidth - w - 8))}px`;
  popup.style.top = `${r.bottom + h + 8 > window.innerHeight ? Math.max(8, r.top - h - 2) : r.bottom + 2}px`;
  popup.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
}

popup.addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  e.preventDefault();
  const items = [...popup.querySelectorAll('button:not(:disabled)')];
  items[(items.indexOf(document.activeElement) + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
});
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || popup.hidden) return;
  e.stopPropagation();
  closePopup();
}, true);
document.addEventListener('pointerdown', (e) => { if (!popup.contains(e.target)) closePopup(); }, true);
window.addEventListener('resize', closePopup);
window.addEventListener('blur', closePopup);

/* ---------------- arranging items ---------------- */

function restack(list, toFront) {
  const p = findPage(state.selected?.pageId);
  if (!p) return;
  pushHistory();
  const moved = p.annots.filter((x) => list.includes(x));
  const rest = p.annots.filter((x) => !list.includes(x));
  p.annots = toFront ? [...rest, ...moved] : [...moved, ...rest];
  renderOverlay(p);
}

// Signatures, stamps, logos: the same things in the same place on every other page.
function copyToAllPages(list) {
  const from = state.selected?.pageId;
  pushHistory();
  let n = 0;
  for (const p of state.pages) {
    if (p.id === from) continue;
    for (const a of list) {
      const copy = structuredClone(a);
      copy.id = uid();
      delete copy.cover;
      p.annots.push(copy);
      const b = outerBounds(copy); // pages can differ in size: keep it on the page
      translateAnnot(copy, structuredClone(copy), clamp(b.x, 0, Math.max(0, p.baseW - b.w)) - b.x, clamp(b.y, 0, Math.max(0, p.baseH - b.h)) - b.y);
    }
    renderOverlay(p);
    n++;
  }
  updateUI();
  toast(`Added to ${n} other page${n === 1 ? '' : 's'}.`);
}

// Lines up the edges or centers of the selected items.
function alignItems(list, how) {
  pushHistory();
  const all = unionBounds(list);
  for (const a of list) {
    const b = outerBounds(a);
    const dx = { left: all.x - b.x, center: all.x + all.w / 2 - b.x - b.w / 2, right: all.x + all.w - b.x - b.w }[how] || 0;
    const dy = { top: all.y - b.y, middle: all.y + all.h / 2 - b.y - b.h / 2 }[how] || 0;
    translateAnnot(a, structuredClone(a), dx, dy);
  }
  renderOverlay(findPage(state.selected.pageId));
}

function itemMenu() {
  const list = selectedAnnots();
  const [a] = list;
  const one = list.length === 1;
  const p = findPage(state.selected.pageId);
  const alone = p.annots.length === list.length;
  const align = (label, how) => ({ label, run: () => alignItems(list, how) });
  return [
    ...(one && a.type === 'text' ? [{ label: 'Edit text', run: () => startEdit(p, a, false, snapshot()) }] : []),
    ...(one && a.type === 'note' ? [{ label: 'Edit comment', run: () => startNoteEdit(p, a, false, snapshot()) }] : []),
    ...(one && a.type !== 'note' ? [{ label: a.link ? 'Edit link…' : 'Add a link…', run: () => openLinkDialog(p, a) }] : []),
    { label: 'Duplicate', key: 'Ctrl+D', run: duplicateSelected },
    ...(state.pages.length > 1 && !list.some((x) => x.type === 'markup' || x.cover) ? [{ label: 'Put on every page', run: () => copyToAllPages(list) }] : []),
    null,
    ...(one ? [] : [align('Align left', 'left'), align('Align centers', 'center'), align('Align right', 'right'), align('Align tops', 'top'), align('Align middles', 'middle'), null]),
    ...(one && a.turn ? [{ label: 'Straighten', run: () => setStyle('turn', 0) }] : []),
    { label: 'Bring to front', disabled: alone, run: () => restack(list, true) },
    { label: 'Send to back', disabled: alone, run: () => restack(list, false) },
    null,
    { label: one ? 'Delete' : `Delete ${list.length} items`, key: 'Del', danger: true, run: deleteSelected },
  ];
}

function pageMenu(id) {
  const ids = state.pageSel.has(id) ? targetPageIds() : [id];
  const index = state.pages.findIndex((p) => p.id === id);
  const what = ids.length > 1 ? `${ids.length} pages` : 'page';
  return [
    { label: `Rotate ${what} right`, run: () => rotatePages(ids, 90) },
    { label: `Rotate ${what} left`, run: () => rotatePages(ids, -90) },
    { label: `Duplicate ${what}`, run: () => duplicatePages(ids) },
    { label: `Save ${what} as a new PDF`, run: () => extractPages(ids) },
    null,
    { label: 'Insert PDF or images after…', run: () => pickInsertFiles(index + 1) },
    { label: 'Insert blank page after', run: () => addBlankPage(index + 1) },
    null,
    { label: `Delete ${what}`, danger: true, run: () => deletePages(ids) },
  ];
}

function onContextMenu(e) {
  if (e.pointerType === 'touch' || e.target.closest('input, textarea, select')) return;
  const thumb = e.target.closest('.thumb');
  const pageEl = e.target.closest('.page');
  if (!thumb && !pageEl) return;
  if (state.tool === 'edittext' && String(window.getSelection())) return; // let people copy selected text
  e.preventDefault();
  finishEdit();
  if (thumb) { showPopup(pageMenu(thumb.dataset.id), { x: e.clientX, y: e.clientY }); return; }
  const p = findPage(pageEl.dataset.id);
  const hit = findAnnot(p, e.target.closest('[data-aid]')?.dataset.aid);
  if (hit) {
    if (state.tool !== 'select') setTool('select');
    if (!selectedAnnots().includes(hit)) setSelected({ pageId: p.id, annotId: hit.id });
    showPopup(itemMenu(), { x: e.clientX, y: e.clientY });
  } else {
    const paste = clip ? [{ label: 'Paste', key: 'Ctrl+V', run: () => addAnnotCopies(clip.annots, p.id, 0) }, null] : [];
    showPopup([...paste, ...pageMenu(p.id)], { x: e.clientX, y: e.clientY });
  }
}

/* ---------------- selecting several items, moving, turning ---------------- */

// `turn` rotates an item (degrees clockwise) about the middle of its own, unturned bounds.
const canTurn = (a) => ['image', 'stamp', 'ink'].includes(a.type) || (a.type === 'text' && !a.cover) || canFill(a);
const middleOf = (b) => [b.x + b.w / 2, b.y + b.h / 2];
function turnTransform(a) {
  return a.turn ? `rotate(${a.turn} ${middleOf(annotBounds(a)).join(' ')})` : '';
}
function turnPoint(a, x, y) {
  if (!a.turn) return { x, y };
  const [cx, cy] = middleOf(annotBounds(a));
  const r = rotatePoint(x - cx, y - cy, a.turn);
  return { x: r.x + cx, y: r.y + cy };
}
// The upright box around an item as it appears on the page.
function outerBounds(a) {
  const b = annotBounds(a);
  if (!a.turn) return b;
  const [cx, cy] = middleOf(b);
  const r = rotateRect({ x: b.x - cx, y: b.y - cy, w: b.w, h: b.h }, a.turn);
  return { x: r.x + cx, y: r.y + cy, w: r.w, h: r.h };
}
function unionBounds(list) {
  const all = list.map(outerBounds);
  const x = Math.min(...all.map((b) => b.x));
  const y = Math.min(...all.map((b) => b.y));
  return { x, y, w: Math.max(...all.map((b) => b.x + b.w)) - x, h: Math.max(...all.map((b) => b.y + b.h)) - y };
}

// Changing a turned item's size moves its middle, and so the whole item: shift it back so the
// given corner stays where it was on the page.
const OPPOSITE = { nw: 'se', ne: 'sw', sw: 'ne', se: 'nw', e: 'nw', w: 'ne' };
const cornerOf = (b, corner) => [corner.includes('w') ? b.x : b.x + b.w, corner.includes('n') ? b.y : b.y + b.h];
function pinCorner(a, corner, at) {
  const now = turnPoint(a, ...cornerOf(annotBounds(a), corner));
  translateAnnot(a, structuredClone(a), at.x - now.x, at.y - now.y);
}
function keepCorner(a, corner, change) {
  const at = a.turn && turnPoint(a, ...cornerOf(annotBounds(a), corner));
  change();
  if (at) pinCorner(a, corner, at);
}

function turnToward(b, pt, steps) {
  const [cx, cy] = middleOf(b);
  let deg = (Math.atan2(pt.y - cy, pt.x - cx) * 180) / Math.PI + 90;
  if (steps) deg = Math.round(deg / 15) * 15;
  else if (Math.abs(deg - Math.round(deg / 90) * 90) < 3) deg = Math.round(deg / 90) * 90; // easy to straighten
  return Math.round(((deg % 360) + 360) % 360 * 10) / 10;
}

function toggleSelected(p, a) {
  const same = state.selected?.pageId === p.id;
  const ids = same ? selectedAnnots().map((x) => x.id) : [];
  const next = ids.includes(a.id) ? ids.filter((id) => id !== a.id) : [...ids, a.id];
  setSelected(next.length ? { pageId: p.id, annotId: next[0], also: next.slice(1) } : null);
}
function selectInBox(p, box, before) {
  const inside = p.annots.filter((a) => {
    const b = outerBounds(a);
    return b.x < box.x + box.w && b.x + b.w > box.x && b.y < box.y + box.h && b.y + b.h > box.y;
  });
  const ids = [...new Set([...before, ...inside].map((a) => a.id))];
  state.selected = ids.length ? { pageId: p.id, annotId: ids[0], also: ids.slice(1) } : null;
}
function selectAllOnPage() {
  const p = state.pages[state.current];
  if (!p || !p.annots.length) return;
  if (state.tool !== 'select') setTool('select');
  setSelected({ pageId: p.id, annotId: p.annots[0].id, also: p.annots.slice(1).map((a) => a.id) });
}

// Moving: everything selected goes together, and edges or centers click into line with the page's
// middle and the other items (hold Alt or Ctrl to place freely).
function startMove({ svg, p, a, start, together }) {
  const list = selectedAnnots();
  const others = p.annots.filter((x) => !list.includes(x) && x.type !== 'markup').map(outerBounds);
  drag = {
    mode: 'move', svg, p, a, start, together, moved: false, snap: snapshot(),
    group: list.map((x) => ({ a: x, orig: structuredClone(x) })),
    box0: unionBounds(list),
    xs: [p.baseW / 2, ...others.flatMap((b) => [b.x, b.x + b.w / 2, b.x + b.w])],
    ys: [p.baseH / 2, ...others.flatMap((b) => [b.y, b.y + b.h / 2, b.y + b.h])],
  };
}
function snapMove(d, dx, dy, free) {
  d.guides = [];
  if (free) return { dx, dy };
  const near = 6 / state.zoom;
  const fit = (start, size, delta, lines, axis) => {
    let best = null;
    for (const line of lines) {
      for (const part of [0, 0.5, 1]) {
        const off = line - (start + size * part + delta);
        if (Math.abs(off) < near && (!best || Math.abs(off) < Math.abs(best.off))) best = { off, line };
      }
    }
    if (best) d.guides.push({ axis, at: best.line });
    return delta + (best ? best.off : 0);
  };
  return { dx: fit(d.box0.x, d.box0.w, dx, d.xs, 'x'), dy: fit(d.box0.y, d.box0.h, dy, d.ys, 'y') };
}
function drawDragHelpers(g, p) {
  const w = 1 / state.zoom;
  for (const { axis, at } of drag.guides || []) {
    g.appendChild(svgEl('path', { class: 'guide', d: axis === 'x' ? `M${at} 0V${p.baseH}` : `M0 ${at}H${p.baseW}`, 'stroke-width': w }));
  }
  if (drag.box) g.appendChild(svgEl('rect', { class: 'marquee', x: drag.box.x, y: drag.box.y, width: drag.box.w, height: drag.box.h, 'stroke-width': w }));
}

/* ---------------- links on items ---------------- */

// link: { url } or { pageId }. Works like a link in any PDF viewer once downloaded.
let linkTarget = null;
function openLinkDialog(p, a) {
  linkTarget = { p, a };
  const index = a.link?.pageId ? state.pages.findIndex((x) => x.id === a.link.pageId) : -1;
  $('linkTo').value = a.link?.url || (index >= 0 ? `Page ${index + 1}` : '');
  $('linkRemove').hidden = !a.link;
  $('linkError').hidden = true;
  openModal('linkModal');
  $('linkTo').select();
}
// "example.com", "me@mail.com", "page 3" -> a link, or null when it isn't one.
function parseLink(text) {
  const t = text.trim();
  const page = t.match(/^(?:page\s*)?(\d+)$/i);
  if (page) return state.pages[page[1] - 1] ? { pageId: state.pages[page[1] - 1].id } : null;
  if (/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(t)) return { url: `mailto:${t}` };
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:(?!\d)/i.test(t) ? t : `https://${t}`);
    const web = /^https?:$/.test(url.protocol) && url.hostname.includes('.');
    return web || /^(mailto|tel):$/.test(url.protocol) ? { url: url.href } : null;
  } catch { return null; }
}
function setLink(link) {
  const { p, a } = linkTarget;
  pushHistory();
  if (link) a.link = link; else delete a.link;
  closeModal('linkModal');
  renderOverlay(p);
  updateUI();
}
function linkEls(a) {
  const b = annotBounds(a);
  const title = svgEl('title');
  const n = state.pages.findIndex((p) => p.id === a.link.pageId) + 1;
  title.textContent = `Link: ${a.link.url || (n ? `page ${n}` : 'page deleted')}`;
  return [title, svgEl('rect', { class: 'link-outline', x: b.x - 2, y: b.y - 2, width: b.w + 4, height: b.h + 4 })];
}

/* ---------------- resizing ---------------- */

// Drags one corner; the opposite corner stays where it is. ob: bounds when the drag started.
function resizeAnnot(a, orig, ob, corner, dx, dy, free) {
  const right = corner.includes('e');
  const bottom = corner.includes('s');
  const gw = right ? dx : -dx;
  const gh = bottom ? dy : -dy;
  if (corner.length === 1) { // the side of a text box: change its width, wrapping the text
    a.w = Math.max(a.size * 1.5, ob.w + gw);
    a.x = right ? orig.x : orig.x + ob.w - a.w;
  } else if (a.type === 'text') {
    a.size = clamp(orig.size * Math.max(0.05, (ob.w + gw) / ob.w), 4, 300);
    if (orig.w) a.w = (orig.w * a.size) / orig.size;
    a.x = orig.x;
    a.y = orig.y;
    const b = annotBounds(a);
    translateAnnot(a, structuredClone(a), right ? ob.x - b.x : ob.x + ob.w - (b.x + b.w), bottom ? ob.y - b.y : ob.y + ob.h - (b.y + b.h));
  } else if (a.type === 'ink') {
    let sx = Math.max(0.05, (ob.w + gw) / ob.w);
    let sy = Math.max(0.05, (ob.h + gh) / ob.h);
    if (!free) sx = sy = Math.max(sx, sy);
    const ax = right ? ob.x : ob.x + ob.w;
    const ay = bottom ? ob.y : ob.y + ob.h;
    a.points = orig.points.map(([x, y]) => [ax + (x - ax) * sx, ay + (y - ay) * sy]);
  } else {
    let w = Math.max(4, orig.w + gw);
    let h = Math.max(4, orig.h + gh);
    if ((a.type === 'image' || a.type === 'stamp') && !free) {
      const ratio = orig.w / orig.h;
      if (w / h > ratio) h = w / ratio; else w = h * ratio;
    }
    Object.assign(a, { w, h, x: right ? orig.x : orig.x + orig.w - w, y: bottom ? orig.y : orig.y + orig.h - h });
  }
}

/* ---------------- marking text ---------------- */

// Highlight, underline and strikethrough follow the page's own lines of text (or OCR results).
// Annotation: { type: 'markup', kind, color, quads: [{ x, w, b, s }] } with b = baseline, s = text size.
const linesReady = new Map(); // lines already read, so dragging doesn't have to wait
const linesNow = (p) => state.ocr[ocrKey(p)] || linesReady.get(ocrKey(p)) || [];

const quadRect = (q) => ({ x: q.x, y: q.b - q.s * 0.88, w: q.w, h: q.s * 1.12 });
const quadLine = (kind, q) => ({ y: q.b + (kind === 'underline' ? q.s * 0.14 : -q.s * 0.28), width: Math.max(0.6, q.s * 0.065) });

function markupBounds(a) {
  const rects = a.quads.map(quadRect);
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y };
}

// The place in the text nearest a point. `strict` only accepts points on (or right beside) a line.
function caretAt(p, pt, strict) {
  let best = null;
  let bestDist = Infinity;
  for (const line of linesNow(p)) {
    if (line.angle) continue;
    const dy = Math.max(0, line.baseline - line.size * 0.95 - pt.y, pt.y - line.baseline - line.size * 0.35);
    const dx = Math.max(0, line.x - pt.x, pt.x - line.x - line.w);
    if (strict && (dy > 0 || dx > line.size * 0.6)) continue;
    const dist = dy * 3 + dx;
    if (dist < bestDist) { best = line; bestDist = dist; }
  }
  if (!best) return null;
  const at = lineMeasurer(best, genericMeasure(best));
  let offset = 0;
  for (let i = 1; i <= best.text.length; i++) if (Math.abs(best.x + at(i) - pt.x) < Math.abs(best.x + at(offset) - pt.x)) offset = i;
  return { line: best, offset };
}

// Whole words between two carets, one piece per line, staying in the column(s) being dragged over.
function markupQuads(p, from, to) {
  const before = (a, b) => (Math.abs(a.line.baseline - b.line.baseline) < a.line.size * 0.35
    ? a.line.x + a.offset - (b.line.x + b.offset) : a.line.baseline - b.line.baseline);
  const [a, b] = (from.line === to.line ? from.offset - to.offset : before(from, to)) <= 0 ? [from, to] : [to, from];
  const overlaps = (l, m) => l.x < m.x + m.w && m.x < l.x + l.w;
  const quads = [];
  for (const line of linesNow(p)) {
    if (line.angle) continue;
    let start = 0;
    let end = line.text.length;
    if (line === a.line) start = a.offset;
    if (line === b.line) end = b.offset;
    if (line !== a.line && line !== b.line) {
      const here = { line, offset: 0 };
      if (before(a, here) > 0 || before(here, b) > 0 || !(overlaps(line, a.line) || overlaps(line, b.line))) continue;
    }
    while (start > 0 && /\S/.test(line.text[start - 1]) && /\S/.test(line.text[start] || '')) start--;
    while (end < line.text.length && /\S/.test(line.text[end]) && /\S/.test(line.text[end - 1] || '')) end++;
    while (start < end && /\s/.test(line.text[start])) start++;
    while (end > start && /\s/.test(line.text[end - 1])) end--;
    if (end <= start) continue;
    const at = lineMeasurer(line, genericMeasure(line));
    quads.push({ x: line.x + at(start), w: at(end) - at(start), b: line.baseline, s: line.size });
  }
  return quads;
}

function markupEls(a) {
  return a.quads.flatMap((q) => {
    const r = quadRect(q);
    const box = { x: r.x, y: r.y, width: r.w, height: r.h };
    if (a.kind === 'highlight') return [svgEl('rect', { ...box, fill: a.color, 'fill-opacity': 0.4, style: 'mix-blend-mode:multiply' })];
    const { y, width } = quadLine(a.kind, q);
    return [svgEl('rect', { ...box, fill: 'none' }), svgEl('path', { d: `M${q.x} ${y}h${q.w}`, stroke: a.color, 'stroke-width': width, fill: 'none' })];
  });
}

/* ---------------- going to a page ---------------- */

function goToPage(n) {
  if (!state.pages.length) return;
  const i = clamp(Math.round(n) || 1, 1, state.pages.length) - 1;
  const el = pageElOf(state.pages[i].id);
  if (el) viewer.scrollTo({ top: el.offsetTop - 24 });
}

/* ---------------- printing ---------------- */

async function printDocument() {
  if (!state.pages.length || job.depth) return;
  finishEdit();
  busy(true, 'Preparing to print…');
  try {
    const bytes = await buildFinalPdf(state.pages, { flatten: true });
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    document.getElementById('printFrame')?.remove();
    const frame = document.createElement('iframe');
    frame.id = 'printFrame';
    frame.title = 'Print';
    frame.addEventListener('load', () => {
      try {
        frame.contentWindow.focus();
        frame.contentWindow.print();
      } catch {
        window.open(url, '_blank'); // no PDF viewer inside pages: print from the new tab instead
      }
    });
    frame.src = url;
    document.body.append(frame);
    setTimeout(() => URL.revokeObjectURL(url), 10 * 60000);
  } catch (err) {
    if (isCancel(err)) return;
    console.error(err);
    toast(`Couldn't prepare the PDF for printing: ${err.message}`);
  } finally {
    busy(false);
  }
}

/* ---------------- wiring ---------------- */

function initAnnotTools() {
  thumbsEl.addEventListener('scroll', closePopup);
  $('siteScroll').addEventListener('scroll', closePopup);
  viewer.addEventListener('contextmenu', onContextMenu);
  thumbsEl.addEventListener('contextmenu', onContextMenu);
  $('btnItemMenu').addEventListener('click', (e) => { if (selectedAnnot()) showPopup(itemMenu(), e.currentTarget); });
  $('btnPrint').addEventListener('click', printDocument);

  const num = $('pageNum');
  num.addEventListener('focus', () => num.select());
  num.addEventListener('change', () => { goToPage(Number(num.value)); num.blur(); });
  num.addEventListener('keydown', (e) => { if (e.key === 'Enter') { goToPage(Number(num.value)); num.blur(); } });

  const name = $('docName');
  name.addEventListener('change', () => {
    state.fileName = safeName(name.value.replace(/\.pdf$/i, ''));
    state.pages.forEach(renderOverlay); // headers can show the file name
    updateUI();
  });
  name.addEventListener('keydown', (e) => { if (e.key === 'Enter') name.blur(); });

  document.querySelectorAll('[data-mark]').forEach((b) => b.addEventListener('click', () => { state.markKind = b.dataset.mark; updateUI(); }));

  $('linkForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const link = parseLink($('linkTo').value);
    $('linkError').hidden = !!link;
    if (link) setLink(link);
  });
  $('linkRemove').addEventListener('click', () => setLink(null));

  $('fillOn').addEventListener('change', () => setStyle('fill', $('fillOn').checked ? $('fillColor').value : null));
  $('fillColor').addEventListener('input', () => { $('fillOn').checked = true; setStyle('fill', $('fillColor').value, true); });
  $('fillColor').addEventListener('change', commitStyle);
  $('opacity').addEventListener('change', () => setStyle('opacity', Number($('opacity').value) / 100));
}

// Fill and opacity: change the selected item, or the defaults for new ones.
function setStyle(prop, value, live = false) {
  if (!selectedAnnot()) { state.itemStyle[prop] = value; return; }
  if (!styleSnap) styleSnap = snapshot();
  const able = { fill: canFill, opacity: canFade, turn: canTurn }[prop];
  for (const a of selectedAnnots()) if (able(a)) a[prop] = value;
  renderOverlay(findPage(state.selected.pageId));
  if (!live) commitStyle();
  updateUI();
}
const canFill = (a) => a.type === 'rect' && (a.kind === 'outline' || a.kind === 'ellipse');
const canFade = (a) => canFill(a) || ['ink', 'line', 'image', 'text'].includes(a.type);
