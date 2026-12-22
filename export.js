'use strict';

/* ---------------- building the PDF ---------------- */

// Shared across several builds (e.g. split parts) so each source file is parsed once.
function createExportContext() {
  return { srcDocs: new Map() };
}

function loadSourceDoc(ctx, src) {
  if (!ctx.srcDocs.has(src)) {
    ctx.srcDocs.set(src, (async () => {
      const doc = await PDFDocument.load(state.sources[src].bytes, { ignoreEncryption: true, parseSpeed: 1500 });
      doc.registerFontkit(fontkit);
      await applyFormValues(doc, src);
      detachWidgetPages(doc);
      resolveNamedLinks(doc);
      return doc;
    })());
  }
  return ctx.srcDocs.get(src);
}

async function buildPdf(pages, opts = {}, ctx = createExportContext()) {
  // Line breaks are measured with the browser's fonts, so make sure they have arrived.
  await Promise.all(pages.flatMap((p) => p.annots).filter((a) => a.type === 'text')
    .map((a) => document.fonts.load(fontCss(a), a.text).catch(() => {})));
  const out = await PDFDocument.create();
  out.registerFontkit(fontkit);
  const fonts = new Map();
  const images = new Map();

  // Copy pages with one copyPages call per source so shared resources stay shared.
  // A page used twice (duplicated) must come from a separate call, or both would be the same object.
  const copiedFor = new Map();
  const bySource = new Map();
  const newRefs = new Map(); // src -> (page ref in the source -> page ref in the new document)
  for (const p of pages) {
    if (p.src === null) continue;
    if (!bySource.has(p.src)) bySource.set(p.src, []);
    bySource.get(p.src).push(p);
  }
  let formSource = null;
  for (const [src, list] of bySource) {
    const doc = await loadSourceDoc(ctx, src);
    await doc.flush();
    const srcPages = doc.getPages();
    const refs = new Map();
    newRefs.set(src, refs);
    let remaining = list;
    while (remaining.length) {
      const batch = [];
      const later = [];
      const used = new Set();
      for (const p of remaining) {
        if (used.has(p.index)) later.push(p);
        else { used.add(p.index); batch.push(p); }
      }
      // Same as pdf-lib's copyPages, but with pauses so long documents don't freeze the page.
      // One copier per batch keeps shared resources (fonts, images) copied only once.
      const copier = PDFLib.PDFObjectCopier.for(doc.context, out.context);
      // Settle where links between pages lead before copying: to the new pages, or nowhere if the
      // page isn't included. (Otherwise the copier would bring along whole copies of those pages.)
      const placed = batch.map(() => out.context.nextRef());
      batch.forEach((p, n) => { if (!refs.has(srcPages[p.index].ref)) refs.set(srcPages[p.index].ref, placed[n]); });
      for (const sp of srcPages) copier.traversedObjects.set(sp.ref, refs.get(sp.ref) || PDFLib.PDFNull);
      batch.forEach((p, n) => copier.traversedObjects.set(srcPages[p.index].ref, placed[n]));
      for (const [n, p] of batch.entries()) {
        const node = copier.copy(srcPages[p.index].node);
        out.context.assign(placed[n], node);
        const page = PDFLib.PDFPage.of(node, placed[n], out);
        dropDeadLinks(page);
        copiedFor.set(p, page);
        if (n % 25 === 24) await checkpoint();
      }
      remaining = later;
    }
    if (state.sources[src].hasForm && !formSource) formSource = doc;
  }

  // Keep the original document's title, author and so on.
  const firstSrc = pages.find((p) => p.src !== null)?.src;
  if (firstSrc !== undefined) {
    try {
      copyInfo(await loadSourceDoc(ctx, firstSrc), out);
    } catch { /* metadata is optional */ }
  }
  out.setProducer('PDF Worker');

  const added = [];
  const total = state.pages.length;
  for (const [k, p] of pages.entries()) {
    if (!opts.quietProgress && pages.length > 1) progress(`Building PDF… page ${k + 1} of ${pages.length}`, ((k + 1) / pages.length) * 0.9);
    await checkpoint();
    const page = p.src === null ? out.addPage([p.baseW, p.baseH]) : out.addPage(copiedFor.get(p));
    page.setRotation(degrees((p.rot0 + p.rot) % 360));
    const index = state.pages.indexOf(p);
    const decor = decorItems(p, index, total);
    const ocrText = state.ocr[ocrKey(p)] ? await readableText(p, { includePdfText: false }) : [];
    if (p.annots.length || decor.length || ocrText.length) isolatePageContent(out, page);
    if (p.annots.length) await drawAnnotations(out, page, p, fonts, images);
    if (decor.length) await drawDecor(out, page, p, decor, fonts);
    if (ocrText.length) {
      // Recognized text goes in as an invisible layer, making the scan searchable.
      const Bh = p.baseH;
      page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...pageFrame(page, p, p.rot0 % 360)));
      await drawHiddenText(out, page, ocrText, fonts, (it) => ({ x: it.x, y: Bh - it.baseline, angle: 0 }));
      page.pushOperators(popGraphicsState());
    }
    added.push(page);
  }

  // Links added to items.
  pages.forEach((p, k) => {
    for (const a of p.annots) if (a.link) addLinkAnnotation(out, added[k], p, a, added[pages.findIndex((q) => q.id === a.link.pageId)]);
  });

  // Bookmarks, in page order; optionally grouped under one bookmark per file (Merge).
  const outline = [];
  const redactedRefs = new Set(pages.map((p, k) => (needsSecure(p, false) ? added[k].ref : null)).filter(Boolean));
  for (const [src] of bySource) {
    const items = mapOutline(readOutline(await loadSourceDoc(ctx, src)), (ref) => (redactedRefs.has(newRefs.get(src).get(ref)) ? false : newRefs.get(src).get(ref)));
    if (!opts.bookmarkFiles) outline.push(...items);
    else {
      const first = added[pages.findIndex((p) => p.src === src)].ref;
      outline.push({ title: state.sources[src].name.replace(/\.pdf$/i, ''), dest: [first, pdfName('Fit')], open: false, kids: items });
    }
  }
  writeOutline(out, outline);

  if (formSource) {
    registerFormFields(out, added, formSource);
    if (opts.flatten) {
      try {
        out.getForm().flatten({ updateFieldAppearances: false });
        // flatten() deletes widget objects but can leave their entries in page /Annots.
        for (const page of added) {
          const annots = page.node.Annots();
          if (!annots) continue;
          for (let i = annots.size() - 1; i >= 0; i--) {
            const ref = annots.get(i);
            if (ref instanceof PDFLib.PDFRef && !out.context.lookup(ref)) annots.remove(i);
          }
        }
      } catch (err) {
        console.warn(err);
        opts.warnings?.push("some form fields couldn't be flattened");
      }
    }
  }
  if (opts.compress && opts.compress !== 'none') await compressImages(out, opts.compress);
  if (!opts.quietProgress) progress('Saving…', 0.95);
  await checkpoint();
  return finishPdf(out);
}

/* ---------------- permanent removal ---------------- */

const SECURE_DPI = 200;

// Pages whose covered content must really be gone: always for redactions; with the privacy
// option, also for white-out and edited text.
const needsSecure = (p, all) => p.annots.some((a) => (a.type === 'rect' && (a.kind === 'redact' || (all && a.kind === 'whiteout')))
  || (all && a.type === 'text' && a.cover));

// Builds the PDF, then replaces pages that need it with an image of the finished page plus an
// invisible layer of the text that is still visible — so nothing hidden survives in the file.
async function buildFinalPdf(pages, opts = {}, ctx = createExportContext()) {
  const secure = pages.map((p, i) => (needsSecure(p, !!opts.secure) ? i : -1)).filter((i) => i >= 0);
  if (!secure.length) return buildPdf(pages, opts, ctx);

  // Form fields on replaced pages would point at deleted widgets, so answers are flattened first.
  const bytes = await buildPdf(pages, { ...opts, flatten: true, compress: 'none' }, ctx);
  const out = await PDFDocument.load(bytes);
  out.registerFontkit(fontkit);
  const rendered = await pdfjsLib.getDocument({ data: bytes.slice(), cMapUrl: `${PDFJS_CDN}cmaps/`, cMapPacked: true, standardFontDataUrl: `${PDFJS_CDN}standard_fonts/` }).promise;
  const fonts = new Map();
  const replaced = new Map();
  try {
    for (const i of secure) {
      progress(`Removing hidden content… page ${secure.indexOf(i) + 1} of ${secure.length}`, (secure.indexOf(i) + 1) / secure.length);
      await checkpoint();
      const p = pages[i];
      const page = await rendered.getPage(i + 1);
      const vp = page.getViewport({ scale: SECURE_DPI / 72 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(vp.width);
      canvas.height = Math.round(vp.height);
      const c2d = canvas.getContext('2d');
      c2d.fillStyle = '#fff';
      c2d.fillRect(0, 0, canvas.width, canvas.height);
      // 'print' intent renders without waiting for animation frames, so it also works in a background tab.
      await page.render({ canvasContext: c2d, viewport: vp, intent: 'print' }).promise;
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
      canvas.width = canvas.height = 0;
      const image = await out.embedJpg(new Uint8Array(await blob.arrayBuffer()));

      const { w, h } = pageDims(p);
      const flat = out.insertPage(i, [w, h]);
      flat.drawImage(image, { x: 0, y: 0, width: w, height: h });
      // Keep what's still visible searchable. Map base frame -> displayed page (y up).
      const m = rotMatrix(p.rot, p.baseW, p.baseH);
      const angle = (Math.atan2(-m[1], m[0]) * 180) / Math.PI;
      const items = await readableText(p);
      await drawHiddenText(out, flat, items, fonts, (it) => ({
        x: m[0] * it.x + m[2] * it.baseline + m[4],
        y: h - (m[1] * it.x + m[3] * it.baseline + m[5]),
        angle: angle - (it.angle || 0),
      }));
      moveLinks(out, out.getPage(i + 1), flat, p);
      replaced.set(out.getPage(i + 1).ref, flat.ref);
      out.removePage(i + 1);
    }
    // Links and bookmarks move to the new pages; the old ones must not stay in the file.
    replaceRefs(out, replaced);
  } finally {
    rendered.destroy();
  }
  if (opts.compress && opts.compress !== 'none') await compressImages(out, opts.compress);
  return finishPdf(out);
}

// Carries the links of a page over to the picture that replaces it, except where something is covered.
function moveLinks(out, from, to, p) {
  const { width, height, x, y } = from.getCropBox();
  const rotation = from.getRotation().angle % 360;
  const { w, h } = pageDims(p);
  const [a, b, c, d, e, f] = frameMatrix(rotation, width, height, x, y); // as displayed -> page space
  const det = a * d - b * c;
  const m = rotMatrix(p.rot, p.baseW, p.baseH);
  const covered = coverRects(p).map((r) => {
    const box = rotateRect(r, r.angle || 0);
    const pts = [[box.x, box.y], [box.x + box.w, box.y + box.h]].map(([u, v]) => [m[0] * u + m[2] * v + m[4], h - (m[1] * u + m[3] * v + m[5])]);
    return [Math.min(pts[0][0], pts[1][0]), Math.min(pts[0][1], pts[1][1]), Math.max(pts[0][0], pts[1][0]), Math.max(pts[0][1], pts[1][1])];
  });
  eachLink(from, (annot) => {
    const rect = annot.lookup(pdfName('Rect'))?.asRectangle();
    if (!rect) return;
    const pts = [[rect.x, rect.y], [rect.x + rect.width, rect.y + rect.height]].map(([u, v]) => [(d * (u - e) - c * (v - f)) / det, (a * (v - f) - b * (u - e)) / det]);
    const box = [Math.min(pts[0][0], pts[1][0]), Math.min(pts[0][1], pts[1][1]), Math.max(pts[0][0], pts[1][0]), Math.max(pts[0][1], pts[1][1])];
    if (box[2] < 0 || box[3] < 0 || box[0] > w || box[1] > h) return;
    if (covered.some((r) => r[0] < box[2] && r[2] > box[0] && r[1] < box[3] && r[3] > box[1])) return;
    const copy = out.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: box, Border: [0, 0, 0], F: 4 });
    for (const key of ['A', 'Dest']) if (annot.has(pdfName(key))) copy.set(pdfName(key), annot.get(pdfName(key)));
    to.node.addAnnot(out.context.register(copy));
  });
}

const isWidget = (dict) => dict instanceof PDFLib.PDFDict
  && String(dict.get(PDFLib.PDFName.of('Subtype'))) === '/Widget';

// A widget's optional /P link to its page would make copyPages drag along copies of
// pages that aren't being exported (a field's other widgets can live on other pages).
function detachWidgetPages(doc) {
  const P = PDFLib.PDFName.of('P');
  for (const page of doc.getPages()) {
    const annots = page.node.Annots();
    if (!annots) continue;
    for (let i = 0; i < annots.size(); i++) {
      const annot = annots.lookup(i);
      if (isWidget(annot)) annot.delete(P);
    }
  }
}

// copyPages brings widget annotations along, but the new document's form doesn't know about
// their fields until they're listed in its AcroForm.
function registerFormFields(out, pages, srcDoc) {
  const { PDFName, PDFDict, PDFRef, PDFArray, PDFObjectCopier } = PDFLib;
  const acro = out.getForm().acroForm;
  const onPage = new Set();
  const roots = new Map();
  for (const page of pages) {
    const annots = page.node.Annots();
    if (!annots) continue;
    for (let i = 0; i < annots.size(); i++) {
      let ref = annots.get(i);
      if (!(ref instanceof PDFRef) || !isWidget(out.context.lookup(ref))) continue;
      onPage.add(ref.toString());
      let dict = out.context.lookup(ref);
      for (let depth = 0; depth < 32; depth++) {
        const parent = dict.get(PDFName.of('Parent'));
        if (!(parent instanceof PDFRef)) break;
        ref = parent;
        dict = out.context.lookup(parent);
      }
      roots.set(ref.toString(), ref);
    }
  }

  // Drop widgets belonging to pages that weren't exported, so no field points at missing objects.
  const prune = (dict) => {
    const kids = dict.lookup(PDFName.of('Kids'));
    if (!(kids instanceof PDFArray)) return;
    for (let i = kids.size() - 1; i >= 0; i--) {
      const kidRef = kids.get(i);
      const kid = out.context.lookup(kidRef);
      if (isWidget(kid) && !(kidRef instanceof PDFRef && onPage.has(kidRef.toString()))) kids.remove(i);
      else if (kid instanceof PDFDict) prune(kid);
    }
  };
  for (const ref of roots.values()) {
    prune(out.context.lookup(ref));
    acro.addField(ref);
  }

  // Default appearance and resources, needed by viewers to draw edited values.
  const srcAcro = srcDoc.catalog.getAcroForm();
  if (srcAcro) {
    const copier = PDFObjectCopier.for(srcDoc.context, out.context);
    for (const k of ['DA', 'DR']) {
      const v = srcAcro.dict.get(PDFName.of(k));
      if (v && !acro.dict.has(PDFName.of(k))) acro.dict.set(PDFName.of(k), copier.copy(v));
    }
  }
}

/* ---------------- drawing helpers ---------------- */

// Wrap the original page content in q/Q so any graphics state it leaves behind can't skew our drawing.
function isolatePageContent(out, page) {
  try {
    const c = out.context;
    page.node.wrapContentStreams(
      c.register(c.contentStream([pushGraphicsState()])),
      c.register(c.contentStream([popGraphicsState()])),
    );
  } catch { /* draw without wrapping */ }
}

// Transform from a y-up frame of the page as displayed with `rotation` applied
// (origin bottom-left) to PDF user space. W/H: unrotated crop box size, x0/y0: its origin.
function frameMatrix(rotation, W, H, x0, y0) {
  return {
    0: [1, 0, 0, 1, x0, y0],
    90: [0, 1, -1, 0, W + x0, y0],
    180: [-1, 0, 0, -1, W + x0, H + y0],
    270: [0, -1, 1, 0, x0, H + y0],
  }[rotation];
}

function pageFrame(page, p, rotation) {
  const odd = p.rot0 % 180 !== 0;
  const W = odd ? p.baseH : p.baseW;
  const H = odd ? p.baseW : p.baseH;
  let x0 = 0;
  let y0 = 0;
  if (p.src !== null) {
    const box = page.getCropBox();
    x0 = box.x;
    y0 = box.y;
  }
  return frameMatrix(rotation, W, H, x0, y0);
}

function pdfFont(out, file, fonts) {
  if (!fonts.has(file)) {
    // fontkitFor() also applies the subsetting fix in fonts.js before pdf-lib subsets anything.
    fonts.set(file, fontkitFor(file).then(() => fetchFontBytes(file)).then((bytes) => out.embedFont(bytes, { subset: true })));
  }
  return fonts.get(file);
}

// Draws one line of text in any script, switching fonts per character run.
// x/y: baseline anchor (y up). align: left | center | right, measured along the text direction.
async function drawTextLine(out, page, fonts, text, o) {
  const runs = visualRuns(await splitRuns(text, o.file));
  const measured = [];
  let total = 0;
  for (const run of runs) {
    const font = await pdfFont(out, run.file, fonts);
    const width = font.widthOfTextAtSize(run.text, o.size);
    measured.push({ run, font, width });
    total += width;
  }
  const angle = ((o.angle || 0) * Math.PI) / 180;
  const ux = Math.cos(angle);
  const uy = Math.sin(angle);
  const shift = o.align === 'center' ? total / 2 : o.align === 'right' ? total : 0;
  let x = o.x - ux * shift;
  let y = o.y - uy * shift;
  for (const { run, font, width } of measured) {
    const opts = { x, y, size: o.size, font, color: o.color };
    if (o.angle) opts.rotate = degrees(o.angle);
    if (o.opacity != null) opts.opacity = o.opacity;
    // Fallback script fonts have no italic face, so skew them like the browser does.
    if (o.italic && (o.synthItalic || run.file !== o.file)) opts.ySkew = degrees(12);
    page.drawText(run.text, opts);
    x += ux * width * (o.advanceScale || 1);
    y += uy * width * (o.advanceScale || 1);
  }
}

function dataUrlBytes(dataUrl) {
  const bin = atob(dataUrl.slice(dataUrl.indexOf(',') + 1));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function roundedRectPath(x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  return `M${x + r} ${y} H${x + w - r} Q${x + w} ${y} ${x + w} ${y + r} V${y + h - r} Q${x + w} ${y + h} ${x + w - r} ${y + h} `
    + `H${x + r} Q${x} ${y + h} ${x} ${y + h - r} V${y + r} Q${x} ${y} ${x + r} ${y} Z`;
}

/* ---------------- annotations ---------------- */

async function drawAnnotations(out, page, p, fonts, images) {
  const m = pageFrame(page, p, p.rot0 % 360); // base frame: page with its own rotation
  const Bh = p.baseH;
  const notes = [];
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...m));

  for (const a of p.annots) {
    if (a.opacity < 1) {
      const gs = page.node.newExtGState('PwOpacity', out.context.obj({ Type: 'ExtGState', ca: a.opacity, CA: a.opacity }));
      page.pushOperators(pushGraphicsState(), PDFLib.setGraphicsState(gs));
    }
    if (a.turn) {
      // Clockwise about the item's middle, in this y-up frame.
      const [cx, my] = middleOf(annotBounds(a));
      const cy = Bh - my;
      const c = Math.cos((a.turn * Math.PI) / 180);
      const s = Math.sin((a.turn * Math.PI) / 180);
      page.pushOperators(pushGraphicsState(), concatTransformationMatrix(c, -s, s, c, cx - c * cx - s * cy, cy + s * cx - c * cy));
    }
    if (a.type === 'text') {
      if (a.angle) {
        // Draw in the text's own frame: turn by `angle` about the base origin (y-down), expressed
        // in this y-up drawing frame.
        const r = (a.angle * Math.PI) / 180;
        const c = Math.round(Math.cos(r) * 1e9) / 1e9;
        const s = Math.round(Math.sin(r) * 1e9) / 1e9;
        page.pushOperators(pushGraphicsState(), concatTransformationMatrix(c, -s, s, c, -s * Bh, Bh * (1 - c)));
      }
      if (a.cover) {
        const c = a.cover;
        page.drawRectangle({ x: c.x, y: Bh - c.y - c.h, width: c.w, height: c.h, color: hexToRgb(c.fill) });
      }
      const orig = originalFontOnPage(page, a);
      const { file, synthItalic } = faceFile(effectiveFamily(a), a.bold, a.italic);
      const { lines } = textLayout(a);
      for (let i = 0; i < lines.length; i++) {
        const y = Bh - (a.y + a.size * (0.8 + 1.2 * i));
        if (orig) {
          drawWithOriginalFont(page, orig, lines[i].text, a.x + lines[i].x, y, a.size, a.color);
        } else {
          await drawTextLine(out, page, fonts, lines[i].text, {
            x: a.x + lines[i].x, y, size: a.size, color: hexToRgb(a.color), file, italic: a.italic, synthItalic,
          });
        }
      }
      if (a.angle) page.pushOperators(popGraphicsState());
    } else if (a.type === 'ink') {
      page.drawSvgPath(inkPath(a.points), {
        x: 0, y: Bh, borderColor: hexToRgb(a.color), borderWidth: a.width,
        borderLineCap: LineCapStyle ? LineCapStyle.Round : undefined,
      });
    } else if (a.type === 'rect') {
      const box = { x: a.x, y: Bh - a.y - a.h, width: a.w, height: a.h };
      if (a.kind === 'highlight') {
        page.drawRectangle({ ...box, color: hexToRgb(a.color), opacity: 0.4, blendMode: BlendMode ? BlendMode.Multiply : undefined });
      } else if (a.kind === 'whiteout') {
        page.drawRectangle({ ...box, color: hexToRgb(a.fill || '#ffffff') });
      } else if (a.kind === 'redact') {
        page.drawRectangle({ ...box, color: rgb(0, 0, 0) });
      } else if (a.kind === 'ellipse') {
        page.drawEllipse({ x: a.x + a.w / 2, y: Bh - a.y - a.h / 2, xScale: a.w / 2, yScale: a.h / 2, color: a.fill ? hexToRgb(a.fill) : undefined, borderColor: hexToRgb(a.color), borderWidth: a.width });
      } else {
        page.drawRectangle({ ...box, color: a.fill ? hexToRgb(a.fill) : undefined, borderColor: hexToRgb(a.color), borderWidth: a.width });
      }
    } else if (a.type === 'line') {
      const geo = lineGeometry(a);
      page.drawLine({
        start: { x: a.x1, y: Bh - a.y1 }, end: { x: geo.end[0], y: Bh - geo.end[1] },
        thickness: a.width, color: hexToRgb(a.color), lineCap: LineCapStyle ? LineCapStyle.Round : undefined,
      });
      if (geo.head) {
        const [t, l, r] = geo.head;
        page.drawSvgPath(`M${t[0]} ${t[1]} L${l[0]} ${l[1]} L${r[0]} ${r[1]} Z`, { x: 0, y: Bh, color: hexToRgb(a.color) });
      }
    } else if (a.type === 'stamp') {
      const s = stampLayout(a);
      const color = hexToRgb(a.color);
      page.drawSvgPath(roundedRectPath(a.x + s.border / 2, a.y + s.border / 2, a.w - s.border, a.h - s.border, a.h * 0.14), {
        x: 0, y: Bh, borderColor: color, borderWidth: s.border, borderOpacity: 0.9,
      });
      const cx = a.x + a.w / 2;
      if (s.main) {
        await drawTextLine(out, page, fonts, s.main, { x: cx, y: Bh - s.mainBaseline, size: s.size, color, file: FONT_FAMILIES.sans.files.b, align: 'center', opacity: 0.9 });
      }
      if (s.two) {
        await drawTextLine(out, page, fonts, a.sub, { x: cx, y: Bh - s.subBaseline, size: s.subSize, color, file: FONT_FAMILIES.sans.files.r, align: 'center', opacity: 0.9 });
      }
    } else if (a.type === 'image') {
      let img = images.get(a.imageId);
      if (!img) {
        const im = state.images[a.imageId];
        const bytes = dataUrlBytes(im.dataUrl);
        img = im.kind === 'jpg' ? await out.embedJpg(bytes) : await out.embedPng(bytes);
        images.set(a.imageId, img);
      }
      page.drawImage(img, { x: a.x, y: Bh - a.y - a.h, width: a.w, height: a.h });
    } else if (a.type === 'markup') {
      for (const q of a.quads) {
        const r = quadRect(q);
        const { y, width } = quadLine(a.kind, q);
        if (a.kind === 'highlight') page.drawRectangle({ x: r.x, y: Bh - r.y - r.h, width: r.w, height: r.h, color: hexToRgb(a.color), opacity: 0.4, blendMode: BlendMode ? BlendMode.Multiply : undefined });
        else page.drawLine({ start: { x: q.x, y: Bh - y }, end: { x: q.x + q.w, y: Bh - y }, thickness: width, color: hexToRgb(a.color) });
      }
    } else if (a.type === 'note') {
      notes.push(a);
    }
    if (a.turn) page.pushOperators(popGraphicsState());
    if (a.opacity < 1) page.pushOperators(popGraphicsState());
  }
  page.pushOperators(popGraphicsState());
  for (const a of notes) addCommentAnnotation(out, page, a, m, Bh);
}

function addLinkAnnotation(out, page, p, a, target) {
  const { url } = a.link;
  if (!url && !target) return; // the page it led to is gone
  const m = pageFrame(page, p, p.rot0 % 360);
  const b = outerBounds(a);
  const pts = [[b.x, p.baseH - b.y], [b.x + b.w, p.baseH - b.y - b.h]].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
  const Rect = [Math.min(pts[0][0], pts[1][0]), Math.min(pts[0][1], pts[1][1]), Math.max(pts[0][0], pts[1][0]), Math.max(pts[0][1], pts[1][1])];
  const dict = out.context.obj({ Type: 'Annot', Subtype: 'Link', Rect, Border: [0, 0, 0], F: 4 });
  if (url) dict.set(pdfName('A'), out.context.obj({ S: 'URI', URI: PDFLib.PDFString.of(encodeURI(decodeURI(url)).replace(/[()\\]/g, (ch) => `%${ch.charCodeAt(0).toString(16)}`)) }));
  else dict.set(pdfName('Dest'), out.context.obj([target.ref, 'Fit']));
  page.node.addAnnot(out.context.register(dict));
}

// The original font resource, if this exported page still has it and it can draw every character.
function originalFontOnPage(page, a) {
  const info = origFontState(a);
  if (!info) return null;
  const { PDFName, PDFDict } = PDFLib;
  const resources = page.node.Resources();
  const fonts = resources && resources.lookupMaybe(PDFName.of('Font'), PDFDict);
  return fonts && fonts.has(PDFName.of(info.res)) ? info : null;
}

// Writes text as the original font's character codes, so it looks exactly like the rest of the page.
function drawWithOriginalFont(page, info, text, x, y, size, color) {
  if (!text) return;
  const { PDFHexString, beginText, endText, setFontAndSize, setTextMatrix, showText, setFillingRgbColor } = PDFLib;
  const n = parseInt(color.slice(1), 16);
  const hex = [...text].map((ch) => info.codeFor.get(ch).toString(16).padStart(info.two ? 4 : 2, '0')).join('');
  page.pushOperators(
    pushGraphicsState(),
    setFillingRgbColor(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255),
    beginText(),
    setFontAndSize(info.res, size),
    setTextMatrix(1, 0, 0, 1, x, y),
    showText(PDFHexString.of(hex)),
    endText(),
    popGraphicsState(),
  );
}

// Invisible text (rendering mode 3) stretched over where words appear, so pages stay
// searchable and copyable: used for OCR results and for pages converted to images.
// `place` maps a base-frame item to { x, y, angle } in the current drawing frame (y up).
async function drawHiddenText(out, page, items, fonts, place) {
  const { PDFOperator, PDFNumber } = PDFLib;
  const file = FONT_FAMILIES.sans.files.r;
  for (const it of items) {
    let natural = 0;
    for (const run of await splitRuns(it.text, file)) {
      natural += (await pdfFont(out, run.file, fonts)).widthOfTextAtSize(run.text, it.size);
    }
    if (natural <= 0 || it.w <= 0) continue;
    const stretch = it.w / natural;
    const { x, y, angle } = place(it);
    page.pushOperators(
      pushGraphicsState(),
      PDFOperator.of('Tr', [PDFNumber.of(3)]),
      PDFOperator.of('Tz', [PDFNumber.of(Math.round(stretch * 10000) / 100)]),
    );
    await drawTextLine(out, page, fonts, it.text, { x, y, size: it.size, color: rgb(0, 0, 0), file, angle, advanceScale: stretch });
    page.pushOperators(popGraphicsState());
  }
}

// Comments become real PDF "sticky note" annotations that other viewers show as pop-ups.
function addCommentAnnotation(out, page, a, m, Bh) {
  const { PDFHexString, PDFString, rectangle, fillAndStroke, setFillingRgbColor, setStrokingRgbColor, setLineWidth, moveTo, lineTo, stroke } = PDFLib;
  const toPdf = (x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const corners = [toPdf(a.x, Bh - a.y), toPdf(a.x + NOTE_SIZE, Bh - a.y - NOTE_SIZE)];
  const rect = [
    Math.min(corners[0][0], corners[1][0]), Math.min(corners[0][1], corners[1][1]),
    Math.max(corners[0][0], corners[1][0]), Math.max(corners[0][1], corners[1][1]),
  ];
  const n = parseInt(a.color.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
  const s = NOTE_SIZE;
  const appearance = out.context.formXObject([
    setFillingRgbColor(r, g, b), setStrokingRgbColor(0.35, 0.35, 0.35), setLineWidth(1),
    rectangle(0.5, 0.5, s - 1, s - 1), fillAndStroke(),
    setStrokingRgbColor(0.3, 0.3, 0.3),
    moveTo(s * 0.22, s * 0.68), lineTo(s * 0.78, s * 0.68),
    moveTo(s * 0.22, s * 0.5), lineTo(s * 0.78, s * 0.5),
    moveTo(s * 0.22, s * 0.32), lineTo(s * 0.6, s * 0.32), stroke(),
  ], { BBox: [0, 0, s, s] });
  const dict = out.context.obj({
    Type: 'Annot',
    Subtype: 'Text',
    Rect: rect,
    Contents: PDFHexString.fromText(a.text),
    T: PDFHexString.fromText('PDF Editor'),
    M: PDFString.fromDate(new Date()),
    Name: 'Comment',
    C: [r, g, b],
    F: 4 | 8 | 16, // print, no zoom, no rotate
    Open: false,
    AP: { N: out.context.register(appearance) },
  });
  page.node.addAnnot(out.context.register(dict));
}

/* ---------------- page numbers, headers, watermark ---------------- */

async function drawDecor(out, page, p, items, fonts) {
  const m = pageFrame(page, p, (p.rot0 + p.rot) % 360); // displayed frame
  const Dh = pageDims(p).h;
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...m));
  for (const it of items) {
    const angle = ((it.angle || 0) * Math.PI) / 180;
    let x = it.x;
    let y = Dh - it.y;
    if (it.middle) {
      // Vertically center the text on its anchor, measured along the text's up direction.
      x += Math.sin(angle) * it.size * 0.35;
      y -= Math.cos(angle) * it.size * 0.35;
    }
    await drawTextLine(out, page, fonts, it.text, {
      x, y, size: it.size, color: hexToRgb(it.color), align: it.align, angle: it.angle, opacity: it.opacity,
      file: it.bold ? FONT_FAMILIES.sans.files.b : FONT_FAMILIES.sans.files.r,
    });
  }
  page.pushOperators(popGraphicsState());
}

/* ---------------- compression ---------------- */

// Inflates a zlib (FlateDecode) stream with the browser's built-in decompressor.
async function inflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// Re-encodes large photos and bitmap images as smaller JPEGs. Text and vector content is untouched.
// JPEGs are always candidates; lossless (Flate) images only when they're big enough to matter.
const deflate = async (bytes) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());

// { components, palette? } for the color spaces that can be converted to JPEG, else null.
function colorSpaceOf(dict) {
  const { PDFName, PDFArray, PDFRawStream, PDFString, PDFHexString } = PDFLib;
  const read = (cs) => {
    const kind = cs instanceof PDFArray ? String(cs.lookup(0)) : String(cs);
    if (['/DeviceRGB', '/CalRGB'].includes(kind)) return { components: 3 };
    if (['/DeviceGray', '/CalGray'].includes(kind)) return { components: 1 };
    if (kind === '/ICCBased') {
      const n = cs.lookup(1)?.dict?.lookup(PDFName.of('N'))?.asNumber();
      return n === 1 || n === 3 ? { components: n } : null; // 4 = CMYK
    }
    if (kind === '/Indexed') {
      const base = read(cs.lookup(1));
      const table = cs.lookup(3);
      if (!base || base.palette) return null;
      if (table instanceof PDFString || table instanceof PDFHexString) return { ...base, palette: table.asBytes() };
      if (table instanceof PDFRawStream && !table.dict.has(PDFName.of('Filter'))) return { ...base, palette: table.contents };
    }
    return null;
  };
  return read(dict.lookup(PDFName.of('ColorSpace')));
}

// An image's decompressed 8-bit samples, undoing PNG/TIFF row prediction; null if it's in another form.
async function imageSamples(obj, dict, filterName, w, h, components) {
  const { PDFName, PDFDict, PDFArray } = PDFLib;
  if (dict.lookup(PDFName.of('BitsPerComponent'))?.asNumber() !== 8) return null;
  const raw = filterName ? await inflate(obj.contents) : obj.contents;
  let parms = dict.lookup(PDFName.of('DecodeParms'));
  if (parms instanceof PDFArray) parms = parms.lookup(0);
  const get = (key, fallback) => (parms instanceof PDFDict ? parms.lookup(PDFName.of(key))?.asNumber() ?? fallback : fallback);
  const predictor = filterName ? get('Predictor', 1) : 1;
  const row = w * components;
  if (predictor < 2) return raw.length >= row * h ? raw : null;
  if (get('Colors', 1) !== components || get('Columns', 1) !== w || get('BitsPerComponent', 8) !== 8) return null;
  const out = new Uint8Array(row * h);
  if (predictor === 2) {
    if (raw.length < out.length) return null;
    for (let i = 0; i < out.length; i++) out[i] = raw[i] + (i % row >= components ? out[i - components] : 0);
    return out;
  }
  if (raw.length < (row + 1) * h) return null;
  for (let y = 0; y < h; y++) {
    const type = raw[y * (row + 1)];
    const from = y * (row + 1) + 1;
    const at = y * row;
    for (let x = 0; x < row; x++) {
      const left = x >= components ? out[at + x - components] : 0;
      const up = y ? out[at + x - row] : 0;
      let add = 0;
      if (type === 1) add = left;
      else if (type === 2) add = up;
      else if (type === 3) add = (left + up) >> 1;
      else if (type === 4) {
        const corner = y && x >= components ? out[at + x - row - components] : 0;
        const p = left + up - corner;
        const [a, b, c] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - corner)];
        add = a <= b && a <= c ? left : b <= c ? up : corner;
      }
      out[at + x] = raw[from + x] + add;
    }
  }
  return out;
}

async function compressImages(out, level) {
  const { PDFName, PDFArray, PDFRawStream, PDFNumber } = PDFLib;
  const { maxDim, quality } = level === 'strong' ? { maxDim: 1200, quality: 0.55 } : { maxDim: 2000, quality: 0.75 };
  const name = (n) => PDFName.of(n);

  // Page text and drawings that were stored without any compression.
  for (const [ref, obj] of out.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream) || obj.dict.has(name('Filter')) || String(obj.dict.get(name('Subtype'))) === '/Image' || obj.contents.length < 500) continue;
    const packed = await deflate(obj.contents);
    if (packed.length > obj.contents.length * 0.95) continue;
    const dict = obj.dict.clone(out.context);
    dict.set(name('Filter'), name('FlateDecode'));
    out.context.assign(ref, PDFRawStream.of(dict, packed));
  }

  const objects = [...out.context.enumerateIndirectObjects()];
  // Transparency masks look like images but must stay grayscale: leave them alone.
  const masks = new Set(objects.flatMap(([, o]) => (o instanceof PDFRawStream ? [o.dict.get(name('SMask')), o.dict.get(name('Mask'))] : [])));
  for (const [n, [ref, obj]] of objects.entries()) {
    if (!(obj instanceof PDFRawStream) || masks.has(ref)) continue;
    const dict = obj.dict;
    if (String(dict.get(name('Subtype'))) !== '/Image') continue;
    progress('Shrinking images…', n / objects.length);
    await checkpoint();
    const filter = dict.lookup(name('Filter'));
    const filterName = !filter ? '' : filter instanceof PDFArray ? (filter.size() === 1 ? String(filter.get(0)) : 'several') : String(filter);
    if (!['', '/DCTDecode', '/FlateDecode'].includes(filterName) || dict.has(name('Decode')) || dict.has(name('ImageMask'))) continue;
    const space = colorSpaceOf(dict);
    if (!space || obj.contents.length < 20000) continue;

    try {
      let source;
      if (filterName === '/DCTDecode') {
        source = await createImageBitmap(new Blob([obj.contents], { type: 'image/jpeg' }));
      } else {
        // Images with a soft mask keep it (/SMask stays).
        const w = dict.lookup(name('Width')).asNumber();
        const h = dict.lookup(name('Height')).asNumber();
        const raw = await imageSamples(obj, dict, filterName, w, h, space.palette ? 1 : space.components);
        if (!raw) continue;
        const pixels = new ImageData(w, h);
        const colors = new Set();
        const rgba = pixels.data;
        const { palette, components } = space;
        const data = palette || raw;
        const [g, b] = components === 3 ? [1, 2] : [0, 0];
        for (let i = 0, k = 0; i < w * h; i++, k += 4) {
          const j = (palette ? raw[i] : i) * components;
          rgba[k] = data[j];
          rgba[k + 1] = data[j + g];
          rgba[k + 2] = data[j + b];
          rgba[k + 3] = 255;
          if (i % 7 === 0 && colors.size < 257) colors.add((rgba[k] << 16) | (rgba[k + 1] << 8) | rgba[k + 2]);
        }
        // Line art and screenshots (few colors) get blurry as JPEG: store those losslessly instead.
        if (level !== 'strong' && colors.size <= 256 && Math.max(w, h) <= maxDim) {
          const packed = await deflate(raw);
          if (packed.length < obj.contents.length * 0.9) {
            const nd = dict.clone(out.context);
            nd.set(name('Filter'), name('FlateDecode'));
            nd.delete(name('DecodeParms'));
            out.context.assign(ref, PDFRawStream.of(nd, packed));
          }
          continue;
        }
        source = await createImageBitmap(pixels);
      }
      const scale = Math.min(1, maxDim / Math.max(source.width, source.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(source.width * scale));
      canvas.height = Math.max(1, Math.round(source.height * scale));
      canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
      source.close();
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (bytes.length > obj.contents.length * 0.9) continue;

      const nd = dict.clone(out.context);
      nd.set(name('Width'), PDFNumber.of(canvas.width));
      nd.set(name('Height'), PDFNumber.of(canvas.height));
      nd.set(name('ColorSpace'), name('DeviceRGB'));
      nd.set(name('BitsPerComponent'), PDFNumber.of(8));
      nd.set(name('Filter'), name('DCTDecode'));
      nd.delete(name('DecodeParms'));
      out.context.assign(ref, PDFRawStream.of(nd, bytes));
    } catch (err) {
      console.warn('Skipped an image while compressing', err);
    }
  }
}

/* ---------------- downloads ---------------- */

// Zips with a progress readout; zipping big files takes a moment.
function zipBlob(zip) {
  return zip.generateAsync({ type: 'blob' }, (meta) => progress(`Zipping… ${Math.round(meta.percent)}%`, meta.percent / 100));
}

function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

const safeName = (name) => name.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'document';

function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

async function runDownload(pages, filename, opts = {}) {
  if (!pages.length || document.body.classList.contains('busy')) return;
  finishEdit();
  busy(true, 'Building PDF…');
  try {
    const warnings = [];
    const bytes = await buildFinalPdf(pages, { ...opts, warnings });
    saveBlob(new Blob([bytes], { type: 'application/pdf' }), filename);
    if (pages === state.pages) dirty = false;
    let msg = `Downloaded ${filename} (${formatBytes(bytes.length)})`;
    const secured = pages.filter((p) => needsSecure(p, !!opts.secure)).length;
    if (secured) msg += ` — hidden content was permanently removed from ${secured} page${secured === 1 ? '' : 's'}`;
    if (opts.compress && opts.compress !== 'none') {
      const original = state.sources.reduce((sum, s) => sum + s.bytes.length, 0);
      if (original) msg += ` — originals were ${formatBytes(original)}`;
    }
    if (warnings.length) msg += `. Note: ${warnings.join(', ')}.`;
    toast(msg);
  } catch (err) {
    if (isCancel(err)) { toast('Download cancelled.'); return; }
    console.error(err);
    toast(`Couldn't build the PDF: ${err.message}`);
  } finally {
    busy(false);
  }
}

function openDownloadDialog() {
  if (!state.pages.length) return;
  finishEdit();
  $('dlName').value = `${state.fileName}-edited`;
  $('dlFormsSet').hidden = !state.sources.some((s) => s.hasForm);
  const hasCovers = state.pages.some((p) => needsSecure(p, true));
  const hasRedactions = state.pages.some((p) => needsSecure(p, false));
  $('dlSecureSet').hidden = !hasCovers;
  $('dlSecure').disabled = hasRedactions;
  if (hasRedactions) $('dlSecure').checked = true;
  $('dlSecureLabel').innerHTML = hasRedactions
    ? '<b>Permanently remove covered text</b> — always on because this document has redactions. Pages with redactions (and, when on, white-out or edited text) become images, so hidden words can\'t be recovered. Other text on them stays searchable.'
    : '<b>Permanently remove covered text</b> — pages with white-out or edited text become images, so the hidden words can\'t be copied or recovered. Their other text stays searchable.';
  openModal('dlModal');
  $('dlName').select();
}

// Short label for a set of page indices: "3", "1-4" or "1,3,8".
function pagesLabel(indices) {
  const sorted = [...indices].sort((a, b) => a - b);
  const contiguous = sorted.every((v, i) => i === 0 || v === sorted[i - 1] + 1);
  if (sorted.length === 1) return `${sorted[0] + 1}`;
  if (contiguous) return `${sorted[0] + 1}-${sorted[sorted.length - 1] + 1}`;
  const list = sorted.map((i) => i + 1).join(',');
  return list.length > 30 ? `${sorted.length}-pages` : list;
}

function extractPages(ids) {
  const indices = ids.map((id) => state.pages.findIndex((p) => p.id === id)).filter((i) => i >= 0);
  if (!indices.length) return;
  indices.sort((a, b) => a - b);
  runDownload(indices.map((i) => state.pages[i]), `${state.fileName}-page${indices.length > 1 ? 's' : ''}-${pagesLabel(indices)}.pdf`);
}

// "1-3, 5, 7-9" -> [[0,1,2],[4],[6,7,8]]; throws with a readable message.
function parseRanges(text, total) {
  const parts = text.split(/[,;]/).map((s) => s.trim()).filter(Boolean);
  if (!parts.length) throw new Error('Enter at least one page range.');
  return parts.map((part) => {
    const m = part.match(/^(\d+)\s*(?:-\s*(\d+))?$/);
    if (!m) throw new Error(`"${part}" isn't a page or range.`);
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    if (a < 1 || b > total || a > b) throw new Error(`"${part}" is outside pages 1–${total}.`);
    return Array.from({ length: b - a + 1 }, (_, i) => a - 1 + i);
  });
}

function splitParts() {
  const total = state.pages.length;
  const mode = document.querySelector('input[name=splitMode]:checked').value;
  if (mode === 'ranges') return parseRanges($('splitRanges').value, total);
  const every = Math.max(1, Math.floor(Number($('splitEvery').value) || 1));
  const parts = [];
  for (let i = 0; i < total; i += every) parts.push(Array.from({ length: Math.min(every, total - i) }, (_, k) => i + k));
  return parts;
}

function updateSplitPreview() {
  const el = $('splitPreview');
  try {
    const parts = splitParts();
    el.textContent = `Creates ${parts.length} PDF${parts.length === 1 ? '' : 's'}.`;
    el.classList.remove('error');
  } catch (err) {
    el.textContent = err.message;
    el.classList.add('error');
  }
}

function openSplitDialog() {
  if (!state.pages.length) return;
  finishEdit();
  openModal('splitModal');
  updateSplitPreview();
}

// Builds one PDF per part (arrays of page indices) and bundles them in a ZIP.
async function buildSplitZip(parts) {
  const zip = new JSZip();
  const ctx = createExportContext();
  for (let i = 0; i < parts.length; i++) {
    progress(`Splitting… part ${i + 1} of ${parts.length}`, (i + 1) / (parts.length + 1));
    const bytes = await buildFinalPdf(parts[i].map((idx) => state.pages[idx]), { quietProgress: true }, ctx);
    zip.file(`${String(i + 1).padStart(2, '0')}-${state.fileName}-p${pagesLabel(parts[i])}.pdf`, bytes);
  }
  return zipBlob(zip);
}

async function runSplit(parts) {
  finishEdit();
  busy(true, 'Splitting…');
  try {
    const blob = await buildSplitZip(parts);
    saveBlob(blob, `${state.fileName}-split.zip`);
    toast(`Downloaded ${parts.length} PDFs as ${state.fileName}-split.zip`);
  } catch (err) {
    if (isCancel(err)) { toast('Split cancelled.'); return; }
    console.error(err);
    toast(`Couldn't split the PDF: ${err.message}`);
  } finally {
    busy(false);
  }
}

/* ---------------- pages as images ---------------- */

function openImageExportDialog() {
  if (!state.pages.length) return;
  finishEdit();
  const picked = state.pageSel.size;
  $('imgCurrentLabel').textContent = `Current page (${state.current + 1})`;
  $('imgSelectedLabel').textContent = picked ? `Selected pages (${picked})` : 'Selected pages (none selected)';
  $('imgSelectedRadio').disabled = !picked;
  $('imgAllLabel').textContent = `All pages (${state.pages.length})`;
  if (picked) $('imgSelectedRadio').checked = true;
  else if ($('imgSelectedRadio').checked) document.querySelector('input[name=imgPages][value=current]').checked = true;
  openModal('imgModal');
}

// Renders the finished pages (with every edit, form answer and page number) to image files.
async function renderPagesToImages(pages, format, dpi) {
  const bytes = await buildPdf(pages, { flatten: true });
  const doc = await pdfjsLib.getDocument({ data: bytes, cMapUrl: `${PDFJS_CDN}cmaps/`, cMapPacked: true, standardFontDataUrl: `${PDFJS_CDN}standard_fonts/` }).promise;
  try {
    const ext = format === 'jpeg' ? 'jpg' : 'png';
    const digits = String(state.pages.length).length;
    const files = [];
    for (let i = 0; i < pages.length; i++) {
      progress(`Rendering page ${i + 1} of ${pages.length}…`, (i + 1) / pages.length);
      await checkpoint();
      const page = await doc.getPage(i + 1);
      const vp = page.getViewport({ scale: dpi / 72 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(vp.width);
      canvas.height = Math.round(vp.height);
      const c2d = canvas.getContext('2d');
      c2d.fillStyle = '#fff';
      c2d.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: c2d, viewport: vp, intent: 'print' }).promise;
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, `image/${format}`, 0.92));
      const n = String(state.pages.indexOf(pages[i]) + 1).padStart(digits, '0');
      files.push({ name: `${state.fileName}-page-${n}.${ext}`, blob });
      canvas.width = canvas.height = 0;
    }
    return files;
  } finally {
    doc.destroy();
  }
}

async function runImageExport(pages, format, dpi) {
  if (!pages.length || document.body.classList.contains('busy')) return;
  finishEdit();
  busy(true, 'Rendering images…');
  try {
    const files = await renderPagesToImages(pages, format, dpi);
    if (files.length === 1) {
      saveBlob(files[0].blob, files[0].name);
      toast(`Downloaded ${files[0].name}`);
    } else {
      const zip = new JSZip();
      files.forEach((f) => zip.file(f.name, f.blob));
      const name = `${state.fileName}-images.zip`;
      saveBlob(await zipBlob(zip), name);
      toast(`Downloaded ${files.length} images as ${name}`);
    }
  } catch (err) {
    if (isCancel(err)) { toast('Cancelled.'); return; }
    console.error(err);
    toast(`Couldn't create the images: ${err.message}`);
  } finally {
    busy(false);
  }
}

function initExportDialogs() {
  $('dlForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = safeName($('dlName').value.replace(/\.pdf$/i, ''));
    closeModal('dlModal');
    runDownload(state.pages, `${name}.pdf`, {
      flatten: document.querySelector('input[name=dlForms]:checked').value === 'flatten',
      compress: document.querySelector('input[name=dlCompress]:checked').value,
      secure: $('dlSecure').checked,
    });
  });

  $('splitForm').addEventListener('input', (e) => {
    if (e.target.id === 'splitRanges') document.querySelector('input[name=splitMode][value=ranges]').checked = true;
    if (e.target.id === 'splitEvery') document.querySelector('input[name=splitMode][value=every]').checked = true;
    updateSplitPreview();
  });
  $('splitForm').addEventListener('submit', (e) => {
    e.preventDefault();
    let parts;
    try { parts = splitParts(); } catch { updateSplitPreview(); return; }
    closeModal('splitModal');
    runSplit(parts);
  });

  $('imgForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const which = document.querySelector('input[name=imgPages]:checked').value;
    const pages = which === 'all' ? state.pages
      : which === 'selected' ? state.pages.filter((p) => state.pageSel.has(p.id))
        : [state.pages[state.current]].filter(Boolean);
    closeModal('imgModal');
    runImageExport(pages, document.querySelector('input[name=imgFormat]:checked').value, Number(document.querySelector('input[name=imgDpi]:checked').value));
  });
}
