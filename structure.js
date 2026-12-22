'use strict';

// Document structure that lives outside the pages: bookmarks, links between pages, and making
// sure nothing that was removed is left behind in the saved file.

const pdfName = (n) => PDFLib.PDFName.of(n);
const asText = (o) => (o && o.decodeText ? o.decodeText() : '');

/* ---------------- saving ---------------- */

// pdf-lib writes every object it knows about, including ones nothing points to any more. Those
// leftovers can hold the text of deleted or redacted pages, so drop everything unreachable.
async function finishPdf(doc) {
  const { PDFDict, PDFArray, PDFStream, PDFRef } = PDFLib;
  await doc.flush(); // writes pending fonts and images, so they count as reachable
  const { context } = doc;
  const seen = new Set();
  const stack = Object.values(context.trailerInfo).filter(Boolean);
  while (stack.length) {
    const o = stack.pop();
    if (o instanceof PDFRef) {
      if (seen.has(o)) continue;
      seen.add(o);
      const target = context.lookup(o);
      if (target) stack.push(target);
    } else if (o instanceof PDFDict) stack.push(...o.values());
    else if (o instanceof PDFArray) stack.push(...o.asArray());
    else if (o instanceof PDFStream) stack.push(o.dict);
  }
  for (const [ref] of context.enumerateIndirectObjects()) if (!seen.has(ref)) context.delete(ref);
  return doc.save({ updateFieldAppearances: false, objectsPerTick: 200 });
}

// Points everything that referred to one object (e.g. a replaced page) at another. refs: Map old -> new.
function replaceRefs(doc, refs) {
  const { PDFDict, PDFArray, PDFStream, PDFRef } = PDFLib;
  const visit = (o) => {
    if (o instanceof PDFStream) visit(o.dict);
    else if (o instanceof PDFDict) {
      for (const [k, v] of o.entries()) {
        if (v instanceof PDFRef) { if (refs.has(v)) o.set(k, refs.get(v)); } else visit(v);
      }
    } else if (o instanceof PDFArray) {
      o.asArray().forEach((v, i) => {
        if (v instanceof PDFRef) { if (refs.has(v)) o.set(i, refs.get(v)); } else visit(v);
      });
    }
  };
  for (const [, obj] of doc.context.enumerateIndirectObjects()) visit(obj);
}

/* ---------------- destinations & links ---------------- */

// Returns a function turning any destination (array, name, or string) into its [page, …] array.
function destResolver(doc) {
  const { PDFDict, PDFArray } = PDFLib;
  let named = null;
  const load = () => {
    named = new Map();
    const old = doc.catalog.lookup(pdfName('Dests'));
    if (old instanceof PDFDict) for (const [k, v] of old.entries()) named.set(asText(k), v);
    const names = doc.catalog.lookup(pdfName('Names'));
    const walk = (node, depth) => {
      if (!(node instanceof PDFDict) || depth > 24) return;
      const list = node.lookup(pdfName('Names'));
      if (list instanceof PDFArray) for (let i = 0; i + 1 < list.size(); i += 2) named.set(asText(list.lookup(i)), list.get(i + 1));
      const kids = node.lookup(pdfName('Kids'));
      if (kids instanceof PDFArray) for (let i = 0; i < kids.size(); i++) walk(kids.lookup(i), depth + 1);
    };
    if (names instanceof PDFDict) walk(names.lookup(pdfName('Dests')), 0);
  };
  const resolve = (value, depth = 0) => {
    const d = doc.context.lookup(value);
    if (!d || depth > 4) return null;
    if (d instanceof PDFArray) return d;
    if (d instanceof PDFDict) return resolve(d.get(pdfName('D')), depth + 1);
    if (!d.decodeText) return null;
    if (!named) load();
    return named.has(asText(d)) ? resolve(named.get(asText(d)), depth + 1) : null;
  };
  return resolve;
}

// The in-document destination of a link or bookmark, if it has one.
function destValue(dict) {
  const { PDFDict } = PDFLib;
  if (dict.has(pdfName('Dest'))) return dict.get(pdfName('Dest'));
  const action = dict.lookup(pdfName('A'));
  return action instanceof PDFDict && String(action.get(pdfName('S'))) === '/GoTo' ? action.get(pdfName('D')) : null;
}

function eachLink(page, fn) {
  const annots = page.node.Annots();
  if (!annots) return;
  for (let i = annots.size() - 1; i >= 0; i--) {
    const annot = annots.lookup(i);
    if (annot instanceof PDFLib.PDFDict && String(annot.get(pdfName('Subtype'))) === '/Link') fn(annot, () => annots.remove(i));
  }
}

// Named destinations live in the document, not on its pages, so spell them out before copying pages.
function resolveNamedLinks(doc) {
  const resolve = destResolver(doc);
  for (const page of doc.getPages()) {
    eachLink(page, (annot) => {
      const value = destValue(annot);
      const dest = value && resolve(value);
      if (!dest || dest === doc.context.lookup(value)) return;
      annot.set(pdfName('Dest'), dest);
      annot.delete(pdfName('A'));
    });
  }
}

// Links whose target page isn't in the new document would do nothing: remove them.
function dropDeadLinks(page) {
  const { PDFArray, PDFNull } = PDFLib;
  eachLink(page, (annot, remove) => {
    const value = destValue(annot);
    const dest = value && page.doc.context.lookup(value);
    if (dest instanceof PDFArray && dest.get(0) === PDFNull) remove();
  });
}

/* ---------------- bookmarks ---------------- */

// Reads the bookmark tree: [{ title, dest, open, style, kids }].
function readOutline(doc) {
  const { PDFDict } = PDFLib;
  const resolve = destResolver(doc);
  const seen = new Set();
  const level = (first, depth) => {
    const items = [];
    let node = first;
    while (node instanceof PDFDict && !seen.has(node) && depth < 32) {
      seen.add(node);
      const value = destValue(node);
      const count = node.lookup(pdfName('Count'));
      items.push({
        title: asText(node.lookup(pdfName('Title'))),
        dest: (value && resolve(value)) || null,
        open: !!count && count.asNumber() > 0,
        style: ['C', 'F'].map((k) => [k, node.lookup(pdfName(k))]).filter(([, v]) => v),
        kids: level(node.lookup(pdfName('First')), depth + 1),
      });
      node = node.lookup(pdfName('Next'));
    }
    return items;
  };
  try {
    const root = doc.catalog.lookup(pdfName('Outlines'));
    return root instanceof PDFDict ? level(root.lookup(pdfName('First')), 0) : [];
  } catch (err) {
    console.warn('Bookmarks could not be read', err);
    return [];
  }
}

// Re-targets bookmarks at the new document's pages. pageFor: old page ref -> new ref, or undefined
// when that page isn't included; bookmarks that lead nowhere are dropped. false: the page has
// redactions, and the title may well repeat what was blacked out, so the bookmark goes too.
function mapOutline(items, pageFor) {
  return items.flatMap((item) => {
    const kids = mapOutline(item.kids, pageFor);
    const ref = item.dest && pageFor(item.dest.get(0));
    if (ref === false) return kids;
    if (!ref && !kids.length) return [];
    return [{ ...item, kids, dest: ref ? [ref, ...item.dest.asArray().slice(1)] : kids[0].dest }];
  });
}

function writeOutline(doc, items) {
  if (!items.length) return;
  const { PDFHexString, PDFNumber } = PDFLib;
  const { context } = doc;
  const add = (list, parentRef) => {
    const refs = list.map(() => context.nextRef());
    let shown = 0;
    list.forEach((item, i) => {
      const dict = context.obj({ Title: PDFHexString.fromText(item.title), Parent: parentRef, Dest: context.obj(item.dest) });
      if (i) dict.set(pdfName('Prev'), refs[i - 1]);
      if (i < list.length - 1) dict.set(pdfName('Next'), refs[i + 1]);
      for (const [k, v] of item.style || []) dict.set(pdfName(k), v);
      shown++;
      if (item.kids.length) {
        const inner = add(item.kids, refs[i]);
        dict.set(pdfName('First'), inner.first);
        dict.set(pdfName('Last'), inner.last);
        dict.set(pdfName('Count'), PDFNumber.of(item.open ? inner.shown : -inner.shown));
        if (item.open) shown += inner.shown;
      }
      context.assign(refs[i], dict);
    });
    return { first: refs[0], last: refs[refs.length - 1], shown };
  };
  const rootRef = context.nextRef();
  const { first, last, shown } = add(items, rootRef);
  context.assign(rootRef, context.obj({ Type: 'Outlines', First: first, Last: last, Count: shown }));
  doc.catalog.set(pdfName('Outlines'), rootRef);
}

// Title, author and so on, for documents rebuilt from another one.
function copyInfo(from, to) {
  for (const key of ['Title', 'Author', 'Subject', 'Creator']) {
    try { const v = from[`get${key}`](); if (v) to[`set${key}`](v); } catch { /* unreadable entry */ }
  }
  try {
    const keywords = from.getKeywords();
    if (keywords) to.setKeywords(keywords.split(/[,;]\s*/).filter(Boolean));
  } catch { /* unreadable entry */ }
}
