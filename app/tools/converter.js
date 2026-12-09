'use strict';
/* Conversões: PDF -> imagem, imagem -> PDF. */

/* ---------- PDF para imagem ---------- */
App.register({
  id: 'pdf-imagem', cat: 'Converter', icon: '▣', name: 'PDF para imagem',
  desc: 'Converta páginas de PDF em JPG, PNG ou WebP.',
  accept: 'pdf', workspace: 'files', action: 'Converter',
  options: [
    { id: 'formato', label: 'Formato', type: 'seg', default: 'jpg', choices: [['jpg', 'JPG'], ['png', 'PNG'], ['webp', 'WebP']] },
    { id: 'dpi', label: 'Resolução', type: 'select', default: '200', choices: [['72', 'Tela (72 DPI)'], ['96', 'Baixa (96 DPI)'], ['150', 'Média (150 DPI)'], ['200', 'Alta (200 DPI)'], ['300', 'Impressão (300 DPI)'], ['600', 'Máxima (600 DPI)'], ['custom', 'Personalizada…']] },
    { id: 'dpiCustom', label: 'DPI personalizado', type: 'number', default: 250, min: 36, max: 1200, showIf: v => v.dpi === 'custom' },
    { id: 'paginas', label: 'Páginas', type: 'text', default: '', placeholder: 'Todas (ou ex: 1-3, 7)' },
    { id: 'qualidade', label: 'Qualidade (1–100)', type: 'number', default: 90, min: 1, max: 100, advanced: true, showIf: v => v.formato !== 'png', hint: 'Menor = arquivo menor, com mais perda.' },
    { id: 'fundo', label: 'Fundo', type: 'select', default: 'branco', advanced: true, choices: [['branco', 'Branco'], ['transparente', 'Transparente'], ['cor', 'Cor personalizada']], showIf: v => v.formato !== 'jpg', hint: 'JPG sempre tem fundo (sem transparência).' },
    { id: 'fundoCor', label: 'Cor do fundo', type: 'color', default: '#ffffff', advanced: true, showIf: v => v.formato === 'jpg' || v.fundo === 'cor' },
    { id: 'cinza', label: 'Converter para tons de cinza', type: 'checkbox', default: false, advanced: true },
    { id: 'larguraMax', label: 'Largura máxima (px)', type: 'number', default: 0, min: 0, max: 20000, advanced: true, hint: '0 = sem limite. Se a página passar disso, é reduzida.' },
    { id: 'padrao', label: 'Padrão de nome', type: 'text', default: '{nome}_p{n}', advanced: true, hint: 'Variáveis: {nome} (PDF), {n} (página), {total}.' },
    { id: 'mesmoNome', label: 'PDF de 1 página: imagem com o mesmo nome do PDF', type: 'checkbox', default: true, advanced: true },
    { id: 'pasta', label: 'Uma pasta por PDF no .zip (PDFs com várias páginas)', type: 'checkbox', default: true, advanced: true },
  ],
  async run({ entries, vals, progress }) {
    const fmt = vals.formato, mime = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }[fmt];
    const dpi = vals.dpi === 'custom' ? +vals.dpiCustom || 200 : +vals.dpi;
    const q = Math.max(1, Math.min(100, +vals.qualidade || 90)) / 100;
    const bg = fmt === 'jpg' ? (vals.fundoCor || '#ffffff') : vals.fundo === 'transparente' ? null : vals.fundo === 'cor' ? vals.fundoCor : '#ffffff';
    // conta total de páginas para a barra de progresso
    const plan = [];
    for (const e of entries) {
      const d = await e.js();
      plan.push({ e, d, pages: Util.parsePages(vals.paginas, d.numPages) });
    }
    const total = plan.reduce((s, p) => s + p.pages.length, 0);
    if (!total) throw new Error('Nenhuma página corresponde ao intervalo informado.');
    const files = [];
    let done = 0;
    for (const { e, d, pages } of plan) {
      const base = Util.baseName(e.name), dig = String(d.numPages).length;
      const single = d.numPages === 1 && vals.mesmoNome;
      const folder = !single && vals.pasta && entries.length > 1 ? Util.sanitize(base) + '/' : '';
      for (const n of pages) {
        progress(done, total, `${e.name}: página ${n} de ${d.numPages}…`);
        const page = await d.getPage(n);
        let scale = dpi / 72;
        if (vals.larguraMax > 0) {
          const w = page.getViewport({ scale }).width;
          if (w > vals.larguraMax) scale *= vals.larguraMax / w;
        }
        let cv = await Pdf.render(page, scale, { background: bg });
        if (vals.cinza) {
          const g = document.createElement('canvas'); g.width = cv.width; g.height = cv.height;
          const gx = g.getContext('2d'); gx.filter = 'grayscale(1)'; gx.drawImage(cv, 0, 0);
          cv.width = 0; cv = g;
        }
        const blob = await Util.canvasToBlob(cv, mime, q);
        cv.width = cv.height = 0;
        page.cleanup();
        const name = single ? Util.sanitize(base) : Util.fillName(vals.padrao || '{nome}_p{n}', { nome: base, n: Util.pad(n, dig), total: d.numPages });
        files.push({ name: folder + name + '.' + fmt, blob });
        done++;
      }
    }
    const zipName = entries.length === 1 ? Util.baseName(entries[0].name) : 'pdf_para_' + fmt;
    return { files, zipName };
  },
});

/* ---------- Imagem para PDF ---------- */
const PAGE_SIZES = { a4: [595.28, 841.89], carta: [612, 792], oficio: [612.28, 935.43], a3: [841.89, 1190.55], a5: [419.53, 595.28] };
const MM = 72 / 25.4;

/** Lê a orientação EXIF de um JPEG (1 = normal). */
function jpegOrientation(u8) {
  if (u8[0] !== 0xFF || u8[1] !== 0xD8) return 1;
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let o = 2;
  while (o + 4 < u8.length) {
    if (u8[o] !== 0xFF) return 1;
    const marker = u8[o + 1], len = dv.getUint16(o + 2);
    if (marker === 0xE1 && dv.getUint32(o + 4) === 0x45786966) {
      const t = o + 10, le = dv.getUint16(t) === 0x4949;
      const ifd = t + dv.getUint32(t + 4, le), n = dv.getUint16(ifd, le);
      for (let i = 0; i < n; i++) {
        const ent = ifd + 2 + i * 12;
        if (dv.getUint16(ent, le) === 0x0112) return dv.getUint16(ent + 8, le);
      }
      return 1;
    }
    if (marker === 0xDA) return 1;
    o += 2 + len;
  }
  return 1;
}
function imgType(u8) {
  if (u8[0] === 0xFF && u8[1] === 0xD8) return 'jpg';
  if (u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4E && u8[3] === 0x47) return 'png';
  return 'outro';
}

App.register({
  id: 'imagem-pdf', cat: 'Converter', icon: '⇪', name: 'Imagem para PDF',
  desc: 'Transforme fotos e imagens (JPG, PNG, WebP…) em PDF.',
  accept: 'image', workspace: 'files', action: 'Gerar PDF',
  options: [
    { id: 'tamanho', label: 'Tamanho da página', type: 'select', default: 'a4', choices: [['a4', 'A4'], ['carta', 'Carta'], ['oficio', 'Ofício (216×330 mm)'], ['a3', 'A3'], ['a5', 'A5'], ['imagem', 'Mesmo tamanho da imagem']] },
    { id: 'orientacao', label: 'Orientação', type: 'seg', default: 'auto', choices: [['auto', 'Automática'], ['retrato', 'Retrato'], ['paisagem', 'Paisagem']], showIf: v => v.tamanho !== 'imagem' },
    { id: 'margem', label: 'Margem', type: 'seg', default: '0', choices: [['0', 'Nenhuma'], ['10', 'Pequena'], ['20', 'Grande']] },
    { id: 'separado', label: 'Um PDF por imagem', type: 'checkbox', default: false },
    { id: 'ajuste', label: 'Ajuste da imagem na página', type: 'select', default: 'encaixar', advanced: true, showIf: v => v.tamanho !== 'imagem',
      choices: [['encaixar', 'Encaixar (sem cortar)'], ['preencher', 'Preencher a página (corta as sobras)'], ['original', 'Tamanho original (reduz só se não couber)']] },
    { id: 'alinhar', label: 'Posição', type: 'select', default: 'centro', advanced: true, showIf: v => v.tamanho !== 'imagem' && v.ajuste !== 'preencher', choices: [['centro', 'Centralizada'], ['topo', 'No topo']] },
    { id: 'compressao', label: 'Compressão', type: 'select', default: 'original', advanced: true, choices: [['original', 'Manter imagens originais (melhor qualidade)'], ['jpeg', 'Converter para JPEG (arquivo menor)']] },
    { id: 'qualidade', label: 'Qualidade JPEG (1–100)', type: 'number', default: 85, min: 1, max: 100, advanced: true, showIf: v => v.compressao === 'jpeg' },
    { id: 'larguraMax', label: 'Redimensionar para no máximo (px)', type: 'number', default: 0, min: 0, max: 20000, advanced: true, showIf: v => v.compressao === 'jpeg', hint: '0 = mantém. Ajuda a diminuir fotos de celular.' },
    { id: 'nome', label: 'Nome do arquivo final', type: 'text', default: '', placeholder: 'automático', advanced: true, showIf: v => !v.separado },
  ],
  async run({ entries, vals, progress }) {
    const L = await Libs.pdflib();
    const marg = (+vals.margem || 0) * MM;
    const files = [];
    let doc = await L.PDFDocument.create();

    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      progress(i, entries.length, `Processando ${e.name}…`);
      const u8 = await e.bytes();
      const type = imgType(u8);
      let img;
      const needsCanvas = vals.compressao === 'jpeg' || type === 'outro' || (type === 'jpg' && jpegOrientation(u8) !== 1);
      if (!needsCanvas) {
        img = type === 'jpg' ? await doc.embedJpg(u8) : await doc.embedPng(u8);
      } else {
        let bmp;
        try { bmp = await createImageBitmap(new Blob([u8])); }
        catch { throw new Error(`Não foi possível ler a imagem "${e.name}".`); }
        let w = bmp.width, h = bmp.height;
        if (vals.compressao === 'jpeg' && vals.larguraMax > 0 && w > vals.larguraMax) { h = Math.round(h * vals.larguraMax / w); w = vals.larguraMax; }
        const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
        const cx = cv.getContext('2d');
        const asJpeg = vals.compressao === 'jpeg' || type === 'jpg';
        if (asJpeg) { cx.fillStyle = '#fff'; cx.fillRect(0, 0, w, h); }
        cx.drawImage(bmp, 0, 0, w, h); bmp.close && bmp.close();
        const blob = await Util.canvasToBlob(cv, asJpeg ? 'image/jpeg' : 'image/png', vals.compressao === 'jpeg' ? (+vals.qualidade || 85) / 100 : 0.95);
        cv.width = cv.height = 0;
        const b = new Uint8Array(await blob.arrayBuffer());
        img = asJpeg ? await doc.embedJpg(b) : await doc.embedPng(b);
      }

      const iw = img.width * 0.75, ih = img.height * 0.75; // px a 96 DPI -> pontos
      let pw, ph;
      if (vals.tamanho === 'imagem') { pw = iw + 2 * marg; ph = ih + 2 * marg; }
      else {
        [pw, ph] = PAGE_SIZES[vals.tamanho] || PAGE_SIZES.a4;
        const land = vals.orientacao === 'paisagem' || (vals.orientacao === 'auto' && img.width > img.height);
        if (land) [pw, ph] = [ph, pw];
      }
      const page = doc.addPage([pw, ph]);
      const aw = pw - 2 * marg, ah = ph - 2 * marg;
      let w, h;
      if (vals.tamanho === 'imagem') { w = iw; h = ih; }
      else if (vals.ajuste === 'preencher') { const s = Math.max(aw / iw, ah / ih); w = iw * s; h = ih * s; }
      else if (vals.ajuste === 'original') { const s = Math.min(1, aw / iw, ah / ih); w = iw * s; h = ih * s; }
      else { const s = Math.min(aw / iw, ah / ih); w = iw * s; h = ih * s; }
      const x = marg + (aw - w) / 2;
      const y = vals.alinhar === 'topo' && vals.ajuste !== 'preencher' && vals.tamanho !== 'imagem' ? ph - marg - h : marg + (ah - h) / 2;
      if (vals.ajuste === 'preencher' && vals.tamanho !== 'imagem') {
        // recorta o que passa da área útil
        page.pushOperators(L.pushGraphicsState(), L.rectangle(marg, marg, aw, ah), L.clip(), L.endPath());
        page.drawImage(img, { x, y, width: w, height: h });
        page.pushOperators(L.popGraphicsState());
      } else page.drawImage(img, { x, y, width: w, height: h });

      if (vals.separado) {
        files.push({ name: Util.sanitize(Util.baseName(e.name)) + '.pdf', blob: await Pdf.save(doc) });
        if (i < entries.length - 1) doc = await L.PDFDocument.create();
      }
    }
    progress(entries.length, entries.length, 'Salvando…');
    if (!vals.separado) {
      const name = (Util.sanitize(vals.nome) || (entries.length === 1 ? Util.baseName(entries[0].name) : 'imagens_convertidas')) + '.pdf';
      files.push({ name, blob: await Pdf.save(doc) });
    }
    return { files, zipName: 'imagens_em_pdf' };
  },
});
