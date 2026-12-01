#!/usr/bin/env node
/**
 * Generates the fictional demo documents in public/demo-docs/ (inbox/ and samples/) and copies
 * the pdf.js worker to public/pdf.worker.min.mjs.
 *
 *   npm run demo-docs            (= node scripts/generate-demo-documents.mjs)
 *
 * The content lives in tests/fixtures/demo-documents.ts so the unit tests read exactly the same
 * text. Seed-dependent values (container and seal numbers) come from buildDemoDb() in
 * src/lib/demo/seed.ts, loaded here through a tiny TypeScript loader (TypeScript's own
 * transpiler, already a dev dependency). Output bytes are deterministic: fixed PDF dates and ids.
 * After writing, every PDF is read back with pdf.js and its text compared with the fixture.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire, registerHooks } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(ROOT, 'package.json'));
const ts = require('typescript');

// ---------------------------------------------------------------- load .ts sources
registerHooks({
  resolve(specifier, context, next) {
    if ((specifier.startsWith('./') || specifier.startsWith('../')) && context.parentURL?.endsWith('.ts') && !/\.[cm]?[jt]sx?$/.test(specifier)) {
      const url = new URL(`${specifier}.ts`, context.parentURL);
      if (existsSync(fileURLToPath(url))) return { url: url.href, format: 'module', shortCircuit: true };
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.startsWith('file:') && url.endsWith('.ts')) {
      const file = fileURLToPath(url);
      const out = ts.transpileModule(readFileSync(file, 'utf8'), { fileName: file, compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
      return { format: 'module', source: out.outputText, shortCircuit: true };
    }
    return next(url, context);
  },
});

const { buildDemoDb } = await import(pathToFileURL(join(ROOT, 'src/lib/demo/seed.ts')).href);
const fixtures = await import(pathToFileURL(join(ROOT, 'tests/fixtures/demo-documents.ts')).href);
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');

// ---------------------------------------------------------------- seed values
const db = buildDemoDb(fixtures.REF_TODAY);
const containersOf = (ref) => {
  const deal = db.deals.find((d) => d.deal_reference === ref);
  const shipment = db.shipments.find((s) => s.deal_id === deal.deal_id);
  return db.containers
    .filter((c) => c.shipment_id === shipment.shipment_id)
    .map((c) => ({ number: c.container_number, seal: c.seal_number, packages: c.packages, netKg: c.net_weight_kg, grossKg: c.gross_weight_kg }));
};
const seed = { c43: containersOf('DEMO-2026-0043')[0], c38: containersOf('DEMO-2026-0038') };
const samples = fixtures.sampleDocuments(seed);

// ---------------------------------------------------------------- PDF writer
const FIXED_DATE = new Date('2026-12-01T08:00:00Z');
const A4 = [595.28, 841.89];
const MARGIN = 56;

async function makePdf(sample) {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  pdf.setTitle(`${sample.title} (fictional demo document)`);
  pdf.setAuthor('TradeDesk demo generator');
  pdf.setSubject('Fictional demonstration document - not a real transaction');
  pdf.setCreator('TradeDesk');
  pdf.setProducer('TradeDesk demo generator (pdf-lib)');
  pdf.setCreationDate(FIXED_DATE);
  pdf.setModificationDate(FIXED_DATE);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let page = pdf.addPage(A4);

  if (sample.scanOnly) {
    // A "scanned" page: shapes only, no text layer at all.
    page.drawRectangle({ x: 0, y: 0, width: A4[0], height: A4[1], color: rgb(0.96, 0.95, 0.92) });
    page.drawRectangle({ x: MARGIN, y: A4[1] - 110, width: 220, height: 34, color: rgb(0.25, 0.25, 0.25), opacity: 0.85 });
    for (let i = 0; i < 26; i++) {
      const w = 180 + ((i * 97) % 300);
      page.drawRectangle({ x: MARGIN, y: A4[1] - 160 - i * 22, width: w, height: 7, color: rgb(0.35, 0.35, 0.35), opacity: 0.55 });
    }
    page.drawEllipse({ x: A4[0] - 140, y: 150, xScale: 60, yScale: 40, borderColor: rgb(0.2, 0.3, 0.6), borderWidth: 3, opacity: 0.4 });
    page.drawLine({ start: { x: MARGIN, y: 120 }, end: { x: 260, y: 140 }, thickness: 2, color: rgb(0.1, 0.1, 0.3) });
    return pdf.save({ useObjectStreams: false });
  }

  const width = A4[0] - 2 * MARGIN;
  let y = A4[1] - MARGIN;
  for (const raw of sample.lines) {
    const line = typeof raw === 'string' ? { text: raw } : raw;
    if (!line.text) {
      y -= line.gap ?? 8;
      continue;
    }
    const font = line.bold ? bold : regular;
    let size = line.size ?? 10;
    // Keep every line on one line (the pipeline reads "Label: value" lines): shrink instead of wrapping.
    while (font.widthOfTextAtSize(line.text, size) > width && size > 6) size -= 0.25;
    if (y - size < MARGIN) {
      page = pdf.addPage(A4);
      y = A4[1] - MARGIN;
    }
    y -= size * 1.45;
    page.drawText(line.text, { x: MARGIN, y, size, font, color: rgb(0.08, 0.1, 0.09) });
  }
  // Footer on every page.
  for (const p of pdf.getPages()) {
    p.drawLine({ start: { x: MARGIN, y: 40 }, end: { x: A4[0] - MARGIN, y: 40 }, thickness: 0.5, color: rgb(0.7, 0.7, 0.7) });
  }
  return pdf.save({ useObjectStreams: false });
}

// ---------------------------------------------------------------- write files
const OUT = join(ROOT, 'public', 'demo-docs');
const written = [];
for (const s of samples) {
  const file = join(OUT, s.path);
  mkdirSync(dirname(file), { recursive: true });
  const bytes = s.kind === 'pdf' ? await makePdf(s) : Buffer.from(s.eml, 'utf8');
  writeFileSync(file, bytes);
  written.push({ s, file, bytes });
}

const worker = join(ROOT, 'node_modules', 'pdfjs-dist', 'build', 'pdf.worker.min.mjs');
copyFileSync(worker, join(ROOT, 'public', 'pdf.worker.min.mjs'));

// ---------------------------------------------------------------- read back with pdf.js
const pdfjs = await import(pathToFileURL(join(ROOT, 'node_modules/pdfjs-dist/legacy/build/pdf.mjs')).href);
pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(join(ROOT, 'node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs')).href;
const { itemsToLines } = await import(pathToFileURL(join(ROOT, 'src/lib/pipeline/pdfText.ts')).href);

let mismatches = 0;
for (const { s, bytes } of written) {
  if (s.kind !== 'pdf') continue;
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, useSystemFonts: false, verbosity: 0 });
  const doc = await task.promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const content = await (await doc.getPage(i)).getTextContent();
    pages.push(itemsToLines(content.items.filter((it) => 'str' in it)));
  }
  await task.destroy();
  const got = pages.join('\n').trim();
  const want = fixtures.pdfText(s).trim();
  if (got !== want) {
    mismatches++;
    console.error(`✗ ${s.path}: extracted text differs from the fixture`);
    const g = got.split('\n');
    const w = want.split('\n');
    for (let i = 0; i < Math.max(g.length, w.length); i++) if (g[i] !== w[i]) console.error(`   line ${i + 1}: got ${JSON.stringify(g[i])} / expected ${JSON.stringify(w[i])}`);
  }
}

for (const { s, bytes } of written) {
  console.log(`${createHash('sha256').update(bytes).digest('hex').slice(0, 12)}  ${String(bytes.length).padStart(6)} B  public/demo-docs/${s.path}`);
}
console.log(`pdf.js worker copied to public/pdf.worker.min.mjs`);
if (mismatches) {
  console.error(`${mismatches} PDF(s) do not read back as expected.`);
  process.exit(1);
}
console.log('All PDFs read back with pdf.js exactly as the fixture text.');
