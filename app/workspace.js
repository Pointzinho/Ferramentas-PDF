'use strict';
/* Tela de ferramenta: área de arquivos/páginas + painel de opções + resultados. */

let entryUid = 0, itemUid = 0;
const POS_NAMES = { tl: 'Superior esquerdo', tc: 'Superior centro', tr: 'Superior direito', ml: 'Meio esquerdo', mc: 'Centro', mr: 'Meio direito', bl: 'Inferior esquerdo', bc: 'Inferior centro', br: 'Inferior direito' };

function makeEntry(file) {
  const e = { id: ++entryUid, file, name: file.name, size: file.size, kind: Util.isPdf(file) ? 'pdf' : 'image', pages: null };
  let bp, jp;
  e.bytes = () => bp ||= file.arrayBuffer().then(b => new Uint8Array(b));
  e.js = () => jp ||= e.bytes().then(b => Pdf.openJs(b, e.name)).then(d => { e.pages = d.numPages; return d; });
  return e;
}

function defaultsOf(tool) {
  const d = {};
  for (const o of tool.options || []) d[o.id] = o.default;
  return d;
}

/* ---------- Campos de opção ---------- */
function buildField(o, vals, onChange) {
  const set = v => { vals[o.id] = v; onChange(o.id); };
  let input;
  if (o.type === 'seg') {
    input = el('div', { class: 'seg' }, o.choices.map(([v, l]) =>
      el('button', { type: 'button', class: vals[o.id] === v ? 'on' : '', onclick: ev => {
        set(v); [...ev.target.parentNode.children].forEach(b => b.classList.toggle('on', b === ev.target));
      } }, l)));
  } else if (o.type === 'select') {
    input = el('select', { onchange: ev => set(ev.target.value) },
      o.choices.map(([v, l]) => el('option', { value: v, selected: String(vals[o.id]) === String(v) }, l)));
  } else if (o.type === 'checkbox') {
    return el('div', { class: 'field chk', 'data-id': o.id },
      el('label', {}, el('input', { type: 'checkbox', checked: !!vals[o.id], onchange: ev => set(ev.target.checked) }), el('span', {}, o.label)),
      o.hint && el('div', { class: 'hint' }, o.hint));
  } else if (o.type === 'number') {
    input = el('input', { type: 'number', value: vals[o.id], min: o.min, max: o.max, step: o.step || 1,
      onchange: ev => { let n = parseFloat(ev.target.value); if (!Number.isFinite(n)) n = o.default;
        if (o.min != null) n = Math.max(o.min, n); if (o.max != null) n = Math.min(o.max, n); ev.target.value = n; set(n); } });
  } else if (o.type === 'slider') {
    const out = el('span', { class: 'sval' }, vals[o.id] + (o.unit || ''));
    input = el('div', { class: 'slider' }, el('input', { type: 'range', min: o.min, max: o.max, step: o.step || 1, value: vals[o.id],
      oninput: ev => { out.textContent = ev.target.value + (o.unit || ''); set(+ev.target.value); } }), out);
  } else if (o.type === 'pos') {
    const all = ['tl', 'tc', 'tr', 'ml', 'mc', 'mr', 'bl', 'bc', 'br'];
    const allowed = new Set(o.choices || all);
    const row = el('div', { class: 'posrow' });
    const pick = (v, btn) => { set(v); row.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === btn)); };
    row.append(el('div', { class: 'posgrid' }, all.map(p =>
      el('button', { type: 'button', class: vals[o.id] === p ? 'on' : '', disabled: !allowed.has(p), title: POS_NAMES[p], onclick: ev => pick(p, ev.currentTarget) }))),
      ...(o.extra || []).map(([v, l]) => el('button', { type: 'button', class: 'x' + (vals[o.id] === v ? ' on' : ''), onclick: ev => pick(v, ev.currentTarget) }, l)));
    input = row;
  } else if (o.type === 'image') {
    const box = el('div', { class: 'imgfield' });
    const pick = el('input', { type: 'file', accept: 'image/*', style: { display: 'none' }, onchange: async ev => {
      const f = ev.target.files[0]; ev.target.value = ''; if (!f) return;
      try { set(await Util.loadImageFile(f)); draw(); } catch (err) { alert(err.message); }
    } });
    const draw = () => {
      const v = vals[o.id];
      box.replaceChildren(pick, v
        ? el('div', { class: 'imgrow' }, el('img', { src: v.dataUrl }), el('span', { class: 'imgname' }, v.name),
            el('button', { type: 'button', class: 'btn sec', onclick: () => pick.click() }, 'Trocar'),
            el('button', { type: 'button', class: 'btn sec', title: 'Remover', onclick: () => { set(null); draw(); } }, '✕'))
        : el('button', { type: 'button', class: 'btn sec', style: { width: '100%' }, onclick: () => pick.click() }, o.button || 'Escolher imagem…'));
    };
    draw(); input = box;
  } else if (o.type === 'password') {
    const inp = el('input', { type: 'password', value: vals[o.id] ?? '', placeholder: o.placeholder || '', autocomplete: 'new-password', oninput: ev => set(ev.target.value) });
    input = el('div', { class: 'pwd' }, inp, el('button', { type: 'button', class: 'btn sec', title: 'Mostrar/ocultar', onclick: () => { inp.type = inp.type === 'password' ? 'text' : 'password'; } }, '👁'));
  } else if (o.type === 'color') {
    input = el('input', { type: 'color', value: vals[o.id], oninput: ev => set(ev.target.value) });
  } else {
    input = el('input', { type: 'text', value: vals[o.id] ?? '', placeholder: o.placeholder || '', oninput: ev => set(ev.target.value) });
  }
  return el('div', { class: 'field', 'data-id': o.id }, el('label', {}, o.label), input, o.hint && el('div', { class: 'hint' }, o.hint));
}

/* ---------- Ordenação por arrastar (genérica) ---------- */
function makeSortable(container, cardSel, getList, onMoved) {
  let dragId = null;
  container.addEventListener('dragstart', ev => {
    const c = ev.target.closest(cardSel); if (!c) return;
    dragId = c.dataset.id; c.classList.add('dragging');
    ev.dataTransfer.effectAllowed = 'move';
    try { ev.dataTransfer.setData('text/plain', dragId); } catch {}
  });
  container.addEventListener('dragend', () => {
    dragId = null;
    container.querySelectorAll('.dragging,.drop-before,.drop-after').forEach(n => n.classList.remove('dragging', 'drop-before', 'drop-after'));
  });
  container.addEventListener('dragover', ev => {
    if (!dragId) return;
    const c = ev.target.closest(cardSel); ev.preventDefault();
    container.querySelectorAll('.drop-before,.drop-after').forEach(n => n.classList.remove('drop-before', 'drop-after'));
    if (!c || c.dataset.id === dragId) return;
    const r = c.getBoundingClientRect();
    c.classList.add(ev.clientX < r.left + r.width / 2 ? 'drop-before' : 'drop-after');
  });
  container.addEventListener('drop', ev => {
    if (!dragId) return;
    ev.preventDefault(); ev.stopPropagation();
    const c = ev.target.closest(cardSel);
    const list = getList();
    const from = list.findIndex(x => String(x.id) === dragId);
    if (!c || from < 0 || c.dataset.id === dragId) return;
    const r = c.getBoundingClientRect();
    const after = ev.clientX >= r.left + r.width / 2;
    const [moved] = list.splice(from, 1);
    let to = list.findIndex(x => String(x.id) === c.dataset.id);
    if (after) to++;
    list.splice(to, 0, moved);
    onMoved();
  });
}

/* ---------- Tela da ferramenta ---------- */
function openTool(tool, root) {
  const cat = CATS[tool.cat] || {};
  const defaults = defaultsOf(tool);
  const persist = tool.persist !== false;
  const secretKeys = (tool.options || []).filter(o => o.secret).map(o => o.id);
  const save = () => { if (!persist) return; const c = { ...vals }; secretKeys.forEach(k => delete c[k]); Store.set(tool.id, c); };
  const vals = persist ? Store.get(tool.id, defaults) : { ...defaults };
  secretKeys.forEach(k => { vals[k] = defaults[k]; });
  const st = { entries: [], items: [], busy: false };
  const cfg = tool.pages || {};

  const fileInput = el('input', { type: 'file', multiple: tool.multiple !== false, accept: tool.accept === 'image' ? 'image/*' : 'application/pdf,.pdf', style: { display: 'none' },
    onchange: ev => { addFiles(ev.target.files); ev.target.value = ''; } });

  const work = el('section', { class: 'work' });
  const statusEl = el('div', { class: 'status' });
  const prog = el('progress', { value: 0, max: 1, style: { display: 'none' } });
  const resultsEl = el('div');
  const listEl = el('section', { class: 'rwide' }); // lista de arquivos em largura total, abaixo da área de trabalho
  const runBtn = el('button', { class: 'btn big', disabled: true, onclick: run }, tool.action || 'Processar');

  // painel de opções
  const basicBox = el('div'), advBox = el('div');
  const fieldEls = [];
  function onOpt(id) {
    save();
    refreshVisibility();
    clearResults();
    if (tool.workspace === 'preview') schedulePreview(id);
    if (st.custom && st.custom.redraw) st.custom.redraw();
    if (tool.onOption) tool.onOption(id, vals, api);
  }
  function renderOptions() {
    basicBox.replaceChildren(); advBox.replaceChildren(); fieldEls.length = 0;
    for (const o of tool.options || []) {
      if (o.type === 'hidden') continue;
      const f = buildField(o, vals, onOpt);
      fieldEls.push([o, f]);
      (o.advanced ? advBox : basicBox).append(f);
    }
    refreshVisibility();
  }
  function refreshVisibility() {
    for (const [o, f] of fieldEls) f.style.display = !o.showIf || o.showIf(vals) ? '' : 'none';
  }
  renderOptions();
  const hasAdv = (tool.options || []).some(o => o.advanced);
  const panel = el('aside', { class: 'panel' },
    el('h4', {}, 'Configurações'),
    basicBox,
    hasAdv && el('details', { class: 'adv' }, el('summary', {}, 'Configurações avançadas'), advBox,
      el('button', { class: 'reset', type: 'button', onclick: () => { Object.assign(vals, defaults); save(); renderOptions(); if (tool.workspace === 'preview') schedulePreview(); } }, 'Restaurar padrões')),
    runBtn, prog, statusEl, resultsEl);

  root.replaceChildren(
    el('a', { class: 'back', href: '#/' }, '← Todas as ferramentas'),
    el('div', { class: 'thead' }, el('div', { class: 'ic', style: { background: cat.color } }, tool.icon),
      el('div', {}, el('h2', {}, tool.name), el('p', {}, tool.desc))),
    el('div', { class: 'tbody' }, work, panel),
    listEl,
    fileInput);

  // arrastar arquivos para a área de trabalho
  work.addEventListener('dragover', ev => { if ([...ev.dataTransfer.types].includes('Files')) { ev.preventDefault(); work.classList.add('over'); } });
  work.addEventListener('dragleave', ev => { if (!work.contains(ev.relatedTarget)) work.classList.remove('over'); });
  work.addEventListener('drop', ev => { work.classList.remove('over'); if (ev.dataTransfer.files.length) { ev.preventDefault(); addFiles(ev.dataTransfer.files); } });

  function setStatus(msg, err) { statusEl.textContent = msg || ''; statusEl.classList.toggle('err', !!err); }

  function accepts(f) { return tool.accept === 'image' ? Util.isImage(f) : Util.isPdf(f); }

  async function addFiles(list) {
    const files = [...list];
    const ok = files.filter(accepts);
    if (ok.length < files.length) setStatus(`${files.length - ok.length} arquivo(s) ignorado(s): tipo não suportado nesta ferramenta.`, true);
    else setStatus('');
    if (!ok.length) return;
    clearResults();
    if (tool.multiple === false) { st.entries = [makeEntry(ok[0])]; st.items = []; }
    else st.entries.push(...ok.map(makeEntry));
    if (tool.workspace === 'pages') await loadPages();
    if (tool.workspace === 'preview') {
      for (const e of [...st.entries]) { try { await e.js(); } catch (err) { setStatus(err.message, true); st.entries = st.entries.filter(x => x !== e); } }
      st.pv = { ei: Math.max(0, st.entries.length - ok.length) , page: 1 };
      if (st.pv.ei >= st.entries.length) st.pv.ei = 0;
    }
    if (tool.onFiles && st.entries.length) {
      try { const patch = await tool.onFiles({ entries: st.entries, vals }); if (patch) { Object.assign(vals, patch); renderOptions(); } }
      catch (err) { setStatus(err.message, true); }
    }
    renderWork();
  }

  async function loadPages() {
    const have = new Set(st.items.map(i => i.entry));
    for (const e of st.entries) {
      if (have.has(e) || e.kind !== 'pdf') continue;
      try {
        const d = await e.js();
        for (let p = 1; p <= d.numPages; p++) st.items.push(newItem(e, p));
      } catch (err) { setStatus(err.message, true); st.entries = st.entries.filter(x => x !== e); }
    }
  }
  function newItem(entry, pageNo, blank) {
    return { id: ++itemUid, entry, pageNo, rot: 0, sel: false, blank: !!blank, card: null };
  }

  /* ----- área de trabalho ----- */
  const dropBox = () => el('div', { class: 'drop', onclick: () => fileInput.click() },
    el('div', { class: 'big' }, tool.accept === 'image' ? 'Arraste imagens aqui' : (tool.multiple === false ? 'Arraste um PDF aqui' : 'Arraste PDFs aqui')),
    el('div', {}, 'ou'),
    el('button', { class: 'btn', type: 'button' }, tool.accept === 'image' ? 'Escolher imagens' : (tool.multiple === false ? 'Escolher PDF' : 'Escolher PDFs')));

  function renderWork() {
    updateRunBtn();
    if (!st.entries.length) { work.replaceChildren(dropBox()); return; }
    if (tool.workspace === 'pages') renderPages(); else if (tool.workspace === 'preview') renderPreview(); else if (tool.workspace === 'custom') renderCustom(); else renderFiles();
  }

  /* lista de arquivos */
  let flist = null;
  function renderFiles() {
    if (!flist) {
      flist = el('div', { class: 'flist' });
      makeSortable(flist, '.fcard', () => st.entries, () => { clearResults(); renderFiles(); });
    }
    const n = st.entries.length;
    const totalPages = st.entries.reduce((s, e) => s + (e.pages || 0), 0);
    const bar = el('div', { class: 'bar' },
      el('button', { class: 'btn sec', onclick: () => fileInput.click() }, '+ Adicionar'),
      n > 1 && el('button', { class: 'btn sec', onclick: () => { st.entries.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { numeric: true })); clearResults(); renderFiles(); } }, 'Ordenar A→Z'),
      n > 1 && el('button', { class: 'btn sec', onclick: () => { st.entries.reverse(); clearResults(); renderFiles(); } }, 'Inverter ordem'),
      el('button', { class: 'btn sec', onclick: () => { st.entries = []; clearResults(); renderWork(); } }, 'Limpar'),
      el('span', { class: 'sp' }),
      el('span', { class: 'info' }, `${n} arquivo(s)` + (totalPages ? ` · ${totalPages} página(s)` : '') + (n > 1 && tool.multiple !== false ? ' · arraste para reordenar' : '')));
    flist.replaceChildren(...st.entries.map((e, i) => fileCard(e, i)));
    work.replaceChildren(bar, flist);
  }
  function fileCard(e, i) {
    if (!e.card) {
      const thumb = el('div', { class: 'fthumb' });
      const meta = el('div', { class: 'fmeta' }, Util.fmtSize(e.size));
      e.card = el('div', { class: 'fcard', draggable: true, 'data-id': e.id },
        el('span', { class: 'forder' }),
        el('button', { class: 'fx', title: 'Remover', onclick: () => { st.entries = st.entries.filter(x => x !== e); clearResults(); renderWork(); } }, '✕'),
        thumb, el('div', { class: 'fname' }, e.name), meta);
      if (e.kind === 'image') {
        const img = el('img', { src: URL.createObjectURL(e.file), draggable: false });
        img.onload = () => { meta.textContent = `${img.naturalWidth}×${img.naturalHeight} · ${Util.fmtSize(e.size)}`; };
        thumb.append(img);
      } else {
        Thumbs.add(async () => {
          try {
            const d = await e.js();
            const pg = await d.getPage(1);
            const s = 300 / pg.getViewport({ scale: 1 }).height;
            thumb.append(await Pdf.render(pg, s));
            meta.textContent = `${d.numPages} página(s) · ${Util.fmtSize(e.size)}`;
            if (tool.workspace !== 'pages') renderFilesInfoOnly();
          } catch (err) { thumb.append(el('div', { class: 'lock' }, '🔒 não foi possível abrir')); meta.textContent = err.message; }
        });
      }
    }
    e.card.querySelector('.forder').textContent = st.entries.length > 1 ? i + 1 : '';
    return e.card;
  }
  function renderFilesInfoOnly() {
    const info = work.querySelector('.bar .info');
    if (!info) return;
    const n = st.entries.length, tp = st.entries.reduce((s, e) => s + (e.pages || 0), 0);
    info.textContent = `${n} arquivo(s)` + (tp ? ` · ${tp} página(s)` : '') + (n > 1 && tool.multiple !== false ? ' · arraste para reordenar' : '');
  }

  /* grade de páginas */
  let pgrid = null, observer = null, selInput = null, selInfo = null;
  function renderPages() {
    if (!pgrid) {
      pgrid = el('div', { class: 'pgrid' });
      if (cfg.reorder) makeSortable(pgrid, '.pcard', () => st.items, () => { clearResults(); renderPages(); });
      observer = new IntersectionObserver(ents => {
        for (const en of ents) if (en.isIntersecting) { observer.unobserve(en.target); drawThumb(en.target._item); }
      }, { rootMargin: '300px' });
    }
    const bar = el('div', { class: 'bar' });
    bar.append(el('button', { class: 'btn sec', onclick: () => fileInput.click() }, tool.multiple === false ? 'Trocar PDF' : '+ Adicionar PDF'));
    if (cfg.select) {
      selInput = el('input', { class: 'inline', placeholder: 'Ex: 1-3, 8, 10-', title: 'Digite as páginas para selecionar',
        oninput: ev => { try { const set = new Set(Util.parsePages(ev.target.value, st.items.length)); st.items.forEach((it, i) => it.sel = !!ev.target.value.trim() && set.has(i + 1)); ev.target.style.borderColor = ''; refreshCards(); } catch { ev.target.style.borderColor = 'var(--bad)'; } } });
      const selAll = v => () => { st.items.forEach((it, i) => it.sel = v(i + 1, it)); selInput.value = ''; refreshCards(); };
      bar.append(selInput,
        el('button', { class: 'btn sec', onclick: selAll(() => true) }, 'Todas'),
        el('button', { class: 'btn sec', onclick: selAll(() => false) }, 'Nenhuma'),
        el('button', { class: 'btn sec', onclick: selAll((n, it) => !it.sel) }, 'Inverter'),
        el('button', { class: 'btn sec', onclick: selAll(n => n % 2 === 1) }, 'Ímpares'),
        el('button', { class: 'btn sec', onclick: selAll(n => n % 2 === 0) }, 'Pares'));
    }
    if (cfg.rotate) {
      const rotAll = d => () => { const tg = st.items.some(i => i.sel) ? st.items.filter(i => i.sel) : st.items; tg.forEach(i => i.rot = (i.rot + d + 360) % 360); clearResults(); refreshCards(); };
      bar.append(el('button', { class: 'btn sec', title: 'Gira as selecionadas (ou todas, se nenhuma estiver selecionada)', onclick: rotAll(-90) }, '↺ Girar'),
        el('button', { class: 'btn sec', title: 'Gira as selecionadas (ou todas, se nenhuma estiver selecionada)', onclick: rotAll(90) }, '↻ Girar'));
    }
    if (cfg.del && cfg.select) bar.append(el('button', { class: 'btn sec', onclick: () => { st.items = st.items.filter(i => !i.sel); clearResults(); renderPages(); } }, 'Excluir selecionadas'));
    if (cfg.blank) bar.append(el('button', { class: 'btn sec', onclick: () => {
      const idx = st.items.map(i => i.sel).lastIndexOf(true);
      const it = newItem(null, 0, true);
      if (idx >= 0) st.items.splice(idx + 1, 0, it); else st.items.push(it);
      clearResults(); renderPages();
    } }, '+ Página em branco'));
    if (tool.multiple !== false && st.entries.length > 1 && cfg.reorder) {
      bar.append(el('button', { class: 'btn sec', onclick: () => { st.items.sort((a, b) => (a.blank || b.blank) ? 0 : (st.entries.indexOf(a.entry) - st.entries.indexOf(b.entry)) || a.pageNo - b.pageNo); refreshCards(); renderPages(); } }, 'Ordem original'));
    }
    bar.append(el('button', { class: 'btn sec', onclick: () => { st.entries = []; st.items = []; clearResults(); renderWork(); } }, 'Limpar'));
    selInfo = el('span', { class: 'info' });
    bar.append(el('span', { class: 'sp' }), selInfo);
    pgrid.replaceChildren(...st.items.map(pageCard));
    work.replaceChildren(bar, pgrid);
    refreshCards();
  }
  function pageCard(it) {
    if (!it.card) {
      const thumb = el('div', { class: 'pthumb' });
      const tools = el('div', { class: 'ptools' },
        cfg.rotate && el('button', { title: 'Girar à esquerda', onclick: ev => { ev.stopPropagation(); it.rot = (it.rot + 270) % 360; clearResults(); refreshCards(); } }, '↺'),
        cfg.rotate && el('button', { title: 'Girar à direita', onclick: ev => { ev.stopPropagation(); it.rot = (it.rot + 90) % 360; clearResults(); refreshCards(); } }, '↻'),
        cfg.del && el('button', { title: 'Excluir página', onclick: ev => { ev.stopPropagation(); st.items = st.items.filter(x => x !== it); clearResults(); renderPages(); } }, '✕'));
      it.card = el('div', { class: 'pcard' + (cfg.reorder ? ' sortable' : '') + (cfg.select ? ' selectable' : ''), draggable: !!cfg.reorder, 'data-id': it.id,
        onclick: cfg.select ? () => { it.sel = !it.sel; if (selInput) selInput.value = ''; refreshCards(); } : null },
        thumb, tools, el('span', { class: 'pnum' }),
        st.entries.length > 1 && !it.blank && el('div', { class: 'pfile', title: it.entry.name }, it.entry.name));
      it.card._item = it;
      if (it.blank) { thumb.append(el('div', { class: 'blank' }, 'em branco')); it.drawn = true; }
      else observer.observe(it.card);
    }
    return it.card;
  }
  function drawThumb(it) {
    if (it.drawn || it.blank) return;
    it.drawn = true;
    Thumbs.add(async () => {
      const d = await it.entry.js();
      const pg = await d.getPage(it.pageNo);
      const vp = pg.getViewport({ scale: 1 });
      const s = Math.min(260 / vp.height, 200 / vp.width);
      const cv = await Pdf.render(pg, s);
      it.card.querySelector('.pthumb').append(cv);
      applyRot(it);
    });
  }
  function applyRot(it) {
    const cv = it.card && it.card.querySelector('canvas'); if (!cv) return;
    const W = 118, H = 150;
    const k = Math.min(W / cv.width, H / cv.height);
    const dw = cv.width * k, dh = cv.height * k;
    const s = it.rot % 180 ? Math.min(1, W / dh, H / dw) : 1;
    cv.style.transform = `rotate(${it.rot}deg) scale(${s})`;
  }
  function refreshCards() {
    const cls = cfg.selectStyle === 'remove' ? 'sel-remove' : 'sel-keep';
    st.items.forEach((it, i) => {
      if (!it.card) return;
      it.card.classList.toggle(cls, !!it.sel);
      it.card.querySelector('.pnum').textContent = (i + 1) + (it.rot ? `  ·  ${it.rot}°` : '');
      applyRot(it);
    });
    if (selInfo) {
      const ns = st.items.filter(i => i.sel).length;
      selInfo.textContent = `${st.items.length} página(s)` + (cfg.select ? ` · ${ns} selecionada(s)` : '') + (cfg.reorder ? ' · arraste para reordenar' : '');
    }
    updateRunBtn();
  }

  /* ----- área própria da ferramenta ----- */
  async function renderCustom() {
    const bar = el('div', { class: 'bar' },
      el('button', { class: 'btn sec', onclick: () => fileInput.click() }, 'Trocar PDF'),
      el('button', { class: 'btn sec', onclick: () => { st.entries = []; st.custom = null; clearResults(); renderWork(); } }, 'Limpar'),
      el('span', { class: 'sp' }), el('span', { class: 'info' }, st.entries[0].name));
    work.replaceChildren(bar, el('div', { class: 'empty-note' }, 'Carregando…'));
    try { work.replaceChildren(bar, await tool.renderWork({ entry: st.entries[0], state: st, vals, clearResults, setStatus })); }
    catch (err) { work.replaceChildren(bar); setStatus(err.message, true); }
  }

  /* ----- pré-visualização ao vivo ----- */
  let pvBox = null, pvStage = null, pvToken = 0, pvTimer = null, pvCache = new Map(), pvInfo = null;
  function renderPreview() {
    const e = st.entries[st.pv.ei];
    const n = e.pages || 1;
    st.pv.page = Math.min(Math.max(1, st.pv.page), n);
    const go = d => () => { st.pv.page = Math.min(n, Math.max(1, st.pv.page + d)); renderPreview(); };
    pvInfo = el('input', { class: 'inline', style: { width: '64px', textAlign: 'center' }, value: st.pv.page,
      onchange: ev => { const v = parseInt(ev.target.value, 10); st.pv.page = Number.isFinite(v) ? v : 1; renderPreview(); } });
    const bar = el('div', { class: 'bar' },
      el('button', { class: 'btn sec', onclick: () => fileInput.click() }, tool.multiple === false ? 'Trocar PDF' : '+ Adicionar PDF'),
      st.entries.length > 1 && el('select', { class: 'inline', style: { width: '220px' }, onchange: ev => { st.pv = { ei: +ev.target.value, page: 1 }; renderPreview(); } },
        st.entries.map((x, i) => el('option', { value: i, selected: i === st.pv.ei }, x.name))),
      el('button', { class: 'btn sec', disabled: st.pv.page <= 1, onclick: go(-1) }, '◀'),
      el('span', { class: 'info' }, 'Página'), pvInfo, el('span', { class: 'info' }, 'de ' + n),
      el('button', { class: 'btn sec', disabled: st.pv.page >= n, onclick: go(1) }, '▶'),
      st.entries.length > 1 && el('button', { class: 'btn sec', title: 'Remover este PDF da lista', onclick: () => { st.entries.splice(st.pv.ei, 1); st.pv = { ei: 0, page: 1 }; clearResults(); renderWork(); } }, 'Remover este'),
      el('button', { class: 'btn sec', onclick: () => { st.entries = []; st.pv = null; clearResults(); renderWork(); } }, 'Limpar'),
      el('span', { class: 'sp' }),
      el('span', { class: 'info' }, st.entries.length > 1 ? `${st.entries.length} PDFs · as configurações valem para todos` : (tool.overlay ? 'Arraste a imagem para posicionar' : 'Pré-visualização')));
    pvStage = el('div', { class: 'pvstage' });
    pvBox = el('div', { class: 'pvbox' }, pvStage);
    work.replaceChildren(bar, pvBox);
    schedulePreview(null, 0);
  }
  function schedulePreview(id, delay = 220) {
    if (!st.pv || !pvStage) return;
    if (tool.overlay && id && id !== tool.overlay.image && !(tool.overlay.redraw || []).includes(id)) return; // só reposiciona
    clearTimeout(pvTimer);
    pvTimer = setTimeout(drawPreview, delay);
  }
  async function drawPreview() {
    const tok = ++pvToken;
    const e = st.entries[st.pv.ei]; if (!e) return;
    try {
      const d = await e.js();
      const n = st.pv.page;
      let page;
      if (tool.apply && !tool.overlay) {
        const out = await Pdf.build([{ entry: e, pageNo: n, rot: 0 }], pvCache);
        await tool.apply(out, { ...vals }, { numbers: [n], total: d.numPages, entry: e, current: { entry: e, page: n }, preview: true });
        const bytes = await out.save();
        if (tok !== pvToken) return;
        const pd = await (await Libs.pdfjs()).getDocument({ data: bytes, isEvalSupported: false }).promise;
        page = await pd.getPage(1);
      } else page = await d.getPage(n);
      const vp = page.getViewport({ scale: 1 });
      const maxW = Math.max(300, pvBox.clientWidth - 24), maxH = Math.max(420, window.innerHeight - 230);
      const s = Math.min(maxW / vp.width, maxH / vp.height);
      const dpr = window.devicePixelRatio || 1;
      const cv = await Pdf.render(page, s * dpr);
      cv.style.width = (cv.width / dpr) + 'px'; cv.style.height = (cv.height / dpr) + 'px';
      if (tok !== pvToken) return;
      pvStage.replaceChildren(cv);
      if (statusEl.classList.contains('err')) setStatus('');
      if (tool.overlay) await drawOverlay();
    } catch (err) { if (tok === pvToken) setStatus(err.message, true); }
  }
  /* imagem arrastável sobre a página (assinatura/carimbo) */
  async function drawOverlay() {
    pvStage.querySelector('.ovl')?.remove();
    const src = await tool.overlay.source(vals);
    if (!src) return;
    const pos = vals[tool.overlay.pos] || (vals[tool.overlay.pos] = { ...tool.overlay.defaultPos });
    const box = el('div', { class: 'ovl' }, el('img', { src: src.url, draggable: false }), el('div', { class: 'rs', title: 'Arraste para redimensionar' }));
    const place = () => { box.style.left = pos.x * 100 + '%'; box.style.top = pos.y * 100 + '%'; box.style.width = pos.w * 100 + '%'; };
    place();
    box.addEventListener('pointerdown', ev => {
      ev.preventDefault();
      const R = pvStage.getBoundingClientRect(), resize = ev.target.classList.contains('rs');
      const sx = ev.clientX, sy = ev.clientY, p0 = { ...pos };
      const aspect = src.h / src.w * (R.width / R.height); // altura relativa por largura relativa
      const move = mv => {
        const dx = (mv.clientX - sx) / R.width, dy = (mv.clientY - sy) / R.height;
        if (resize) pos.w = Math.min(1 - pos.x, Math.max(0.03, p0.w + dx));
        else {
          pos.x = Math.min(1 - pos.w, Math.max(0, p0.x + dx));
          pos.y = Math.min(1 - pos.w * aspect, Math.max(0, p0.y + dy));
        }
        place();
      };
      const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); vals[tool.overlay.pos] = { ...pos }; save(); clearResults(); };
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
    });
    pvStage.append(box);
  }

  function updateRunBtn() {
    runBtn.disabled = st.busy || !st.entries.length || (tool.minFiles && st.entries.length < tool.minFiles);
    if (!st.busy && tool.minFiles && st.entries.length && st.entries.length < tool.minFiles && !statusEl.classList.contains('err'))
      setStatus(`Adicione pelo menos ${tool.minFiles} arquivos.`);
  }

  /* ----- execução ----- */
  function clearResults() { resultsEl.replaceChildren(); listEl.replaceChildren(); if (!st.busy) setStatus(''); }

  function progress(done, total, msg) {
    prog.style.display = ''; prog.max = Math.max(1, total); prog.value = done;
    if (msg) setStatus(msg);
  }

  async function run() {
    if (st.busy) return;
    const ctx = { entries: st.entries, items: st.items, vals: { ...vals }, progress, cache: new Map(), state: st,
      current: st.pv && st.entries[st.pv.ei] ? { entry: st.entries[st.pv.ei], page: st.pv.page } : null };
    const problem = tool.validate && tool.validate(ctx);
    if (problem) { setStatus(problem, true); return; }
    st.busy = true; updateRunBtn(); clearResults();
    runBtn.textContent = 'Processando…';
    const t0 = performance.now();
    try {
      const res = await tool.run(ctx);
      const out = Array.isArray(res) ? { files: res } : res;
      showResults(out, ((performance.now() - t0) / 1000).toFixed(1));
    } catch (err) {
      console.error(err);
      setStatus(err.message || String(err), true);
    } finally {
      st.busy = false; prog.style.display = 'none';
      runBtn.textContent = tool.action || 'Processar';
      updateRunBtn();
    }
  }

  function showResults({ files, zipName, note }, secs) {
    const total = files.reduce((s, f) => s + f.blob.size, 0);
    setStatus(`Concluído em ${secs}s.` + (note ? ' ' + note : ''));
    const rows = files.map(f => {
      const short = f.name.split('/').pop();
      const url = URL.createObjectURL(f.blob);
      const ext = (short.match(/\.([a-z0-9]{1,5})$/i) || ['', ''])[1].toUpperCase();
      // nome quebra em _ - . / (e não no meio das palavras)
      const nome = el('span', { class: 'n', title: f.name });
      f.name.split(/(?<=[_\-./])/).forEach((pt, i) => { if (i) nome.append(el('wbr')); nome.append(pt); });
      const tam = el('span', { class: 's' }, Util.fmtSize(f.blob.size));
      const link = el('a', { class: 'btn rdl', href: url, download: short }, '⬇ Baixar');
      // RTF do Folio: dá para ver e ajustar antes de baixar
      const editar = f.rtfDoc && typeof abrirEditorRtf === 'function' && el('button', { class: 'btn rdl ed', type: 'button', title: 'Ver como vai para o Folio e ajustar parágrafos, quebras, estilos e texto',
        onclick: () => abrirEditorRtf(f.rtfDoc, short, () => {
          f.blob = f.rtfDoc.toBlob();
          URL.revokeObjectURL(link.href); link.href = URL.createObjectURL(f.blob);
          tam.textContent = Util.fmtSize(f.blob.size) + ' · editado';
          return f.blob;
        }) }, '✎ Visualizar e editar');
      return el('div', { class: 'rrow' }, nome,
        el('div', { class: 'rmeta' }, ext && el('span', { class: 'rext' }, ext), tam, editar, link));
    });
    const zipBtn = files.length > 1 && el('button', { class: 'btn big ok', onclick: async ev => {
      ev.target.disabled = true; ev.target.textContent = 'Gerando .zip…';
      try { Util.download(await Zip.make(files), Util.sanitize(zipName || tool.id) + '.zip'); }
      finally { ev.target.disabled = false; ev.target.textContent = `Baixar tudo (.zip)`; }
    } }, 'Baixar tudo (.zip)');
    const oneBtn = files.length === 1 && el('button', { class: 'btn big ok', onclick: () => Util.download(files[0].blob, files[0].name.split('/').pop()) }, 'Baixar ' + files[0].name.split('/').pop().replace(/^.*\./, '.').toUpperCase().slice(1));
    const irLista = el('button', { class: 'reset', type: 'button', onclick: () => listEl.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, 'Ver os arquivos ↓');
    resultsEl.replaceChildren(el('div', { class: 'results' },
      el('h5', {}, `✓ ${files.length} arquivo(s) · ${Util.fmtSize(total)}`),
      oneBtn || zipBtn, el('div', { style: { marginTop: '8px' } }, irLista)));
    listEl.replaceChildren(el('div', { class: 'rhead' }, el('h3', {}, `Arquivos gerados (${files.length})`),
      el('span', { class: 's' }, Util.fmtSize(total)), (oneBtn || zipBtn) && (files.length > 1 ? el('button', { class: 'btn ok', onclick: () => zipBtn.click() }, 'Baixar tudo (.zip)') : null)),
      el('div', { class: 'rlist' }, rows));
    listEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  const api = { renderWork, setStatus };
  renderWork();
}
