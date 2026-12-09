'use strict';
/* Ferramentas de edição: marca d'água, numeração/cabeçalho/rodapé, assinatura, metadados. */

const FONT_CHOICES = [['helvetica', 'Helvetica (sem serifa)'], ['times', 'Times (com serifa)'], ['courier', 'Courier (monoespaçada)']];

function pageFilter(spec, total) {
  const set = String(spec || '').trim() ? new Set(Util.parsePages(spec, total)) : null;
  return n => !set || set.has(n);
}

/** Aplica tool.apply no PDF original (mantém favoritos, formulários e metadados) e salva. */
async function applyEach(ctx, tool, suffix) {
  const files = [];
  for (let i = 0; i < ctx.entries.length; i++) {
    const e = ctx.entries[i];
    ctx.progress(i, ctx.entries.length, `Processando ${e.name}…`);
    const doc = await Pdf.openLib(await e.bytes(), e.name);
    const N = doc.getPageCount();
    await tool.apply(doc, ctx.vals, { numbers: Array.from({ length: N }, (_, k) => k + 1), total: N, entry: e, current: ctx.current });
    files.push({ name: Util.sanitize(Util.baseName(e.name)) + suffix + '.pdf', blob: await Pdf.save(doc) });
  }
  ctx.progress(1, 1, 'Salvando…');
  return { files, zipName: ctx.entries.length === 1 ? Util.baseName(ctx.entries[0].name) + suffix : 'pdfs' + suffix };
}

/* ---------- Marca d'água ---------- */
const marcaTool = {
  id: 'marca-dagua', cat: 'Editar', icon: '≋', name: "Marca d'água",
  desc: 'Coloque um texto ou imagem sobre as páginas, com transparência e rotação.',
  accept: 'pdf', workspace: 'preview', action: "Aplicar marca d'água",
  options: [
    { id: 'tipo', label: 'Tipo', type: 'seg', default: 'texto', choices: [['texto', 'Texto'], ['imagem', 'Imagem']] },
    { id: 'texto', label: 'Texto', type: 'text', default: 'CONFIDENCIAL', showIf: v => v.tipo === 'texto' },
    { id: 'imagem', label: 'Imagem', type: 'image', default: null, showIf: v => v.tipo === 'imagem', hint: 'PNG com fundo transparente fica melhor.' },
    { id: 'posicao', label: 'Posição', type: 'pos', default: 'mc', extra: [['mosaico', 'Mosaico']] },
    { id: 'tamanho', label: 'Tamanho da fonte', type: 'slider', default: 60, min: 8, max: 200, unit: ' pt', showIf: v => v.tipo === 'texto' },
    { id: 'escala', label: 'Largura da imagem', type: 'slider', default: 40, min: 5, max: 100, unit: '%', showIf: v => v.tipo === 'imagem' },
    { id: 'opacidade', label: 'Opacidade', type: 'slider', default: 25, min: 5, max: 100, unit: '%' },
    { id: 'rotacao', label: 'Rotação', type: 'seg', default: '45', choices: [['0', '0°'], ['45', '45°'], ['90', '90°'], ['-45', '-45°']] },
    { id: 'cor', label: 'Cor', type: 'color', default: '#d32f2f', showIf: v => v.tipo === 'texto' },
    { id: 'fonte', label: 'Fonte', type: 'select', default: 'helvetica', choices: FONT_CHOICES, advanced: true, showIf: v => v.tipo === 'texto' },
    { id: 'negrito', label: 'Negrito', type: 'checkbox', default: true, advanced: true, showIf: v => v.tipo === 'texto' },
    { id: 'rotLivre', label: 'Rotação personalizada (graus)', type: 'number', default: 0, min: -360, max: 360, advanced: true, hint: 'Diferente de 0, substitui a rotação acima.' },
    { id: 'margem', label: 'Distância da borda (mm)', type: 'number', default: 15, min: 0, max: 200, advanced: true, showIf: v => v.posicao !== 'mc' && v.posicao !== 'mosaico' },
    { id: 'espaco', label: 'Espaçamento do mosaico (mm)', type: 'number', default: 25, min: 0, max: 300, advanced: true, showIf: v => v.posicao === 'mosaico' },
    { id: 'paginas', label: 'Aplicar nas páginas', type: 'text', default: '', placeholder: 'Todas (ou ex: 1-3, 8)', advanced: true },
  ],
  validate({ vals }) {
    if (vals.tipo === 'texto' && !String(vals.texto).trim()) return "Digite o texto da marca d'água.";
    if (vals.tipo === 'imagem' && !vals.imagem) return "Escolha a imagem da marca d'água.";
  },
  async apply(doc, v, { numbers, total }) {
    const L = await Libs.pdflib();
    const want = pageFilter(v.paginas, total);
    const theta = +v.rotLivre ? +v.rotLivre : +v.rotacao;
    const margin = (+v.margem || 0) * Draw.MM, op = (+v.opacidade || 25) / 100;
    let font, text, img;
    if (v.tipo === 'texto') {
      font = await Draw.font(doc, v.fonte, v.negrito);
      text = Draw.safeText(font, v.texto).trim();
      if (!text) return;
    } else {
      if (!v.imagem) return;
      img = await Draw.image(doc, v.imagem);
    }
    const [r, g, b] = Util.hexToRgb(v.cor);
    for (let i = 0; i < numbers.length; i++) {
      if (!want(numbers[i])) continue;
      const page = doc.getPage(i), fr = Draw.frame(page);
      let w, h;
      if (text) { w = font.widthOfTextAtSize(text, v.tamanho); h = font.heightAtSize(v.tamanho, { descender: false }); }
      else { w = fr.vw * v.escala / 100; h = w * img.height / img.width; }
      const [bw, bh] = Draw.bbox(w, h, theta);
      const centers = [];
      if (v.posicao === 'mosaico') {
        const sp = (+v.espaco || 0) * Draw.MM, gx = bw + sp, gy = bh + sp;
        let row = 0;
        for (let cy = fr.vh / 2 - Math.ceil(fr.vh / 2 / gy + 1) * gy; cy < fr.vh + gy; cy += gy, row++)
          for (let cx = (row % 2 ? gx / 2 : 0) + fr.vw / 2 - Math.ceil(fr.vw / 2 / gx + 1) * gx; cx < fr.vw + gx; cx += gx)
            if (cx > -bw / 2 && cx < fr.vw + bw / 2 && cy > -bh / 2 && cy < fr.vh + bh / 2) centers.push([cx, cy]);
      } else centers.push(Draw.anchor(v.posicao, fr, bw, bh, margin));
      for (const [cx, cy] of centers) {
        const p = await Draw.place(fr, cx, cy, w, h, theta);
        if (text) page.drawText(text, { ...p, size: v.tamanho, font, color: L.rgb(r, g, b), opacity: op });
        else page.drawImage(img, { ...p, width: w, height: h, opacity: op });
      }
    }
  },
  run(ctx) { return applyEach(ctx, marcaTool, '_marca'); },
};
App.register(marcaTool);

/* ---------- Numerar páginas / cabeçalho e rodapé ---------- */
const numerarTool = {
  id: 'numerar', cat: 'Editar', icon: '#', name: 'Numerar páginas',
  desc: 'Adicione números de página, cabeçalho e rodapé.',
  accept: 'pdf', workspace: 'preview', action: 'Numerar páginas',
  options: [
    { id: 'posicao', label: 'Posição do número', type: 'pos', default: 'bc', choices: ['tl', 'tc', 'tr', 'bl', 'bc', 'br'] },
    { id: 'formato', label: 'Formato', type: 'select', default: '{n}', choices: [['{n}', '1'], ['Página {n}', 'Página 1'], ['{n} de {total}', '1 de 10'], ['Página {n} de {total}', 'Página 1 de 10'], ['{n}/{total}', '1/10'], ['- {n} -', '- 1 -'], ['custom', 'Personalizado…']] },
    { id: 'personalizado', label: 'Texto personalizado', type: 'text', default: 'Pág. {n}/{total}', showIf: v => v.formato === 'custom', hint: 'Variáveis: {n} número, {total} total, {nome} nome do PDF, {data} data de hoje.' },
    { id: 'tamanho', label: 'Tamanho da fonte', type: 'slider', default: 11, min: 6, max: 36, unit: ' pt' },
    { id: 'margem', label: 'Distância da borda (mm)', type: 'number', default: 12, min: 0, max: 100 },
    { id: 'desde', label: 'Começar a numerar na página', type: 'number', default: 1, min: 1, advanced: true, hint: 'Ex: 2 para pular a capa.' },
    { id: 'inicio', label: 'Primeiro número', type: 'number', default: 1, min: 0, advanced: true },
    { id: 'paginas', label: 'Só nestas páginas', type: 'text', default: '', placeholder: 'Todas (ou ex: 2-10)', advanced: true },
    { id: 'espelhar', label: 'Espelhar em páginas pares (livro / frente e verso)', type: 'checkbox', default: false, advanced: true, hint: 'Nas páginas pares, esquerda e direita trocam de lado.' },
    { id: 'fonte', label: 'Fonte', type: 'select', default: 'helvetica', choices: FONT_CHOICES, advanced: true },
    { id: 'negrito', label: 'Negrito', type: 'checkbox', default: false, advanced: true },
    { id: 'cor', label: 'Cor', type: 'color', default: '#000000', advanced: true },
    { id: 'extra', label: 'Texto adicional (cabeçalho/rodapé)', type: 'text', default: '', placeholder: 'Ex: Documento interno · {data}', advanced: true, hint: 'Mesmas variáveis do texto personalizado.' },
    { id: 'extraPos', label: 'Posição do texto adicional', type: 'pos', default: 'tc', choices: ['tl', 'tc', 'tr', 'bl', 'bc', 'br'], advanced: true, showIf: v => !!String(v.extra).trim() },
  ],
  async apply(doc, v, { numbers, total, entry }) {
    const L = await Libs.pdflib();
    const font = await Draw.font(doc, v.fonte, v.negrito);
    const [r, g, b] = Util.hexToRgb(v.cor);
    const want = pageFilter(v.paginas, total);
    const desde = Math.max(1, v.desde | 0), inicio = v.inicio | 0;
    const size = +v.tamanho || 11, margin = (+v.margem || 0) * Draw.MM;
    const fmt = v.formato === 'custom' ? v.personalizado : v.formato;
    const lastNum = inicio + total - desde;
    const vars = n => ({ n: inicio + n - desde, total: lastNum, nome: Util.baseName(entry.name), data: Util.today() });
    const fill = (tpl, n) => String(tpl || '').replace(/\{(n|total|nome|data)\}/g, (m, k) => vars(n)[k]);
    const h = font.heightAtSize(size, { descender: false });
    const drawAt = async (page, fr, text, pos) => {
      text = Draw.safeText(font, text); if (!text.trim()) return;
      const w = font.widthOfTextAtSize(text, size);
      const [cx, cy] = Draw.anchor(pos, fr, w, h, margin);
      page.drawText(text, { ...(await Draw.place(fr, cx, cy, w, h, 0)), size, font, color: L.rgb(r, g, b) });
    };
    for (let i = 0; i < numbers.length; i++) {
      const n = numbers[i];
      if (n < desde || !want(n)) continue;
      const page = doc.getPage(i), fr = Draw.frame(page);
      let pos = v.posicao;
      if (v.espelhar && (inicio + n - desde) % 2 === 0) pos = pos.replace(/[lr]$/, s => (s === 'l' ? 'r' : 'l'));
      await drawAt(page, fr, fill(fmt, n), pos);
      if (String(v.extra).trim()) {
        let ep = v.extraPos;
        if (v.espelhar && (inicio + n - desde) % 2 === 0) ep = ep.replace(/[lr]$/, s => (s === 'l' ? 'r' : 'l'));
        await drawAt(page, fr, fill(v.extra, n), ep);
      }
    }
  },
  run(ctx) { return applyEach(ctx, numerarTool, '_numerado'); },
};
App.register(numerarTool);

/* ---------- Assinar / carimbar ---------- */
const sigMemo = new Map();
async function sigImage(v) {
  if (!v.imagem) return null;
  const key = v.imagem.dataUrl.length + ':' + v.imagem.dataUrl.slice(-64) + ':' + (v.fundoBranco ? v.limiar : 'x');
  if (sigMemo.has(key)) return sigMemo.get(key);
  let out = { dataUrl: v.imagem.dataUrl, w: v.imagem.w, h: v.imagem.h };
  if (v.fundoBranco) {
    const img = new Image(); img.src = v.imagem.dataUrl; await img.decode();
    const cv = document.createElement('canvas'); cv.width = img.naturalWidth; cv.height = img.naturalHeight;
    const cx = cv.getContext('2d'); cx.drawImage(img, 0, 0);
    const id = cx.getImageData(0, 0, cv.width, cv.height), d = id.data;
    const hi = +v.limiar || 225, lo = Math.max(0, hi - 50);
    for (let i = 0; i < d.length; i += 4) {
      const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      if (l >= hi) d[i + 3] = 0;
      else if (l > lo) d[i + 3] = Math.round(d[i + 3] * (hi - l) / (hi - lo));
    }
    cx.putImageData(id, 0, 0);
    out = { dataUrl: cv.toDataURL('image/png'), w: cv.width, h: cv.height };
    cv.width = cv.height = 0;
  }
  if (sigMemo.size > 6) sigMemo.clear();
  sigMemo.set(key, out);
  return out;
}

const assinarTool = {
  id: 'assinar', cat: 'Editar', icon: '✍', name: 'Assinar / carimbar',
  desc: 'Coloque uma imagem de assinatura, rubrica ou carimbo e arraste para a posição certa.',
  accept: 'pdf', multiple: false, workspace: 'preview', action: 'Aplicar assinatura',
  overlay: {
    image: 'imagem', pos: 'pos', redraw: ['fundoBranco', 'limiar'], defaultPos: { x: 0.6, y: 0.8, w: 0.25 },
    async source(v) { const s = await sigImage(v); return s && { url: s.dataUrl, w: s.w, h: s.h }; },
  },
  options: [
    { id: 'imagem', label: 'Imagem da assinatura / carimbo', type: 'image', default: null, button: 'Escolher imagem…', hint: 'Pode ser foto ou escaneamento da assinatura em papel branco. A imagem fica salva para a próxima vez.' },
    { id: 'fundoBranco', label: 'Remover fundo branco', type: 'checkbox', default: true },
    { id: 'paginas', label: 'Aplicar em', type: 'select', default: 'atual', choices: [['atual', 'Só na página exibida'], ['ultima', 'Última página'], ['primeira', 'Primeira página'], ['todas', 'Todas as páginas'], ['intervalo', 'Páginas específicas…']] },
    { id: 'intervalo', label: 'Páginas', type: 'text', default: '', placeholder: 'Ex: 1, 3-5', showIf: v => v.paginas === 'intervalo' },
    { id: 'limiar', label: 'Sensibilidade do fundo', type: 'slider', default: 225, min: 150, max: 254, advanced: true, showIf: v => v.fundoBranco, hint: 'Diminua se sobrar fundo cinza; aumente se a assinatura ficar falhada.' },
    { id: 'opacidade', label: 'Opacidade', type: 'slider', default: 100, min: 10, max: 100, unit: '%', advanced: true },
    { id: 'pos', label: 'pos', type: 'hidden', default: null },
  ],
  validate({ vals }) {
    if (!vals.imagem) return 'Escolha a imagem da assinatura.';
    if (vals.paginas === 'intervalo' && !String(vals.intervalo).trim()) return 'Digite as páginas.';
  },
  async apply(doc, v, { numbers, total, current }) {
    const src = await sigImage(v); if (!src) return;
    const img = await Draw.image(doc, src);
    const pos = v.pos || assinarTool.overlay.defaultPos;
    const set = v.paginas === 'todas' ? null
      : v.paginas === 'primeira' ? new Set([1]) : v.paginas === 'ultima' ? new Set([total])
      : v.paginas === 'intervalo' ? new Set(Util.parsePages(v.intervalo, total))
      : new Set([current ? current.page : 1]);
    for (let i = 0; i < numbers.length; i++) {
      if (set && !set.has(numbers[i])) continue;
      const page = doc.getPage(i), fr = Draw.frame(page);
      const w = pos.w * fr.vw, h = w * img.height / img.width;
      // mantém a imagem dentro da página mesmo se o formato da página for diferente
      const vx = Math.min(Math.max(0, pos.x * fr.vw), Math.max(0, fr.vw - w));
      const top = Math.min(Math.max(0, pos.y * fr.vh), Math.max(0, fr.vh - h));
      const cx = vx + w / 2, cy = fr.vh - top - h / 2;
      page.drawImage(img, { ...(await Draw.place(fr, cx, cy, w, h, 0)), width: w, height: h, opacity: (+v.opacidade || 100) / 100 });
    }
  },
  run(ctx) { return applyEach(ctx, assinarTool, '_assinado'); },
};
App.register(assinarTool);

/* ---------- Metadados ---------- */
App.register({
  id: 'metadados', cat: 'Editar', icon: 'ⓘ', name: 'Metadados',
  desc: 'Veja e edite título, autor, assunto e palavras-chave, ou apague todos.',
  accept: 'pdf', multiple: false, workspace: 'files', action: 'Salvar metadados', persist: false,
  options: [
    { id: 'limpar', label: 'Apagar todos os metadados', type: 'checkbox', default: false, hint: 'Remove título, autor, programas usados, datas etc.' },
    { id: 'titulo', label: 'Título', type: 'text', default: '', showIf: v => !v.limpar },
    { id: 'autor', label: 'Autor', type: 'text', default: '', showIf: v => !v.limpar },
    { id: 'assunto', label: 'Assunto', type: 'text', default: '', showIf: v => !v.limpar },
    { id: 'palavras', label: 'Palavras-chave', type: 'text', default: '', placeholder: 'separadas por vírgula', showIf: v => !v.limpar },
    { id: 'criador', label: 'Aplicativo de origem (Creator)', type: 'text', default: '', advanced: true, showIf: v => !v.limpar },
    { id: 'produtor', label: 'Produtor do PDF (Producer)', type: 'text', default: '', advanced: true, showIf: v => !v.limpar },
    { id: 'dataMod', label: 'Atualizar data de modificação', type: 'checkbox', default: true, advanced: true, showIf: v => !v.limpar },
  ],
  async onFiles({ entries }) {
    const doc = await Pdf.openLib(await entries[0].bytes(), entries[0].name);
    return { limpar: false, titulo: doc.getTitle() || '', autor: doc.getAuthor() || '', assunto: doc.getSubject() || '',
      palavras: doc.getKeywords() || '', criador: doc.getCreator() || '', produtor: doc.getProducer() || '' };
  },
  async run({ entries, vals: v, progress }) {
    const L = await Libs.pdflib();
    const e = entries[0];
    progress(0, 1, 'Salvando…');
    const doc = await Pdf.openLib(await e.bytes(), e.name);
    const info = doc.getInfoDict();
    // o XMP antigo poderia contradizer os novos valores em alguns leitores: remove
    doc.catalog.delete(L.PDFName.of('Metadata'));
    if (v.limpar) {
      for (const k of info.keys()) info.delete(k);
    } else {
      const put = (key, val, setter) => { val = String(val || '').trim(); if (val) setter(val); else info.delete(L.PDFName.of(key)); };
      put('Title', v.titulo, x => doc.setTitle(x));
      put('Author', v.autor, x => doc.setAuthor(x));
      put('Subject', v.assunto, x => doc.setSubject(x));
      put('Keywords', v.palavras, x => doc.setKeywords(x.split(/[,;]\s*/).filter(Boolean)));
      put('Creator', v.criador, x => doc.setCreator(x));
      put('Producer', v.produtor, x => doc.setProducer(x));
      if (v.dataMod) doc.setModificationDate(new Date());
    }
    return [{ name: Util.sanitize(e.name.replace(/\.pdf$/i, '')) + '.pdf', blob: await Pdf.save(doc) }];
  },
});

/* ---------- Formulários ---------- */
function fieldKind(f) {
  const L = window.PDFLib;
  if (f instanceof L.PDFTextField) return 'text';
  if (f instanceof L.PDFCheckBox) return 'check';
  if (f instanceof L.PDFDropdown || f instanceof L.PDFOptionList) return 'select';
  if (f instanceof L.PDFRadioGroup) return 'radio';
  return null; // botões, assinaturas
}

App.register({
  id: 'formularios', cat: 'Editar', icon: '☰', name: 'Formulários',
  desc: 'Preencha os campos de formulários PDF e, se quiser, "achate" para não poderem mais ser editados.',
  accept: 'pdf', multiple: false, workspace: 'custom', action: 'Salvar PDF',
  options: [
    { id: 'achatar', label: 'Achatar o formulário', type: 'checkbox', default: false, hint: 'Os campos viram parte fixa da página: ninguém consegue mais alterar.' },
    { id: 'nome', label: 'Nome do arquivo final', type: 'text', default: '', placeholder: 'automático', advanced: true },
  ],
  async renderWork({ entry, state, clearResults }) {
    const doc = await Pdf.openLib(await entry.bytes(), entry.name);
    const fields = doc.getForm().getFields().map(f => ({ f, kind: fieldKind(f), name: f.getName() })).filter(x => x.kind);
    state.custom = { values: {} };
    if (!fields.length) return el('div', { class: 'empty-note', style: { padding: '30px', textAlign: 'center' } },
      'Este PDF não tem campos de formulário preenchíveis.', el('br'), 'Para escrever por cima de um PDF comum, use Assinar/carimbar ou Marca d\'água.');
    const vals = state.custom.values;
    const rows = fields.map(({ f, kind, name }) => {
      let input;
      const set = v => { vals[name] = v; clearResults(); };
      if (kind === 'text') {
        const cur = f.getText() || '';
        const multi = f.isMultiline && f.isMultiline();
        input = el(multi ? 'textarea' : 'input', { class: 'ffield', value: cur, rows: multi ? 3 : null, maxlength: f.getMaxLength && f.getMaxLength() || null, oninput: ev => set(ev.target.value) });
        if (f.isReadOnly && f.isReadOnly()) input.disabled = true;
      } else if (kind === 'check') {
        input = el('input', { type: 'checkbox', checked: f.isChecked(), onchange: ev => set(ev.target.checked) });
      } else {
        const opts = f.getOptions(), sel = kind === 'radio' ? f.getSelected() : (f.getSelected() || [])[0];
        input = el('select', { class: 'ffield', onchange: ev => set(ev.target.value) },
          el('option', { value: '' }, '—'), opts.map(o => el('option', { value: o, selected: o === sel }, o)));
      }
      return el('label', { class: 'frow' }, el('span', { class: 'fname2', title: name }, name.split('.').pop()), input);
    });
    return el('div', {}, el('div', { class: 'info', style: { margin: '0 0 10px', color: 'var(--mut)', fontSize: '12px' } }, `${fields.length} campo(s) encontrado(s)`), el('div', { class: 'fform' }, rows));
  },
  validate({ state }) { if (!state.custom) return 'Escolha um PDF com formulário.'; },
  async run({ entries, vals: v, state, progress }) {
    progress(0, 1, 'Salvando…');
    const e = entries[0];
    const doc = await Pdf.openLib(await e.bytes(), e.name);
    const form = doc.getForm();
    const font = await Draw.font(doc, 'helvetica', false);
    const problemas = [];
    for (const [name, val] of Object.entries(state.custom.values)) {
      try {
        const f = form.getField(name), kind = fieldKind(f);
        if (kind === 'text') f.setText(Draw.safeText(font, val));
        else if (kind === 'check') val ? f.check() : f.uncheck();
        else if (kind === 'radio') val ? f.select(val) : f.clear();
        else if (kind === 'select') val ? f.select(val) : f.clear();
      } catch (err) { problemas.push(name); }
    }
    try { form.updateFieldAppearances(font); } catch { /* alguns PDFs não deixam: segue */ }
    if (v.achatar) {
      form.flatten();
      // o flatten do pdf-lib deixa referências para widgets apagados: limpa
      const L = await Libs.pdflib(), ctx = doc.context;
      const alive = r => !(r instanceof L.PDFRef) || ctx.lookup(r) !== undefined;
      for (const page of doc.getPages()) {
        const annots = page.node.Annots();
        if (!annots) continue;
        const keep = annots.asArray().filter(alive);
        if (keep.length) page.node.set(L.PDFName.of('Annots'), ctx.obj(keep)); else page.node.delete(L.PDFName.of('Annots'));
      }
      doc.catalog.delete(L.PDFName.of('AcroForm'));
    }
    const name = (Util.sanitize(v.nome) || Util.sanitize(Util.baseName(e.name)) + (v.achatar ? '_preenchido' : '_formulario')) + '.pdf';
    return { files: [{ name, blob: await Pdf.save(doc) }], note: problemas.length ? `Não consegui preencher: ${problemas.join(', ')}.` : '' };
  },
});
