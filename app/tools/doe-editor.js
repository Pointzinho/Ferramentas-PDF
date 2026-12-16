'use strict';
/* Editor do RTF do Folio: mostra os atos como vão para a base e deixa ajustar
 * antes de baixar — texto, negrito/itálico, estilo (Normal, Título 1, Título 2,
 * Assinatura), alinhamento e, principalmente, parágrafo × quebra de linha (↵).
 * Enter = novo parágrafo · Shift+Enter = quebra de linha. */

const ED_ESTILOS = [
  ['normal', 'Nível normal'], ['titulo1', 'Título 1'], ['titulo2', 'Título 2 (subtítulos)'], ['anexo', 'Anexo'], ['subtitulo', 'Subtítulo (boletins)'], ['alteracao', 'Alteração'], ['assinatura', 'Assinatura'],
  ['tabela', 'Linha da tabela (vazia)'], ['rodape', 'Rodapé (Publicado no DOE…)'],
];
const ED_AL = { ql: 'left', qc: 'center', qj: 'justify' }; // sem valor = herda o alinhamento do estilo
const ED_AL_INV = { left: 'ql', start: 'ql', center: 'qc', justify: 'qj' };
const ED_HERDA = new Set(['titulo1', 'titulo2', 'anexo', 'assinatura', 'subtitulo', 'alteracao']); // estilos que já são centralizados

function abrirEditorRtf(doc, titulo, onSave) {
  try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch (e) { /* ok */ }
  const tabelas = [];
  const historico = [];

  /* ---------- modelo → tela ---------- */
  const runsHtml = (host, runs) => {
    for (const r of runs || []) {
      if (r.br) { host.append(el('span', { class: 'ed-lb', contenteditable: 'false' }, '↵'), document.createElement('br')); continue; }
      let n = document.createTextNode(r.text);
      if (r.italic) { const i = document.createElement('i'); i.append(n); n = i; }
      if (r.bold) { const b = document.createElement('b'); b.append(n); n = b; }
      host.append(n);
    }
    if (!host.childNodes.length || host.lastChild.nodeName === 'BR') host.append(document.createElement('br'));
  };
  const blocoEl = b => {
    if (b.t === 'table') {
      const k = tabelas.push(b) - 1;
      const t = el('table');
      b.table.rows.forEach((row, ri) => {
        const tr = el('tr');
        row.cells.forEach((c, ci) => {
          if (c.vcont) return;
          let span = 1; // mesclagem vertical: conta as células de baixo que continuam esta
          for (let k2 = ri + 1; k2 < b.table.rows.length; k2++) {
            const d = b.table.rows[k2].cells.find(x => Math.abs(x.x0 - c.x0) < 1.5 && Math.abs(x.x1 - c.x1) < 1.5);
            if (d && d.vcont) span++; else break;
          }
          const td = el('td', { contenteditable: 'true', 'data-r': ri, 'data-c': ci, rowspan: span > 1 ? span : null, class: c.bold ? 'b' : '' });
          String(c.text || '').split('\n').forEach((ln, i) => { if (i) td.append(document.createElement('br')); td.append(ln); });
          if (c.fill) td.style.background = `rgb(${c.fill.map(v => Math.round(v)).join(',')})`;
          tr.append(td);
        });
        t.append(tr);
      });
      return el('div', { class: 'ed-tbl', contenteditable: 'false', 'data-t': k }, t);
    }
    const p = el('p', { 'data-st': b.st || 'normal' });
    if (!ED_HERDA.has(b.st) && ED_AL[b.al]) p.style.textAlign = ED_AL[b.al];
    runsHtml(p, b.runs);
    return p;
  };

  /* ---------- tela → modelo ---------- */
  const lerRuns = node => {
    const out = [];
    const walk = (n, b, i) => {
      if (n.nodeType === 3) { if (n.data) out.push({ text: n.data.replace(/ /g, ' '), bold: b, italic: i }); return; }
      if (n.nodeType !== 1) return;
      if (n.classList.contains('ed-lb')) return;
      if (n.nodeName === 'BR') { out.push({ br: true }); return; }
      const st = n.style || {};
      const b2 = b || /^(B|STRONG)$/.test(n.nodeName) || st.fontWeight === 'bold' || +st.fontWeight >= 600;
      const i2 = i || /^(I|EM)$/.test(n.nodeName) || st.fontStyle === 'italic';
      for (const c of n.childNodes) walk(c, b2, i2);
    };
    for (const c of node.childNodes) walk(c, false, false);
    while (out.length && out[out.length - 1].br) out.pop(); // <br> de preenchimento do navegador
    const m = [];
    for (const r of out) { const l = m[m.length - 1]; if (l && !l.br && !r.br && l.bold === r.bold && l.italic === r.italic) l.text += r.text; else m.push(r); }
    return m.filter(r => r.br || r.text);
  };
  const lerCorpo = body => {
    const blocks = [];
    for (const n of body.childNodes) {
      if (n.nodeType === 3) { if (n.data.trim()) blocks.push({ t: 'p', st: 'normal', al: 'ql', runs: [{ text: n.data }] }); continue; }
      if (n.nodeType !== 1) continue;
      if (n.classList.contains('ed-tbl')) {
        const b = tabelas[+n.dataset.t];
        n.querySelectorAll('td').forEach(td => {
          const c = b.table.rows[+td.dataset.r].cells[+td.dataset.c];
          c.text = td.innerText.replace(/ /g, ' ').replace(/\n+$/, '').trim();
          c.bold = td.classList.contains('b');
        });
        blocks.push(b); continue;
      }
      const st = n.dataset.st || 'normal';
      blocks.push({ t: 'p', st, al: ED_HERDA.has(st) ? 'qc' : (ED_AL_INV[n.style.textAlign] || ''), runs: lerRuns(n) });
    }
    return blocks;
  };

  /* ---------- montagem ---------- */
  const corpo = el('div', { class: 'ed-doc' });
  const atos = doc.acts.map((a, ai) => {
    const inp = (k, w) => el('input', { class: 'ed-in', value: a[k], style: { width: w }, oninput: ev => { a[k] = ev.target.value; } });
    const body = el('div', { class: 'ed-body', contenteditable: 'true', spellcheck: 'true' });
    a.blocks.forEach(b => body.append(blocoEl(b)));
    body.addEventListener('input', marcarQuebras);
    body.addEventListener('keydown', ev => { if (ev.key === 'Enter' && ev.shiftKey) { ev.preventDefault(); snap(); inserirQuebra(); } });
    const sec = el('section', { class: 'ed-ato' },
      a.boletim ? el('div', { class: 'ed-ndoc', style: { textAlign: 'center', borderColor: 'transparent' } }, inp('cabecalho', '60%'))
      : el('div', { class: 'ed-ndoc' },
        el('div', {}, inp('cabecalho', '55%'), el('span', { class: 'ed-tab' }, 'Data de Publicação no DO '), inp('data', '7.5em')),
        el('div', {}, el('span', {}, 'Origem '), inp('origem', '10em'))),
      body);
    corpo.append(sec);
    return { a, body };
  });

  function marcarQuebras(ev) {
    const body = ev ? ev.currentTarget : null;
    (body ? [body] : atos.map(x => x.body)).forEach(b => b.querySelectorAll('p br').forEach(br => {
      const p = br.parentElement.closest('p');
      const ultimo = p && !br.nextSibling;
      const prev = br.previousSibling;
      if (!ultimo && !(prev && prev.nodeType === 1 && prev.classList.contains('ed-lb'))) br.before(el('span', { class: 'ed-lb', contenteditable: 'false' }, '↵'));
    }));
    for (const x of atos) x.body.querySelectorAll('.ed-lb').forEach(s => { if (!s.nextSibling || s.nextSibling.nodeName !== 'BR') s.remove(); });
  }
  function inserirQuebra() {
    const sel = getSelection(); if (!sel.rangeCount) return;
    const r = sel.getRangeAt(0); r.deleteContents();
    const br = document.createElement('br'), lb = el('span', { class: 'ed-lb', contenteditable: 'false' }, '↵');
    r.insertNode(br); r.insertNode(lb);
    const p = br.parentElement.closest('p');
    if (p && !br.nextSibling) br.after(document.createElement('br'));
    const nr = document.createRange(); nr.setStartAfter(br); nr.collapse(true); sel.removeAllRanges(); sel.addRange(nr);
  }

  /* ---------- seleção e comandos ---------- */
  const blocosSel = () => {
    const sel = getSelection(); if (!sel.rangeCount) return [];
    const r = sel.getRangeAt(0);
    const all = atos.flatMap(x => [...x.body.children]).filter(n => n.nodeName === 'P');
    const hit = all.filter(p => r.intersectsNode(p));
    if (hit.length) return hit;
    const n = r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement;
    const p = n && n.closest('.ed-body > p'); return p ? [p] : [];
  };
  const snap = () => { historico.push(atos.map(x => x.body.innerHTML)); if (historico.length > 50) historico.shift(); };
  const desfazer = () => { const h = historico.pop(); if (h) atos.forEach((x, i) => { x.body.innerHTML = h[i]; }); };
  const estilo = v => { const ps = blocosSel(); if (!ps.length) return; snap(); ps.forEach(p => {
    p.dataset.st = v; p.style.textAlign = '';
  }); };
  const alinhar = v => { const ps = blocosSel(); if (!ps.length) return; snap(); ps.forEach(p => { p.style.textAlign = v; }); };
  const unir = () => {
    const ps = blocosSel(); if (ps.length < 2 && !(ps[0] && ps[0].querySelector('br + *, br:not(:last-child)'))) return;
    snap();
    const alvo = ps[0];
    // quebras de linha dentro viram espaço; parágrafos seguintes entram no primeiro
    const limpa = p => { p.querySelectorAll('.ed-lb').forEach(s => s.remove()); p.querySelectorAll('br').forEach(br => br.replaceWith(' ')); };
    limpa(alvo);
    for (const p of ps.slice(1)) { limpa(p); alvo.append(' ', ...p.childNodes); p.remove(); }
    alvo.normalize();
    alvo.childNodes.forEach(n => { if (n.nodeType === 3) n.data = n.data.replace(/\s{2,}/g, ' '); });
  };
  const separar = () => {
    const ps = blocosSel(); if (!ps.length) return; snap();
    for (const p of ps) {
      const brs = [...p.querySelectorAll('br')].filter(br => br.nextSibling);
      if (!brs.length) continue;
      let atual = p;
      for (const br of brs) {
        const r = document.createRange(); r.setStartAfter(br); r.setEndAfter(atual.lastChild);
        const novo = p.cloneNode(false); novo.append(r.extractContents());
        if (br.previousSibling && br.previousSibling.classList && br.previousSibling.classList.contains('ed-lb')) br.previousSibling.remove();
        br.remove(); atual.after(novo); atual = novo;
      }
    }
    marcarQuebras();
  };
  const virarQuebra = () => { // parágrafos selecionados viram um só, separados por ↵
    const ps = blocosSel(); if (ps.length < 2) return; snap();
    const alvo = ps[0];
    for (const p of ps.slice(1)) { alvo.append(el('span', { class: 'ed-lb', contenteditable: 'false' }, '↵'), document.createElement('br'), ...p.childNodes); p.remove(); }
    [...alvo.querySelectorAll('br')].forEach(br => { if (br.nextSibling && br.nextSibling.nodeName === 'BR' && !br.previousSibling) br.remove(); });
    marcarQuebras();
  };
  const fmt = cmd => { snap(); document.execCommand(cmd); };

  const selEstilo = el('select', { class: 'ed-sel', title: 'Estilo do parágrafo', onchange: ev => { estilo(ev.target.value); ev.target.value = ''; } },
    el('option', { value: '' }, 'Estilo…'), ...ED_ESTILOS.map(([v, t]) => el('option', { value: v }, t)));
  const bt = (txt, title, fn, cls) => el('button', { class: 'btn ed-bt ' + (cls || ''), type: 'button', title, onmousedown: ev => ev.preventDefault(), onclick: fn }, txt);
  const verMarcas = el('label', { class: 'ed-chk' }, el('input', { type: 'checkbox', checked: true, onchange: ev => corpo.classList.toggle('sem-marcas', !ev.target.checked) }), ' mostrar ¶ e ↵');

  const fechar = () => { ov.remove(); document.removeEventListener('keydown', esc); document.body.style.overflow = ''; };
  const aviso = el('div', { class: 'ed-dica' }, 'Enter = novo parágrafo · Shift+Enter = quebra de linha (↵) · cores à esquerda mostram o estilo de cada parágrafo');
  const salvar = baixar => {
    try {
      const novos = atos.map(({ body }) => lerCorpo(body));
      atos.forEach(({ a }, i) => { a.blocks = novos[i]; });
      const blob = onSave && onSave();
      fechar();
      if (baixar && blob) Util.download(blob, titulo || 'documento.rtf');
    } catch (e) {
      console.error(e);
      aviso.textContent = '⚠ Não consegui salvar: ' + (e && e.message || e) + ' — tire um print desta mensagem.';
      aviso.style.color = '#f87171';
    }
  };
  const esc = ev => { if (ev.key === 'Escape') fechar(); };
  document.addEventListener('keydown', esc);

  const ov = el('div', { class: 'ed-ov' },
    el('div', { class: 'ed-win' },
      el('div', { class: 'ed-top' },
        el('div', { class: 'ed-tt' }, el('b', {}, 'Visualizar e editar RTF'), el('span', {}, titulo || '')),
        el('div', { class: 'ed-acts' }, bt('Cancelar', 'Fecha sem salvar (Esc)', fechar), bt('Salvar', 'Aplica as mudanças; o botão Baixar e o .zip passam a pegar a versão editada', () => salvar(false)), bt('Salvar e baixar', 'Aplica as mudanças e já baixa o RTF editado', () => salvar(true), 'ok'))),
      el('div', { class: 'ed-bar' },
        selEstilo,
        bt('B', 'Negrito (Ctrl+B)', () => fmt('bold'), 'b'), bt('I', 'Itálico (Ctrl+I)', () => fmt('italic'), 'i'),
        el('span', { class: 'ed-sep' }),
        bt('Padrão', 'Alinhamento do estilo (como a base faz)', () => alinhar('')), bt('⯇', 'Forçar à esquerda', () => alinhar('left')), bt('≡', 'Centralizar', () => alinhar('center')), bt('☰', 'Justificar', () => alinhar('justify')),
        el('span', { class: 'ed-sep' }),
        bt('Unir em um parágrafo', 'Junta os parágrafos selecionados (e tira as quebras ↵) em um parágrafo só', unir),
        bt('↵ → parágrafos', 'Cada quebra de linha ↵ dos parágrafos selecionados vira um parágrafo', separar),
        bt('Parágrafos → ↵', 'Junta os parágrafos selecionados em um só, separados por quebra de linha', virarQuebra),
        el('span', { class: 'ed-sep' }),
        bt('↶ Desfazer', 'Desfaz o último comando da barra (o texto digitado desfaz com Ctrl+Z)', desfazer),
        verMarcas),
      aviso,
      el('div', { class: 'ed-scroll' }, corpo)));
  document.body.append(ov);
  document.body.style.overflow = 'hidden';
  marcarQuebras();
}
