'use strict';
/* Núcleo: utilidades, carregamento de bibliotecas, PDF, ZIP, armazenamento. */

const App = { tools: [], register(t) { this.tools.push(t); } };

const CATS = {
  'Organizar': { color: 'var(--c-org)' },
  'Converter': { color: 'var(--c-conv)' },
  'Editar':    { color: 'var(--c-edit)' },
  'Segurança': { color: 'var(--c-seg)' },
  'Otimizar':  { color: 'var(--c-otim)' },
  'OCR':       { color: 'var(--c-ocr)' },
  'Diário Oficial': { color: 'var(--c-doe)' },
};

/* ---------- DOM ---------- */
const PROPS = new Set(['value', 'checked', 'disabled', 'selected', 'draggable', 'multiple', 'accept', 'type', 'min', 'max', 'step', 'placeholder', 'href', 'download', 'title', 'src', 'id', 'open']);
function el(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (k === 'html') e.innerHTML = v;
    else if (PROPS.has(k)) e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) e.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return e;
}

/* ---------- Utilidades ---------- */
const Util = {
  fmtSize(b) {
    if (b < 1024) return b + ' B';
    if (b < 1048576) return (b / 1024).toFixed(0) + ' KB';
    return (b / 1048576).toFixed(b < 10485760 ? 1 : 0) + ' MB';
  },
  baseName(n) { return n.replace(/\.[^./\\]+$/, ''); },
  // remove só caracteres proibidos no Windows; mantém acentos, espaços e o resto
  sanitize(n) { return String(n || '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/[. ]+$/, '').trim(); },
  pad(n, w) { return String(n).padStart(w, '0'); },
  isPdf(f) { return /\.pdf$/i.test(f.name) || f.type === 'application/pdf'; },
  isImage(f) { return /^image\//.test(f.type) || /\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(f.name); },

  /** "1-3,7,10-" -> [1,2,3,7,10..total] (1-based, ordenado, sem repetição). Vazio = todas. */
  parsePages(spec, total) {
    if (!String(spec || '').trim()) return Array.from({ length: total }, (_, i) => i + 1);
    const s = new Set();
    for (const [a, b] of Util.parseRanges(spec, total)) for (let i = a; i <= b; i++) s.add(i);
    return [...s].sort((x, y) => x - y);
  },
  /** "1-3, 4-6, 9-" -> [[1,3],[4,6],[9,total]] na ordem digitada. Aceita "fim" / "última". */
  parseRanges(spec, total) {
    const out = [];
    const num = (t, def) => {
      t = t.trim().toLowerCase();
      if (!t) return def;
      if (t === 'fim' || t === 'ultima' || t === 'última' || t === 'z') return total;
      const n = parseInt(t, 10);
      return Number.isFinite(n) ? n : NaN;
    };
    for (let part of String(spec || '').split(/[,;]/)) {
      part = part.trim(); if (!part) continue;
      let a, b;
      if (part.includes('-')) { const [x, y] = part.split('-'); a = num(x, 1); b = num(y, total); }
      else { a = b = num(part, NaN); }
      if (!Number.isFinite(a) || !Number.isFinite(b)) throw new Error(`Intervalo inválido: "${part}"`);
      if (a > b) [a, b] = [b, a];
      a = Math.max(1, a); b = Math.min(total, b);
      if (a <= b) out.push([a, b]);
    }
    return out;
  },
  rangeLabel(a, b) { return a === b ? `p${a}` : `p${a}-${b}`; },
  /** Substitui {chave} no padrão de nome. */
  fillName(pattern, vars) {
    return Util.sanitize(String(pattern || '').replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m))) || 'arquivo';
  },
  download(blob, name) {
    const a = el('a', { href: URL.createObjectURL(blob), download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  },
  sleep(ms) { return new Promise(r => setTimeout(r, ms)); },
  dataUrlToBytes(url) {
    const b64 = url.slice(url.indexOf(',') + 1), bin = atob(b64), u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  },
  /** Lê uma imagem escolhida pelo usuário. PNG fica PNG (mantém transparência); o resto vira JPEG já com a orientação EXIF aplicada. */
  async loadImageFile(file) {
    const isPng = /png$/i.test(file.type) || /\.png$/i.test(file.name);
    let bmp;
    try { bmp = await createImageBitmap(file); } catch { throw new Error(`Não foi possível ler a imagem "${file.name}".`); }
    const cv = document.createElement('canvas'); cv.width = bmp.width; cv.height = bmp.height;
    const cx = cv.getContext('2d');
    if (!isPng) { cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height); }
    cx.drawImage(bmp, 0, 0);
    const dataUrl = cv.toDataURL(isPng ? 'image/png' : 'image/jpeg', 0.92);
    const r = { name: file.name, dataUrl, w: bmp.width, h: bmp.height };
    cv.width = cv.height = 0; bmp.close && bmp.close();
    return r;
  },
  today() { const d = new Date(); return `${Util.pad(d.getDate(), 2)}/${Util.pad(d.getMonth() + 1, 2)}/${d.getFullYear()}`; },
  hexToRgb(hex) {
    const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex || '#000000') || [0, '00', '00', '00'];
    return [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255];
  },
  canvasToBlob(cv, mime, q) { return new Promise((res, rej) => cv.toBlob(b => b ? res(b) : rej(new Error('Falha ao gerar imagem (tamanho grande demais?)')), mime, q)); },
};

/* ---------- Configurações salvas ---------- */
const Store = {
  get(key, def) {
    try { const v = localStorage.getItem('pdftools:' + key); return v ? { ...def, ...JSON.parse(v) } : { ...def }; }
    catch { return { ...def }; }
  },
  set(key, val) { try { localStorage.setItem('pdftools:' + key, JSON.stringify(val)); } catch { /* sem armazenamento: ignora */ } },
};

/* ---------- Bibliotecas (carregadas sob demanda) ---------- */
const Libs = {
  _p: {},
  script(src) {
    return this._p[src] ||= new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = src; s.onload = res;
      s.onerror = () => { delete this._p[src]; rej(new Error('Não foi possível carregar ' + src + '. Verifique se a pasta "libs" está junto do index.html.')); };
      document.head.append(s);
    });
  },
  async pdfjs() {
    await this.script('libs/pdf.min.js');
    if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
      await this.script('libs/pdf.worker.embed.js');
      pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([window.__PDFJS_WORKER_SRC], { type: 'text/javascript' }));
    }
    return window.pdfjsLib;
  },
  async pdflib() { await this.script('libs/pdf-lib.min.js'); return window.PDFLib; },
};

/* ---------- Programas em WebAssembly (qpdf, Ghostscript) rodando num Worker ---------- */
function __wasmWorkerMain() {
  let compiled = null, bytes = null, blobUrl = null;
  self.onmessage = async ({ data }) => {
    if (data.type === 'init') {
      try {
        const bin = atob(data.wasm); bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        compiled = await WebAssembly.compile(bytes);
        blobUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/wasm' }));
        postMessage({ type: 'ready' });
      } catch (e) { postMessage({ type: 'ready', error: String(e && e.message || e) }); }
      return;
    }
    const { id } = data, log = [];
    const say = s => { log.push(s); postMessage({ type: 'log', id, line: s }); };
    try {
      const mod = await Module({
        noInitialRun: true, print: say, printErr: say, wasmBinary: bytes,
        locateFile: p => (/\.wasm$/.test(p) ? blobUrl : p),
        instantiateWasm(imports, ok) { WebAssembly.instantiate(compiled, imports).then(inst => ok(inst, compiled)); return {}; },
      });
      for (const [n, b] of Object.entries(data.files)) mod.FS.writeFile(n, b);
      let code = 0;
      try { code = mod.callMain(data.args); }
      catch (e) { if (e && typeof e.status === 'number') code = e.status; else throw e; }
      const out = {};
      for (const n of data.outputs) { try { out[n] = mod.FS.readFile(n); } catch { /* não gerado */ } }
      postMessage({ type: 'done', id, code, log, files: out }, Object.values(out).map(u => u.buffer));
    } catch (e) { postMessage({ type: 'done', id, error: String(e && e.message || e), log }); }
  };
}

const Wasm = {
  _w: {}, _seq: 0,
  /** Cria (uma vez) o worker do programa: 'gs' ou 'qpdf'. */
  worker(kind) {
    return this._w[kind] ||= (async () => {
      await Libs.script(`libs/${kind}.embed.js`);
      const pack = window['__WASM_' + kind.toUpperCase()];
      const src = pack.glue + '\n;(' + __wasmWorkerMain.toString() + ')();';
      const w = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
      const jobs = new Map();
      await new Promise((res, rej) => {
        w.onmessage = ({ data }) => data.type === 'ready' && (data.error ? rej(new Error(data.error)) : res());
        w.onerror = ev => rej(new Error('Falha ao iniciar ' + kind + ': ' + (ev.message || 'erro')));
        w.postMessage({ type: 'init', wasm: pack.wasm });
      });
      w.onmessage = ({ data }) => {
        const j = jobs.get(data.id); if (!j) return;
        if (data.type === 'log') { j.onLog && j.onLog(data.line); return; }
        jobs.delete(data.id); j.resolve(data);
      };
      w.onerror = ev => { for (const j of jobs.values()) j.reject(new Error(kind + ' falhou: ' + (ev.message || 'erro'))); jobs.clear(); delete Wasm._w[kind]; };
      return { w, jobs };
    })().catch(e => { delete this._w[kind]; throw e; });
  },
  /** Roda o programa com argumentos. files: {nome: Uint8Array}. Retorna {code, log, files}. */
  async run(kind, args, files, outputs, onLog) {
    const { w, jobs } = await this.worker(kind);
    const id = ++this._seq;
    return new Promise((resolve, reject) => {
      jobs.set(id, { resolve, reject, onLog });
      // copia os bytes (o original continua válido para outros usos)
      const copy = {}; for (const [n, b] of Object.entries(files)) copy[n] = b.slice();
      w.postMessage({ type: 'run', id, args, files: copy, outputs }, Object.values(copy).map(u => u.buffer));
    });
  },
};

/* ---------- PDF ---------- */
const Pdf = {
  async openJs(bytes, name) {
    const lib = await Libs.pdfjs();
    try {
      return await lib.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
    } catch (e) {
      if (e && e.name === 'PasswordException') throw new Error(`"${name}" está protegido por senha. Use a ferramenta "Remover senha" primeiro.`);
      throw new Error(`Não foi possível abrir "${name}": ${e.message || e}`);
    }
  },
  async openLib(bytes, name) {
    const L = await Libs.pdflib();
    try {
      return await L.PDFDocument.load(bytes, { updateMetadata: false });
    } catch (e) {
      if (!/encrypt/i.test(e.message)) throw new Error(`Não foi possível ler "${name}": ${e.message}`);
      // PDF com restrições (sem senha para abrir): o qpdf tira a proteção e seguimos
      const plain = await Pdf.decrypt(bytes, '');
      if (!plain) throw new Error(`"${name}" está protegido por senha. Use a ferramenta "Remover senha" primeiro.`);
      return await L.PDFDocument.load(plain, { updateMetadata: false });
    }
  },
  /** Remove a criptografia com qpdf. Retorna os bytes ou null se a senha estiver errada/faltando. */
  async decrypt(bytes, password) {
    const r = await Wasm.run('qpdf', ['--password=' + (password || ''), '--decrypt', '/in.pdf', '/out.pdf'], { '/in.pdf': bytes }, ['/out.pdf']);
    if (r.error) throw new Error('qpdf: ' + r.error);
    if (r.files['/out.pdf'] && (r.code === 0 || r.code === 3)) return r.files['/out.pdf'];
    if (/password/i.test(r.log.join('\n'))) return null;
    throw new Error('qpdf: ' + (r.log.slice(-3).join(' ') || 'erro ' + r.code));
  },
  /** Renderiza uma página do pdf.js num canvas. */
  async render(page, scale, { background = '#ffffff', extraRotation = 0 } = {}) {
    const vp = page.getViewport({ scale, rotation: (page.rotate + extraRotation) % 360 });
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.floor(vp.width)); cv.height = Math.max(1, Math.floor(vp.height));
    const ctx = cv.getContext('2d');
    if (background) { ctx.fillStyle = background; ctx.fillRect(0, 0, cv.width, cv.height); }
    await page.render({ canvasContext: ctx, viewport: vp, background: background || 'rgba(0,0,0,0)' }).promise;
    return cv;
  },
  async save(doc) {
    const bytes = await doc.save({ useObjectStreams: true });
    return new Blob([bytes], { type: 'application/pdf' });
  },
  /**
   * Monta um PDF novo a partir de itens de página:
   * {entry, pageNo (1-based), rot (graus extra), blank}
   * cache: Map entry.id -> PDFDocument (pdf-lib) para reaproveitar entre chamadas.
   */
  async build(items, cache = new Map()) {
    const L = await Libs.pdflib();
    const out = await L.PDFDocument.create();
    const byEntry = new Map();
    for (const it of items) if (!it.blank) {
      if (!byEntry.has(it.entry)) byEntry.set(it.entry, []);
      byEntry.get(it.entry).push(it.pageNo - 1);
    }
    const copied = new Map();
    for (const [entry, idxs] of byEntry) {
      if (!cache.has(entry.id)) cache.set(entry.id, await Pdf.openLib(await entry.bytes(), entry.name));
      const pages = await out.copyPages(cache.get(entry.id), idxs);
      idxs.forEach((ix, k) => copied.set(entry.id + ':' + ix, pages[k]));
    }
    let last = [595.28, 841.89];
    for (const it of items) {
      if (it.blank) { out.addPage(last); continue; }
      const p = copied.get(it.entry.id + ':' + (it.pageNo - 1));
      if (it.rot) p.setRotation(L.degrees((((p.getRotation().angle + it.rot) % 360) + 360) % 360));
      out.addPage(p);
      const { width, height } = p.getSize();
      last = p.getRotation().angle % 180 ? [height, width] : [width, height];
    }
    return out;
  },
};

/* ---------- Desenho em páginas (respeita páginas giradas e CropBox) ---------- */
const Draw = {
  MM: 72 / 25.4,
  FONTS: { helvetica: ['Helvetica', 'HelveticaBold'], times: ['TimesRoman', 'TimesRomanBold'], courier: ['Courier', 'CourierBold'] },
  async font(doc, name, bold) {
    const L = await Libs.pdflib();
    const key = (Draw.FONTS[name] || Draw.FONTS.helvetica)[bold ? 1 : 0];
    doc.__fonts ||= {};
    return doc.__fonts[key] ||= await doc.embedFont(L.StandardFonts[key]);
  },
  /** Troca por "?" caracteres que a fonte padrão não consegue escrever. */
  safeText(font, s) {
    let out = '';
    for (const ch of String(s ?? '').replace(/[\r\n\t]+/g, ' ')) { try { font.encodeText(ch); out += ch; } catch { out += '?'; } }
    return out;
  },
  /** Sistema de coordenadas "visual" (como a página aparece na tela), origem no canto inferior esquerdo. */
  frame(page) {
    const box = page.getCropBox();
    const r = (((page.getRotation().angle % 360) + 360) % 360);
    const W = box.width, H = box.height;
    const map = (vx, vy) => {
      let x = vx, y = vy;
      if (r === 90) { x = W - vy; y = vx; } else if (r === 180) { x = W - vx; y = H - vy; } else if (r === 270) { x = vy; y = H - vx; }
      return { x: x + box.x, y: y + box.y };
    };
    return { vw: r % 180 ? H : W, vh: r % 180 ? W : H, r, map };
  },
  /** Tamanho da caixa de um retângulo w×h girado theta graus. */
  bbox(w, h, theta) {
    const t = theta * Math.PI / 180, c = Math.abs(Math.cos(t)), s = Math.abs(Math.sin(t));
    return [w * c + h * s, w * s + h * c];
  },
  /** Centro (visual) para uma posição âncora: 'tl','tc','tr','ml','mc','mr','bl','bc','br'. */
  anchor(pos, fr, bw, bh, margin) {
    const v = pos[0], h = pos[1];
    const cx = h === 'l' ? margin + bw / 2 : h === 'r' ? fr.vw - margin - bw / 2 : fr.vw / 2;
    const cy = v === 't' ? fr.vh - margin - bh / 2 : v === 'b' ? margin + bh / 2 : fr.vh / 2;
    return [cx, cy];
  },
  /** Converte um retângulo w×h centrado em (cx,cy) e girado theta (visual) em x/y/rotate do pdf-lib. */
  async place(fr, cx, cy, w, h, theta) {
    const L = await Libs.pdflib();
    const t = theta * Math.PI / 180, c = Math.cos(t), s = Math.sin(t);
    const p = fr.map(cx - (c * w / 2 - s * h / 2), cy - (s * w / 2 + c * h / 2));
    return { x: p.x, y: p.y, rotate: L.degrees(theta + fr.r) };
  },
  async image(doc, asset) {
    doc.__imgs ||= new Map();
    if (!doc.__imgs.has(asset.dataUrl)) {
      const b = Util.dataUrlToBytes(asset.dataUrl);
      doc.__imgs.set(asset.dataUrl, asset.dataUrl.startsWith('data:image/png') ? await doc.embedPng(b) : await doc.embedJpg(b));
    }
    return doc.__imgs.get(asset.dataUrl);
  },
};

/* ---------- Fila de miniaturas (uma por vez, para não travar) ---------- */
const Thumbs = {
  q: Promise.resolve(),
  add(fn) { const p = this.q.then(fn); this.q = p.catch(() => {}); return p; },
};

/* ---------- ZIP próprio (STORE, nomes UTF-8 com flag bit 11) ---------- */
const Zip = (() => {
  const T = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; T[n] = c >>> 0; }
  const crc32 = u8 => { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = T[(c ^ u8[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  async function make(items) { // [{name, blob}]
    const enc = new TextEncoder(), parts = [], central = [];
    const d = new Date();
    const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    let offset = 0;
    const used = new Set();
    for (const it of items) {
      let nm = it.name, k = 2;
      while (used.has(nm.toLowerCase())) nm = it.name.replace(/(\.[^.\/]+)?$/, ` (${k++})$1`);
      used.add(nm.toLowerCase());
      const name = enc.encode(nm), data = new Uint8Array(await it.blob.arrayBuffer()), crc = crc32(data);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
      lh.setUint16(10, time, true); lh.setUint16(12, date, true);
      lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true);
      lh.setUint16(26, name.length, true);
      parts.push(lh, name, data);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 0x0314, true); ch.setUint16(6, 20, true);
      ch.setUint16(8, 0x0800, true); ch.setUint16(12, time, true); ch.setUint16(14, date, true);
      ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true);
      ch.setUint16(28, name.length, true); ch.setUint32(38, (0o100644 << 16) >>> 0, true); ch.setUint32(42, offset, true);
      central.push(ch, name);
      offset += 30 + name.length + data.length;
    }
    const size = central.reduce((s, p) => s + p.byteLength, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, items.length, true); end.setUint16(10, items.length, true);
    end.setUint32(12, size, true); end.setUint32(16, offset, true);
    return new Blob([...parts, ...central, end], { type: 'application/zip' });
  }
  return { make };
})();
