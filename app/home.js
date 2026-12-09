'use strict';
/* Tela inicial e navegação. */

const EM_BREVE = [];

function renderHome(root) {
  const search = el('input', { class: 'search', placeholder: 'Buscar ferramenta…', oninput: () => fill(search.value) });
  const list = el('div');
  function fill(q) {
    q = q.trim().toLowerCase();
    const match = t => !q || (t.name + ' ' + t.desc).toLowerCase().includes(q);
    list.replaceChildren();
    for (const cat of Object.keys(CATS)) {
      const ready = App.tools.filter(t => t.cat === cat && match(t));
      const soon = EM_BREVE.filter(t => t.cat === cat && match(t));
      if (!ready.length && !soon.length) continue;
      list.append(el('div', { class: 'cat' }, el('h3', {}, cat), el('div', { class: 'cards' },
        ready.map(t => card(t, false)), soon.map(t => card(t, true)))));
    }
  }
  function card(t, soon) {
    return el(soon ? 'div' : 'a', { class: 'tcard' + (soon ? ' soon' : ''), href: soon ? null : '#/' + t.id },
      el('div', { class: 'ic', style: { background: CATS[t.cat].color } }, t.icon),
      el('div', {}, el('div', { class: 'nm' }, t.name), el('div', { class: 'ds' }, t.desc)),
      soon && el('span', { class: 'badge' }, 'em breve'));
  }
  fill('');
  root.replaceChildren(
    el('div', { class: 'hero' }, el('h1', {}, 'Ferramentas PDF'), el('p', {}, 'Tudo roda no navegador, sem internet e sem instalar nada.')),
    search, list);
  search.focus();
}

function route() {
  const root = document.getElementById('app');
  const id = location.hash.replace(/^#\/?/, '');
  const tool = App.tools.find(t => t.id === id);
  window.scrollTo(0, 0);
  if (tool) { document.title = tool.name + ' · Ferramentas PDF'; openTool(tool, root); }
  else { document.title = 'Ferramentas PDF'; renderHome(root); }
}
window.addEventListener('hashchange', route);
// evita que soltar um arquivo fora da área abra o PDF no navegador
window.addEventListener('dragover', e => e.preventDefault());
window.addEventListener('drop', e => e.preventDefault());
route();
