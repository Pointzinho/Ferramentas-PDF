'use strict';
/*
 * Diário Oficial: lê os comentários do PDF, acha o protocolo de cada ato comentado
 * e recorta só as páginas necessárias.
 *
 * Regras (layout do DOE-RS):
 *  - cada ato começa com uma linha "Protocolo: NNNNNNNNNNNNN";
 *  - o protocolo de um comentário é o último "Protocolo:" acima da marcação
 *    (ou dentro dela, no caso de retângulos), procurando nas páginas anteriores se preciso;
 *  - as páginas vêm do próprio comentário "(p. 24-25)"; sem isso, vão do protocolo
 *    até o próximo protocolo.
 */

const DOE_MARKS = new Set(['Highlight', 'Underline', 'Square', 'Circle', 'StrikeOut', 'Squiggly', 'Text', 'FreeText', 'Ink', 'Polygon', 'PolyLine', 'Line']);
const PROT_RE = /Protocolo:\s*(\d{8,})/i;

/** Linhas de texto da página (agrupa itens pela altura), com y em coordenadas do PDF (0 = rodapé). */
async function doeLines(pg) {
  const tc = await pg.getTextContent();
  const rows = [];
  for (const it of tc.items) {
    if (!it.str) continue;
    const y = it.transform[5];
    let r = rows.find(r => Math.abs(r.y - y) < 2.5);
    if (!r) rows.push(r = { y, parts: [] });
    r.parts.push([it.transform[4], it.str]);
  }
  rows.sort((a, b) => b.y - a.y);
  return rows.map(r => ({ y: r.y, text: r.parts.sort((a, b) => a[0] - b[0]).map(p => p[1]).join(' ').replace(/\s+/g, ' ').trim() }));
}

async function doeProtocols(doc, n, cache) {
  if (!cache.has(n)) {
    const pg = await doc.getPage(n);
    const h = pg.view[3] - pg.view[1];
    const lines = await doeLines(pg);
    const prots = [];
    // primeira linha de conteúdo (pula o cabeçalho "Porto Alegre, ... Diário Oficial Nº")
    const content = lines.filter(l => h - l.y > 40 && !/Diário Oficial N/i.test(l.text));
    const firstY = content.length ? content[0].y : null;
    for (const l of lines) { const m = PROT_RE.exec(l.text); if (m) prots.push({ page: n, y: l.y, num: m[1], first: firstY !== null && l.y >= firstY - 1 }); }
    cache.set(n, { prots, h });
  }
  return cache.get(n);
}

function parseComment(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  const m = /\(\s*p(?:ág(?:s|inas?)?|g|s)?\.?\s*(\d+)\s*(?:(?:-|–|a|até)\s*(\d+))?\s*\)/i.exec(t);
  const orgao = t.split(/\s+[-–]\s+|_/)[0].trim();
  return { text: t, orgao, from: m ? +m[1] : null, to: m ? +(m[2] || m[1]) : null };
}

/** Lê todos os comentários e monta as linhas da tabela. */
async function doeAnalyze(entry, onProgress) {
  const d = await entry.js();
  const cache = new Map();
  const rows = [];
  for (let n = 1; n <= d.numPages; n++) {
    if (onProgress && n % 10 === 0) onProgress(n, d.numPages);
    const pg = await d.getPage(n);
    const annots = await pg.getAnnotations();
    for (const a of annots) {
      if (!DOE_MARKS.has(a.subtype) || a.inReplyTo) continue;
      const text = ((a.contentsObj && a.contentsObj.str) || a.contents || '').trim();
      if (!text) continue; // marcações de apoio (sem texto) são ignoradas
      const author = (a.titleObj && a.titleObj.str) || a.title || '';
      const [, y1, , y2] = a.rect; // y2 = topo da marcação
      // protocolo: último acima (ou até 15pt dentro do topo); senão, o primeiro dentro da marcação; senão, páginas anteriores
      let prot = null;
      const here = (await doeProtocols(d, n, cache)).prots;
      const above = here.filter(p => p.y >= y2 - 15);
      if (above.length) prot = above[above.length - 1];
      else {
        const inside = here.filter(p => p.y <= y2 && p.y >= y1);
        if (inside.length) prot = inside[0];
      }
      for (let k = n - 1; !prot && k >= 1 && k >= n - 30; k--) {
        const ps = (await doeProtocols(d, k, cache)).prots;
        if (ps.length) prot = ps[ps.length - 1];
      }
      const c = parseComment(text);
      let from = c.from, to = c.to, auto = false;
      if (!from || from < 1 || to > d.numPages || to < from) {
        // sem "(p. X-Y)" no comentário: vai do protocolo até o próximo protocolo
        auto = true;
        from = prot ? prot.page : n;
        to = from;
        let found = false;
        for (let k = from; k <= Math.min(d.numPages, from + 40) && !found; k++) {
          const info = await doeProtocols(d, k, cache);
          for (const p of info.prots) {
            if (prot && k === prot.page && p.y >= prot.y) continue; // o próprio ou anteriores
            // próximo protocolo é a primeira linha da página => o ato atual acabou na anterior
            to = p.first && k > from ? k - 1 : k;
            found = true; break;
          }
          if (!found) to = k;
        }
        to = Math.max(to, n);
      }
      rows.push({ id: rows.length + 1, use: true, page: n, kind: a.subtype, author, comment: c.text, orgao: c.orgao, protocolo: prot ? prot.num : '', range: from === to ? String(from) : `${from}-${to}`, auto });
    }
  }
  return { rows, pages: d.numPages };
}

function copyText(t) {
  if (navigator.clipboard && window.isSecureContext !== false) return navigator.clipboard.writeText(t).catch(() => legacyCopy(t));
  legacyCopy(t); return Promise.resolve();
}
function legacyCopy(t) {
  const ta = el('textarea', { style: { position: 'fixed', opacity: '0' } }); ta.value = t;
  document.body.append(ta); ta.select(); try { document.execCommand('copy'); } catch {} ta.remove();
}
function flash(btn, txt = 'Copiado!') { const o = btn.textContent; btn.textContent = txt; setTimeout(() => (btn.textContent = o), 1200); }

App.register({
  id: 'diario-oficial', cat: 'Diário Oficial', icon: '§', name: 'Recortar comentados',
  desc: 'Lê os comentários do Diário Oficial, mostra o protocolo de cada ato comentado e recorta só as páginas dele.',
  accept: 'pdf', multiple: false, workspace: 'custom', action: 'Gerar PDFs',
  options: [
    { id: 'saida', label: 'Resultado', type: 'select', default: 'separados', choices: [['separados', 'Um PDF por comentário'], ['unico', 'Um PDF com todos'], ['lista', 'Só a lista de protocolos']] },
    { id: 'lista', label: 'Incluir lista de protocolos (.csv para Excel)', type: 'checkbox', default: true, showIf: v => v.saida !== 'lista' },
    { id: 'padrao', label: 'Nome dos arquivos', type: 'text', default: '{comentario}', advanced: true, showIf: v => v.saida === 'separados',
      hint: 'Variáveis: {comentario}, {protocolo}, {orgao}, {paginas}, {n}. Barras "/" viram "-".' },
    { id: 'semComentarios', label: 'Tirar os comentários dos PDFs gerados', type: 'checkbox', default: false, advanced: true, showIf: v => v.saida !== 'lista' },
  ],
  async renderWork({ entry, state, clearResults, setStatus }) {
    setStatus('Lendo comentários…');
    const { rows, pages } = await doeAnalyze(entry, (n, t) => setStatus(`Lendo comentários… página ${n} de ${t}`));
    setStatus(rows.length ? '' : '');
    state.custom = { rows, pages };
    if (!rows.length) return el('div', { class: 'empty-note', style: { padding: '30px', textAlign: 'center' } },
      'Nenhum comentário com texto foi encontrado neste PDF.', el('br'), 'Marcações sem texto (só realce ou sublinhado) são ignoradas.');

    const tbody = el('tbody');
    const draw = () => tbody.replaceChildren(...rows.map(r => {
      const copyBtn = el('button', { class: 'btn sec mini', title: 'Copiar protocolo', disabled: !r.protocolo, onclick: ev => copyText(r.protocolo).then(() => flash(ev.target, '✓')) }, '⧉');
      return el('tr', { class: r.use ? '' : 'off' },
        el('td', {}, el('input', { type: 'checkbox', checked: r.use, onchange: ev => { r.use = ev.target.checked; ev.target.closest('tr').classList.toggle('off', !r.use); clearResults(); } })),
        el('td', { class: 'dcom' }, r.comment, el('div', { class: 'dsub' }, `${r.author || 'sem autor'} · página ${r.page}`)),
        el('td', {}, el('div', { class: 'dprot' },
          el('input', { class: 'ffield mono', value: r.protocolo, placeholder: 'não encontrado', oninput: ev => { r.protocolo = ev.target.value.trim(); copyBtn.disabled = !r.protocolo; clearResults(); } }), copyBtn)),
        el('td', {}, el('input', { class: 'ffield mono pg', value: r.range, title: r.auto ? 'Detectado pelo próximo protocolo (o comentário não informa as páginas)' : 'Tirado do comentário',
          oninput: ev => { r.range = ev.target.value; r.auto = false; clearResults(); } }), r.auto && el('div', { class: 'dsub warn' }, 'detectado')));
    }));
    draw();
    const all = el('button', { class: 'btn sec', onclick: ev => {
      const t = rows.filter(r => r.use && r.protocolo).map(r => r.protocolo).join('\n');
      copyText(t).then(() => flash(ev.target, 'Protocolos copiados!'));
    } }, 'Copiar todos os protocolos');
    return el('div', {},
      el('div', { class: 'bar', style: { marginBottom: '8px' } },
        el('span', { class: 'info' }, `${rows.length} comentário(s) em ${pages} páginas · confira protocolo e páginas antes de gerar`),
        el('span', { class: 'sp' }), all),
      el('div', { class: 'dwrap' }, el('table', { class: 'dtable' },
        el('thead', {}, el('tr', {}, el('th', {}, ''), el('th', {}, 'Comentário'), el('th', {}, 'Protocolo'), el('th', {}, 'Páginas'))),
        tbody)));
  },
  validate({ state }) {
    if (!state.custom || !state.custom.rows.length) return 'Este PDF não tem comentários para recortar.';
    const sel = state.custom.rows.filter(r => r.use);
    if (!sel.length) return 'Marque pelo menos um comentário.';
    for (const r of sel) {
      try { if (!Util.parsePages(r.range, state.custom.pages).length) throw 0; }
      catch { return `Páginas inválidas em "${r.comment}".`; }
    }
  },
  async run({ entries, vals: v, state, progress, cache }) {
    const e = entries[0], total = state.custom.pages;
    const sel = state.custom.rows.filter(r => r.use);
    const clean = s => Util.sanitize(String(s).replace(/[\\/]/g, '-'));
    const files = [];
    const names = new Map();
    const strip = async doc => {
      if (!v.semComentarios) return doc;
      const L = await Libs.pdflib();
      for (const p of doc.getPages()) p.node.delete(L.PDFName.of('Annots'));
      return doc;
    };
    const itemsOf = r => Util.parsePages(r.range, total).map(n => ({ entry: e, pageNo: n, rot: 0 }));
    if (v.saida === 'separados') {
      for (let i = 0; i < sel.length; i++) {
        const r = sel[i];
        progress(i, sel.length, `Recortando ${r.comment}…`);
        let name = Util.fillName(String(v.padrao || '{comentario}').replace(/\{(comentario|protocolo|orgao|paginas)\}/g, (m, k) => clean(k === 'comentario' ? r.comment : k === 'protocolo' ? r.protocolo : k === 'orgao' ? r.orgao : 'p' + r.range)), { n: Util.pad(i + 1, String(sel.length).length) });
        names.set(r, name + '.pdf');
        files.push({ name: name + '.pdf', blob: await Pdf.save(await strip(await Pdf.build(itemsOf(r), cache))) });
      }
    } else if (v.saida === 'unico') {
      progress(0, 1, 'Montando PDF…');
      const seen = new Set(), items = [];
      for (const r of sel) for (const it of itemsOf(r)) if (!seen.has(it.pageNo)) { seen.add(it.pageNo); items.push(it); }
      items.sort((a, b) => a.pageNo - b.pageNo);
      const name = clean(Util.baseName(e.name)) + '_comentados.pdf';
      sel.forEach(r => names.set(r, name));
      files.push({ name, blob: await Pdf.save(await strip(await Pdf.build(items, cache))) });
    }
    if (v.saida === 'lista' || v.lista) {
      const q = s => '"' + String(s ?? '').replace(/"/g, '""') + '"';
      const head = ['Comentário', 'Órgão', 'Protocolo', 'Páginas', 'Autor'].concat(v.saida === 'lista' ? [] : ['Arquivo']);
      const lines = [head.map(q).join(';')].concat(sel.map(r => [r.comment, r.orgao, r.protocolo ? '="' + r.protocolo + '"' : '', r.range, r.author].concat(v.saida === 'lista' ? [] : [names.get(r)]).map(q).join(';')));
      files.push({ name: clean(Util.baseName(e.name)) + '_protocolos.csv', blob: new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }) });
    }
    const semProt = sel.filter(r => !r.protocolo).length;
    return { files, zipName: Util.baseName(e.name) + '_recortes', note: semProt ? `${semProt} comentário(s) sem protocolo encontrado.` : '' };
  },
});
