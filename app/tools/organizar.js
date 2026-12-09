'use strict';
/* Ferramentas de organização: juntar, dividir, remover, extrair, organizar, girar. */

const nomeSaida = { id: 'nome', label: 'Nome do arquivo final', type: 'text', default: '', placeholder: 'automático', advanced: true, hint: 'Deixe vazio para usar o nome do PDF original.' };

function outName(vals, entry, suffix) {
  return (Util.sanitize(vals.nome) || Util.baseName(entry.name) + suffix) + '.pdf';
}

/* ---------- Juntar ---------- */
App.register({
  id: 'juntar', cat: 'Organizar', icon: '⧉', name: 'Juntar PDF',
  desc: 'Combine vários PDFs em um só, na ordem que você quiser.',
  accept: 'pdf', workspace: 'files', minFiles: 2, action: 'Juntar PDFs',
  options: [
    { id: 'nome', label: 'Nome do arquivo final', type: 'text', default: '', placeholder: 'automático', advanced: true, hint: 'Vazio = nome do primeiro PDF + "_juntado".' },
    { id: 'branca', label: 'Inserir página em branco entre os arquivos', type: 'checkbox', default: false, advanced: true },
    { id: 'impar', label: 'Cada arquivo começa em página ímpar', type: 'checkbox', default: false, advanced: true, hint: 'Útil para imprimir frente e verso: cada documento começa na frente da folha.' },
  ],
  async run({ entries, vals, progress }) {
    const L = await Libs.pdflib();
    const out = await L.PDFDocument.create();
    const blankLike = p => { const { width, height } = p.getSize(); return p.getRotation().angle % 180 ? [height, width] : [width, height]; };
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      progress(i, entries.length, `Lendo ${e.name}…`);
      const src = await Pdf.openLib(await e.bytes(), e.name);
      const pages = await out.copyPages(src, src.getPageIndices());
      if (!pages.length) continue;
      if (vals.impar && out.getPageCount() % 2 === 1) out.addPage(blankLike(pages[0]));
      pages.forEach(p => out.addPage(p));
      if (vals.branca && i < entries.length - 1) out.addPage(blankLike(pages[pages.length - 1]));
    }
    progress(entries.length, entries.length, 'Salvando…');
    return [{ name: outName(vals, entries[0], '_juntado'), blob: await Pdf.save(out) }];
  },
});

/* ---------- Dividir ---------- */
App.register({
  id: 'dividir', cat: 'Organizar', icon: '✂', name: 'Dividir PDF',
  desc: 'Separe um PDF em vários arquivos por intervalos, a cada N páginas ou página por página.',
  accept: 'pdf', workspace: 'files', action: 'Dividir PDF',
  options: [
    { id: 'modo', label: 'Como dividir', type: 'select', default: 'intervalos', choices: [['intervalos', 'Por intervalos personalizados'], ['cada', 'A cada N páginas'], ['partes', 'Em N partes iguais'], ['todas', 'Uma página por arquivo']] },
    { id: 'intervalos', label: 'Intervalos', type: 'text', default: '', placeholder: 'Ex: 1-3, 4-10, 11-fim', showIf: v => v.modo === 'intervalos', hint: 'Cada intervalo vira um arquivo. "fim" = última página.' },
    { id: 'n', label: 'Páginas por arquivo', type: 'number', default: 2, min: 1, showIf: v => v.modo === 'cada' },
    { id: 'partes', label: 'Número de partes', type: 'number', default: 2, min: 2, showIf: v => v.modo === 'partes' },
    { id: 'resto', label: 'Páginas fora dos intervalos viram um arquivo extra', type: 'checkbox', default: false, advanced: true, showIf: v => v.modo === 'intervalos' },
    { id: 'padrao', label: 'Padrão de nome', type: 'text', default: '{nome}_{paginas}', advanced: true, hint: 'Variáveis: {nome} (PDF original), {paginas} (ex: p1-3), {parte} (1, 2, 3…), {inicio}, {fim}.' },
    { id: 'pasta', label: 'Uma pasta por PDF no .zip (ao dividir vários)', type: 'checkbox', default: true, advanced: true },
  ],
  validate({ vals }) {
    if (vals.modo === 'intervalos' && !String(vals.intervalos).trim()) return 'Digite os intervalos (ex: 1-3, 4-10).';
  },
  async run({ entries, vals, progress }) {
    const L = await Libs.pdflib();
    const files = [];
    for (let fi = 0; fi < entries.length; fi++) {
      const e = entries[fi];
      progress(fi, entries.length, `Dividindo ${e.name}…`);
      const src = await Pdf.openLib(await e.bytes(), e.name);
      const total = src.getPageCount();
      let groups = [];
      if (vals.modo === 'intervalos') {
        groups = Util.parseRanges(vals.intervalos, total);
        if (!groups.length) throw new Error(`Nenhum intervalo válido para "${e.name}" (${total} páginas).`);
        if (vals.resto) {
          const used = new Set(); groups.forEach(([a, b]) => { for (let i = a; i <= b; i++) used.add(i); });
          let start = null;
          for (let i = 1; i <= total + 1; i++) {
            if (i <= total && !used.has(i)) { if (start == null) start = i; }
            else if (start != null) { groups.push([start, i - 1]); start = null; }
          }
        }
      } else if (vals.modo === 'cada') {
        const n = Math.max(1, vals.n | 0);
        for (let a = 1; a <= total; a += n) groups.push([a, Math.min(total, a + n - 1)]);
      } else if (vals.modo === 'partes') {
        const k = Math.min(total, Math.max(2, vals.partes | 0)), size = total / k;
        for (let i = 0; i < k; i++) groups.push([Math.round(i * size) + 1, Math.round((i + 1) * size)]);
      } else {
        for (let i = 1; i <= total; i++) groups.push([i, i]);
      }
      const dig = String(groups.length).length;
      const folder = entries.length > 1 && vals.pasta ? Util.sanitize(Util.baseName(e.name)) + '/' : '';
      for (let gi = 0; gi < groups.length; gi++) {
        const [a, b] = groups[gi];
        const out = await L.PDFDocument.create();
        const idx = []; for (let i = a; i <= b; i++) idx.push(i - 1);
        (await out.copyPages(src, idx)).forEach(p => out.addPage(p));
        const name = Util.fillName(vals.padrao || '{nome}_{paginas}', { nome: Util.baseName(e.name), paginas: Util.rangeLabel(a, b), parte: Util.pad(gi + 1, dig), inicio: a, fim: b });
        files.push({ name: folder + name + '.pdf', blob: await Pdf.save(out) });
        progress(fi + (gi + 1) / groups.length, entries.length);
      }
    }
    return { files, zipName: entries.length === 1 ? Util.baseName(entries[0].name) + '_dividido' : 'pdfs_divididos' };
  },
});

/* ---------- Remover páginas ---------- */
App.register({
  id: 'remover', cat: 'Organizar', icon: '⊖', name: 'Remover páginas',
  desc: 'Clique nas páginas que quer tirar do PDF (ou digite os números).',
  accept: 'pdf', multiple: false, workspace: 'pages', action: 'Remover páginas',
  pages: { select: true, selectStyle: 'remove' },
  options: [nomeSaida],
  validate({ items }) {
    const n = items.filter(i => i.sel).length;
    if (!n) return 'Selecione as páginas que quer remover.';
    if (n === items.length) return 'Não dá para remover todas as páginas.';
  },
  async run({ entries, items, vals, progress, cache }) {
    progress(0, 1, 'Montando PDF…');
    const out = await Pdf.build(items.filter(i => !i.sel), cache);
    return [{ name: outName(vals, entries[0], '_editado'), blob: await Pdf.save(out) }];
  },
});

/* ---------- Extrair páginas ---------- */
App.register({
  id: 'extrair', cat: 'Organizar', icon: '⇱', name: 'Extrair páginas',
  desc: 'Selecione páginas e gere um novo PDF só com elas.',
  accept: 'pdf', multiple: false, workspace: 'pages', action: 'Extrair páginas',
  pages: { select: true, selectStyle: 'keep' },
  options: [
    { id: 'modo', label: 'Resultado', type: 'seg', default: 'unico', choices: [['unico', 'Um PDF'], ['separados', 'Um PDF por página']] },
    { id: 'nome', label: 'Nome do arquivo final', type: 'text', default: '', placeholder: 'automático', advanced: true, showIf: v => v.modo === 'unico' },
    { id: 'padrao', label: 'Padrão de nome', type: 'text', default: '{nome}_p{n}', advanced: true, showIf: v => v.modo === 'separados', hint: 'Variáveis: {nome}, {n} (número da página original).' },
  ],
  validate({ items }) { if (!items.some(i => i.sel)) return 'Selecione as páginas que quer extrair.'; },
  async run({ entries, items, vals, progress, cache }) {
    const sel = items.filter(i => i.sel);
    if (vals.modo === 'unico') {
      progress(0, 1, 'Montando PDF…');
      return [{ name: outName(vals, entries[0], '_extraido'), blob: await Pdf.save(await Pdf.build(sel, cache)) }];
    }
    const files = [], dig = String(entries[0].pages || 1).length;
    for (let i = 0; i < sel.length; i++) {
      progress(i, sel.length, `Página ${sel[i].pageNo}…`);
      const name = Util.fillName(vals.padrao || '{nome}_p{n}', { nome: Util.baseName(entries[0].name), n: Util.pad(sel[i].pageNo, dig) });
      files.push({ name: name + '.pdf', blob: await Pdf.save(await Pdf.build([sel[i]], cache)) });
    }
    return { files, zipName: Util.baseName(entries[0].name) + '_paginas' };
  },
});

/* ---------- Organizar ---------- */
App.register({
  id: 'organizar', cat: 'Organizar', icon: '▦', name: 'Organizar PDF',
  desc: 'Reordene arrastando, gire, exclua e insira páginas em branco. Aceita vários PDFs.',
  accept: 'pdf', workspace: 'pages', action: 'Salvar PDF',
  pages: { reorder: true, rotate: true, del: true, blank: true, select: true, selectStyle: 'keep' },
  options: [
    { id: 'nome', label: 'Nome do arquivo final', type: 'text', default: '', placeholder: 'automático', hint: 'Vazio = nome do primeiro PDF + "_organizado".' },
  ],
  validate({ items }) { if (!items.length) return 'Não há páginas.'; },
  async run({ entries, items, vals, progress, cache }) {
    progress(0, 1, 'Montando PDF…');
    const first = items.find(i => !i.blank);
    return [{ name: outName(vals, first ? first.entry : entries[0], '_organizado'), blob: await Pdf.save(await Pdf.build(items, cache)) }];
  },
});

/* ---------- Girar ---------- */
App.register({
  id: 'girar', cat: 'Organizar', icon: '↻', name: 'Girar PDF',
  desc: 'Gire todas as páginas ou só algumas. Passe o mouse numa página para girá-la.',
  accept: 'pdf', multiple: false, workspace: 'pages', action: 'Salvar PDF',
  pages: { rotate: true, select: true, selectStyle: 'keep' },
  options: [nomeSaida],
  validate({ items }) { if (!items.some(i => i.rot)) return 'Gire pelo menos uma página (botões ↺ ↻).'; },
  async run({ entries, items, vals, progress, cache }) {
    progress(0, 1, 'Montando PDF…');
    return [{ name: outName(vals, entries[0], '_girado'), blob: await Pdf.save(await Pdf.build(items, cache)) }];
  },
});
