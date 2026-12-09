'use strict';
/* OCR, PDF para texto, extrair imagens. */

const LANG_CHOICES = [['por', 'Português'], ['eng', 'Inglês'], ['por+eng', 'Português + Inglês']];
const UTF8_BOM = '﻿';

async function hasText(pjsPage) {
  const tc = await pjsPage.getTextContent();
  return tc.items.reduce((n, it) => n + (it.str ? it.str.trim().length : 0), 0) > 15;
}

/* ---------- OCR ---------- */
App.register({
  id: 'ocr', cat: 'OCR', icon: 'A', name: 'OCR',
  desc: 'Reconheça o texto de PDFs escaneados: vira PDF pesquisável (dá para buscar e copiar) e/ou .txt.',
  accept: 'pdf', workspace: 'files', action: 'Fazer OCR',
  options: [
    { id: 'idioma', label: 'Idioma do documento', type: 'seg', default: 'por', choices: LANG_CHOICES },
    { id: 'saida', label: 'Resultado', type: 'select', default: 'pdf', choices: [['pdf', 'PDF pesquisável'], ['txt', 'Texto (.txt)'], ['ambos', 'PDF pesquisável + texto']] },
    { id: 'pular', label: 'Pular páginas que já têm texto', type: 'checkbox', default: true, hint: 'Mais rápido; o OCR só roda nas páginas escaneadas.' },
    { id: 'dpi', label: 'Resolução para o reconhecimento', type: 'select', default: '300', advanced: true, choices: [['200', '200 DPI (mais rápido)'], ['300', '300 DPI (recomendado)'], ['400', '400 DPI (letras muito pequenas)']] },
    { id: 'psm', label: 'Layout da página', type: 'select', default: '3', advanced: true, choices: [['3', 'Automático'], ['4', 'Uma coluna de texto'], ['6', 'Um bloco único de texto'], ['11', 'Texto espalhado (formulários, tabelas)']] },
    { id: 'paginas', label: 'Páginas', type: 'text', default: '', placeholder: 'Todas (ou ex: 1-5)', advanced: true },
  ],
  async run({ entries, vals: v, progress }) {
    const files = [];
    const plan = [];
    for (const e of entries) { const d = await e.js(); plan.push({ e, d, pages: Util.parsePages(v.paginas, d.numPages) }); }
    const total = plan.reduce((s, p) => s + p.pages.length, 0);
    let done = 0, ocrCount = 0, skipped = 0;
    progress(0, total, 'Carregando o OCR (a primeira vez leva alguns segundos)…');
    await Ocr.ensure();
    for (const { e, d, pages } of plan) {
      const base = Util.sanitize(Util.baseName(e.name));
      const doc = v.saida !== 'txt' ? await Pdf.openLib(await e.bytes(), e.name) : null;
      const texts = new Map();
      // dispara as páginas em paralelo (o pool limita quantas rodam ao mesmo tempo)
      const tasks = pages.map(async n => {
        const pg = await d.getPage(n);
        if (v.pular && await hasText(pg)) {
          skipped++; texts.set(n, await pageText(pg));
        } else {
          const r = await Ocr.page(pg, { dpi: +v.dpi, lang: v.idioma, psm: +v.psm });
          if (doc) await Ocr.addTextLayer(doc, n - 1, r.words, r.W, r.H);
          texts.set(n, r.text.trim()); ocrCount++;
        }
        pg.cleanup();
        done++; progress(done, total, `${e.name}: ${done} de ${total} página(s) reconhecida(s)…`);
      });
      await Promise.all(tasks);
      if (doc) files.push({ name: base + '_ocr.pdf', blob: await Pdf.save(doc) });
      if (v.saida !== 'pdf') {
        const txt = pages.map(n => (pages.length > 1 ? `--- Página ${n} ---\n` : '') + (texts.get(n) || '')).join('\n\n');
        files.push({ name: base + '.txt', blob: new Blob([UTF8_BOM + txt.replace(/\n/g, '\r\n')], { type: 'text/plain;charset=utf-8' }) });
      }
    }
    const note = `${ocrCount} página(s) reconhecida(s)` + (skipped ? `, ${skipped} já tinham texto e foram mantidas.` : '.');
    return { files, zipName: entries.length === 1 ? Util.baseName(entries[0].name) + '_ocr' : 'pdfs_ocr', note };
  },
});

/* ---------- PDF para texto ---------- */
App.register({
  id: 'pdf-texto', cat: 'Converter', icon: 'T', name: 'PDF para texto',
  desc: 'Extraia todo o texto do PDF para um arquivo .txt.',
  accept: 'pdf', workspace: 'files', action: 'Extrair texto',
  options: [
    { id: 'marcar', label: 'Marcar o início de cada página', type: 'checkbox', default: true },
    { id: 'ocr', label: 'Usar OCR nas páginas escaneadas (sem texto)', type: 'checkbox', default: true },
    { id: 'idioma', label: 'Idioma para o OCR', type: 'seg', default: 'por', choices: LANG_CHOICES, showIf: v => v.ocr },
    { id: 'paginas', label: 'Páginas', type: 'text', default: '', placeholder: 'Todas (ou ex: 1-5)', advanced: true },
    { id: 'juntar', label: 'Vários PDFs: um único .txt', type: 'checkbox', default: false, advanced: true },
  ],
  async run({ entries, vals: v, progress }) {
    const plan = [];
    for (const e of entries) { const d = await e.js(); plan.push({ e, d, pages: Util.parsePages(v.paginas, d.numPages) }); }
    const total = plan.reduce((s, p) => s + p.pages.length, 0);
    let done = 0, ocrCount = 0;
    const outs = [];
    for (const { e, d, pages } of plan) {
      const parts = await Promise.all(pages.map(async n => {
        const pg = await d.getPage(n);
        let t = await pageText(pg);
        if (v.ocr && t.replace(/\s/g, '').length < 15) {
          progress(done, total, `${e.name}: OCR na página ${n}…`);
          t = (await Ocr.page(pg, { dpi: 300, lang: v.idioma, psm: 3 })).text.trim(); ocrCount++;
        }
        pg.cleanup();
        done++; progress(done, total, `${e.name}: página ${n}…`);
        return (v.marcar && pages.length > 1 ? `--- Página ${n} ---\n` : '') + t;
      }));
      outs.push({ e, text: parts.join('\n\n') });
    }
    const blob = s => new Blob([UTF8_BOM + s.replace(/\r?\n/g, '\r\n')], { type: 'text/plain;charset=utf-8' });
    let files;
    if (v.juntar && outs.length > 1) files = [{ name: 'textos.txt', blob: blob(outs.map(o => `===== ${o.e.name} =====\n\n${o.text}`).join('\n\n\n')) }];
    else files = outs.map(o => ({ name: Util.sanitize(Util.baseName(o.e.name)) + '.txt', blob: blob(o.text) }));
    const vazio = outs.every(o => !o.text.replace(/---.*---/g, '').trim());
    return { files, zipName: 'textos', note: (ocrCount ? `OCR usado em ${ocrCount} página(s).` : '') + (vazio ? ' Nenhum texto encontrado: se o PDF é escaneado, ative o OCR.' : '') };
  },
});

/* ---------- Extrair imagens ---------- */
async function pageImages(pg) {
  const OPS = pdfjsLib.OPS;
  const ops = await pg.getOperatorList();
  const getObj = id => new Promise(res => (id.startsWith('g_') ? pg.commonObjs : pg.objs).get(id, res));
  const found = [];
  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i], args = ops.argsArray[i];
    if (fn === OPS.paintImageXObject || fn === OPS.paintImageXObjectRepeat) found.push({ id: args[0], obj: null });
    else if (fn === OPS.paintInlineImageXObject) found.push({ id: 'inline' + i, obj: args[0] });
  }
  const seen = new Set(), out = [];
  for (const f of found) {
    if (seen.has(f.id)) continue; seen.add(f.id);
    const img = f.obj || await getObj(f.id);
    if (img && img.width && img.height) out.push(img);
  }
  return out;
}
function imageToCanvas(img) {
  const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height;
  const cx = cv.getContext('2d');
  if (img.bitmap) { cx.drawImage(img.bitmap, 0, 0); return cv; }
  const id = cx.createImageData(img.width, img.height), dst = id.data, src = img.data, n = img.width * img.height;
  if (img.kind === 3) dst.set(src.subarray(0, n * 4));
  else if (img.kind === 2) { for (let i = 0, j = 0; i < n; i++, j += 3) { dst[i * 4] = src[j]; dst[i * 4 + 1] = src[j + 1]; dst[i * 4 + 2] = src[j + 2]; dst[i * 4 + 3] = 255; } }
  else { // 1 bit por pixel, linhas alinhadas em byte
    const rowBytes = (img.width + 7) >> 3;
    for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
      const bit = (src[y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1, k = (y * img.width + x) * 4, c = bit ? 255 : 0;
      dst[k] = dst[k + 1] = dst[k + 2] = c; dst[k + 3] = 255;
    }
  }
  cx.putImageData(id, 0, 0);
  return cv;
}

App.register({
  id: 'extrair-imagens', cat: 'Converter', icon: '⧈', name: 'Extrair imagens',
  desc: 'Salve as imagens que estão dentro do PDF (fotos, logos, figuras) na resolução original.',
  accept: 'pdf', workspace: 'files', action: 'Extrair imagens',
  options: [
    { id: 'formato', label: 'Formato', type: 'seg', default: 'png', choices: [['png', 'PNG (sem perda)'], ['jpg', 'JPG (menor)']] },
    { id: 'minimo', label: 'Ignorar imagens menores que (px)', type: 'number', default: 50, min: 1, max: 5000, hint: 'Evita ícones e enfeites pequenos.' },
    { id: 'qualidade', label: 'Qualidade JPG (1–100)', type: 'number', default: 92, min: 1, max: 100, advanced: true, showIf: v => v.formato === 'jpg' },
    { id: 'duplicadas', label: 'Ignorar imagens repetidas', type: 'checkbox', default: true, advanced: true, hint: 'Ex: logo que aparece em todas as páginas.' },
    { id: 'paginas', label: 'Páginas', type: 'text', default: '', placeholder: 'Todas (ou ex: 1-5)', advanced: true },
  ],
  async run({ entries, vals: v, progress }) {
    await Libs.pdfjs();
    const files = [], hashes = new Set();
    const ext = v.formato === 'jpg' ? 'jpg' : 'png', mime = v.formato === 'jpg' ? 'image/jpeg' : 'image/png';
    let pequenas = 0;
    for (let fi = 0; fi < entries.length; fi++) {
      const e = entries[fi], d = await e.js();
      const base = Util.sanitize(Util.baseName(e.name)), folder = entries.length > 1 ? base + '/' : '';
      const pages = Util.parsePages(v.paginas, d.numPages), dig = String(d.numPages).length;
      for (let pi = 0; pi < pages.length; pi++) {
        const n = pages[pi];
        progress(fi + pi / pages.length, entries.length, `${e.name}: página ${n}…`);
        const pg = await d.getPage(n);
        let k = 0;
        for (const img of await pageImages(pg)) {
          if (img.width < v.minimo && img.height < v.minimo) { pequenas++; continue; }
          const cv = imageToCanvas(img);
          let out = cv;
          if (ext === 'jpg') { // JPG não tem transparência: fundo branco
            out = document.createElement('canvas'); out.width = cv.width; out.height = cv.height;
            const x = out.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, cv.width, cv.height); x.drawImage(cv, 0, 0); cv.width = 0;
          }
          const blob = await Util.canvasToBlob(out, mime, (+v.qualidade || 92) / 100);
          out.width = out.height = 0;
          if (v.duplicadas) {
            const h = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-1', await blob.arrayBuffer()))).join(',');
            if (hashes.has(h)) continue; hashes.add(h);
          }
          files.push({ name: `${folder}${base}_p${Util.pad(n, dig)}_${++k}.${ext}`, blob });
        }
        pg.cleanup();
      }
    }
    if (!files.length) throw new Error('Nenhuma imagem encontrada' + (pequenas ? ` (${pequenas} pequena(s) ignorada(s); diminua o tamanho mínimo).` : '.'));
    return { files, zipName: entries.length === 1 ? Util.baseName(entries[0].name) + '_imagens' : 'imagens_extraidas' };
  },
});
