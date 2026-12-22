'use strict';

// The "PDF Worker" hub: a home page of tools and a focused page for each one
// (pick files → options → result). Tools reuse the editor's engine behind the scenes, so every
// result can be opened in the full editor.

const ICONS = {
  merge: '<path d="M6 3v5a4 4 0 004 4h4a4 4 0 014 4v5"/><path d="M18 3v5a4 4 0 01-4 4"/><path d="M3 6l3-3 3 3M15 6l3-3 3 3"/>',
  split: '<path d="M12 3v6"/><path d="M12 9c0 4-6 5-6 9v3M12 9c0 4 6 5 6 9v3"/><path d="M3 18l3 3 3-3M15 18l3 3 3-3"/>',
  remove: '<path d="M6 2h8l5 5v15H6z"/><path d="M14 2v5h5M9.5 14h6"/>',
  extract: '<path d="M6 2h8l5 5v6M6 2v20h7"/><path d="M14 2v5h5M16 17h6M19 14l3 3-3 3"/>',
  organize: '<rect x="3" y="3" width="7.5" height="7.5" rx="1"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="1"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="1"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1"/>',
  rotate: '<path d="M20 4v5h-5"/><path d="M19 9a8 8 0 1 0 1 5"/>',
  compress: '<path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/>',
  ocr: '<path d="M3 7V4h3M18 4h3v3M21 17v3h-3M6 20H3v-3"/><path d="M7 9h10M7 12h10M7 15h6"/>',
  images: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8.5" cy="10" r="1.5"/><path d="M21 16l-5-5-8 8"/>',
  word: '<path d="M6 2h8l5 5v15H6z"/><path d="M14 2v5h5M8.5 11l1.5 6 2-4.5 2 4.5 1.5-6"/>',
  text: '<path d="M6 2h8l5 5v15H6z"/><path d="M14 2v5h5M9 12h7M9 15h7M9 18h4"/>',
  toImage: '<path d="M6 2h8l5 5v4M6 2v20h5"/><path d="M14 2v5h5"/><rect x="13" y="14" width="9" height="7" rx="1"/><path d="M13 19l3-2.5 2 2 1-1 3 2"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13 7l4 4"/>',
  sign: '<path d="M3 16c2 0 3-6 5-6s1 5 3 5 2-3 4-3 2 2 6 2M3 21h18"/>',
  form: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h1M12 8h4M8 12h1M12 12h4M8 16h1M12 16h4"/>',
  comment: '<path d="M4 4h16v12H10l-6 4z"/><path d="M8 8h8M8 12h5"/>',
  numbers: '<path d="M6 2h8l5 5v15H6z"/><path d="M14 2v5h5M10 13h5M10 17h5M11.5 11l-1 8M14 11l-1 8"/>',
  watermark: '<path d="M12 3s6 6.5 6 11a6 6 0 01-12 0c0-4.5 6-11 6-11z"/>',
  redact: '<rect x="3" y="8" width="18" height="8" rx="1" fill="currentColor"/><path d="M3 4h10M3 20h7M15 20h6"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 018 0v4"/>',
  unlock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 017.5-2"/>',
  compare: '<rect x="3" y="4" width="8" height="16" rx="1"/><rect x="13" y="4" width="8" height="16" rx="1"/><path d="M5.5 9h3M5.5 13h3M15.5 9h3M15.5 13h3"/>',
  crop: '<path d="M6 2v16h16"/><path d="M2 6h16v16"/>',
  nup: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M12 3v18M3 12h18"/>',
  grayscale: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 010 18z" fill="currentColor"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.6v.4"/>',
  sheet: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18"/>',
};

const CATEGORIES = [
  { id: 'organize', name: 'Organize', color: '#ea580c' },
  { id: 'optimize', name: 'Optimize', color: '#16a34a' },
  { id: 'to-pdf', name: 'Convert to PDF', color: '#ca8a04' },
  { id: 'from-pdf', name: 'Convert from PDF', color: '#2563eb' },
  { id: 'edit', name: 'Edit & review', color: '#7c3aed' },
  { id: 'security', name: 'Security', color: '#475569' },
];

const ACCEPT = {
  // (Tests call app.js helpers lazily: this file loads before app.js.)
  pdf: { attr: 'application/pdf,.pdf', label: 'PDF', test: (f) => isPdfFile(f) },
  pdfimg: { attr: 'application/pdf,.pdf,image/*', label: 'PDF or image', test: (f) => isPdfFile(f) || isImageFile(f) },
  img: { attr: 'image/*', label: 'image', test: (f) => isImageFile(f) },
  sheet: { attr: '.xlsx,.xlsm,.xls,.csv,.ods', label: 'spreadsheet', test: (f) => /\.(xlsx|xlsm|xls|csv|ods)$/i.test(f.name) },
  docx: { attr: '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document', label: 'Word (.docx)', test: (f) => /\.docx$/i.test(f.name) },
};

const tv = { tool: null, files: [], sel: new Set(), result: null, carry: null, running: false, batchMode: false, crop: null };

/* ---------------- tool catalog ---------------- */

// Typing or clicking which pages to use (Remove pages, Extract pages).
const PICK_OPTIONS = `
      <label class="stack-field"><span>Pages</span><input id="tvPages" class="text-input" placeholder="e.g. 1-3, 8" spellcheck="false" autocomplete="off"></label>
      <div class="btn-row pick-row"><button type="button" class="btn sm" data-pick="all">All</button><button type="button" class="btn sm" data-pick="odd">Odd</button><button type="button" class="btn sm" data-pick="even">Even</button><button type="button" class="btn sm" data-pick="none">None</button></div>`;
function syncPicked() {
  const input = $('tvPages');
  if (document.activeElement !== input) {
    input.value = rangesText(state.pages.map((p, i) => (tv.sel.has(p.id) ? i + 1 : 0)).filter(Boolean));
    input.classList.remove('invalid');
  }
  document.querySelectorAll('#tvMain .pg-card').forEach((card) => card.classList.toggle('selected', tv.sel.has(card.dataset.id)));
}
// [1, 2, 3, 8] -> "1-3, 8"
function rangesText(numbers) {
  const out = [];
  for (const n of numbers) {
    const last = out[out.length - 1];
    if (last && last[1] === n - 1) last[1] = n; else out.push([n, n]);
  }
  return out.map(([a, b]) => (a === b ? a : `${a}-${b}`)).join(', ');
}

const TOOLS = [
  {
    id: 'merge', cat: 'organize', icon: 'merge', name: 'Merge PDF', accept: 'pdfimg', multiple: true, kind: 'files',
    desc: 'Combine PDFs and images into one document, in the order you want.',
    cta: 'Merge PDF', next: ['compress', 'page-numbers', 'protect', 'edit'],
    options: () => '<label class="check"><input type="checkbox" id="tvBookmarks" checked> Add a bookmark for each file</label>',
    run: async () => {
      await loadQuietly(tv.files.map((f) => f.file));
      if (!state.pages.length) throw new Error('None of the files could be opened.');
      const bytes = await buildFinalPdf(state.pages, { bookmarkFiles: $('tvBookmarks').checked });
      const n = tv.files.length - tv.skipped.length;
      return pdfResult(bytes, 'merged.pdf', 'Your PDFs are merged', `${n} file${n === 1 ? '' : 's'} · ${pages(state.pages.length)}${skippedNote()}`);
    },
  },
  {
    id: 'split', cat: 'organize', icon: 'split', name: 'Split PDF', accept: 'pdf', kind: 'pages',
    desc: 'Split a PDF into separate files: every few pages or custom ranges.',
    cta: 'Split PDF', next: ['merge', 'compress'],
    options: () => `
      <div class="opt-title">Split mode</div>
      <label class="radio"><input type="radio" name="tvSplit" value="every" checked><span>Every <input type="number" id="tvEvery" class="inline-num" min="1" value="1"> page(s)</span></label>
      <label class="radio"><input type="radio" name="tvSplit" value="ranges"><span>Custom ranges</span></label>
      <input id="tvRanges" class="text-input" placeholder="e.g. 1-3, 4-8, 9" spellcheck="false">
      <p class="muted small" id="tvSplitInfo"></p>`,
    onOptions: () => {
      const parts = splitPartsFor(true);
      const map = new Map();
      if (parts) parts.forEach((part, i) => part.forEach((idx) => map.set(state.pages[idx]?.id, i + 1)));
      document.querySelectorAll('#tvMain .pg-card').forEach((card) => {
        const part = map.get(card.dataset.id);
        card.dataset.part = part ? ((part - 1) % 6) + 1 : '';
        card.querySelector('.pg-badge').textContent = part ? `Part ${part}` : '';
      });
      $('tvRun').disabled = !parts;
    },
    run: async () => {
      const parts = splitPartsFor(false);
      if (parts.length === 1) {
        const bytes = await buildFinalPdf(parts[0].map((i) => state.pages[i]), {});
        return pdfResult(bytes, `${state.fileName}-part.pdf`, 'Your PDF is split', pages(parts[0].length));
      }
      const blob = await buildSplitZip(parts);
      return { blob, name: `${state.fileName}-split.zip`, title: 'Your PDF is split', detail: `${parts.length} PDFs in a ZIP file · ${formatBytes(blob.size)}` };
    },
  },
  {
    id: 'remove-pages', cat: 'organize', icon: 'remove', name: 'Remove pages', accept: 'pdf', kind: 'pages', select: 'remove',
    desc: 'Delete pages you don\'t need. Click the pages to remove.',
    cta: 'Remove pages', next: ['compress', 'merge'],
    options: () => `<p class="muted small" id="tvSelInfo"></p>${PICK_OPTIONS}`,
    onOptions: () => {
      const n = tv.sel.size;
      syncPicked();
      $('tvSelInfo').textContent = n === state.pages.length ? 'At least one page has to stay.' : n ? `${pages(n)} will be removed.` : 'Click the pages to remove, or type their numbers. Shift-click picks a range.';
      $('tvRun').disabled = !n || n === state.pages.length;
      $('tvRun').textContent = n ? `Remove ${pages(n)}` : 'Remove pages';
    },
    run: async () => {
      const kept = state.pages.filter((p) => !tv.sel.has(p.id));
      const bytes = await buildFinalPdf(kept, {});
      return pdfResult(bytes, `${state.fileName}-edited.pdf`, 'Pages removed', `${pages(kept.length)} left`);
    },
  },
  {
    id: 'extract-pages', cat: 'organize', icon: 'extract', name: 'Extract pages', accept: 'pdf', kind: 'pages', select: 'pick',
    desc: 'Pick pages and save them as a new PDF.',
    cta: 'Extract pages', next: ['merge', 'compress'],
    options: () => `
      <p class="muted small" id="tvSelInfo"></p>${PICK_OPTIONS}
      <label class="check"><input type="checkbox" id="tvSeparate"> Save each page as a separate PDF</label>`,
    onOptions: () => {
      const n = tv.sel.size;
      syncPicked();
      $('tvSelInfo').textContent = n ? `${pages(n)} selected.` : 'Click the pages you want, or type their numbers. Shift-click picks a range.';
      $('tvRun').disabled = !n;
    },
    run: async () => {
      const chosen = state.pages.filter((p) => tv.sel.has(p.id));
      if ($('tvSeparate').checked && chosen.length > 1) {
        const blob = await buildSplitZip(chosen.map((p) => [state.pages.indexOf(p)]));
        return { blob, name: `${state.fileName}-pages.zip`, title: 'Pages extracted', detail: `${chosen.length} PDFs in a ZIP file · ${formatBytes(blob.size)}` };
      }
      const bytes = await buildFinalPdf(chosen, {});
      return pdfResult(bytes, `${state.fileName}-extract.pdf`, 'Pages extracted', pages(chosen.length));
    },
  },
  {
    id: 'organize', cat: 'organize', icon: 'organize', name: 'Organize pages', accept: 'pdfimg', multiple: true, kind: 'pages', reorder: true,
    desc: 'Drag pages into a new order, insert another PDF between pages, rotate or delete them.',
    cta: 'Save PDF', next: ['compress', 'page-numbers', 'edit'],
    options: () => '<p class="muted small">Drag pages to reorder. Use the + between pages to insert another PDF, images or a blank page there. Hover a page to rotate or delete it.</p><button type="button" class="btn" id="tvAddMore">Add files at the end</button><button type="button" class="btn" id="tvUndo" disabled>Undo</button>',
    run: async () => pdfResult(await buildFinalPdf(state.pages, {}), `${state.fileName}-organized.pdf`, 'Your PDF is ready', pages(state.pages.length)),
  },
  {
    id: 'rotate', cat: 'organize', icon: 'rotate', name: 'Rotate PDF', accept: 'pdf', kind: 'pages', rotateOnClick: true,
    desc: 'Turn pages the right way up. Click a page to rotate it.',
    cta: 'Save PDF', next: ['compress', 'merge'],
    options: () => `
      <p class="muted small">Click a page to rotate it clockwise, or rotate every page at once:</p>
      <div class="btn-row"><button type="button" class="btn" id="tvRotL">⟲ All left</button><button type="button" class="btn" id="tvRotR">All right ⟳</button></div><button type="button" class="btn" id="tvUndo" disabled>Undo</button>`,
    run: async () => pdfResult(await buildFinalPdf(state.pages, {}), `${state.fileName}-rotated.pdf`, 'Pages rotated', pages(state.pages.length)),
  },
  {
    id: 'crop', cat: 'organize', icon: 'crop', name: 'Crop PDF', accept: 'pdf', kind: 'crop',
    desc: 'Trim page margins, or cut pages down to just the part you need.',
    cta: 'Crop PDF', next: ['compress', 'n-up'],
    options: () => `
      <p class="muted small">Drag the edges or corners of the box on the page. Everything outside it is cut off.</p>
      <div class="btn-row"><button type="button" class="btn" id="tvCropAuto">Detect margins</button><button type="button" class="btn" id="tvCropReset">Reset</button></div>
      <div class="opt-title">Apply to</div>
      <label class="radio"><input type="radio" name="tvCropScope" value="all" checked><span>All pages</span></label>
      <label class="radio"><input type="radio" name="tvCropScope" value="page"><span>Only the page shown</span></label>
      <label class="radio"><input type="radio" name="tvCropScope" value="auto"><span>Trim white margins on each page separately</span></label>`,
    run: async () => {
      const scope = document.querySelector('input[name=tvCropScope]:checked').value;
      let boxes;
      if (scope === 'auto') {
        boxes = [];
        for (const [i, p] of state.pages.entries()) {
          progress(`Measuring margins… page ${i + 1} of ${state.pages.length}`, (i + 1) / state.pages.length);
          await checkpoint();
          const canvas = await rasterizePage(p, 0.5);
          boxes.push(contentBounds(canvas));
          canvas.width = canvas.height = 0;
        }
      } else if (scope === 'page') {
        boxes = state.pages.map((_, i) => (i === tv.crop.page ? tv.crop.box : null));
      } else {
        boxes = state.pages.map(() => tv.crop.box);
      }
      const bytes = await cropPdf(state.pages, boxes);
      return pdfResult(bytes, `${state.fileName}-cropped.pdf`, 'Your PDF is cropped', pages(state.pages.length));
    },
  },
  {
    id: 'n-up', cat: 'organize', icon: 'nup', name: 'Pages per sheet', accept: 'pdf', kind: 'single', multiple: true, batch: true,
    desc: 'Save paper when printing: put 2, 4, 6, 9 or 16 pages on each sheet.',
    cta: 'Create PDF', next: ['compress'],
    options: () => `
      <label class="stack-field"><span>Pages per sheet</span><select id="tvNup" class="text-input">
        <option value="2">2</option><option value="4" selected>4</option><option value="6">6</option><option value="9">9</option><option value="16">16</option></select></label>
      <label class="stack-field"><span>Sheet size</span><select id="tvNupSize" class="text-input"><option value="a4">A4</option><option value="letter">US Letter</option></select></label>
      <label class="stack-field"><span>Orientation</span><select id="tvNupOrient" class="text-input">
        <option value="auto">Automatic</option><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select></label>
      <label class="check"><input type="checkbox" id="tvNupBorders" checked> Thin border around each page</label>`,
    run: async () => {
      const per = Number($('tvNup').value);
      const bytes = await nUpPdf(state.pages, { perSheet: per, size: $('tvNupSize').value, orientation: $('tvNupOrient').value, borders: $('tvNupBorders').checked });
      const sheets = Math.ceil(state.pages.length / per);
      return pdfResult(bytes, `${state.fileName}-${per}-per-sheet.pdf`, 'Your sheets are ready', `${pages(state.pages.length)} on ${sheets} sheet${sheets === 1 ? '' : 's'}`);
    },
  },
  {
    id: 'compress', cat: 'optimize', icon: 'compress', name: 'Compress PDF', accept: 'pdf', kind: 'single', multiple: true, batch: true,
    desc: 'Make PDFs smaller by shrinking images, while keeping text sharp.',
    cta: 'Compress PDF', next: ['protect', 'merge', 'pdf-to-jpg'],
    options: () => `
      <div class="opt-title">Compression</div>
      <label class="radio"><input type="radio" name="tvLevel" value="balanced" checked><span><b>Recommended</b> — good quality, smaller file</span></label>
      <label class="radio"><input type="radio" name="tvLevel" value="strong"><span><b>Extreme</b> — smallest file, lower image quality</span></label>`,
    run: async () => {
      const original = state.sources[0].bytes.length;
      const level = document.querySelector('input[name=tvLevel]:checked').value;
      let bytes = await buildFinalPdf(state.pages, { compress: level });
      let detail;
      if (bytes.length >= original * 0.97) {
        bytes = state.sources[0].bytes;
        detail = `This PDF is already well optimized (${formatBytes(original)}).`;
      } else {
        detail = `${formatBytes(original)} → ${formatBytes(bytes.length)} · ${Math.round((1 - bytes.length / original) * 100)}% smaller`;
      }
      return pdfResult(bytes, `${state.fileName}-compressed.pdf`, 'Your PDF is compressed', detail);
    },
  },
  {
    id: 'grayscale', cat: 'optimize', icon: 'grayscale', name: 'Grayscale PDF', accept: 'pdf', kind: 'single', multiple: true, batch: true,
    desc: 'Turn color pages black and white for printing. Text stays searchable.',
    cta: 'Convert to grayscale', next: ['compress', 'n-up'],
    options: () => `
      <label class="stack-field"><span>Quality</span><select id="tvGrayDpi" class="text-input">
        <option value="150">Standard (150 DPI)</option><option value="200" selected>High (200 DPI)</option><option value="300">Print (300 DPI)</option></select></label>
      <p class="muted small">Pages are redrawn in shades of gray with an invisible text layer, so text can still be searched and copied.</p>`,
    run: async () => pdfResult(await grayscalePdf(state.pages, Number($('tvGrayDpi').value)), `${state.fileName}-grayscale.pdf`, 'Your PDF is now grayscale', pages(state.pages.length)),
  },
  {
    id: 'ocr', cat: 'optimize', icon: 'ocr', name: 'OCR PDF', accept: 'pdfimg', multiple: true, kind: 'single',
    desc: 'Recognize text in scans and photos so the PDF becomes searchable and copyable.',
    cta: 'Make searchable', next: ['pdf-to-word', 'compress', 'edit'],
    options: () => `<label class="stack-field"><span>Document language</span>${languageSelect('tvLang')}</label>
      <label class="check"><input type="checkbox" id="tvOcrAll"> Also redo pages that already have text</label>`,
    run: async () => {
      const targets = $('tvOcrAll').checked ? [...state.pages] : await pagesWithoutText();
      if (targets.length) await runOcr([...new Map(targets.map((p) => [ocrKey(p), p])).values()], $('tvLang').value);
      await checkpoint(); // stop here if recognition was cancelled
      const lines = state.pages.reduce((n, p) => n + (state.ocr[ocrKey(p)] || []).length, 0);
      const bytes = await buildFinalPdf(state.pages, {});
      const detail = targets.length ? `Recognized ${lines} lines of text on ${pages(targets.length)}` : 'Every page already had searchable text.';
      return pdfResult(bytes, `${state.fileName}-searchable.pdf`, 'Your PDF is searchable', detail);
    },
  },
  {
    id: 'jpg-to-pdf', cat: 'to-pdf', icon: 'images', name: 'Images to PDF', accept: 'img', multiple: true, kind: 'files',
    desc: 'Turn JPG, PNG and other images into a PDF, one image per page.',
    cta: 'Convert to PDF', next: ['compress', 'merge', 'ocr'],
    options: () => `
      <label class="stack-field"><span>Page size</span><select id="tvSize" class="text-input">
        <option value="a4">A4</option><option value="letter">US Letter</option><option value="fit">Same as image</option></select></label>
      <label class="stack-field"><span>Orientation</span><select id="tvOrient" class="text-input">
        <option value="auto">Automatic</option><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select></label>
      <label class="stack-field"><span>Margin</span><select id="tvMargin" class="text-input">
        <option value="0">None</option><option value="20" selected>Small</option><option value="50">Large</option></select></label>`,
    run: async () => {
      const opts = { size: $('tvSize').value, orientation: $('tvOrient').value, margin: Number($('tvMargin').value) };
      await withQuiet(() => addImagePages(tv.files.map((f) => f.file), true, opts));
      state.fileName = tv.files.length === 1 ? tv.files[0].file.name.replace(/\.[^.]+$/, '') : 'images';
      const bytes = await buildFinalPdf(state.pages, {});
      return pdfResult(bytes, `${state.fileName}.pdf`, 'Your images are now a PDF', pages(state.pages.length));
    },
  },
  {
    id: 'excel-to-pdf', cat: 'to-pdf', icon: 'sheet', name: 'Excel to PDF', accept: 'sheet', multiple: true, kind: 'files',
    desc: 'Convert spreadsheets (.xlsx, .xls, .csv, .ods) to PDF, every sheet included.',
    cta: 'Convert to PDF', next: ['compress', 'merge'],
    options: () => `
      <label class="stack-field"><span>Orientation</span><select id="tvSheetOrient" class="text-input">
        <option value="auto">Automatic (wide sheets in landscape)</option><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select></label>
      <label class="check"><input type="checkbox" id="tvSheetHeader" checked> Repeat the first row on every page</label>
      <label class="check"><input type="checkbox" id="tvSheetGrid" checked> Show gridlines</label>
      <p class="muted small">Wide sheets are scaled to fit the page width. Cell colors and charts aren't included.</p>`,
    run: () => {
      const opts = { orientation: $('tvSheetOrient').value, repeatHeader: $('tvSheetHeader').checked, gridlines: $('tvSheetGrid').checked };
      return convertEach((file) => sheetsToPdf(file, opts), 'Your spreadsheet is now a PDF');
    },
  },
  {
    id: 'word-to-pdf', cat: 'to-pdf', icon: 'word', name: 'Word to PDF', accept: 'docx', multiple: true, kind: 'files',
    desc: 'Convert Word documents (.docx) to PDF, with searchable text.',
    cta: 'Convert to PDF', next: ['compress', 'merge', 'protect'],
    options: () => '<p class="muted small">Pages are laid out in your browser. Fonts that aren\'t installed on this device are replaced with similar ones, so check the result before sharing.</p>',
    run: () => convertEach(docxToPdf, 'Your document is now a PDF'),
  },
  {
    id: 'pdf-to-jpg', cat: 'from-pdf', icon: 'toImage', name: 'PDF to JPG / PNG', accept: 'pdf', kind: 'single', multiple: true, batch: true,
    desc: 'Save every page as an image.',
    cta: 'Convert to images', next: ['jpg-to-pdf', 'compress'],
    options: () => `
      <div class="opt-title">Format</div>
      <label class="radio"><input type="radio" name="tvFmt" value="jpeg" checked><span><b>JPG</b> — smaller files</span></label>
      <label class="radio"><input type="radio" name="tvFmt" value="png"><span><b>PNG</b> — sharpest</span></label>
      <label class="stack-field"><span>Quality</span><select id="tvDpi" class="text-input">
        <option value="72">Screen (72 DPI)</option><option value="150" selected>Standard (150 DPI)</option><option value="300">Print (300 DPI)</option></select></label>`,
    run: async () => {
      const files = await renderPagesToImages(state.pages, document.querySelector('input[name=tvFmt]:checked').value, Number($('tvDpi').value));
      if (files.length === 1) return { blob: files[0].blob, name: files[0].name, title: 'Your image is ready', detail: formatBytes(files[0].blob.size) };
      const zip = new JSZip();
      files.forEach((f) => zip.file(f.name, f.blob));
      const blob = await zip.generateAsync({ type: 'blob' });
      return { blob, name: `${state.fileName}-images.zip`, title: 'Your images are ready', detail: `${files.length} images in a ZIP file · ${formatBytes(blob.size)}` };
    },
  },
  {
    id: 'pdf-to-word', cat: 'from-pdf', icon: 'word', name: 'PDF to Word', accept: 'pdf', kind: 'single', multiple: true, batch: true,
    desc: 'Turn a PDF into an editable Word document (.docx).',
    cta: 'Convert to Word', next: ['pdf-to-text', 'compress'],
    options: () => `
      <p class="muted small">Text, headings, bold/italic styles and tables come across editable. Complex layouts are simplified, and pages without text are added as pictures.</p>
      <label class="check"><input type="checkbox" id="tvOcr" checked> Recognize text in scanned pages (OCR)</label>
      <label class="stack-field"><span>Scan language</span>${languageSelect('tvLang')}</label>`,
    run: async () => {
      await maybeOcr();
      const blob = await pdfToDocx(state.pages);
      return { blob, name: `${state.fileName}.docx`, title: 'Your Word document is ready', detail: `${pages(state.pages.length)} · ${formatBytes(blob.size)}` };
    },
  },
  {
    id: 'pdf-to-excel', cat: 'from-pdf', icon: 'sheet', name: 'PDF to Excel', accept: 'pdf', kind: 'single', multiple: true, batch: true,
    desc: 'Pull tables out of a PDF into an Excel spreadsheet (.xlsx).',
    cta: 'Convert to Excel', next: [],
    options: () => `
      <div class="opt-title">Put on</div>
      <label class="radio"><input type="radio" name="tvXl" value="pages" checked><span>One sheet per page</span></label>
      <label class="radio"><input type="radio" name="tvXl" value="one"><span>A single sheet</span></label>
      <label class="radio"><input type="radio" name="tvXl" value="tables"><span>One sheet per table, without other text</span></label>
      <label class="check"><input type="checkbox" id="tvOcr" checked> Recognize text in scanned pages (OCR)</label>
      <label class="stack-field"><span>Scan language</span>${languageSelect('tvLang')}</label>
      <p class="muted small">Works best with tables whose columns are clearly separated. Merged cells may need tidying up.</p>`,
    run: async () => {
      await maybeOcr();
      const r = await pdfToXlsx(state.pages, { mode: document.querySelector('input[name=tvXl]:checked').value });
      const found = r.tables ? `${plural(r.tables, 'table')} found` : 'No tables found, text only';
      return { blob: r.blob, name: `${state.fileName}.xlsx`, title: 'Your spreadsheet is ready', detail: `${found} · ${plural(r.sheets, 'sheet')} · ${formatBytes(r.blob.size)}` };
    },
  },
  {
    id: 'pdf-to-text', cat: 'from-pdf', icon: 'text', name: 'PDF to Text', accept: 'pdf', kind: 'single', multiple: true, batch: true,
    desc: 'Extract all the text from a PDF into a plain .txt file.',
    cta: 'Extract text', next: ['pdf-to-word'],
    options: () => `
      <label class="check"><input type="checkbox" id="tvOcr" checked> Recognize text in scanned pages (OCR)</label>
      <label class="stack-field"><span>Scan language</span>${languageSelect('tvLang')}</label>`,
    run: async () => {
      await maybeOcr();
      const blob = await pdfToText(state.pages);
      return { blob, name: `${state.fileName}.txt`, title: 'Your text is ready', detail: formatBytes(blob.size) };
    },
  },
  {
    id: 'compare', cat: 'edit', icon: 'compare', name: 'Compare PDF', accept: 'pdf', multiple: true, kind: 'files', maxFiles: 2, fileLabels: ['Original', 'Changed'],
    desc: 'See what changed between two versions of a document, page by page.',
    cta: 'Compare', next: [],
    options: () => `
      <p class="muted small" id="tvCmpInfo">Add two PDFs: the original first, then the changed version.</p>
      <label class="check"><input type="checkbox" id="tvCmpAll"> Include pages without changes</label>`,
    onOptions: () => {
      $('tvRun').disabled = tv.files.length !== 2;
      $('tvCmpInfo').textContent = tv.files.length === 2
        ? 'The report outlines changed areas in red and lists the words that were added or removed.'
        : 'Add two PDFs: the original first, then the changed version.';
    },
    run: async () => {
      const r = await comparePdfs(tv.files[0].file, tv.files[1].file, { includeUnchanged: $('tvCmpAll').checked });
      return pdfResult(r.bytes, 'comparison-report.pdf', r.title, r.detail, null, false);
    },
  },
  {
    id: 'metadata', cat: 'edit', icon: 'info', name: 'Edit PDF properties', accept: 'pdf', kind: 'single',
    desc: 'Change the title, author, subject and keywords, or strip hidden metadata before sharing.',
    cta: 'Save properties', next: ['compress', 'protect'],
    options: () => `
      <label class="stack-field"><span>Title</span><input id="tvMetaTitle" class="text-input"></label>
      <label class="stack-field"><span>Author</span><input id="tvMetaAuthor" class="text-input"></label>
      <label class="stack-field"><span>Subject</span><input id="tvMetaSubject" class="text-input"></label>
      <label class="stack-field"><span>Keywords</span><input id="tvMetaKeywords" class="text-input" placeholder="Separated by commas"></label>
      <label class="check"><input type="checkbox" id="tvMetaStrip"> Remove everything else (dates, software names, hidden XMP data)</label>
      <p class="muted small" id="tvMetaInfo"></p>`,
    mounted: async () => {
      const props = await readProperties(state.sources[0].bytes);
      $('tvMetaTitle').value = props.title;
      $('tvMetaAuthor').value = props.author;
      $('tvMetaSubject').value = props.subject;
      $('tvMetaKeywords').value = props.keywords;
      const made = [props.creator, props.producer].filter(Boolean).join(' · ');
      $('tvMetaInfo').textContent = made ? `Currently records: ${made}` : '';
    },
    run: async () => {
      const bytes = await writeProperties(state.sources[0].bytes, {
        title: $('tvMetaTitle').value, author: $('tvMetaAuthor').value,
        subject: $('tvMetaSubject').value, keywords: $('tvMetaKeywords').value,
      }, { strip: $('tvMetaStrip').checked });
      return pdfResult(bytes, `${state.fileName}.pdf`, 'Properties saved', $('tvMetaStrip').checked ? 'Hidden metadata removed' : null);
    },
  },
  { id: 'edit', cat: 'edit', icon: 'edit', name: 'Edit PDF', accept: 'pdfimg', multiple: true, kind: 'editor', desc: 'Change existing text, add text, images, shapes and more.' },
  { id: 'sign', cat: 'edit', icon: 'sign', name: 'Sign PDF', accept: 'pdf', kind: 'editor', desc: 'Draw or type your signature and place it on the document.', then: () => { setTool('sign'); toast('Click on the page where your signature should go.'); } },
  { id: 'fill-forms', cat: 'edit', icon: 'form', name: 'Fill PDF forms', accept: 'pdf', kind: 'editor', desc: 'Type into form fields, tick boxes and choose options.', then: () => toast(state.sources.some((s) => s.hasForm) ? 'Click a field to fill it in.' : "This PDF has no fillable fields — use the Text tool to type anywhere.") },
  { id: 'annotate', cat: 'edit', icon: 'comment', name: 'Annotate PDF', accept: 'pdf', kind: 'editor', desc: 'Highlight, draw, add comments, shapes and stamps.', then: () => setTool('highlight') },
  { id: 'page-numbers', cat: 'edit', icon: 'numbers', name: 'Add page numbers', accept: 'pdf', kind: 'editor', desc: 'Number pages and add headers or footers.', then: () => openDecorDialog() },
  {
    id: 'watermark', cat: 'edit', icon: 'watermark', name: 'Add watermark', accept: 'pdf', kind: 'editor', desc: 'Stamp text like CONFIDENTIAL or DRAFT across every page.',
    then: () => {
      openDecorDialog();
      $('dNumbers').checked = false;
      $('dWatermark').checked = true;
      if (!$('dWmText').value) $('dWmText').value = 'CONFIDENTIAL';
      previewDecor();
      $('dWmText').select();
    },
  },
  { id: 'redact', cat: 'security', icon: 'redact', name: 'Redact PDF', accept: 'pdf', kind: 'editor', desc: 'Permanently black out sensitive information.', then: () => { setTool('redact'); toast('Drag over what to remove, or use Find (Ctrl+F) → Redact all. It\'s removed for good when you download.'); } },
  {
    id: 'protect', cat: 'security', icon: 'lock', name: 'Protect PDF', accept: 'pdf', kind: 'single', multiple: true, batch: true,
    desc: 'Add a password so only people who know it can open the file.',
    cta: 'Protect PDF', next: ['compress'],
    options: () => `
      <label class="stack-field"><span>Password</span><input type="password" id="tvPw" class="text-input" autocomplete="new-password"></label>
      <label class="stack-field"><span>Repeat password</span><input type="password" id="tvPw2" class="text-input" autocomplete="new-password"></label>
      <label class="check"><input type="checkbox" id="tvPwShow"> Show password</label>
      <p class="muted small error-text" id="tvPwInfo"></p>
      <div class="opt-title">Allow people who open it to</div>
      <label class="check"><input type="checkbox" id="tvAllowPrint" checked> Print</label>
      <label class="check"><input type="checkbox" id="tvAllowCopy" checked> Copy text</label>
      <label class="check"><input type="checkbox" id="tvAllowEdit"> Edit and fill forms</label>`,
    onOptions: () => {
      $('tvPw').type = $('tvPw2').type = $('tvPwShow').checked ? 'text' : 'password';
      const a = $('tvPw').value;
      const b = $('tvPw2').value;
      $('tvPwInfo').textContent = a && b && a !== b ? "Passwords don't match." : '';
      $('tvRun').disabled = !a || a !== b;
    },
    run: async () => {
      const bytes = await buildFinalPdf(state.pages, {});
      const edit = $('tvAllowEdit').checked;
      progress('Encrypting…', null);
      const encrypted = await encryptPdf(bytes, {
        userPassword: $('tvPw').value,
        ownerPassword: randomPassword(),
        permissions: {
          printing: $('tvAllowPrint').checked ? 'highResolution' : undefined,
          copying: $('tvAllowCopy').checked,
          modifying: edit, annotating: edit, fillingForms: edit, documentAssembly: edit,
          contentAccessibility: true,
        },
      });
      return pdfResult(encrypted, `${state.fileName}-protected.pdf`, 'Your PDF is protected', 'Keep the password safe — it can\'t be recovered.', null, false);
    },
  },
  {
    id: 'unlock', cat: 'security', icon: 'unlock', name: 'Unlock PDF', accept: 'pdf', kind: 'single',
    desc: 'Remove the password and restrictions from a PDF you have the password for.',
    cta: 'Unlock PDF', next: ['edit', 'compress'],
    options: () => '<p class="muted small" id="tvUnlockInfo"></p>',
    onOptions: () => {
      const enc = state.sources[0] && state.sources[0].encrypted;
      $('tvUnlockInfo').textContent = enc ? 'Password accepted. The unlocked copy won\'t ask for a password or restrict printing and copying.' : "This PDF isn't password-protected — there's nothing to remove.";
      $('tvRun').disabled = !enc;
    },
    run: async () => pdfResult(state.sources[0].bytes, `${state.fileName}-unlocked.pdf`, 'Your PDF is unlocked', 'No password or restrictions'),
  },
];
// Other words people search for.
const KEYWORDS = {
  'merge': 'combine join append concatenate put together',
  'split': 'separate divide cut parts',
  'remove-pages': 'delete cut pages',
  'extract-pages': 'save copy get pages',
  'organize': 'reorder arrange sort move insert pages',
  'rotate': 'turn flip landscape portrait sideways',
  'crop': 'trim margins cut',
  'n-up': '2 per sheet handout booklet print multiple',
  'compress': 'reduce shrink smaller size optimize mb email',
  'grayscale': 'black and white b&w greyscale mono',
  'ocr': 'scan recognize searchable image to text',
  'jpg-to-pdf': 'jpeg png photo picture image to pdf convert heic',
  'excel-to-pdf': 'xlsx xls csv spreadsheet table convert',
  'word-to-pdf': 'docx doc document convert',
  'pdf-to-jpg': 'jpeg png image picture export convert',
  'pdf-to-word': 'docx doc editable convert',
  'pdf-to-excel': 'xlsx xls csv spreadsheet table extract convert',
  'pdf-to-text': 'txt copy extract words',
  'compare': 'diff difference versions changes',
  'metadata': 'title author keywords info',
  'edit': 'change modify write type text',
  'sign': 'signature esign initials',
  'fill-forms': 'form field complete',
  'annotate': 'highlight comment note draw underline',
  'page-numbers': 'header footer numbering',
  'watermark': 'stamp confidential draft logo',
  'redact': 'black out hide censor remove sensitive',
  'protect': 'password encrypt lock secure',
  'unlock': 'remove password decrypt open',
};
const TOOL_BY_ID = Object.fromEntries(TOOLS.map((t) => [t.id, t]));

/* ---------------- helpers ---------------- */

const pages = (n) => `${n} page${n === 1 ? '' : 's'}`;
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const iconSvg = (name) => `<svg viewBox="0 0 24 24">${ICONS[name] || ''}</svg>`;
const catColor = (id) => (CATEGORIES.find((c) => c.id === id) || {}).color || '#2563eb';

function randomPassword() {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...bytes));
}

function languageSelect(id) {
  const options = [...$('ocrLang').options].map((o) => `<option value="${o.value}">${o.textContent}</option>`).join('');
  return `<select id="${id}" class="text-input">${options}</select>`;
}

async function withQuiet(fn) {
  quietLoad = true;
  try { return await fn(); } finally { quietLoad = false; }
}

// Loads files into the engine as a fresh document, in the given order.
async function loadQuietly(files) {
  useWorkspace('tool'); // the editor's own document is set aside
  await withQuiet(async () => {
    resetDocument('document');
    tv.skipped = [];
    for (const file of files) {
      const before = state.pages.length;
      await openFiles([file], !before);
      if (state.pages.length === before) tv.skipped.push(file.name);
    }
  });
}
// " · skipped: broken.pdf" when some of the files couldn't be opened.
const skippedNote = () => (tv.skipped.length ? ` · skipped (couldn't be opened): ${tv.skipped.join(', ')}` : '');

function pdfResult(bytes, name, title, detail, fileName, editable = true) {
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const size = formatBytes(blob.size);
  const full = !detail ? size : detail.includes(size) ? detail : `${detail} · ${size}`;
  return { blob, name, title, detail: full, editable, fileName };
}

// Word/Excel to PDF: one file gives a PDF, several give a ZIP of PDFs.
async function convertEach(convert, title) {
  const baseName = (file) => file.name.replace(/\.[^.]+$/, '');
  if (tv.files.length === 1) {
    const { file } = tv.files[0];
    return pdfResult(await convert(file), `${baseName(file)}.pdf`, title, null, baseName(file));
  }
  return zipEach(async ({ file }) => ({ blob: new Blob([await convert(file)]), name: `${baseName(file)}.pdf` }), 'converted-to-pdf');
}

async function maybeOcr() {
  if (!$('tvOcr').checked) return;
  const textless = await pagesWithoutText();
  if (textless.length) await runOcr([...new Map(textless.map((p) => [ocrKey(p), p])).values()], $('tvLang').value);
  await checkpoint(); // stop here if recognition was cancelled
}

function splitPartsFor(quiet) {
  const mode = document.querySelector('input[name=tvSplit]:checked').value;
  const total = state.pages.length;
  const info = $('tvSplitInfo');
  try {
    let parts;
    if (mode === 'ranges') {
      parts = parseRanges($('tvRanges').value, total);
    } else {
      const every = Math.max(1, Math.floor(Number($('tvEvery').value) || 1));
      parts = [];
      for (let i = 0; i < total; i += every) parts.push(Array.from({ length: Math.min(every, total - i) }, (_, k) => i + k));
    }
    info.textContent = `Creates ${parts.length} PDF${parts.length === 1 ? '' : 's'}.`;
    info.classList.remove('error-text');
    return parts;
  } catch (err) {
    info.textContent = err.message;
    info.classList.add('error-text');
    if (quiet) return null;
    throw err;
  }
}

/* ---------------- views & routing ---------------- */

function showView(view) {
  document.body.dataset.view = view;
  $('homeView').hidden = view !== 'home';
  $('toolView').hidden = view !== 'tool';
  if (view === 'editor') {
    requestAnimationFrame(() => { renderVisible(); updateCurrent(); });
  } else {
    $('siteScroll').scrollTop = 0;
  }
}

let routed = ''; // the address currently shown
const startPath = location.pathname;
const startTitle = document.title;

function route() {
  if (tv.running) return;
  routed = location.href;
  // Tool pages (e.g. merge-pdf/) open their own tool when there's no route in the address.
  const id = decodeURIComponent(location.hash.replace(/^#\/?/, '')) || (location.pathname === startPath && document.body.dataset.defaultTool) || '';
  if (id === 'edit') {
    useWorkspace('editor');
    showView('editor');
    updateUI();
    resumeEditor();
  } else if (TOOL_BY_ID[id]) {
    showView('tool');
    openTool(TOOL_BY_ID[id]);
  } else {
    showView('home');
    renderResume();
    document.title = 'PDF Worker — Free online PDF tools that keep your files private';
  }
}

// Moves around the app without reloading the page, so open documents stay open.
function goTo(id) {
  const url = new URL(id ? `#/${id}` : './', document.baseURI);
  if (url.href === location.href) { route(); return; }
  history.pushState(null, '', url);
  route();
}

// Opens files in the editor, asking first if that would replace unsaved edits.
async function openInEditor(files, { quiet = false } = {}) {
  useWorkspace('editor');
  if (hasEdits() && !confirm('Open this in the editor? It replaces the document you were editing.')) return false;
  dirty = false;
  const before = state.pages;
  await (quiet ? withQuiet(() => openFiles(files, true)) : openFiles(files, true));
  if (state.pages === before || !state.pages.length) return false;
  goTo('edit');
  return true;
}

const TOOL_BY_SLUG = Object.fromEntries(Object.entries(TOOL_SLUGS).map(([id, slug]) => [slug, id]));

function initNavigation() {
  // Tool pages use <base href="../">; pin it down, or it would shift when the address changes.
  const base = document.querySelector('base');
  if (base) base.href = base.href;
  document.addEventListener('click', (e) => {
    const link = e.target.closest('a[href]');
    if (!link || e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || link.target || link.hasAttribute('download')) return;
    const url = new URL(link.href);
    const root = new URL('./', document.baseURI);
    if (url.origin !== root.origin || !url.pathname.startsWith(root.pathname)) return;
    const rest = url.pathname.slice(root.pathname.length).replace(/\/$/, '');
    const id = rest ? TOOL_BY_SLUG[rest] : url.hash.replace(/^#\/?/, '');
    if (id === undefined) return;
    e.preventDefault();
    goTo(id);
  });
  const changed = () => { if (location.href !== routed) route(); };
  window.addEventListener('popstate', changed);
  window.addEventListener('hashchange', changed);
}

/* ---------------- home ---------------- */

function renderHome(filter = 'all', query = '') {
  const words = query.trim().toLowerCase().split(/\s+/).filter((w) => w && !['to', 'a', 'the', 'pdf'].includes(w));
  const grid = $('homeGrid');
  grid.replaceChildren();
  const tools = TOOLS.filter((t) => (filter === 'all' || t.cat === filter)
    && words.every((w) => `${t.name} ${t.desc} ${KEYWORDS[t.id] || ''}`.toLowerCase().includes(w)));
  // Best match first: the tool's own name counts more than its description.
  if (words.length) tools.sort((a, b) => words.filter((w) => b.name.toLowerCase().includes(w)).length - words.filter((w) => a.name.toLowerCase().includes(w)).length);
  for (const t of tools) {
    const a = document.createElement('a');
    a.className = 'tool-card';
    // Links go to the tool's own page (good for search engines); the Android app has no such pages.
    a.href = !NATIVE_APP && TOOL_SLUGS[t.id] ? `${TOOL_SLUGS[t.id]}/` : `#/${t.id}`;
    a.style.setProperty('--tool', catColor(t.cat));
    a.innerHTML = `<span class="tool-icon">${iconSvg(t.icon)}</span><span class="tool-name">${escapeHtml(t.name)}</span><span class="tool-desc">${escapeHtml(t.desc)}</span>`;
    grid.appendChild(a);
  }
  $('homeEmpty').hidden = tools.length > 0;
  document.querySelectorAll('.cat-chip').forEach((c) => c.classList.toggle('active', c.dataset.cat === filter));
}

/* ---------------- tool page ---------------- */

function setStage(stage) {
  $('tvPick').hidden = stage !== 'pick';
  $('tvWork').hidden = stage !== 'work';
  $('tvDone').hidden = stage !== 'done';
}

function openTool(tool) {
  tv.tool = tool;
  tv.files = [];
  tv.sel = new Set();
  tv.batchMode = false;
  tv.crop = null;
  tv.result = null;
  // A tool's own page keeps its search-friendly title.
  document.title = document.body.dataset.defaultTool === tool.id ? startTitle : `${tool.name} — PDF Worker`;
  $('toolView').style.setProperty('--tool', catColor(tool.cat));
  $('tvIcon').innerHTML = iconSvg(tool.icon);
  $('tvName').textContent = tool.name;
  $('toolSeo').hidden = $('toolSeo').dataset.tool !== tool.id;
  $('tvDesc').textContent = tool.desc;
  const accept = ACCEPT[tool.accept];
  $('tvChoose').textContent = `Select ${accept.label} file${tool.multiple ? 's' : ''}`;
  $('tvDropHint').textContent = `or drop ${tool.multiple ? 'them' : 'it'} here`;
  $('tvInput').accept = accept.attr;
  $('tvInput').multiple = !!tool.multiple;
  setStage('pick');
  if (tv.carry) {
    const file = tv.carry;
    tv.carry = null;
    acceptFiles([file]);
  }
}

function hubDrop(files) {
  if (tv.running) return;
  if (document.body.dataset.view === 'tool' && tv.tool && !$('tvPick').hidden) acceptFiles(files);
  else if (document.body.dataset.view === 'tool' && tv.tool && (tv.tool.kind === 'files' || tv.batchMode) && tv.tool.multiple && !$('tvWork').hidden) addFileItems(files);
  else if (document.body.dataset.view === 'home') {
    // Dropping files on the home page opens them in the editor.
    openInEditor(files);
  }
}

async function acceptFiles(files) {
  const tool = tv.tool;
  const accept = ACCEPT[tool.accept];
  let valid = files.filter(accept.test);
  if (!valid.length) {
    toast(`Please choose ${accept.label} files for ${tool.name}.`);
    return;
  }
  if (!tool.multiple) valid = valid.slice(0, 1);

  if (tool.kind === 'editor') {
    useWorkspace('editor');
    const before = state.pages;
    await openFiles(valid, true);
    if (state.pages === before || !state.pages.length) return; // cancelled or failed
    goTo('edit');
    if (tool.then) setTimeout(tool.then, 50);
    return;
  }

  // Several files for a one-file tool: process each with the same options.
  if (tool.batch && valid.length > 1) {
    tv.batchMode = true;
    tv.files = [];
    await addFileItems(valid);
    renderWork();
    return;
  }
  tv.batchMode = false;

  if (tool.kind === 'files') {
    tv.files = [];
    await addFileItems(valid);
    renderWork();
    return;
  }

  // single / pages: load into the engine now so the page grid and info are real.
  tv.running = true;
  showProgress(true, 'Opening…');
  try {
    await loadQuietly(valid);
  } finally {
    tv.running = false;
    showProgress(false);
  }
  if (!state.pages.length) return;
  tv.files = valid.map((file) => ({ file }));
  renderWork();
}

async function addFileItems(files) {
  const accept = ACCEPT[tv.tool.accept];
  for (const file of files.filter(accept.test)) {
    const item = { id: uid(), file, thumb: null, info: formatBytes(file.size) };
    tv.files.push(item);
    describeFile(item).then(() => { if (!$('tvWork').hidden) renderFileList(); });
  }
  if (!$('tvWork').hidden) renderFileList();
}

// Thumbnail and page count for a file card.
async function describeFile(item) {
  const { file } = item;
  try {
    if (isImageFile(file)) {
      item.thumb = URL.createObjectURL(file);
    } else if (isPdfFile(file)) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (looksEncrypted(bytes)) { item.info = `${formatBytes(file.size)} · password protected`; item.locked = true; }
      const doc = await pdfjsLib.getDocument({ data: bytes }).promise;
      const page = await doc.getPage(1);
      const vp = page.getViewport({ scale: 1 });
      const scaled = page.getViewport({ scale: 220 / vp.width });
      const c = document.createElement('canvas');
      c.width = Math.ceil(scaled.width);
      c.height = Math.ceil(scaled.height);
      await page.render({ canvasContext: c.getContext('2d'), viewport: scaled, intent: 'print' }).promise;
      item.thumb = c.toDataURL('image/jpeg', 0.8);
      item.info = `${pages(doc.numPages)} · ${formatBytes(file.size)}`;
      doc.destroy();
    } else {
      item.docx = /\.docx$/i.test(file.name);
      item.info = `${formatBytes(file.size)} · ${item.docx ? 'Word document' : 'Spreadsheet'}`;
    }
  } catch (err) {
    if (err && err.name === 'PasswordException') item.info = `${formatBytes(file.size)} · password protected`;
    else { item.info = "This file is damaged and can't be read"; item.broken = true; }
  }
}

function renderWork() {
  const tool = tv.tool;
  setStage('work');
  $('tvOptions').innerHTML = tool.options ? tool.options() : '';
  $('tvRun').textContent = tool.cta || 'Continue';
  $('tvRun').disabled = false;
  if (tool.kind === 'files' || tv.batchMode) renderFileList();
  else if (tool.kind === 'pages') renderPageGrid();
  else if (tool.kind === 'crop') renderCrop();
  else renderSingle();
  wireOptions();
  if (tool.onOptions) tool.onOptions();
  if (tool.mounted && !tv.batchMode) tool.mounted().catch((err) => console.warn(err));
}

function wireOptions() {
  const tool = tv.tool;
  const refresh = () => tool.onOptions && tool.onOptions();
  $('tvOptions').oninput = (e) => {
    if (e.target.id === 'tvPages') {
      try {
        const indices = e.target.value.trim() ? parseRanges(e.target.value, state.pages.length).flat() : [];
        tv.sel = new Set(indices.map((i) => state.pages[i].id));
        e.target.classList.remove('invalid');
      } catch { e.target.classList.add('invalid'); }
    }
    if (e.target.id === 'tvRanges') document.querySelector('input[name=tvSplit][value=ranges]').checked = true;
    if (e.target.id === 'tvEvery') document.querySelector('input[name=tvSplit][value=every]').checked = true;
    refresh();
  };
  $('tvOptions').onchange = refresh;
  $('tvOptions').onclick = (e) => {
    const id = e.target.closest('button')?.id;
    const pick = e.target.closest('[data-pick]')?.dataset.pick;
    if (pick) {
      tv.sel = new Set(state.pages.filter((_, i) => pick === 'all' || (pick === 'odd' && i % 2 === 0) || (pick === 'even' && i % 2 === 1)).map((p) => p.id));
      refresh();
    }
    if (id === 'tvUndo') { undo(); renderPageGrid(); }
    if (id === 'tvAddMore') { $('tvInput').dataset.append = '1'; $('tvInput').click(); }
    if (id === 'tvCropAuto') autoCropBox();
    if (id === 'tvCropReset') { tv.crop.box = { l: 0, t: 0, r: 1, b: 1 }; positionCropBox(); }
    if (id === 'tvRotL' || id === 'tvRotR') {
      pushHistory();
      state.pages.forEach((p) => { p.rot = (p.rot + (id === 'tvRotR' ? 90 : 270)) % 360; });
      renderAll();
      renderPageGrid();
    }
  };
}

function renderFileList() {
  const main = $('tvMain');
  main.className = 'tv-main file-grid';
  main.replaceChildren();
  tv.files.forEach((item, i) => {
    const card = document.createElement('div');
    card.className = 'file-card';
    card.draggable = tv.files.length > 1;
    card.dataset.id = item.id;
    card.innerHTML = `
      <div class="file-thumb">${item.thumb ? `<img alt="" src="${item.thumb}">` : iconSvg(item.docx ? 'word' : /\.pdf$/i.test(item.file.name) ? 'text' : 'sheet')}</div>
      <div class="file-name" title="${escapeHtml(item.file.name)}">${escapeHtml(item.file.name)}</div>
      <div class="file-info${item.broken ? ' error-text' : ''}">${escapeHtml(item.info)}</div>
      ${tv.files.length > 1 || tv.tool.fileLabels ? `<span class="file-order">${tv.tool.fileLabels?.[i] ?? i + 1}</span>` : ''}
      <button type="button" class="file-remove" title="Remove" aria-label="Remove ${escapeHtml(item.file.name)}">&times;</button>`;
    main.appendChild(card);
  });
  if (tv.tool.multiple) {
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'file-card add-card';
    add.innerHTML = '<span class="add-plus">+</span><span>Add more files</span>';
    add.addEventListener('click', () => { $('tvInput').dataset.append = '1'; $('tvInput').click(); });
    main.appendChild(add);
  }
  if (tv.tool.maxFiles && tv.files.length > tv.tool.maxFiles) {
    toast(`${tv.tool.name} uses ${tv.tool.maxFiles} files — the extra ones were left out.`);
    tv.files = tv.files.slice(0, tv.tool.maxFiles);
    renderFileList();
    return;
  }
  if (tv.tool.maxFiles && tv.files.length >= tv.tool.maxFiles) main.querySelector('.add-card')?.remove();
  $('tvRun').disabled = !tv.files.length;
  if (tv.tool.id === 'merge') $('tvRun').textContent = tv.files.length > 1 ? `Merge ${tv.files.length} files` : 'Merge PDF';
  if (tv.batchMode) $('tvRun').textContent = `${tv.tool.cta} · ${tv.files.length} file${tv.files.length === 1 ? '' : 's'}`;
  tv.tool.onOptions?.();
  if (!tv.files.length) setStage('pick');
}

/* ---------------- crop view ---------------- */

function renderCrop() {
  const main = $('tvMain');
  main.className = 'tv-main crop-view';
  tv.crop = tv.crop || { page: 0, box: { l: 0, t: 0, r: 1, b: 1 } };
  const handles = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map((h) => `<span class="crop-h crop-${h}" data-h="${h}"></span>`).join('');
  main.innerHTML = `
    <div class="crop-nav">
      <button type="button" class="icon-btn" data-crop="prev" aria-label="Previous page">‹</button>
      <span id="cropLabel"></span>
      <button type="button" class="icon-btn" data-crop="next" aria-label="Next page">›</button>
    </div>
    <div class="crop-frame" id="cropFrame"><canvas></canvas><div class="crop-box" id="cropBox">${handles}</div></div>`;
  drawCropPage();
}

async function drawCropPage() {
  const p = state.pages[tv.crop.page];
  const frame = $('cropFrame');
  if (!p || !frame) return;
  $('cropLabel').textContent = `Page ${tv.crop.page + 1} of ${state.pages.length}`;
  const avail = Math.max(200, Math.min(560, $('tvMain').clientWidth - 40));
  const scale = Math.min(avail / p.baseW, 640 / p.baseH);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const rendered = await rasterizePage(p, scale * dpr);
  const canvas = frame.querySelector('canvas');
  canvas.width = rendered.width;
  canvas.height = rendered.height;
  canvas.getContext('2d', { willReadFrequently: true }).drawImage(rendered, 0, 0);
  canvas.style.width = `${p.baseW * scale}px`;
  canvas.style.height = `${p.baseH * scale}px`;
  positionCropBox();
}

function positionCropBox() {
  const b = tv.crop.box;
  Object.assign($('cropBox').style, { left: `${b.l * 100}%`, top: `${b.t * 100}%`, width: `${(b.r - b.l) * 100}%`, height: `${(b.b - b.t) * 100}%` });
}

function autoCropBox() {
  const found = contentBounds($('cropFrame').querySelector('canvas'));
  if (!found) { toast('This page looks blank — there is nothing to trim to.'); return; }
  tv.crop.box = found;
  positionCropBox();
}

function initCropDrag() {
  const main = $('tvMain');
  let drag = null;
  main.addEventListener('click', (e) => {
    const nav = e.target.closest('[data-crop]');
    if (!nav || !tv.crop) return;
    const n = state.pages.length;
    tv.crop.page = (tv.crop.page + (nav.dataset.crop === 'next' ? 1 : n - 1)) % n;
    drawCropPage();
  });
  main.addEventListener('pointerdown', (e) => {
    const frame = e.target.closest('#cropFrame');
    if (!frame || !tv.crop) return;
    const handle = e.target.closest('.crop-h')?.dataset.h || (e.target.closest('.crop-box') ? 'move' : null);
    if (!handle) return;
    e.preventDefault();
    frame.setPointerCapture(e.pointerId);
    const r = frame.getBoundingClientRect();
    drag = { handle, x: e.clientX, y: e.clientY, w: r.width, h: r.height, start: { ...tv.crop.box } };
  });
  main.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = (e.clientX - drag.x) / drag.w;
    const dy = (e.clientY - drag.y) / drag.h;
    const s = drag.start;
    const b = { ...s };
    const min = 0.05;
    if (drag.handle === 'move') {
      const w = s.r - s.l;
      const h = s.b - s.t;
      b.l = clamp(s.l + dx, 0, 1 - w); b.r = b.l + w;
      b.t = clamp(s.t + dy, 0, 1 - h); b.b = b.t + h;
    } else {
      if (drag.handle.includes('w')) b.l = clamp(s.l + dx, 0, s.r - min);
      if (drag.handle.includes('e')) b.r = clamp(s.r + dx, s.l + min, 1);
      if (drag.handle.includes('n')) b.t = clamp(s.t + dy, 0, s.b - min);
      if (drag.handle.includes('s')) b.b = clamp(s.b + dy, s.t + min, 1);
    }
    tv.crop.box = b;
    positionCropBox();
  });
  const end = () => { drag = null; };
  main.addEventListener('pointerup', end);
  main.addEventListener('pointercancel', end);
}


function renderSingle() {
  const main = $('tvMain');
  main.className = 'tv-main single-view';
  const p = state.pages[0];
  const src = state.sources[0];
  main.innerHTML = `
    <div class="single-card">
      <div class="single-thumb"><img alt=""></div>
      <div class="single-meta">
        <div class="file-name">${escapeHtml(tv.files.length > 1 ? `${tv.files.length} files` : tv.files[0].file.name)}</div>
        <div class="file-info">${pages(state.pages.length)}${src ? ` · ${formatBytes(src.bytes.length)}` : ''}${src && src.encrypted ? ' · was password protected' : ''}</div>
        <div class="file-info" id="tvTextInfo"></div>
      </div>
    </div>`;
  if (p) getThumb(p).then((url) => { const img = main.querySelector('img'); if (img) img.src = url; }).catch(() => {});
  if (['ocr', 'pdf-to-word', 'pdf-to-excel', 'pdf-to-text'].includes(tv.tool.id)) {
    pagesWithoutText().then((list) => {
      const el = $('tvTextInfo');
      if (el) el.textContent = list.length ? `${pages(list.length)} without text (scanned)` : 'All pages have searchable text';
    });
  }
}

function renderPageGrid() {
  if ($('tvUndo')) $('tvUndo').disabled = !undoStack.length;
  const tool = tv.tool;
  const main = $('tvMain');
  main.className = `tv-main page-grid${tool.select === 'remove' ? ' mode-remove' : ''}${tool.select === 'pick' ? ' mode-pick' : ''}${tool.reorder ? ' can-insert' : ''}`;
  main.replaceChildren();
  state.pages.forEach((p, i) => {
    const { w, h } = pageDims(p);
    const card = document.createElement('div');
    card.className = 'pg-card';
    card.dataset.id = p.id;
    card.draggable = !!tool.reorder;
    card.classList.toggle('selected', tv.sel.has(p.id));
    card.innerHTML = `
      <div class="pg-thumb" style="aspect-ratio:${w}/${h}"><img alt="Page ${i + 1}"></div>
      <div class="pg-num">${i + 1}</div>
      <div class="pg-badge"></div>
      ${tool.reorder ? `<div class="pg-actions">
        <button type="button" data-act="rotl" title="Rotate left">${iconSvg('rotate').replace('<svg', '<svg style="transform:scaleX(-1)"')}</button>
        <button type="button" data-act="rotr" title="Rotate right">${iconSvg('rotate')}</button>
        <button type="button" data-act="del" title="Delete page">&times;</button></div>` : ''}
      ${tool.select ? '<span class="pg-mark"></span>' : ''}
      ${tool.reorder ? (i ? '' : insertButton(0, ' first')) + insertButton(i + 1) : ''}`;
    lazyThumb(card.querySelector('img'), p);
    main.appendChild(card);
  });
}

// Dropping files between the Organize tool's pages: the index they'd go in at, or null.
const clearCardMarks = () => $('tvMain').querySelectorAll('.drop-before, .drop-after').forEach((c) => c.classList.remove('drop-before', 'drop-after'));
function hubDropIndex(e) {
  if (document.body.dataset.view !== 'tool' || tv.running || !tv.tool?.reorder || $('tvWork').hidden || !e.target.closest?.('#tvMain')) return null;
  const card = e.target.closest('.pg-card');
  if (!card) return state.pages.length;
  const r = card.getBoundingClientRect();
  return state.pages.findIndex((p) => p.id === card.dataset.id) + (e.clientX < r.left + r.width / 2 ? 0 : 1);
}
function markCardDrop(at) {
  const cards = $('tvMain').querySelectorAll('.pg-card');
  if (at) cards[at - 1]?.classList.add('drop-after');
  else cards[0]?.classList.add('drop-before');
}

// Reorders a file card or page card on a tool page (mouse drag-and-drop or long-press on touch).
function hubMoveItem(dragId, targetId, after) {
  if (!tv.tool || !tv.tool.reorder && tv.tool.kind !== 'files') return;
  const list = tv.tool.kind === 'files' ? tv.files : [...state.pages];
  const from = list.findIndex((x) => x.id === dragId);
  if (from < 0 || dragId === targetId) return;
  const [moved] = list.splice(from, 1);
  let to = list.findIndex((x) => x.id === targetId);
  if (to < 0) { list.splice(from, 0, moved); return; }
  if (after) to++;
  list.splice(to, 0, moved);
  if (tv.tool.kind === 'files') { renderFileList(); return; }
  pushHistory();
  state.pages = list;
  renderAll();
  renderPageGrid();
}

function initToolPage() {
  $('tvChoose').addEventListener('click', () => { delete $('tvInput').dataset.append; $('tvInput').click(); });
  $('tvInput').addEventListener('change', async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    if (!files.length) return;
    if ($('tvInput').dataset.append) {
      delete $('tvInput').dataset.append;
      if (tv.tool.kind === 'files') await addFileItems(files);
      else {
        await withQuiet(() => openFiles(files, false));
        renderPageGrid();
      }
    } else {
      acceptFiles(files);
    }
  });
  const drop = $('tvDrop');
  drop.addEventListener('click', (e) => { if (e.target === drop) $('tvChoose').click(); });

  // File cards: remove and drag to reorder.
  const main = $('tvMain');
  main.addEventListener('click', (e) => {
    const tool = tv.tool;
    if (!tool) return;
    const gap = e.target.closest('.insert-gap');
    if (gap) { openInsertMenu(gap); return; }
    const fileCard = e.target.closest('.file-card');
    if (fileCard && e.target.closest('.file-remove')) {
      tv.files = tv.files.filter((f) => f.id !== fileCard.dataset.id);
      renderFileList();
      return;
    }
    const card = e.target.closest('.pg-card');
    if (!card) return;
    const p = findPage(card.dataset.id);
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'del') {
      if (state.pages.length === 1) { toast('A PDF needs at least one page.'); return; }
      pushHistory();
      state.pages = state.pages.filter((x) => x !== p);
      renderAll();
      renderPageGrid();
    } else if (act === 'rotl' || act === 'rotr' || tool.rotateOnClick) {
      pushHistory();
      p.rot = (p.rot + (act === 'rotl' ? 270 : 90)) % 360;
      renderAll();
      renderPageGrid();
    } else if (tool.select) {
      const from = state.pages.findIndex((x) => x.id === tv.lastPicked);
      const to = state.pages.indexOf(p);
      if (e.shiftKey && from >= 0) for (let i = Math.min(from, to); i <= Math.max(from, to); i++) tv.sel.add(state.pages[i].id);
      else if (tv.sel.has(p.id)) tv.sel.delete(p.id);
      else tv.sel.add(p.id);
      tv.lastPicked = p.id;
      tool.onOptions?.();
    }
  });

  let dragId = null;
  main.addEventListener('dragstart', (e) => {
    const card = e.target.closest('.file-card, .pg-card');
    if (!card) return;
    dragId = card.dataset.id;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('application/x-pdf-worker', dragId);
    card.classList.add('dragging');
  });
  main.addEventListener('dragover', (e) => {
    if (!dragId) return;
    e.preventDefault();
    main.querySelectorAll('.drop-before, .drop-after').forEach((c) => c.classList.remove('drop-before', 'drop-after'));
    const card = e.target.closest('.file-card:not(.add-card), .pg-card');
    if (!card || card.dataset.id === dragId) return;
    const r = card.getBoundingClientRect();
    card.classList.add(e.clientX < r.left + r.width / 2 ? 'drop-before' : 'drop-after');
  });
  main.addEventListener('drop', (e) => {
    if (!dragId) return;
    e.preventDefault();
    const card = e.target.closest('.file-card:not(.add-card), .pg-card');
    main.querySelectorAll('.drop-before, .drop-after').forEach((c) => c.classList.remove('drop-before', 'drop-after'));
    if (card && card.dataset.id !== dragId) {
      const r = card.getBoundingClientRect();
      hubMoveItem(dragId, card.dataset.id, e.clientX >= r.left + r.width / 2);
    }
    dragId = null;
  });
  main.addEventListener('dragend', () => {
    dragId = null;
    main.querySelectorAll('.dragging').forEach((c) => c.classList.remove('dragging'));
  });

  $('tvReset').addEventListener('click', () => openTool(tv.tool));
  $('tvAgain').addEventListener('click', () => openTool(tv.tool));
  $('tvChange').addEventListener('click', () => { setStage('work'); tv.tool.onOptions?.(); });
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' || isTyping(e.target) || !$('tvUndo') || $('tvUndo').disabled || document.body.dataset.view !== 'tool' || $('tvWork').hidden) return;
    e.preventDefault();
    $('tvUndo').click();
  });
  $('tvRun').addEventListener('click', runTool);
  $('tvDownload').addEventListener('click', () => { if (tv.result) saveBlob(tv.result.blob, tv.result.name); });
  $('tvShare').addEventListener('click', () => { if (tv.result && window.shareBlob) window.shareBlob(tv.result.blob, tv.result.name); });
  $('tvEditResult').addEventListener('click', async () => {
    const r = tv.result;
    if (!r || !r.editable) return;
    const file = new File([r.blob], r.name, { type: 'application/pdf' });
    if (await openInEditor([file], { quiet: true }) && r.fileName) state.fileName = r.fileName;
  });
  $('tvNext').addEventListener('click', (e) => {
    const link = e.target.closest('[data-next]');
    if (!link || !tv.result) return;
    e.preventDefault();
    tv.carry = new File([tv.result.blob], tv.result.name, { type: tv.result.blob.type });
    goTo(link.dataset.next);
  });
}

// Runs a one-file tool on every file in the list.
const runBatch = (tool) => zipEach(async (item) => {
  await loadQuietly([item.file]);
  if (!state.pages.length) throw new Error("couldn't be opened");
  return tool.run();
}, tool.id);

// Calls work(item) -> { blob, name } for each chosen file and bundles the results in a ZIP.
async function zipEach(work, zipName) {
  const zip = new JSZip();
  const used = new Set();
  const failed = [];
  let done = 0;
  const count = tv.files.length;
  try {
    for (const [n, item] of tv.files.entries()) {
      job.prefix = `File ${n + 1} of ${count} · `;
      job.range = [n / count, (n + 1) / count];
      progress(item.file.name, 0);
      await checkpoint();
      try {
        const r = await work(item);
        let name = r.name;
        for (let k = 2; used.has(name.toLowerCase()); k++) name = r.name.replace(/(\.[^.]+)$/, ` (${k})$1`);
        used.add(name.toLowerCase());
        zip.file(name, r.blob);
        done++;
      } catch (err) {
        if (isCancel(err)) throw err;
        console.warn(item.file.name, err);
        failed.push(item.file.name);
      }
    }
  } finally {
    job.prefix = '';
    job.range = [0, 1];
  }
  if (!done) throw new Error('none of the files could be processed');
  const blob = await zipBlob(zip);
  const detail = `${done} file${done === 1 ? '' : 's'} in a ZIP · ${formatBytes(blob.size)}${failed.length ? ` · skipped: ${failed.join(', ')}` : ''}`;
  return { blob, name: `${zipName}-${done}-files.zip`, title: `${done} of ${count} files done`, detail };
}

async function runTool() {
  const tool = tv.tool;
  if (!tool || tv.running) return;
  tv.running = true;
  useWorkspace('tool');
  showProgress(true, 'Working…');
  try {
    const result = tv.batchMode ? await runBatch(tool) : await tool.run();
    dirty = false;
    tv.result = result;
    showResult(result);
    saveBlob(result.blob, result.name);
  } catch (err) {
    if (isCancel(err)) toast('Cancelled.');
    else {
      console.error(err);
      toast(err.friendly ? err.message : err.message ? `Something went wrong: ${err.message}` : 'Something went wrong.');
    }
  } finally {
    tv.running = false;
    showProgress(false);
    if (location.href !== routed) route(); // Back was pressed while it was running
  }
}

function showResult(result) {
  setStage('done');
  $('tvDoneTitle').textContent = result.title;
  $('tvDoneDetail').textContent = result.detail || '';
  $('tvDownload').textContent = `${NATIVE_APP ? 'Save' : 'Download'} ${result.name.split('.').pop().toUpperCase()}`;
  $('tvEditResult').hidden = !(result.editable && result.blob.type === 'application/pdf');
  const isPdf = result.blob.type === 'application/pdf';
  const next = isPdf ? (tv.tool.next || []).map((id) => TOOL_BY_ID[id]).filter((t) => t && t.accept !== 'img' && t.accept !== 'docx') : [];
  $('tvNextWrap').hidden = !next.length;
  $('tvNext').innerHTML = next.map((t) => `<a href="#/${t.id}" class="next-chip" data-next="${t.id}" style="--tool:${catColor(t.cat)}">${iconSvg(t.icon)}${escapeHtml(t.name)}</a>`).join('');
}

// Tool pages share the editor's progress card (busy/progress in app.js).
function showProgress(on, text) {
  busy(on, text);
}

function initHub() {
  // Home: categories, search, tool grid.
  $('homeCats').innerHTML = `<button class="cat-chip active" data-cat="all">All tools</button>${CATEGORIES.map((c) => `<button class="cat-chip" data-cat="${c.id}" style="--tool:${c.color}">${c.name}</button>`).join('')}`;
  let filter = 'all';
  $('homeCats').addEventListener('click', (e) => {
    const chip = e.target.closest('.cat-chip');
    if (!chip) return;
    filter = chip.dataset.cat;
    renderHome(filter, $('homeSearch').value);
  });
  $('homeSearch').addEventListener('input', () => renderHome(filter, $('homeSearch').value));
  $('homeSearch').addEventListener('keydown', (e) => { if (e.key === 'Enter' && $('homeSearch').value.trim()) $('homeGrid').querySelector('a')?.click(); });
  renderHome();
  initToolPage();
  initCropDrag();

  initNavigation();
  route();
}
