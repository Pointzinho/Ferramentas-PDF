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
  // "(p. 4-2146 | Do pdf: 248-2390)": páginas do DOE para o rodapé e páginas do PDF para o recorte
  const m = /\(\s*p(?:ág(?:s|inas?)?|g|s)?\.?\s*(\d+)\s*(?:(?:-|–|a|até)\s*(\d+))?\s*(?:\)|\|)/i.exec(t);
  const pdf = /do\s+pdf\s*:?\s*(\d+)\s*(?:(?:-|–|a|até)\s*(\d+))?/i.exec(t);
  const orgao = t.split(/\s+[-–]\s+|_/)[0].trim();
  const doePag = pdf && m ? (m[2] && m[2] !== m[1] ? `${m[1]}-${m[2]}` : m[1]) : '';
  const src = pdf || m;
  return { text: t, orgao, doePag, from: src ? +src[1] : null, to: src ? +(src[2] || src[1]) : null };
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
      let from = c.from, to = c.to, auto = false, doePag = c.doePag;
      // PDF com várias edições juntas: "(p. 4-367) - 4ª Edição" são páginas do DOE daquela edição, não do PDF.
      // Se o ato (protocolo/comentário) não está dentro dessas páginas, desloca o intervalo para começar nele.
      // (o ato começa na página do protocolo; sem protocolo, vale a página do comentário se estiver fora do intervalo)
      const inicio = prot ? prot.page : n;
      if (from && !c.doePag && to >= from && (prot ? inicio !== from : !(inicio >= from && inicio <= to))) {
        const desl = inicio - from;
        doePag = from === to ? String(from) : `${from}-${to}`;
        from += desl; to = Math.min(d.numPages, to + desl);
      }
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
        to = Math.max(to, n, from);
      }
      rows.push({ id: rows.length + 1, use: true, page: n, kind: a.subtype, author, comment: c.text, orgao: c.orgao, protocolo: prot ? prot.num : '', protPage: prot ? prot.page : null, doePag, range: from === to ? String(from) : `${from}-${to}`, auto });
    }
  }
  return { rows, pages: d.numPages, data: await doeDate(d, entry.name) };
}

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
/** Data da edição ("14-12-2026"): cabeçalho da 1ª página ou, se não achar, o nome do arquivo. */
async function doeDate(d, fileName) {
  for (let n = 1; n <= Math.min(3, d.numPages); n++) {
    for (const l of await doeLines(await d.getPage(n))) {
      const m = /(\d{1,2})\s+de\s+([a-zç]+)\s+de\s+(\d{4})/i.exec(l.text);
      const mes = m && MESES.indexOf(m[2].toLowerCase()) + 1;
      if (mes) return `${Util.pad(m[1], 2)}-${Util.pad(mes, 2)}-${m[3]}`;
    }
  }
  const f = /(\d{2})[-_.](\d{2})[-_.](\d{4})/.exec(fileName);
  return f ? `${f[1]}-${f[2]}-${f[3]}` : '';
}

/** Texto para nome de arquivo no padrão do setor: sem acentos, espaços viram "_". */
function doeSlug(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[\\/]/g, '-').replace(/\s+[-–]\s+/g, '_').replace(/[ºª°]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '_').replace(/_+/g, '_').replace(/^[_.-]+|[_.-]+$/g, '');
}
/** Monta o nome: DOE_{data}_p.{paginas}_{comentario} */
function doeFileName(pattern, r, data, n) {
  const [a, b] = String(r.doePag || r.range).split(/\s*-\s*/).map(x => parseInt(x, 10)); // páginas do DOE
  const pag = Util.pad(a, 3) + (b && b !== a ? '-' + Util.pad(b, 3) : '');
  const semPag = r.comment.replace(/\s*\(\s*p[^)]*\)/i, '');
  const vars = {
    data, paginas: pag, protocolo: r.protocolo, orgao: doeSlug(r.orgao), n,
    comentario: doeSlug(semPag.replace(/\s+[-–]\s+Base\s+Access\s*$/i, '')),
    descricao: doeSlug(semPag.replace(/\s+[-–]\s+Base\s+Access\s*$/i, '').replace(/^[^-–]+[-–]\s*/, '')),
    original: doeSlug(r.comment),
  };
  const out = String(pattern || '').replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
  return Util.sanitize(out.replace(/_+/g, '_').replace(/^_|_$/g, '')) || 'DOE_' + n;
}

/** Comentários que não precisam de PDF (ex.: Afastamento/Afastamentos). */
const semAcento = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const doeEhBoletim = r => /\bboletim\b/i.test(r.comment || '');
function doeSemPdf(r, v) {
  const keys = String(v.semPdf || '').split(/[,;]/).map(k => semAcento(k).trim()).filter(Boolean);
  const c = semAcento(r.comment);
  return keys.some(k => c.includes(k));
}

const DOE_BUSCA = prot => {
  const d = new Date(), hoje = `${d.getFullYear()}-${Util.pad(d.getMonth() + 1, 2)}-${Util.pad(d.getDate(), 2)}`;
  return `https://diariooficial.rs.gov.br/resultado?dataIni=1935-06-01&dataFim=${hoje}&tipoDiario=doe&queryString=${encodeURIComponent(prot)}&forceFilter=true&page=1`;
};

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
    { id: 'semPdf', label: 'Não gerar PDF para comentários com', type: 'text', default: 'Afastamento', showIf: v => v.saida !== 'lista',
      hint: 'Palavras separadas por vírgula (maiúsculas e acentos não importam). Eles continuam na lista de protocolos.' },
    { id: 'rtf', label: 'RTF para o Folio Views', type: 'select', default: 'unico', choices: [['unico', 'Um RTF com todos os atos (importa de uma vez)'], ['separados', 'Um RTF por ato'], ['nao', 'Não gerar']],
      hint: 'Já sai no formato da base Leis e Normas: cabeçalho preenchido (NDoc), título, assinatura e tabelas. Confira os campos do Folio em cada ato antes de gerar.' },
    { id: 'rodape', label: 'Linha final do RTF', type: 'text', default: '(Publicado no DOE em {data}, p. {paginas})', advanced: true, showIf: v => v.rtf !== 'nao',
      hint: 'Variáveis: {data} (14/12/2026), {paginas} (101-103), {protocolo}. Vazio = sem linha final.' },
    { id: 'listas', label: 'Lista de protocolos', type: 'select', default: 'ambos', choices: [['ambos', 'CSV (Excel) e TXT'], ['csv', 'Só CSV (Excel)'], ['txt', 'Só TXT'], ['nenhuma', 'Não gerar']] },
    { id: 'nomeArq', label: 'Nome dos arquivos', type: 'text', default: 'DOE_{data}_p.{paginas}_{comentario}', advanced: true, showIf: v => v.saida === 'separados',
      hint: 'Variáveis: {data} (14-12-2026), {paginas} (101-103), {comentario} (sem o "(p. …)"), {descricao} (sem o órgão), {orgao}, {protocolo}, {n}.' },
    { id: 'semComentarios', label: 'Tirar os comentários dos PDFs gerados', type: 'checkbox', default: false, advanced: true, showIf: v => v.saida !== 'lista' },
  ],
  async renderWork({ entry, state, vals: opts, clearResults, setStatus }) {
    setStatus('Lendo comentários…');
    const { rows, pages, data } = await doeAnalyze(entry, (n, t) => setStatus(`Lendo comentários… página ${n} de ${t}`));
    setStatus(rows.length ? '' : '');
    state.custom = { rows, pages, data };
    if (!rows.length) return el('div', { class: 'empty-note', style: { padding: '30px', textAlign: 'center' } },
      'Nenhum comentário com texto foi encontrado neste PDF.', el('br'), 'Marcações sem texto (só realce ou sublinhado) são ignoradas.');

    const tbody = el('tbody');
    // campos do Folio (cabeçalho, origem, título): sugeridos a partir do texto do ato, editáveis
    const d = await entry.js();
    const folioFields = r => {
      const f = r.folio ||= { cabecalho: '', origem: '', titulo: '', carregando: true };
      const inp = (k, ph, cls, area) => el(area ? 'textarea' : 'input', { class: 'ffield ' + (cls || ''), value: f[k], rows: area ? 2 : null, placeholder: f.carregando ? 'carregando…' : ph,
        oninput: ev => { f[k] = ev.target.value; f.editado = true; clearResults(); } });
      const pagRtf = el('label', {}, 'Páginas do RTF', el('input', { class: 'ffield mono', value: f.paginasRtf || '', placeholder: 'ato inteiro — ou ex.: 248-250, 260',
        title: 'Páginas do PDF que entram no RTF (independente do recorte em PDF). Vazio = do protocolo até o próximo ato.',
        oninput: ev => { f.paginasRtf = ev.target.value; clearResults(); } }));
      if (doeEhBoletim(r)) return el('div', { class: 'folio' },
        el('label', {}, 'Boletim (vai para a base de boletins)', inp('cabecalho', 'Ex: BOLETIM  196 - 2026')), pagRtf,
        f.erro && el('div', { class: 'dsub warn' }, f.erro));
      return el('div', { class: 'folio' },
        el('div', { class: 'frow2' }, el('label', {}, 'Cabeçalho', inp('cabecalho', 'Ex: Portaria 236')), el('label', { class: 'or' }, 'Origem', inp('origem', 'SEMA'))),
        el('label', {}, 'Título', inp('titulo', 'Ex: Portaria SEMA N. 236, de 4 de dezembro de 2026.', '', true)),
        el('label', {}, 'Páginas do RTF', el('input', { class: 'ffield mono', value: f.paginasRtf || '', placeholder: 'ato inteiro — ou ex.: 248-250, 260',
          title: 'Páginas do PDF que entram no RTF (independente do recorte em PDF). Vazio = do protocolo até o próximo ato.',
          oninput: ev => { f.paginasRtf = ev.target.value; clearResults(); } })),
        f.erro && el('div', { class: 'dsub warn' }, f.erro));
    };
    (async () => {
      for (const r of rows) {
        if (!r.protocolo) { r.folio = { cabecalho: '', origem: r.orgao, titulo: '', erro: 'Sem protocolo: preencha os campos à mão.' }; continue; }
        try {
          const info = await doeActInfo(d, r, data);
          r.info = info;
          const old = r.folio || {};
          if (!old.editado) r.folio = { cabecalho: info ? info.cabecalho : '', origem: info ? info.origem : r.orgao, titulo: info ? info.titulo : '', paginasRtf: old.paginasRtf || '', erro: info ? '' : 'Texto do ato não encontrado no PDF.' };
        } catch (err) { r.folio = { cabecalho: '', origem: r.orgao, titulo: '', erro: 'Erro ao ler o ato: ' + err.message }; }
        draw();
      }
    })();
    const draw = () => tbody.replaceChildren(...rows.map(r => {
      const copyBtn = el('button', { class: 'btn sec mini', title: 'Copiar protocolo', disabled: !r.protocolo, onclick: ev => copyText(r.protocolo).then(() => flash(ev.target, '✓')) }, '⧉');
      const doeBtn = el('a', { class: 'btn sec mini doe' + (r.protocolo ? '' : ' disabled'), title: 'Abrir no site do Diário Oficial', target: '_blank', rel: 'noopener', href: r.protocolo ? DOE_BUSCA(r.protocolo) : null }, 'DOE ↗');
      return el('tr', { class: r.use ? '' : 'off' },
        el('td', {}, el('input', { type: 'checkbox', checked: r.use, onchange: ev => { r.use = ev.target.checked; ev.target.closest('tr').classList.toggle('off', !r.use); clearResults(); } })),
        el('td', { class: 'dcom' }, r.comment, el('div', { class: 'dsub' }, `${r.author || 'sem autor'} · página ${r.page}`,
          opts.saida !== 'lista' && doeSemPdf(r, opts) && el('span', { class: 'tag' }, 'sem PDF')),
          opts.rtf !== 'nao' && (!doeSemPdf(r, opts) || doeEhBoletim(r)) && folioFields(r)),
        el('td', {}, el('div', { class: 'dprot' },
          el('input', { class: 'ffield mono', value: r.protocolo, placeholder: 'não encontrado', oninput: ev => { r.protocolo = ev.target.value.trim(); copyBtn.disabled = !r.protocolo; doeBtn.classList.toggle('disabled', !r.protocolo); if (r.protocolo) doeBtn.href = DOE_BUSCA(r.protocolo); else doeBtn.removeAttribute('href'); clearResults(); } }), copyBtn, doeBtn)),
        el('td', {}, el('input', { class: 'ffield mono pg', value: r.range, title: r.auto ? 'Detectado pelo próximo protocolo (o comentário não informa as páginas)' : 'Tirado do comentário',
          oninput: ev => { r.range = ev.target.value; r.auto = false; clearResults(); } }), r.auto && el('div', { class: 'dsub warn' }, 'detectado'), !r.auto && r.doePag && r.doePag !== r.range && el('div', { class: 'dsub' }, `páginas do PDF · DOE p. ${r.doePag}`)));
    }));
    draw();
    state.custom.redraw = draw;
    const all = el('button', { class: 'btn sec', onclick: ev => {
      const t = rows.filter(r => r.use && r.protocolo).map(r => r.protocolo).join('\n');
      copyText(t).then(() => flash(ev.target, 'Protocolos copiados!'));
    } }, 'Copiar todos os protocolos');
    return el('div', {},
      el('div', { class: 'bar', style: { marginBottom: '8px' } },
        el('span', { class: 'info' }, `DOE de ${data ? data.replace(/-/g, '/') : '?'} · ${rows.length} comentário(s) em ${pages} páginas · confira protocolo e páginas antes de gerar`),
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
    const e = entries[0], total = state.custom.pages, data = state.custom.data;
    const sel = state.custom.rows.filter(r => r.use);
    const base = data ? 'DOE_' + data : Util.sanitize(Util.baseName(e.name));
    const files = [];
    const names = new Map();
    const strip = async doc => {
      if (!v.semComentarios) return doc;
      const L = await Libs.pdflib();
      for (const p of doc.getPages()) p.node.delete(L.PDFName.of('Annots'));
      return doc;
    };
    const itemsOf = r => Util.parsePages(r.range, total).map(n => ({ entry: e, pageNo: n, rot: 0 }));
    // RTF para o Folio
    const rtfNames = new Map();
    if (v.rtf && v.rtf !== 'nao') {
      const d = await e.js();
      const pattern = v.nomeArq || 'DOE_{data}_p.{paginas}_{comentario}';
      const alvo = sel.filter(r => !doeSemPdf(r, v) || doeEhBoletim(r)); // boletim sempre gera o RTF da base de boletins
      let doc = new FolioRtf();
      for (let i = 0; i < alvo.length; i++) {
        const r = alvo[i];
        progress(i, alvo.length, `Montando RTF: ${r.comment}…`);
        const f = r.folio || {};
        let info = r.info || await doeActInfo(d, r, data);
        // na leitura inicial só as primeiras 40 páginas; ato mais longo (tabelas enormes) é lido inteiro agora
        if (info && info.truncado && !(f.paginasRtf || '').trim()) {
          progress(i, alvo.length, `Montando RTF: ${r.comment} (ato longo, lendo todas as páginas)…`);
          info = (await doeActInfo(d, r, data, null, d.numPages)) || info;
        }
        if ((f.paginasRtf || '').trim()) {
          const pgs = Util.parsePages(f.paginasRtf, total);
          if (!pgs.length) throw new Error(`Páginas do RTF inválidas em "${r.comment}".`);
          const sub = await doeActInfo(d, r, data, pgs);
          if (sub) info = { ...(info || {}), paras: sub.paras, tituloIndex: sub.tituloIndex, cabecalho: (info && info.cabecalho) || sub.cabecalho, origem: (info && info.origem) || sub.origem, titulo: (info && info.titulo) || sub.titulo };
        }
        if (!info) continue;
        if (info.boletim) {
          // base de boletins: sempre um RTF por boletim, no formato dela
          const m = /(\d+)\s*-\s*(\d{4})/.exec((f.cabecalho || '').trim());
          const bol = m ? { num: +m[1], ano: +m[2] } : info.boletim;
          const bd = new BoletimRtf();
          bd.addBoletim({ num: bol.num, ano: bol.ano, paras: info.paras, tituloIndex: info.tituloIndex, rodape: doeRodape(v.rodape, r, data) });
          const name = doeNomeBoletim(r, data, bol) + '.rtf';
          files.push({ name, blob: bd.toBlob(), rtfDoc: bd }); rtfNames.set(r, name);
          continue;
        }
        doc.addAct({ cabecalho: (f.cabecalho || '').trim() || info.cabecalho, origem: (f.origem || '').trim() || info.origem || r.orgao, titulo: (f.titulo || '').trim() || info.titulo || doeTituloReserva(info, r, data), data,
          paras: info.paras, tituloIndex: info.tituloIndex, rodape: doeRodape(v.rodape, r, data) });
        if (v.rtf === 'separados') {
          const name = doeFileName(pattern, r, data, Util.pad(i + 1, String(alvo.length).length)) + '.rtf';
          files.push({ name, blob: doc.toBlob(), rtfDoc: doc }); rtfNames.set(r, name); doc = new FolioRtf();
        } else rtfNames.set(r, base + '_folio.rtf');
      }
      if (v.rtf === 'unico' && rtfNames.size) files.push({ name: base + '_folio.rtf', blob: doc.toBlob(), rtfDoc: doc });
    }
    if (v.saida === 'separados') {
      const pattern = v.nomeArq || 'DOE_{data}_p.{paginas}_{comentario}';
      for (let i = 0; i < sel.length; i++) {
        const r = sel[i];
        if (doeSemPdf(r, v)) continue;
        progress(i, sel.length, `Recortando ${r.comment}…`);
        const name = doeFileName(pattern, r, data, Util.pad(i + 1, String(sel.length).length)) + '.pdf';
        names.set(r, name);
        files.push({ name, blob: await Pdf.save(await strip(await Pdf.build(itemsOf(r), cache))) });
      }
    } else if (v.saida === 'unico') {
      progress(0, 1, 'Montando PDF…');
      const seen = new Set(), items = [];
      for (const r of sel) if (!doeSemPdf(r, v)) for (const it of itemsOf(r)) if (!seen.has(it.pageNo)) { seen.add(it.pageNo); items.push(it); }
      items.sort((a, b) => a.pageNo - b.pageNo);
      const name = base + '_comentados.pdf';
      sel.forEach(r => { if (!doeSemPdf(r, v)) names.set(r, name); });
      if (!items.length) throw new Error('Todos os comentários marcados estão na lista "Não gerar PDF".');
      files.push({ name, blob: await Pdf.save(await strip(await Pdf.build(items, cache))) });
    }
    const listas = v.saida === 'lista' && v.listas === 'nenhuma' ? 'ambos' : v.listas;
    const comArq = v.saida !== 'lista';
    if (listas === 'csv' || listas === 'ambos') {
      const q = s => '"' + String(s ?? '').replace(/"/g, '""') + '"';
      const head = ['Comentário', 'Órgão', 'Protocolo', 'Páginas', 'Autor', 'Link DOE'].concat(comArq ? ['Arquivo'] : []);
      const lines = [head.map(q).join(';')].concat(sel.map(r => [r.comment, r.orgao, r.protocolo ? '="' + r.protocolo + '"' : '', r.range, r.author, r.protocolo ? DOE_BUSCA(r.protocolo) : '']
        .concat(comArq ? [names.get(r) || '(sem PDF)'] : []).map(q).join(';')));
      files.push({ name: base + '_protocolos.csv', blob: new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }) });
    }
    if (listas === 'txt' || listas === 'ambos') {
      const out = [`Diário Oficial ${data ? data.replace(/-/g, '/') : ''} · ${sel.length} ato(s) comentado(s)`, ''];
      for (const r of sel) {
        out.push(r.protocolo || '(protocolo não encontrado)', `  ${r.comment}`, `  Páginas: ${r.range}` + (comArq ? `  ·  Arquivo: ${names.get(r) || '(sem PDF)'}` : ''));
        if (r.protocolo) out.push(`  ${DOE_BUSCA(r.protocolo)}`);
        out.push('');
      }
      out.push('Só os números:', ...sel.filter(r => r.protocolo).map(r => r.protocolo));
      files.push({ name: base + '_protocolos.txt', blob: new Blob(['﻿' + out.join('\r\n')], { type: 'text/plain;charset=utf-8' }) });
    }
    if (!files.length) throw new Error('Nada para gerar: escolha uma lista ou um tipo de PDF.');
    const semProt = sel.filter(r => !r.protocolo).length;
    const semRtf = v.rtf && v.rtf !== 'nao' ? sel.filter(r => !doeSemPdf(r, v) && !rtfNames.has(r)).length : 0;
    files.sort((a, b) => (a.name > b.name) - (a.name < b.name));
    return { files, zipName: base + '_recortes', note: [semProt ? `${semProt} comentário(s) sem protocolo encontrado.` : '', semRtf ? `${semRtf} RTF não gerado(s): texto do ato não encontrado.` : ''].filter(Boolean).join(' ') };
  },
});
