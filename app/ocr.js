'use strict';
/* OCR com Tesseract (WASM) em workers próprios + camada de texto invisível no PDF. */

function __ocrWorkerMain() {
  let TM = null, api = null, curKey = null, cur = null;
  const b64 = s => { const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; };
  async function gunzip(u8) {
    const st = new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(st).arrayBuffer());
  }
  self.onmessage = async ({ data }) => {
    if (data.type === 'init') {
      try {
        TM = await TesseractCore({ TesseractProgress: p => cur != null && postMessage({ type: 'progress', id: cur, p }) });
        for (const [lang, b] of Object.entries(data.langs)) TM.FS.writeFile(lang + '.traineddata', await gunzip(b64(b)));
        postMessage({ type: 'ready' });
      } catch (e) { postMessage({ type: 'ready', error: String(e && e.message || e) }); }
      return;
    }
    const { id } = data;
    cur = id;
    try {
      const key = data.lang + '|' + data.psm;
      if (curKey !== key) {
        if (api) { api.End(); api.delete && api.delete(); }
        api = new TM.TessBaseAPI();
        if (api.Init(null, data.lang, 1) !== 0) throw new Error('Não foi possível iniciar o OCR para ' + data.lang);
        api.SetPageSegMode(data.psm);
        curKey = key;
      }
      api.SetVariable('user_defined_dpi', String(data.dpi || 300));
      TM.FS.writeFile('/input', data.img);
      if (api.SetImageFile(1, 0) === 1) throw new Error('Falha ao ler a imagem da página.');
      api.Recognize(null);
      const tsv = api.GetTSVText(0), text = api.GetUTF8Text();
      api.Clear();
      postMessage({ type: 'done', id, tsv, text });
    } catch (e) { postMessage({ type: 'done', id, error: String(e && e.message || e) }); }
    cur = null;
  };
}

const Ocr = {
  pool: null, seq: 0,
  size() { return Math.max(1, Math.min(3, Math.floor((navigator.hardwareConcurrency || 2) / 2))); },
  async ensure() {
    if (this.pool) return this.pool;
    this._p ||= (async () => {
      await Libs.script('libs/ocr.embed.js');
      const pack = window.__WASM_OCR;
      const url = URL.createObjectURL(new Blob([pack.glue + '\n;(' + __ocrWorkerMain.toString() + ')();'], { type: 'text/javascript' }));
      const make = () => new Promise((res, rej) => {
        const w = new Worker(url);
        const jobs = new Map();
        w.onmessage = ({ data }) => {
          if (data.type === 'ready') return data.error ? rej(new Error(data.error)) : res(slot);
          const j = jobs.get(data.id); if (!j) return;
          if (data.type === 'progress') { j.onP && j.onP(data.p); return; }
          jobs.delete(data.id); slot.busy = false; Ocr._next();
          data.error ? j.reject(new Error(data.error)) : j.resolve(data);
        };
        w.onerror = ev => { const e = new Error('OCR falhou: ' + (ev.message || 'erro')); for (const j of jobs.values()) j.reject(e); rej(e); };
        const slot = { w, jobs, busy: false };
        w.postMessage({ type: 'init', langs: pack.langs });
      });
      const n = this.size();
      this.pool = await Promise.all(Array.from({ length: n }, make));
      this.queue = [];
      return this.pool;
    })().catch(e => { this._p = null; throw e; });
    return this._p;
  },
  _next() {
    while (this.queue.length) {
      const slot = this.pool.find(s => !s.busy); if (!slot) return;
      const job = this.queue.shift();
      slot.busy = true; slot.jobs.set(job.id, job);
      slot.w.postMessage(job.msg, [job.msg.img.buffer]);
    }
  },
  /** Reconhece uma imagem (PNG). Retorna {words:[{x,y,w,h,text}], text}. */
  async recognize(png, { lang = 'por', psm = 3, dpi = 300, onProgress } = {}) {
    await this.ensure();
    const id = ++this.seq;
    const res = await new Promise((resolve, reject) => {
      this.queue.push({ id, resolve, reject, onP: onProgress, msg: { type: 'ocr', id, img: png, lang, psm, dpi } });
      this._next();
    });
    const words = [];
    for (const line of res.tsv.split('\n')) {
      const c = line.split('\t');
      if (c[0] !== '5' || c.length < 12) continue;
      const text = c.slice(11).join('\t').trim();
      if (!text || +c[10] < 0) continue;
      words.push({ x: +c[6], y: +c[7], w: +c[8], h: +c[9], conf: +c[10], text, line: c[2] + '.' + c[3] + '.' + c[4] });
    }
    return { words, text: res.text };
  },
  /** Renderiza a página do pdf.js e faz OCR. */
  async page(pjsPage, { dpi = 300, lang, psm, onProgress } = {}) {
    let cv = await Pdf.render(pjsPage, dpi / 72);
    // limite de segurança para páginas gigantes
    if (cv.width * cv.height > 40e6) { cv.width = 0; cv = await Pdf.render(pjsPage, dpi / 72 * Math.sqrt(40e6 / (cv.width * cv.height || 1))); }
    const W = cv.width, H = cv.height;
    const png = new Uint8Array(await (await Util.canvasToBlob(cv, 'image/png')).arrayBuffer());
    cv.width = cv.height = 0;
    const r = await this.recognize(png, { lang, psm, dpi, onProgress });
    return { ...r, W, H };
  },
  /** Escreve as palavras como texto invisível (selecionável/pesquisável) sobre a página. */
  async addTextLayer(doc, pageIndex, words, W, H) {
    if (!words.length) return;
    const L = await Libs.pdflib();
    const page = doc.getPage(pageIndex), fr = Draw.frame(page);
    const font = await Draw.font(doc, 'helvetica', false);
    const key = page.node.newFontDictionary(font.name, font.ref);
    const sx = fr.vw / W, sy = fr.vh / H;
    const t = fr.r * Math.PI / 180, c = Math.cos(t), s = Math.sin(t);
    const ops = [L.pushGraphicsState(), L.beginText(), L.setTextRenderingMode(L.TextRenderingMode.Invisible)];
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      const next = words[i + 1];
      let text = Draw.safeText(font, w.text);
      if (!text.trim()) continue;
      const size = Math.max(1, w.h * sy);
      const natural = font.widthOfTextAtSize(text, size);
      const hs = natural > 0 ? (w.w * sx) / natural : 1;
      if (next && next.line === w.line) text += ' ';
      const p = fr.map(w.x * sx, fr.vh - (w.y + w.h) * sy + size * 0.18);
      ops.push(L.setFontAndSize(key, size), L.setTextMatrix(hs * c, hs * s, -s, c, p.x, p.y), L.showText(font.encodeText(text)));
    }
    ops.push(L.endText(), L.popGraphicsState());
    page.pushOperators(...ops);
  },
};

/** Texto de uma página do pdf.js, com quebras de linha. */
async function pageText(pjsPage) {
  const tc = await pjsPage.getTextContent();
  let out = '', lastY = null, lastEnd = null;
  for (const it of tc.items) {
    if (!('str' in it)) continue;
    const y = it.transform[5], x = it.transform[4];
    if (lastY !== null && Math.abs(y - lastY) > Math.max(2, (it.height || 8) * 0.5) && !out.endsWith('\n')) out += '\n';
    else if (lastEnd !== null && x - lastEnd > (it.height || 8) * 0.25 && !/\s$/.test(out) && it.str && !/^\s/.test(it.str)) out += ' ';
    out += it.str;
    if (it.hasEOL) out += '\n';
    lastY = y; lastEnd = x + (it.width || 0);
  }
  return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
