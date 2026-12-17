'use strict';
/*
 * Diário Oficial -> RTF para importar no Folio Views (base "Leis e Normas").
 *
 * Formato copiado de uma exportação RTF da própria base:
 *  - cada ato começa com o parágrafo de estilo "NDoc" (caixa com borda):
 *      "Portaria 236<TAB>Data de Publicação no DO 14/12/2026<LINE>Origem SEMA<LINE>"
 *  - título no estilo "Título 1" (centralizado, negrito, 16)
 *  - corpo em Calibri 12; assinaturas no estilo "Assinatura" (centralizado)
 *  - tabelas no estilo "Tabela" (10, centralizado), cabeçalho sombreado
 *  - no fim: "(Publicado no DOE em dd/mm/aaaa, p. X-Y)"
 * Vários atos podem ir no mesmo arquivo: cada "NDoc" vira um registro na importação.
 */

/* ---------- leitura da página: linhas de texto + tabelas desenhadas ---------- */

/** Retângulos preenchidos/contornados da página, em coordenadas do PDF (y para cima). */
async function doePageRects(pg) {
  const OPS = pdfjsLib.OPS;
  const ol = await pg.getOperatorList();
  const mul = (A, B) => [A[0] * B[0] + A[2] * B[1], A[1] * B[0] + A[3] * B[1], A[0] * B[2] + A[2] * B[3], A[1] * B[2] + A[3] * B[3],
    A[0] * B[4] + A[2] * B[5] + A[4], A[1] * B[4] + A[3] * B[5] + A[5]];
  const pt = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  let ctm = [1, 0, 0, 1, 0, 0], fill = [0, 0, 0], stroke = [0, 0, 0];
  let subs = [], cur = null; // subcaminhos (pontos já transformados)
  const stack = [], rects = [];
  const bbox = pts => { const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]); return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }; };
  // um subcaminho de 4 cantos alinhados aos eixos é um retângulo (tabelas desenhadas com m/l/h em vez de "re")
  const asRect = pts => {
    let q = pts.slice(); if (q.length > 4 && Math.abs(q[0][0] - q[q.length - 1][0]) < 0.01 && Math.abs(q[0][1] - q[q.length - 1][1]) < 0.01) q.pop();
    if (q.length !== 4) return null;
    for (let i = 0; i < 4; i++) { const A = q[i], B = q[(i + 1) % 4]; if (Math.abs(A[0] - B[0]) > 0.05 && Math.abs(A[1] - B[1]) > 0.05) return null; }
    return bbox(q);
  };
  const flush = kind => {
    if (cur) subs.push(cur); cur = null;
    for (const sp of subs) {
      if (kind === 'fill') {
        const r = asRect(sp.pts) || (sp.pts.length === 2 ? bbox(sp.pts) : null);
        if (r) rects.push({ ...r, fill: fill.slice(), kind: 'fill' });
      } else {
        const pts = sp.closed && sp.pts.length > 2 ? sp.pts.concat([sp.pts[0]]) : sp.pts;
        for (let i = 0; i + 1 < pts.length; i++) {
          const A = pts[i], B = pts[i + 1];
          if (Math.abs(A[0] - B[0]) < 0.3 || Math.abs(A[1] - B[1]) < 0.3) rects.push({ ...bbox([A, B]), fill: stroke.slice(), kind: 'line' });
        }
      }
    }
    subs = [];
  };
  for (let i = 0; i < ol.fnArray.length; i++) {
    const fn = ol.fnArray[i], a = ol.argsArray[i];
    if (fn === OPS.save) stack.push([ctm, fill, stroke]);
    else if (fn === OPS.restore) { const s = stack.pop(); if (s) [ctm, fill, stroke] = s; }
    else if (fn === OPS.transform) ctm = mul(ctm, a);
    else if (fn === OPS.setFillRGBColor) fill = [a[0], a[1], a[2]];
    else if (fn === OPS.setStrokeRGBColor) stroke = [a[0], a[1], a[2]];
    else if (fn === OPS.setFillGray) fill = [a[0] * 255, a[0] * 255, a[0] * 255];
    else if (fn === OPS.setStrokeGray) stroke = [a[0] * 255, a[0] * 255, a[0] * 255];
    else if (fn === OPS.constructPath) {
      const [ops, coords] = a;
      let k = 0;
      for (const op of ops) {
        if (op === OPS.rectangle) {
          const [x, y, w, h] = coords.slice(k, k + 4); k += 4;
          if (cur) subs.push(cur);
          const p = [pt(ctm, x, y), pt(ctm, x + w, y), pt(ctm, x + w, y + h), pt(ctm, x, y + h)];
          subs.push({ pts: p, closed: true }); cur = null;
        } else if (op === OPS.moveTo) {
          if (cur) subs.push(cur);
          cur = { pts: [pt(ctm, coords[k], coords[k + 1])], closed: false }; k += 2;
        } else if (op === OPS.lineTo) {
          if (!cur) cur = { pts: [], closed: false };
          cur.pts.push(pt(ctm, coords[k], coords[k + 1])); k += 2;
        } else if (op === OPS.closePath) { if (cur) { cur.closed = true; subs.push(cur); cur = null; } }
        else if (op === OPS.curveTo) { k += 6; if (cur) cur.curve = true; }
        else if (op === OPS.curveTo2 || op === OPS.curveTo3) { k += 4; if (cur) cur.curve = true; }
      }
    } else if (fn === OPS.fill || fn === OPS.eoFill) flush('fill');
    else if (fn === OPS.fillStroke || fn === OPS.eoFillStroke || fn === OPS.closeFillStroke || fn === OPS.closeEOFillStroke) { const keep = subs.concat(cur ? [cur] : []); flush('fill'); subs = keep; flush('stroke'); }
    else if (fn === OPS.stroke || fn === OPS.closeStroke) flush('stroke');
    else if (fn === OPS.endPath) { subs = []; cur = null; }
  }
  return rects;
}

/** Itens de texto da página com negrito. y em coordenadas do PDF (para cima). */
async function doePageItems(pg) {
  await pg.getOperatorList(); // garante fontes carregadas
  const tc = await pg.getTextContent();
  const cache = new Map();
  const isBold = id => {
    if (!cache.has(id)) {
      let b = false;
      try { const f = (id.startsWith('g_') ? pg.commonObjs : pg.objs).get(id); b = !!(f && (f.bold || f.black || /bold|black|heavy/i.test(f.name || ''))); } catch {}
      cache.set(id, b);
    }
    return cache.get(id);
  };
  return tc.items.filter(it => 'str' in it && it.str !== '').map(it => ({
    x: it.transform[4], y: it.transform[5], w: it.width, size: Math.abs(it.transform[3]) || it.height || 9, str: it.str, bold: isBold(it.fontName),
  }));
}

/** Início/fim do texto visível do item (sem os espaços que o pdf.js conta na largura). */
function doeIx0(it) { const n = it.str.length || 1; return it.x + it.w * (it.str.length - it.str.trimStart().length) / n; }
function doeIx1(it) { const n = it.str.length || 1; return it.x + it.w * it.str.trimEnd().length / n; }

/** Agrupa itens em linhas (y para baixo). */
function doeItemsToLines(items, H) {
  const rows = [];
  for (const it of items) {
    const y = H - it.y;
    let r = rows.find(r => Math.abs(r.y - y) < it.size * 0.45);
    if (!r) rows.push(r = { y, size: it.size, items: [] });
    r.items.push(it);
  }
  return rows.map(r => {
    r.items.sort((a, b) => a.x - b.x);
    const spans = [];
    let lastEnd = null;
    for (const it of r.items) {
      let s = it.str;
      if (lastEnd !== null && it.x - lastEnd > r.size * 0.2 && !/^\s/.test(s)) s = ' ' + s;
      lastEnd = it.x + it.w;
      const prev = spans[spans.length - 1];
      if (prev && prev.bold === it.bold) prev.text += s; else spans.push({ text: s, bold: it.bold });
    }
    const text = spans.map(s => s.text).join('').replace(/\s+/g, ' ').trim();
    return { y: r.y, size: r.size, x0: r.items[0].x, x1: Math.max(...r.items.map(i => i.str.trim() ? doeIx1(i) : i.x)), spans, text };
  }).filter(l => l.text).sort((a, b) => a.y - b.y);
}

/** Monta tabelas a partir das linhas finas desenhadas (bordas de células). */
function doeTables(rects, items, H) {
  const thin = 1.6;
  // bordas pontilhadas/tracejadas vêm em pedacinhos: junta os colineares antes
  const hs = mergeSegs(rects.filter(r => r.y1 - r.y0 <= thin && r.x1 - r.x0 > 0.3 && r.x1 - r.x0 > r.y1 - r.y0 && isDark(r.fill))
    .map(r => ({ a: r.x0, b: r.x1, c: (r.y0 + r.y1) / 2 }))).filter(h => h.b - h.a > 4).map(h => ({ x0: h.a, x1: h.b, y: h.c }));
  const vs = mergeSegs(rects.filter(r => r.x1 - r.x0 <= thin && r.y1 - r.y0 > 0.3 && r.y1 - r.y0 > r.x1 - r.x0 && isDark(r.fill))
    .map(r => ({ a: r.y0, b: r.y1, c: (r.x0 + r.x1) / 2 }))).filter(v => v.b - v.a > 3).map(v => ({ x: v.c, y0: v.a, y1: v.b, joints: v.joints || [] }));
  const fills = rects.filter(r => r.kind === 'fill' && r.x1 - r.x0 > thin && r.y1 - r.y0 > thin && !isWhite(r.fill) && !isDark(r.fill));
  if (vs.length < 2) return doeTablesFaixa(fills, items, H, []);
  // agrupa segmentos que se tocam (união simples)
  const segs = [...hs.map(h => ({ x0: h.x0, x1: h.x1, y0: h.y, y1: h.y, h })), ...vs.map(v => ({ x0: v.x, x1: v.x, y0: v.y0, y1: v.y1, v }))];
  const parent = segs.map((_, i) => i);
  const find = i => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const tol = 2;
  const sorted = segs.map((s, i) => i).sort((a, b) => segs[a].x0 - segs[b].x0);
  for (let a = 0; a < sorted.length; a++) {
    const A = segs[sorted[a]];
    for (let b = a + 1; b < sorted.length; b++) {
      const B = segs[sorted[b]];
      if (B.x0 > A.x1 + tol) break;
      if (B.y0 <= A.y1 + tol && B.y1 >= A.y0 - tol) parent[find(sorted[a])] = find(sorted[b]);
    }
  }
  const groups = new Map();
  segs.forEach((s, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(s); });
  const tables = [];
  for (const g of groups.values()) {
    const H_ = g.filter(s => s.h).map(s => s.h), V_ = g.filter(s => s.v).map(s => s.v);
    if (V_.length < 2 || (H_.length < 2 && V_.length < 6)) continue;
    // linhas de grade: horizontais desenhadas + pontas dos segmentos verticais
    // (tabelas só com réguas verticais por linha, como os anexos da CAGE, não têm horizontais no corpo)
    const ys = uniq(H_.map(h => h.y).concat(V_.flatMap(v => [v.y0, v.y1, ...v.joints])), 1.2).sort((a, b) => b - a); // de cima para baixo
    if (ys.length < 2) continue;
    const left = Math.min(...g.map(s => s.x0)), right = Math.max(...g.map(s => s.x1));
    // 1) faixas (linhas da tabela) com as divisórias de coluna de cada uma
    const bands = [];
    for (let i = 0; i < ys.length - 1; i++) {
      const top = ys[i], bot = ys[i + 1], mid = (top + bot) / 2;
      if (top - bot < 3) continue;
      // bordas externas: se a régua vertical da ponta faltar, usa a extensão das horizontais
      const hx = H_.filter(h => Math.abs(h.y - top) < 1.5 || Math.abs(h.y - bot) < 1.5);
      const ext = hx.length ? [Math.min(...hx.map(h => h.x0)), Math.max(...hx.map(h => h.x1))] : [];
      const xs = uniq(V_.filter(v => v.y0 <= mid && v.y1 >= mid).map(v => v.x).concat(ext)).sort((a, b) => a - b);
      const band = items.filter(it => { const cy = it.y + it.size * 0.3; return cy > bot && cy < top && it.str.trim(); });
      // coluna sem régua na ponta (ex.: coluna de descrição sem borda esquerda): fecha pela posição do texto
      if (xs.length) {
        const lx = band.filter(it => it.x + it.w / 2 < xs[0]), rx = band.filter(it => it.x + it.w / 2 > xs[xs.length - 1]);
        if (lx.length) xs.unshift(Math.min(left, ...lx.map(it => it.x)) - 1);
        if (rx.length) xs.push(Math.max(right, ...rx.map(it => it.x + it.w)) + 1);
      }
      if (xs.length >= 2) bands.push({ top, bot, mid, xs, band });
    }
    // 2) colunas sem régua entre si (ex.: "%" e "SALDO"): divide pelo vão vazio que se repete nas linhas
    const byCell = new Map();
    bands.forEach((b, bi) => b.xs.forEach((x, c) => { if (c < b.xs.length - 1) { const k = x.toFixed(0) + ':' + b.xs[c + 1].toFixed(0); if (!byCell.has(k)) byCell.set(k, []); byCell.get(k).push([bi, x, b.xs[c + 1]]); } }));
    for (const list of byCell.values()) {
      if (list.length < 3) continue;
      const [, xa, xb] = list[0];
      const spans = list.map(([bi]) => bands[bi].band.filter(it => { const cx = it.x + it.w / 2; return cx > xa && cx < xb; }).map(it => [it.x, it.x + it.w]));
      const all = spans.flat().sort((p, q) => p[0] - q[0]);
      const gaps = []; let end = null;
      for (const [a, b] of all) { if (end !== null && a - end >= 4) gaps.push([end, a]); end = end === null ? b : Math.max(end, b); }
      for (const [g0, g1] of gaps) {
        const g = (g0 + g1) / 2;
        const both = spans.filter(sp => sp.some(([a, b]) => b <= g0 + 0.5) && sp.some(([a]) => a >= g1 - 0.5)).length;
        if (both < Math.max(3, list.length * 0.3)) continue;
        list.forEach(([bi]) => { const b = bands[bi]; if (!b.band.some(it => it.x < g && it.x + it.w > g)) { b.xs.push(g); b.xs.sort((p, q) => p - q); } });
      }
    }
    // 3) células; célula sem borda em cima (quando a linha tem bordas) continua a de cima (mesclada)
    const rows = [];
    for (const { top, bot, mid, xs } of bands) {
      const hTop = H_.filter(h => Math.abs(h.y - top) < 1.5);
      const cells = [];
      for (let c = 0; c < xs.length - 1; c++) {
        const x0 = xs[c], x1 = xs[c + 1];
        if (x1 - x0 < 2) continue;
        const its = items.filter(it => { const cx = it.x + it.w / 2, cy = it.y + it.size * 0.3; return cx > x0 && cx < x1 && cy > bot && cy < top; });
        const lines = doeItemsToLines(its, H);
        const shade = fills.find(f => f.x0 <= (x0 + x1) / 2 && f.x1 >= (x0 + x1) / 2 && f.y0 <= mid && f.y1 >= mid);
        const cm = (x0 + x1) / 2;
        const vcont = rows.length > 0 && hTop.length > 0 && !hTop.some(h => h.x0 <= cm && h.x1 >= cm) && !its.length;
        cells.push({ x0, x1, text: lines.map(l => l.text).join(' ').replace(/\s+/g, ' ').trim().replace(/(\d,\d) (\d)$/, '$1$2'), bold: its.length > 0 && its.every(i => i.bold || !i.str.trim()), fill: shade ? shade.fill : null, items: its, vcont });
      }
      if (cells.length) rows.push({ top, bot, cells });
    }
    if (!rows.length) continue;
    const used = new Set(rows.flatMap(r => r.cells.flatMap(c => c.items)));
    rows.forEach(r => r.cells.forEach(c => delete c.items));
    const L = Math.min(...rows.flatMap(r => r.cells.map(c => c.x0))), R = Math.max(...rows.flatMap(r => r.cells.map(c => c.x1)));
    tables.push({ left: L, right: R, top: H - ys[0], bottom: H - ys[ys.length - 1], rows, used });
  }
  return tables.concat(doeTablesFaixa(fills, items.filter(it => !tables.some(t => t.used.has(it))), H, tables));
}

/** Tabela sem réguas, só com a faixa de cabeçalho pintada (ex.: base de cálculo do IPVA):
 *  as células cinzas do cabeçalho dão as colunas; as linhas de texto abaixo, alinhadas a elas, são as linhas. */
function doeTablesFaixa(fills, items, H, regradas) {
  const dentro = f => regradas.some(t => (H - f.y1) >= t.top - 2 && (H - f.y0) <= t.bottom + 2);
  const cand = fills.filter(f => f.y1 - f.y0 < 30 && f.x1 - f.x0 < 320 && !dentro(f)).sort((p, q) => p.y0 - q.y0 || p.x0 - q.x0);
  const grupos = [];
  for (const f of cand) {
    const g = grupos.find(g => Math.abs(g[0].y0 - f.y0) < 1.2 && Math.abs(g[0].y1 - f.y1) < 1.2);
    if (g) g.push(f); else grupos.push([f]);
  }
  const tabelas = [];
  for (const g0 of grupos) {
    g0.sort((p, q) => p.x0 - q.x0);
    // cadeia de células encostadas
    const cad = [g0[0]];
    for (const f of g0.slice(1)) { if (f.x0 - cad[cad.length - 1].x1 < 3 && f.x1 > cad[cad.length - 1].x1 + 2) cad.push(f); }
    if (cad.length < 3) continue;
    const bx = [cad[0].x0];
    for (let i = 1; i < cad.length; i++) bx.push((cad[i - 1].x1 + cad[i].x0) / 2);
    bx.push(cad[cad.length - 1].x1);
    const left = bx[0], right = bx[bx.length - 1];
    const hTop = Math.max(...cad.map(f => f.y1)), hBot = Math.min(...cad.map(f => f.y0));
    const cx = it => it.x + it.w / 2, cy = it => it.y + it.size * 0.3;
    const col = x => { for (let i = 0; i < bx.length - 1; i++) if (x >= bx[i] - 0.5 && x < bx[i + 1] + 0.5) return i; return -1; };
    const usados = new Set();
    const celulas = (its, linha) => bx.slice(0, -1).map((x0, i) => {
      const cs = its.filter(it => col(cx(it)) === i).sort((p, q) => (q.y - p.y) || (p.x - q.x));
      cs.forEach(it => usados.add(it));
      const txt = doeItemsToLines(cs, H).map(l => l.text).join(linha ? ' ' : ' ').replace(/\s+/g, ' ').trim();
      // alinhamento como no PDF: folga à esquerda × à direita do texto dentro da coluna
      let al = 'qc', li = 0;
      const vis = cs.filter(it => it.str.trim());
      if (vis.length) {
        const a0 = Math.min(...vis.map(doeIx0)), a1 = Math.max(...vis.map(doeIx1));
        const fe = a0 - x0, fd = bx[i + 1] - a1;
        if (Math.abs(fe - fd) <= Math.max(2, (fe + fd) * 0.2)) al = 'qc';
        else if (fe < fd) { al = 'ql'; li = Math.max(0, fe - 2); } else al = 'qr';
      }
      return { x0, x1: bx[i + 1], text: txt, bold: cs.length > 0 && cs.every(it => it.bold || !it.str.trim()), fill: null, vcont: false, al, li };
    });
    // cabeçalho
    const cab = items.filter(it => cy(it) >= hBot - 1.5 && cy(it) <= hTop + 1.5 && cx(it) > left && cx(it) < right);
    const rows = [{ top: hTop, bot: hBot, cells: celulas(cab).map((c, i) => ({ ...c, bold: true, fill: cad[i].fill })) }];
    // corpo: linhas de texto abaixo, enquanto continuarem dentro das colunas
    const corpo = items.filter(it => cy(it) < hBot - 0.5 && cx(it) > left - 2 && cx(it) < right + 2 && it.str.trim());
    const linhas = [];
    for (const it of corpo.sort((p, q) => q.y - p.y)) {
      const l = linhas[linhas.length - 1];
      if (l && Math.abs(l.y - it.y) < it.size * 0.6) l.its.push(it); else linhas.push({ y: it.y, its: [it] });
    }
    let ultimo = hBot, passo = null;
    for (const l of linhas) {
      const gap = ultimo - l.y;
      if (passo && gap > Math.max(passo * 3.5, 14)) break;
      // linha de parágrafo comum (atravessa colunas) encerra a tabela
      if (l.its.some(it => it.x < left - 3 || it.x + it.w > right + 3 || col(it.x + 1) !== col(it.x + it.w - 1) && col(it.x + it.w - 1) - col(it.x + 1) > 1)) break;
      if (rows.length > 1 && !passo) passo = gap;
      const cs = celulas(l.its, true);
      const cheias = cs.filter(c => c.text);
      // linha só com a 1ª coluna (grupo: "MOTOS E CICLOS", "A.ANGELO") fica como no PDF: negrito, com o recuo dele
      rows.push({ top: l.y, bot: l.y, cells: cs, grupo: cheias.length === 1 && !!cs[0].text });
      ultimo = l.y;
    }
    if (rows.length < 2) continue;
    // dados: alinhamento que predomina em cada coluna (números à direita, textos à esquerda)
    for (let c = 0; c < bx.length - 1; c++) {
      const votos = {};
      rows.slice(1).filter(r => !r.grupo).forEach(r => { const x = r.cells[c]; if (x && x.text) votos[x.al] = (votos[x.al] || 0) + 1; });
      const top = Object.keys(votos).sort((p, q) => votos[q] - votos[p])[0];
      if (top) rows.slice(1).filter(r => !r.grupo).forEach(r => { const x = r.cells[c]; x.al = top; if (top !== 'ql') x.li = 0; });
    }
    cab.forEach(it => usados.add(it));
    const sig = rows[0].cells.map(c => c.text).join('|');
    tabelas.push({ left, right, top: H - hTop, bottom: H - ultimo, rows, used: usados, faixa: true, semBordas: true, sig, fonte: Math.max(...cab.concat(corpo).map(it => it.size)) });
  }
  return tabelas;
}

/** A mesma tabela de faixa continuando nas páginas seguintes (cabeçalho e títulos repetidos) vira uma tabela só. */
function doeUnirTabelas(blocks) {
  const norm = t => String(t || '').replace(/\s+/g, ' ').trim().toUpperCase();
  const out = [];
  for (const b of blocks) {
    if (b.type === 'table' && b.faixa) {
      let k = out.length - 1;
      const entre = [];
      while (k >= 0 && out[k].type === 'line') { entre.unshift(out[k]); k--; }
      const ant = k >= 0 ? out[k] : null;
      if (ant && ant.type === 'table' && ant.faixa && ant.sig === b.sig && ant.page !== b.page && entre.every(l => l.page === b.page && ant.antes.has(norm(l.text)))) {
        out.length = k + 1;
        ant.rows = ant.rows.concat(b.rows.slice(1));
        continue;
      }
      b.antes = new Set(out.filter(x => x.type === 'line' && x.page === b.page).slice(-8).map(l => norm(l.text)));
    }
    out.push(b);
  }
  return out;
}
/** Junta segmentos colineares (mesmo c) que se tocam ou quase. */
function mergeSegs(segs) {
  const out = [];
  // agrupa pela posição (c) com tolerância e, dentro do grupo, ordena pelo início (a)
  segs.sort((p, q) => p.c - q.c);
  const groups = [];
  for (const sg of segs) { const g = groups[groups.length - 1]; if (g && sg.c - g[0].c < 0.6) g.push(sg); else groups.push([sg]); }
  for (const g of groups) g.sort((p, q) => p.a - q.a);
  for (const sg of groups.flat()) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.c - sg.c) < 0.6 && sg.a <= last.b + 1.6 && sg.a >= last.a - 0.01) {
      // emenda entre dois pedaços "de verdade" (não tracejado) = limite de linha da tabela
      if (sg.b - sg.a >= 4 && last.lastLen >= 4 && sg.a >= last.b - 0.6) (last.joints ||= []).push(last.b);
      last.b = Math.max(last.b, sg.b); last.lastLen = sg.b - sg.a;
    } else out.push({ ...sg, lastLen: sg.b - sg.a });
  }
  return out;
}
function uniq(arr, tol = 1.5) { const out = []; for (const v of arr.slice().sort((a, b) => a - b)) if (!out.length || v - out[out.length - 1] > tol) out.push(v); return out; }
function isDark(c) { return c && c[0] < 90 && c[1] < 90 && c[2] < 90; }
function isWhite(c) { return !c || (c[0] > 245 && c[1] > 245 && c[2] > 245); }

/** Blocos da página em ordem: linhas de texto e tabelas. */
async function doePageBlocks(pg) {
  const H = pg.view[3] - pg.view[1];
  const [items, rects] = await Promise.all([doePageItems(pg), doePageRects(pg)]);
  const tables = doeTables(rects, items, H);
  const used = new Set(tables.flatMap(t => [...t.used]));
  const lines = doeItemsToLines(items.filter(i => !used.has(i)), H).map(l => ({ type: 'line', ...l }));
  const blocks = lines.concat(tables.map(t => ({ type: 'table', y: t.top, ...t })));
  return blocks.sort((a, b) => a.y - b.y);
}

/* ---------- recorte do ato ---------- */

const DOE_PROT = /^Protocolo:\s*\d{8,}/i;
const DOE_HEADER = /Diário Oficial N[ºo°]|^Porto Alegre, [a-zç-]+-feira|^Porto Alegre, (sábado|domingo)/i;
const DOE_CEP = /\/\s*RS\s*\/\s*\d{5}-?\d{3}/;
const DOE_ADDR = /(^|\s)(Av\.|Avenida|Rua|R\.|Praça|Pça\.?|Palácio|Estrada|Rodovia|Travessa|Largo|Alameda)\s|\bs\/n\b|\bandar\b|\bsala\b|\bbloco\b|\bCEP\b/i;
const isUpper = t => /[A-ZÁÉÍÓÚÂÊÔÃÕÇ]/.test(t) && t === t.toUpperCase();

/** Blocos do ato: do protocolo informado até o próximo "Protocolo:". */
async function doeActBlocks(d, protNum, startPage, paginas, maxPag = 40) {
  const out = [];
  let started = false;
  // páginas escolhidas para o RTF: começa no protocolo se ele estiver na 1ª delas; senão, do topo da página
  const lista = paginas && paginas.length ? paginas : null;
  const seq = lista || Array.from({ length: Math.min(d.numPages, startPage + maxPag) - startPage + 1 }, (_, i) => startPage + i);
  if (lista) {
    const prim = (await doePageBlocks(await d.getPage(lista[0]))).some(b => b.type === 'line' && DOE_PROT.test(b.text) && b.text.includes(protNum));
    if (!prim) started = true;
  }
  for (const n of seq) {
    const blocks = (await doePageBlocks(await d.getPage(n))).filter(b => b.type === 'table' || (b.y > 40 && !DOE_HEADER.test(b.text)));
    for (const b of blocks) {
      if (b.type === 'line' && DOE_PROT.test(b.text)) {
        if (!started) { if (b.text.includes(protNum)) { started = true; continue; } else continue; }
        return doeUnirTabelas(trimNextHeader(out));
      }
      if (!started) continue;
      out.push({ ...b, page: n });
    }
    if (!started && !lista && n === startPage) return [];
  }
  const fim = doeUnirTabelas(trimNextHeader(out));
  // acabou o limite de páginas sem achar o próximo ato: o ato continua (ex.: tabelas de centenas de páginas)
  if (!lista && seq[seq.length - 1] < d.numPages) fim.truncado = true;
  return fim;
}

/** Tira do fim o cabeçalho do próximo ato (seção, órgão, endereço). */
function trimNextHeader(blocks) {
  const L = blocks.slice();
  const isLine = b => b && b.type === 'line';
  const label = l => isLine(l) && l.text.length < 60 && !/[.,;:]$/.test(l.text) && l.spans.every(s => s.bold);
  if (label(L[L.length - 1]) && !isUpper(L[L.length - 1].text)) L.pop();
  for (let guard = 0; guard < 3; guard++) {
    let k = L.length - 1;
    if (k < 0 || !isLine(L[k]) || !DOE_CEP.test(L[k].text)) break;
    k--;
    for (let up = 0; up < 4 && k >= 0 && isLine(L[k]); up++) {
      const s = L[k].text;
      if (/[.;:]$/.test(s) || s.length > 110) break;
      if (DOE_ADDR.test(s) || isUpper(s) || (/\d/.test(s) && s.length < 70)) k--; else break;
    }
    if (k >= 0 && label(L[k]) && !isUpper(L[k].text)) k--;
    L.length = k + 1;
    if (label(L[L.length - 1]) && !isUpper(L[L.length - 1].text)) L.pop();
  }
  return L;
}

/* ---------- parágrafos ---------- */

const MARK = /^(Art\.?\s*\d|§|Parágrafo único|[IVXLC]+\s*[-–—.)]\s|[a-z]\)\s|[a-z]\.\s|\d+(\.\d+)*[.)]\s|\d+\s*[-–]\s|"|\*)/;

/** Remonta parágrafos (e mantém as tabelas no lugar). */
function doeParagraphs(blocks) {
  const lines = blocks.filter(b => b.type === 'line');
  if (!blocks.length) return [];
  // margens por página (anexos em paisagem ou com outra largura não podem "centralizar" o texto do ato)
  const margem = ls => {
    const body = ls.filter(l => l.text.length > 40);
    const ref = body.length ? body : ls.length ? ls : [{ x0: 28, x1: 566 }];
    // margem = posição que mais se repete (texto justificado começa/termina sempre no mesmo x);
    // com poucas linhas, os extremos
    const moda = (vals, pick) => {
      if (vals.length < 4) return pick(...vals);
      let best = null, cnt = 0;
      for (const v of vals) { const c = vals.filter(w => Math.abs(w - v) < 2.5).length; if (c > cnt || (c === cnt && pick(v, best) === v)) { cnt = c; best = v; } }
      return cnt >= 3 ? pick(best, ...vals.filter(w => Math.abs(w - best) < 2.5)) : pick(...vals);
    };
    return { left: moda(ref.map(l => l.x0), Math.min), right: moda(ref.map(l => l.x1), Math.max) };
  };
  const geral = margem(lines), porPag = new Map();
  for (const l of lines) {
    if (porPag.has(l.page)) continue;
    const daPag = lines.filter(m => m.page === l.page);
    // página quase só com tabela (poucas linhas de texto corrido): vale a margem do ato
    const tab = blocks.find(b => b.type === 'table' && b.page === l.page && b.right - b.left > 200);
    porPag.set(l.page, daPag.filter(m => m.text.length > 40).length >= 3 ? margem(daPag) : tab ? { left: tab.left, right: tab.right } : geral);
  }
  let left = geral.left, right = geral.right;
  for (const l of lines) {
    const m = porPag.get(l.page) || geral, w = m.right - m.left, c = (m.left + m.right) / 2;
    // linha justificada/comprida nunca é centralizada; centralizada = curta, com folga dos dois lados e simétrica
    const titulo = l.spans && l.spans.length && l.spans.every(sp => sp.bold || !sp.text.trim()) || isUpper(l.text);
    l.centered = ((l.x1 - l.x0) < w * 0.8 || titulo) && l.x0 > m.left + 12 && l.x1 < m.right - 12 && Math.abs((l.x0 + l.x1) / 2 - c) < w * 0.05;
    l.mRight = m.right;
  }
  const out = [];
  let cur = null, prev = null;
  for (const b of blocks) {
    if (b.type === 'table') { out.push({ table: b }); cur = null; prev = null; continue; }
    const l = b, lh = l.size * 1.2;
    const gap = prev && prev.page === l.page ? l.y - prev.y : lh;
    let mode = 'new';
    if (cur && prev) {
      const prevFull = prev.x1 > (prev.mRight || right) - l.size * 2.5;
      if (gap > lh * 1.6) mode = 'new';
      else if (prev.centered && l.centered) mode = 'line';
      else if (prev.centered !== l.centered) mode = 'new';
      else if (MARK.test(l.text)) mode = 'new';
      else if (prevFull) mode = 'join';
      // linha que termina em travessão/vírgula ou próxima começando com minúscula é continuação da frase
      // ("...Fundo do Plano Rio Grande –" + "FUNRIGS, criado..."; "...parágrafo 2º" + "do artigo 28...")
      else if (!prev.centered && (/[–—-]\s*$/.test(prev.text) || /^[a-zà-ÿ]/.test(l.text.trim()))) mode = 'join';
    }
    if (mode === 'new') {
      cur = { center: l.centered, blankBefore: !!(prev && prev.page === l.page && gap > lh * 1.6), parts: [] };
      out.push(cur);
    } else cur.parts.push(mode === 'line' ? { br: true } : { text: /\p{L}-$/u.test(prev.text) ? '' : ' ' }); // palavra quebrada com hífen: junta sem espaço
    for (const s of l.spans) cur.parts.push({ text: s.text, bold: s.bold });
    prev = l;
  }
  for (const p of out) if (p.parts) p.parts = cleanParts(p.parts);
  return out.filter(p => p.table || p.parts.some(s => s.text && s.text.trim()));
}
function cleanParts(parts) {
  const merged = [];
  for (const s of parts) {
    if (s.text) s.text = s.text.replace(/\s+/g, ' ').replace(/[“”„]/g, '"').replace(/[‘’]/g, "'");
    const m = merged[merged.length - 1];
    if (m && !m.br && !s.br && !!m.bold === !!s.bold) m.text += s.text; else merged.push({ ...s });
  }
  for (let i = 0; i < merged.length; i++) {
    const s = merged[i]; if (s.br) continue;
    s.text = s.text.replace(/(\S)\.\.\.(?=\s|"|$)/g, '$1 ...').replace(/\s+([,;:.])(?!\.\.)/g, '$1').replace(/^(\s*[IVXLC]+)\s*[–—]\s*/, '$1 - ').replace(/\s+[–—]\s+/g, ' - ');
    if (merged[i + 1] && /^\s*[,;:.]/.test(merged[i + 1].text || '')) s.text = s.text.replace(/\s+$/, '');
    if (merged[i + 1] && merged[i + 1].br) s.text = s.text.replace(/\s+$/, '');
    if (i > 0 && merged[i - 1].br) s.text = s.text.replace(/^\s+/, '');
  }
  if (merged[0] && !merged[0].br) merged[0].text = merged[0].text.replace(/^\s+/, '');
  const last = merged[merged.length - 1]; if (last && !last.br) last.text = last.text.replace(/\s+$/, '');
  return merged.filter(s => s.br || s.text !== '');
}
const paraText = p => (p.parts || []).map(s => (s.br ? '\n' : s.text)).join('');

/* ---------- título, cabeçalho e origem ---------- */

const MESES_EXT = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const PEQUENAS = new Set(['a', 'à', 'ao', 'aos', 'as', 'às', 'da', 'das', 'de', 'do', 'dos', 'e', 'em', 'na', 'nas', 'no', 'nos', 'o', 'os', 'ou', 'para', 'pela', 'pelas', 'pelo', 'pelos', 'por', 'com', 'sem', 'sob']);
const SIGLAS = new Set(['PGE', 'RS', 'PGE-RS', 'CAGE', 'SEMA', 'SEFAZ', 'OAB', 'DPE', 'PGE/DPE', 'SEI', 'PROA', 'FPE', 'CNPJ', 'CPF', 'SPGG', 'SEDUC', 'SES', 'SSP', 'SEAPI', 'SICT', 'SEDAC', 'SELT', 'SOP', 'SJCDH', 'SEDES', 'SICDHAS', 'SUSEPE', 'IPE', 'TCE', 'MP', 'TJ', 'TJRS', 'DETRAN', 'FEPAM', 'CORAG', 'PROCERGS', 'BANRISUL', 'CEEE', 'CORSAN', 'IGP', 'BM', 'CBM', 'DAER', 'FASE', 'FGTAS', 'IRGA', 'JUCISRS', 'METROPLAN', 'SEPLAG', 'CC', 'AG', 'SGG', 'SCC', 'IN', 'PL', 'LC']);

function tituloCase(s) {
  const words = s.toLowerCase().split(/(\s+)/);
  let first = true;
  return words.map(w => {
    if (/^\s+$/.test(w) || !w) return w;
    const raw = w.toUpperCase();
    const core = raw.replace(/[.,;:()"]/g, '');
    let out;
    if (SIGLAS.has(core)) out = w.toUpperCase();
    else if (!first && PEQUENAS.has(w.replace(/[.,;:()"]/g, ''))) out = w;
    else out = w.replace(/(^|[-/(])([a-zà-ÿ])/g, (m, p, c) => p + c.toUpperCase());
    first = false;
    return out;
  }).join('');
}

/**
 * A partir do título do DOE (ex.: "INSTRUÇÃO NORMATIVA CAGE Nº 3, DE 10 DE DEZEMBRO DE 2026.")
 * sugere: título "Instrução Normativa CAGE N. 03, de 10 de dezembro de 2026.",
 * cabeçalho "Instrução Normativa 3" e origem "CAGE".
 */
// Atos do Governador entram na base com Origem "Gov"
function doeOrigem(orgao, tipo) {
  const o = String(orgao || '').trim();
  if (/^(AG|GOV|GG|GAB|GABINETE|GOVERNADOR|PALACIO|PAL[ÁA]CIO)\b/i.test(o) || (!o && /^(Decreto|Lei)/i.test(tipo || ''))) return 'Gov';
  return o;
}
const dataExt = (d, m, a) => `${String(d).padStart(2, '0')} de ${m} de ${a}`;

/** Sugere título/cabeçalho/origem no padrão da base (levantado das 221 fichas da base pidap_leg). */
function doeSugestoes(tituloDoe, extras, orgao, data) {
  const t = String(tituloDoe || '').replace(/\s+/g, ' ').trim();
  const [dd, mm, aa] = (data || '').split('-').map(Number);
  const dataPub = dd ? dataExt(dd, MESES_EXT[mm - 1], aa) : '';
  const m = /^(.*?)\s+N\s*[º°o.]\s*([\d.\/-]+[A-Z]?)\s*[,.]?\s*(.*)$/i.exec(t);
  const NORMATIVO = /^(Portaria|Resolu|Decreto|Instru|Lei|Boletim|Edital|Ordem|Despacho|Delibera|Parecer|Ato|Aviso|Of[ií]cio|Circular|Comunicado|S[úu]mula|Apostila)/i;
  if (m && NORMATIVO.test(m[1])) {
    let tipoWords = m[1].trim().split(/\s+/);
    let sigla = '';
    const lastW = tipoWords[tipoWords.length - 1];
    if (tipoWords.length > 1 && /^[A-Z][A-Z\-\/]{1,9}$/.test(lastW) && (SIGLAS.has(lastW) || !/[AEIOU]{2}|[ÃÕÇ]/.test(lastW) && lastW.length <= 6 && !PEQUENAS.has(lastW.toLowerCase()))) {
      sigla = lastW; tipoWords = tipoWords.slice(0, -1);
    }
    const tipo = tituloCase(tipoWords.join(' '));
    const origem = doeOrigem(sigla || orgao, tipo);
    const num = m[2].replace(/\.$/, '');
    // base: Portaria/Ordem de Serviço com 3 dígitos (038), IN com 2 (03), Decreto/Lei com ponto de milhar (59.115)
    let numTitulo = num;
    if (/^\d+$/.test(num)) numTitulo = /^(Portaria|Ordem de Servi)/i.test(tipo) ? num.padStart(3, '0')
      : /^(Decreto|Lei)/i.test(tipo) && num.length > 3 ? Number(num).toLocaleString('pt-BR') : num.padStart(2, '0');
    const numCab = num.split('/')[0].replace(/\./g, '').replace(/^0+(?=\d)/, '');
    // base: Decreto, Lei, Instrução Normativa e Resolução usam a data do ato; os demais, a data de publicação
    const dm = /DE\s+(\d{1,2})[ºo°]?\s+DE\s+([A-ZÇ]+)\s+DE\s+(\d{4})/i.exec(m[3]);
    const usaDataAto = /^(Decreto|Lei|Instru|Resolu)/i.test(tipo);
    const dataTit = usaDataAto && dm && MESES_EXT.includes(dm[2].toLowerCase()) ? dataExt(parseInt(dm[1], 10), dm[2].toLowerCase(), dm[3]) : dataPub;
    const extra = (extras || []).map(x => tituloCase(x.replace(/[.:]$/, '')).replace(/^Procuradoria-Geral do Estado do Rio Grande do Sul$/i, 'PGE-RS')).filter(Boolean);
    let siglaTit = sigla || (/^(Portaria|Resolu|Instru)/i.test(tipo) ? (orgao || '') : '');
    if (/^Ordem de Servi/i.test(tipo) && origem === 'Gov') siglaTit = 'do Governador';
    else if (/^Ordem de Servi/i.test(tipo)) siglaTit = sigla || orgao || '';
    if (/^Portaria Conjunta/i.test(tipo)) siglaTit = siglaTit.replace(/-/g, '/');
    const titulo = `${tipo}${siglaTit ? ' ' + siglaTit : ''} N. ${numTitulo}${extra.length ? ' – ' + extra.join(' – ') : ''}${dataTit ? ', de ' + dataTit : ''}.`;
    return { titulo, cabecalho: `${tipo} ${numCab}`, origem: /^Portaria Conjunta/i.test(tipo) ? origem.replace(/\//g, '-') : origem };
  }
  if (!t) return { titulo: '', cabecalho: '', origem: doeOrigem(orgao) };
  const full = tituloCase([t].concat(extras || []).join(' ').replace(/[.:]$/, ''));
  const cab = full.replace(/\s+de\s+\d{1,2}\/\d{1,2}\/\d{4}/i, '');
  // base: títulos sem número terminam com a data de publicação ("..., de 11 de dezembro de 2026.")
  return { titulo: full + (dataPub && !/,\s+de\s+\d{1,2}\s+de\s+[a-zç]+\s+de\s+\d{4}$/i.test(full) ? ', de ' + dataPub : '') + '.', cabecalho: cab, origem: doeOrigem(orgao) };
}

/** Marcador (destino de salto) que a base coloca no cabeçalho: Portaria_SJCDH_606-2026 */
function doeMarcador(cabecalho, origem, data) {
  const ano = (String(data || '').match(/\d{4}$/) || [''])[0];
  const m = /^(.*\S)\s+(\d+)$/.exec(String(cabecalho || '').trim());
  if (!m || !ano) return '';
  return `${m[1]}_${origem || ''}_${m[2]}-${ano}`;
}

/** Extrai o ato e devolve parágrafos + sugestões de título/cabeçalho/origem. */
async function doeActInfo(d, r, data, paginas, maxPag) {
  if (!r.protocolo && !(paginas && paginas.length)) return null;
  const start = r.protPage || parseInt(String(r.range), 10) || r.page;
  const blocks = await doeActBlocks(d, r.protocolo || '\u0000', start, paginas, maxPag);
  const paras = doeParagraphs(blocks);
  if (!paras.length) return null;
  // Boletim da PGE: vai para a base de boletins (outro formato)
  const bol = /\bboletim\b/i.test(r.comment || '') ? doeBoletimInfo(paras) : null;
  if (bol) return { paras, tituloIndex: bol.tituloIndex, boletim: bol, cabecalho: `BOLETIM  ${bol.num} - ${bol.ano}`, origem: '', titulo: '', truncado: !!blocks.truncado };
  // título do DOE = primeiro parágrafo centralizado em negrito logo no início
  const semNum = s => s.replace(/[\d\W_]+/g, '');
  let ti = -1;
  for (let i = 0; i < Math.min(3, paras.length); i++) {
    const p = paras[i]; if (p.table) break;
    const tx = paraText(p);
    if (tx.length < 320 && (p.center || (semNum(tx).length > 5 && isUpper(semNum(tx))))) { ti = i; break; }
  }
  let tituloDoe = '', extras = [];
  if (ti >= 0) {
    const linhas = paraText(paras[ti]).split('\n').map(s => s.trim()).filter(Boolean);
    // títulos em 2 linhas que continuam a frase ficam juntos; linhas que são subtítulo viram extras
    tituloDoe = linhas[0];
    for (const l of linhas.slice(1)) { if (/^(DE|DO|DA|DAS|DOS|E|A)\s/i.test(l) || /[a-z]/.test(tituloDoe.slice(-1))) tituloDoe += ' ' + l; else if (/N\s*[º°]/.test(tituloDoe)) extras.push(l); else tituloDoe += ' ' + l; }
  }
  const sug = doeSugestoes(tituloDoe, extras, r.orgao, data);
  if (!/N\.\s/.test(sug.titulo || '')) {
    // contratos, termos aditivos, rescisões: "Termo Aditivo 2 - Contrato 2024/022806 - Processo 24100000205734"
    const tudo = paras.filter(p => p.parts).map(paraText).join('\n');
    const desc = String(r.comment || '').replace(/\s*\(\s*p[^)]*\)/i, '').replace(/\s+[-–]\s+Base\s+Access\s*$/i, '').replace(/^[^-–]+[-–]\s*/, '').trim();
    const ta = /Termo Aditivo\s+N[º°o.]?\s*(\d+)\D{0,15}Contrato:?\s*(?:n[º°]\s*)?(\d{4}\/\d+)/i.exec(tudo);
    const ctr = /(?:Contrato|FPE)\s*(?:n[º°o.]?\s*)?:?\s*(\d{4}\/\d{4,})/i.exec(tudo);
    const proc = /Processo(?:\s+Administrativo)?(?:\s+(?:SEI|PROA|Eletr[ôo]nico))?\s*(?:n[º°o.]?)?\s*:?\s*([\d.\/-]{8,})/i.exec(tudo);
    if (/^(Termo|Rescis|Contrato|Concess|Dispensa|Exonera|Nomea|Designa|Relota|Delega)/i.test(desc) || !sug.titulo) {
      let cab = ta ? `Termo Aditivo ${ta[1]} - Contrato ${ta[2]}`
        : /^Rescis/i.test(desc) && ctr ? `Rescisão de Contrato ${ctr[1]}`
        : desc + (ctr && !desc.includes(ctr[1]) ? ' ' + ctr[1] : '');
      if (proc) cab += ' - Processo ' + proc[1].replace(/\D/g, '');
      sug.cabecalho = cab;
      sug.origem = doeOrigem(r.orgao);
      // título no padrão da base: "Contrato PGE-RS N. 2024/022805 - Termo Aditivo N. 2 – Empresa, de 03 de dezembro de 2026."
      const emp = /CONTRATAD[OA]\s*:?\s*([^\n;]+?)(?=\s*[,;]?\s*(?:CNPJ|CPF|inscrit|com sede|\n|$))/i.exec(tudo);
      const [dd, mm, aa] = (data || '').split('-').map(Number);
      const sig = /^PGE$/i.test(sug.origem) ? 'PGE-RS' : sug.origem;
      const nomeEmp = emp ? emp[1].replace(/[.,]+$/, '').trim() : '';
      const empresa = emp ? ' – ' + (nomeEmp === nomeEmp.toUpperCase() ? tituloCase(nomeEmp) : nomeEmp).replace(/\bLtda\b/, 'Ltda.').replace(/\bS\/?a\b\.?$/i, 'S.A.').replace(/\.\.$/, '.') : '';
      const nCtr = ta ? ta[2] : ctr ? ctr[1] : '';
      if (nCtr && dd) {
        const base = /^Rescis/i.test(desc) ? `Rescisão Contrato ${sig} N. ${nCtr}` : `Contrato ${sig} N. ${nCtr}` + (ta ? ` - Termo Aditivo N. ${ta[1]}` : '');
        sug.titulo = `${base}${empresa}, de ${dataExt(dd, MESES_EXT[mm - 1], aa)}.`;
      } else if (!sug.titulo) sug.titulo = '';
    }
  }
  sug.titulo = doeTituloSemProcesso(sug.titulo);
  {
    // Súmula de Termo de Acordo de veículo particular — padrão da base:
    // "Súmula do Termo de Utilização de Veículo Particular em Serviço 26100000023874" / Origem DA-PGE /
    // "Súmula DA-PGE do Termos de Acordo para Utilização de Veículo Particular em Serviço, de 06 de outubro de 2026"
    const tudo = paras.filter(p => p.parts || p.table).map(p => p.table ? p.table.rows.map(r => r.cells.map(c => c.text).join(' ')).join('\n') : paraText(p)).join('\n');
    if (/S[ÚU]MULA/i.test(String(r.comment || '') + ' ' + tudo.slice(0, 400)) && /VE[ÍI]CULO\s+PARTICULAR/i.test(String(r.comment || '') + ' ' + tudo)) {
      const ex = /\b(\d{2})\/(\d{4})-(\d{7})-(\d)\b/.exec(tudo);
      const orig = /DA-PGE/i.test(String(r.comment || '') + tudo.slice(0, 400)) ? 'DA-PGE' : doeOrigem(r.orgao);
      const [dd, mm, aa] = (data || '').split('-').map(Number);
      sug.cabecalho = 'Súmula do Termo de Utilização de Veículo Particular em Serviço' + (ex ? ' ' + ex.slice(1).join('') : '');
      sug.origem = orig;
      sug.titulo = `Súmula ${orig} do Termos de Acordo para Utilização de Veículo Particular em Serviço` + (dd ? `, de ${dataExt(dd, MESES_EXT[mm - 1], aa)}` : '');
      return { paras, tituloIndex: ti, truncado: !!blocks.truncado, ...sug };
    }
  }
  // base: atos sem número separam o complemento com travessão ("Concessão de Licença Prêmio – Quadro de Pessoal da PGE")
  if (sug.titulo && !/\bN\.\s/.test(sug.titulo)) sug.titulo = sug.titulo.replace(/ - /g, ' – ');
  return { paras, tituloIndex: ti, truncado: !!blocks.truncado, ...sug };
}


// Parágrafo centralizado: na base, só nome+cargo usa o estilo Assinatura; "ANEXO ..." usa Anexo;
// CAPÍTULO/TÍTULO/Seção e demais subtítulos internos usam Título 2.
const CARGOS = /(Secret[áa]ri|Procurador|Governador|Diretor|Presidente|Contador|Coordenador|Chefe|Subsecret|Superintendente|Auditor|Assessor|Delegad|Comandante|Defensor|Prefeit|Gerente|Membro|Relator|Ordenador|Respons[áa]vel)/i;
const DIVISAO = /^(CAP[ÍI]TULO|T[ÍI]TULO|SE[ÇC][ÃA]O|SUBSE[ÇC][ÃA]O|LIVRO|PARTE)\b/i;
const ACAO = /^(DECRETA|RESOLVE|RESOLVEM|DETERMINA|DETERMINAM|RESOLVO|DECIDE)\s*:?$/i;
function doeTipoCentral(p) {
  const tx = (p.parts || []).map(x => x.br ? '\n' : x.text).join('').trim();
  if (/^ANEXO\b/i.test(tx)) return 'anexo';
  if (DIVISAO.test(tx)) return 'titulo2';
  const linhas = tx.split('\n').map(s => s.trim()).filter(Boolean);
  if (doeCabecalhoInstitucional(linhas)) return 'normal';
  if (linhas.length >= 2 && linhas.length <= 5 && linhas.slice(1).some(l => CARGOS.test(l))) return 'assinatura';
  if (linhas.length === 1 && CARGOS.test(tx) && tx.length < 90 && !/[:;]$/.test(tx)) return 'assinatura';
  if (linhas.length <= 2 && /^[A-ZÀ-Ý][A-Za-zÀ-ÿ .'-]+,$/.test(linhas[0] || '')) return 'assinatura';
  return 'normal';
}

// Base: "ANEXO ÚNICO↵CALENDÁRIO" e "CAPÍTULO I↵DAS DISPOSIÇÕES GERAIS" — o cabeçalho e o nome
// que vem logo abaixo ficam num parágrafo só, separados por quebra de linha.
function doeJuntarCabecalhos(paras) {
  const txt = p => (p.parts || []).map(x => x.br ? '\n' : x.text).join('').trim();
  const out = paras.map(p => ({ ...p }));
  for (let i = 0; i < out.length - 1; i++) {
    const p = out[i], q = out[i + 1];
    if (p.table || !p.parts || p.pular || q.table || !q.parts) continue;
    const t = txt(p), u = txt(q);
    if (!(/^ANEXO\b/i.test(t) || DIVISAO.test(t)) || t.length > 80 || t.includes('\n')) continue;
    if (!u || u.length > 160 || DISPOSITIVO.test(u) || /^ANEXO\b/i.test(u) || DIVISAO.test(u)) continue;
    if (!(q.center || isUpper(u))) continue;
    p.parts = p.parts.concat([{ br: true }], q.parts); q.pular = true; i++;
  }
  return out;
}

// Espaçamento da base nas normas (Lei, Decreto, Portaria, IN, Resolução, OS): uma linha vazia entre
// os elementos (ementa, preâmbulo, ação, Art., §, local/data, assinaturas); incisos, alíneas e itens
// colados entre si; nada de linha vazia junto de Título 1/Título 2, tabelas e do "(Publicado no DOE…)".
function doeTipoBloco(b) {
  if (b.t === 'table') return 'tabela';
  if (b.st !== 'normal') return b.st === 'tabela' ? 'tabela' : b.st;
  const tx = (b.runs || []).map(r => r.br ? ' ' : r.text).join('').trim();
  if (!tx) return 'vazio';
  if (/^Art\.?\s*\d/.test(tx)) return 'art';
  if (/^(§|Par[áa]grafo\s+[úu]nico)/i.test(tx)) return 'par';
  if (/^[IVXLC]+\s*[-–—]/.test(tx)) return 'inciso';
  if (/^[a-z]\)\s/.test(tx)) return 'alinea';
  if (/^\d+(\.\d+)*\s*[.)\-–—]?\s/.test(tx)) return 'item';
  return 'texto';
}
function doeEspacarNorma(B) {
  const tipos = B.map(doeTipoBloco);
  if (!tipos.includes('art')) return B;
  const LISTA = new Set(['inciso', 'alinea', 'item']);
  const out = [];
  let prev = null;
  B.forEach((b, i) => {
    const k = tipos[i];
    if (k === 'vazio') return;
    if (prev && !(prev === 'titulo1' || prev === 'titulo2' || k === 'titulo2' || prev === 'anexo' || prev === 'rodape'
      || prev === 'tabela' || k === 'tabela' || k === 'rodape' || (prev === k && LISTA.has(k))))
      out.push({ t: 'p', st: 'normal', al: '', runs: [] });
    out.push(b); prev = k;
  });
  return out;
}


// Assinatura alinhada à esquerda no DOE: nome em negrito ("Fulano," ou CAIXA ALTA) + linha(s) de cargo
function doeEhAssinatura(p) {
  if (!p.parts || !p.parts.length) return false;
  const tx = p.parts.map(x => x.br ? '\n' : x.text).join('').trim();
  const linhas = tx.split('\n').map(s => s.trim()).filter(Boolean);
  if (linhas.length < 2 || linhas.length > 5 || tx.length > 260) return false;
  const primeiro = p.parts.find(x => !x.br && x.text.trim());
  if (!primeiro || !primeiro.bold) return false;
  const nome = linhas[0];
  if (!/^[A-ZÀ-Ý][A-Za-zÀ-ÿ .'-]{4,70},?$/.test(nome) || /[:;]$/.test(nome) || /^(Art|Par[áa]grafo|RESOLVE|DECRETA|CONSIDERANDO)/i.test(nome)) return false;
  if (doeCabecalhoInstitucional(linhas)) return false;
  return linhas.slice(1).some(l => CARGOS.test(l));
}
// "ESTADO DO RIO GRANDE DO SUL / SECRETARIA DA FAZENDA / BASE DE CÁLCULO…": cabeçalho de anexo, não assinatura
function doeCabecalhoInstitucional(linhas) {
  return linhas.length >= 2 && !/,$/.test(linhas[0]) && linhas.every(l => isUpper(l)) && /^(ESTADO DO|GOVERNO DO|SECRETARIA|PROCURADORIA|PODER)/.test(linhas[0]);
}


// No DOE o nome e o cargo vêm em parágrafos separados; na base ficam num só parágrafo Assinatura (nome\linecargo)
function doeJuntarAssinaturas(paras) {
  const txt = p => (p.parts || []).map(x => x.br ? '\n' : x.text).join('').trim();
  const out = paras.map(p => ({ ...p }));
  for (let i = 0; i < out.length - 1; i++) {
    const p = out[i]; if (p.table || !p.parts) continue;
    const t = txt(p); const prim = p.parts.find(x => !x.br && x.text.trim());
    if (!prim || !prim.bold || t.includes('\n') || t.length > 70) continue;
    if (!/^[A-ZÀ-Ý][A-Za-zÀ-ÿ .'-]{4,69},?$/.test(t) || /^(Art|Par[áa]grafo|RESOLVE|DECRETA|CONSIDERANDO|ANEXO|CAP[ÍI]TULO)/i.test(t)) continue;
    if (!(/,$/.test(t) || t === t.toUpperCase())) continue;
    const juntos = [];
    for (let k = i + 1; k < out.length && juntos.length < 3; k++) {
      const q = out[k]; if (q.table || !q.parts || (q.blankBefore && juntos.length)) break;
      const u = txt(q); const qb = q.parts.find(x => !x.br && x.text.trim());
      if (!u || u.length > 110 || (qb && qb.bold && !CARGOS.test(u) && !juntos.length)) break;
      if (!(CARGOS.test(u) || (juntos.length && /,$/.test(txt(out[k - 1]))))) break;
      juntos.push(k);
      if (!/,$/.test(u)) break;
    }
    if (!juntos.length || !juntos.some(k => CARGOS.test(txt(out[k])))) continue;
    for (const k of juntos) { p.parts = p.parts.concat([{ br: true }], out[k].parts); out[k].pular = true; }
    p.assinatura = true; p.center = false;
    i = juntos[juntos.length - 1];
  }
  return out;
}

const paraTextoCurto = p => (p.parts || []).map(x => x.br ? ' ' : x.text).join('').trim().length < 160;


// Todo ato precisa de título (Título 1). Se não foi detectado nem digitado, monta um a partir do
// título do DOE ou do cabeçalho/comentário, com a data de publicação no fim.
function doeTituloReserva(info, r, data) {
  const [dd, mm, aa] = String(data || '').split('-').map(Number);
  const fim = dd ? ', de ' + dataExt(dd, MESES_EXT[mm - 1], aa) + '.' : '.';
  const doeTit = info && info.tituloIndex >= 0 && info.paras[info.tituloIndex] ? paraText(info.paras[info.tituloIndex]).replace(/\s+/g, ' ').trim() : '';
  if (doeTit) return doeTituloSemProcesso(tituloCase(doeTit.replace(/[.:]$/, '')).replace(/\s+N\s*[º°]\s*/i, ' N. ') + (/\bde\s+\d{4}$/i.test(doeTit) ? '.' : fim));
  const base = (info && info.cabecalho) || String(r.comment || '').replace(/\s*\(\s*p[^)]*\)/i, '').replace(/\s+[-–]\s+Base\s+Access\s*$/i, '').replace(/^[^-–]+[-–]\s*/, '').trim();
  return base ? doeTituloSemProcesso(base.replace(/[.,]$/, '')).replace(/ - /g, ' – ') + fim : '';
}


// O número do processo fica só no cabeçalho (retângulo); no Título 1 ele sai.
function doeTituloSemProcesso(t) {
  return String(t || '')
    .replace(/\s*[-–—]?\s*(?:Processo|Proc\.|PROA|SEI)(?:\s+(?:Administrativo|Eletr[ôo]nico|SEI|PROA))?\s*(?:n[º°o.]?\s*)?:?\s*[\d.\/-]{6,}/gi, '')
    .replace(/\s+,/g, ',').replace(/\s*[-–—]\s*(?=,|\.$|$)/g, '').replace(/\s{2,}/g, ' ').trim();
}


// Rótulos em negrito no meio do texto (PARTES:, OBJETO:, PRAZO DE VIGÊNCIA:, VALOR:...) começam parágrafo próprio, como na base
const ROTULO = /^[A-ZÀ-Ý][A-ZÀ-Ý0-9ºª \/().,-]{1,70}:\s*$/;
// Dispositivos (Art., §, Parágrafo único, incisos, alíneas) vêm em sequência, sem linha em branco entre eles
const DISPOSITIVO = /^(Art\.?\s*\d|§|Par[áa]grafo\s+[úu]nico|[IVXLC]+\s*[-–—]\s|[a-z]\)\s|\d{1,2}\s*[-–—)]\s)/;
// "Porto Alegre, 02 de dezembro de 2026." / "PALÁCIO PIRATINI, em Porto Alegre, ..." ficam no corpo, sem centralizar
const LOCAL_DATA = /^([A-ZÀ-Ý][\wÀ-ÿ .'-]{2,60},\s*)?(em\s+)?[A-ZÀ-Ý][\wÀ-ÿ .'-]{2,40},\s*(em\s+)?\d{1,2}[º°]?\s+de\s+[a-zç]+\s+de\s+\d{4}\.?$/i;
function doeAjustesBase(paras) {
  const out = [];
  for (const p of paras) {
    if (p.table || !p.parts) { out.push(p); continue; }
    // junta partes vizinhas com o mesmo negrito (o rótulo às vezes vem picado)
    const parts = [];
    for (const x of p.parts) { const l = parts[parts.length - 1]; if (l && !l.br && !x.br && !!l.bold === !!x.bold) l.text += x.text; else parts.push({ ...x }); }
    let cur = { ...p, parts: [] }, txt = '';
    for (const x of parts) {
      if (!x.br && x.bold && ROTULO.test(x.text.trim()) && /[.;]\s*$/.test(txt) && !p.center) {
        out.push(cur); cur = { ...p, parts: [], blankBefore: false }; txt = '';
      }
      cur.parts.push(x); txt += x.br ? ' ' : x.text;
    }
    out.push(cur);
  }
  for (const p of out) {
    if (!p.parts) continue;
    const tx = paraText(p).trim();
    if (DISPOSITIVO.test(tx)) p.blankBefore = false;
    if (p.center && LOCAL_DATA.test(tx.replace(/\s+/g, ' '))) p.center = false;
  }
  return out;
}

/* ---------- RTF ---------- */
const CP1252 = { '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87, 'ˆ': 0x88, '‰': 0x89, 'Š': 0x8a, '‹': 0x8b, 'Œ': 0x8c, 'Ž': 0x8e,
  '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '˜': 0x98, '™': 0x99, 'š': 0x9a, '›': 0x9b, 'œ': 0x9c, 'ž': 0x9e, 'Ÿ': 0x9f };
function rtfEsc(s) {
  let o = '';
  for (const ch of String(s)) {
    const c = ch.codePointAt(0);
    if (ch === '\\' || ch === '{' || ch === '}') o += '\\' + ch;
    else if (c === 0xa0) o += ' ';
    else if (c < 0x80) o += ch;
    else if (c >= 0xa0 && c <= 0xff) o += "\\'" + c.toString(16).padStart(2, '0');
    else if (CP1252[ch]) o += "\\'" + CP1252[ch].toString(16);
    else o += '\\u' + (c > 32767 ? c - 65536 : c) + '?';
  }
  return o;
}

const NDOC = '\\sl275\\slmult1\\sb180\\sa180\\tx10080\\brdrl\\brdrs\\brdrw30\\brsp43\\brdrcf1\\brdrt\\brdrs\\brdrw30\\brsp43\\brdrcf1\\brdrr\\brdrs\\brdrw30\\brsp43\\brdrcf1\\brdrb\\brdrs\\brdrw30\\brsp43\\brdrcf1';
const CH = '\\i0\\ul0\\strike0\\v0\\f0\\cf0\\nosupersub';
const BODY = '\\pard '; // Nível normal sem alinhamento próprio: herda o do estilo (como o Folio exporta)

/** Um documento RTF com vários atos (cada um começa com o cabeçalho NDoc). */
class FolioRtf {
  constructor() { this.colors = [[0, 0, 0], [192, 192, 192], [146, 208, 80]]; this.acts = []; }
  color(c) {
    const k = this.colors.findIndex(x => Math.abs(x[0] - c[0]) < 4 && Math.abs(x[1] - c[1]) < 4 && Math.abs(x[2] - c[2]) < 4);
    if (k >= 0) return k;
    this.colors.push(c.map(v => Math.round(v))); return this.colors.length - 1;
  }
  runs(parts, size = 24) {
    return parts.map(s => s.br ? '\\line ' : `{${s.bold ? '\\b' : '\\b0'}${s.italic ? '\\i' : '\\i0'}${CH.replace('\\i0', '')}\\fs${size} ${rtfEsc(s.text)}}`).join('');
  }
  // assinatura no padrão da base: nome em negrito terminando em vírgula, cargo sem negrito
  assinaturaRuns(parts) {
    const i = parts.findIndex(x => x.br);
    if (i < 0) return parts.map(x => ({ ...x, bold: true }));
    const nome = parts.slice(0, i).map(x => ({ ...x, bold: true })), cargo = parts.slice(i + 1).map(x => x.br ? x : { ...x, bold: false });
    const ult = [...nome].reverse().find(x => !x.br && x.text.trim());
    if (ult && !/[,.]\s*$/.test(ult.text)) ult.text = ult.text.replace(/\s*$/, ',');
    return nome.concat([{ br: true }], cargo);
  }
  /** Monta o ato como blocos (parágrafos com estilo/alinhamento e tabelas) — editáveis antes de virar RTF. */
  addAct({ cabecalho, data, origem, titulo, paras, tituloIndex, rodape }) {
    const B = [];
    const P = (st, al, runs) => B.push({ t: 'p', st, al, runs: runs.map(r => ({ ...r })) });
    if (titulo) P('titulo1', 'qc', [{ text: titulo, bold: true }]);
    paras = doeJuntarCabecalhos(doeJuntarAssinaturas(doeAjustesBase(paras)));
    let aposRegistre = false; // base: assinatura depois de "Registre-se e publique-se." fica à esquerda, em Nível normal
    paras.forEach((p, i) => {
      if (p.pular) return;
      if (i === tituloIndex && titulo) return; // título do DOE substituído pelo título padronizado
      const aposTabela = i > 0 && paras[i - 1] && paras[i - 1].table;
      if (p.table) { P('tabela', 'ql', []); B.push({ t: 'table', table: p.table }); P('tabela', 'qc', []); return; }
      if (p.blankBefore && i > 0 && !aposTabela && !(i === tituloIndex + 1 && titulo)) P('normal', '', []);
      const negrito = p.parts.map(x => x.br ? x : { ...x, bold: true });
      const tx = paraText(p).replace(/\s+/g, ' ').trim();
      const k = doeTipoCentral(p);
      const ehAssin = (p.center && k === 'assinatura') || p.assinatura || doeEhAssinatura(p);
      if (/^Registre-se\b/i.test(tx)) { aposRegistre = true; P('normal', '', p.parts); return; }
      if (aposRegistre && ehAssin) { P('normal', '', this.assinaturaRuns(p.parts)); return; }
      aposRegistre = false;
      if (k === 'anexo' && tx.length < 200) P('anexo', 'qc', negrito);
      else if (k === 'titulo2') P('titulo2', 'qc', negrito);
      else if (p.center && k === 'assinatura') P('assinatura', 'qc', this.assinaturaRuns(p.parts));
      else if (p.assinatura || doeEhAssinatura(p)) P('assinatura', 'qc', this.assinaturaRuns(p.parts)); // base: assinatura sempre no estilo Assinatura
      // subtítulos em geral (centralizados no DOE) → Título 2
      else if (p.center && tx.length < 200 && !ACAO.test(tx) && !LOCAL_DATA.test(tx) && !/^de\s+\d/i.test(tx) && !/[,;]$/.test(tx)) P('titulo2', 'qc', negrito);
      else P('normal', '', p.parts); // Nível normal: alinhamento herdado do estilo, como na base
    });
    if (rodape) {
      // base: o "(Publicado no DOE…)" fica logo depois das assinaturas, antes dos anexos
      let j = B.findIndex(x => x.st === 'anexo');
      if (j > 0) {
        while (j > 0 && B[j - 1].st === 'normal' && !(B[j - 1].runs || []).length) B.splice(--j, 1);
        B.splice(j, 0, { t: 'p', st: 'rodape', al: '', runs: [{ text: rodape }] });
      } else P('rodape', '', [{ text: rodape }]);
    }
    this.acts.push({ cabecalho: cabecalho || '', data: (data || '').replace(/-/g, '/'), origem: origem || '', blocks: doeEspacarNorma(B) });
  }
  block(b) {
    if (b.t === 'table') return this.table(b.table);
    const r = b.runs || [];
    switch (b.st) {
      case 'titulo1': return `\\pard \\s38 \\qc\\sl240\\slmult1\\sa200 ${this.runs(r, 32)}\\par\n`;
      case 'titulo2': return `\\pard \\s39 \\qc\\sb216\\sa216 ${this.runs(r)}\\par\n`;
      case 'assinatura': return `\\pard \\s12 \\qc ${this.runs(r)}\\par\n`;
      case 'anexo': return `\\pard \\s11 \\qc\\sa200\\brdrb\\brdrs\\brdrw14\\brsp0\\brdrcf1 ${this.runs(r)}\\par\n`;
      case 'tabela': return `\\pard \\s35 ${b.al === 'qc' ? '\\qc' : ''}\\sl240\\slmult1 ${this.runs(r, 20)}\\par\n`;
      case 'rodape': return `\\pard ${this.runs(r)}\\par\n`;
      default:
        if (b.al === 'qc') return `\\pard \\qc\\sl0\\slmult1\\sb0\\sa0 ${this.runs(r)}\\par\n`;
        if (b.al === 'ql') return `\\pard \\ql\\sl0\\slmult1\\sb0\\sa0\\li0\\ri0\\fi0 ${this.runs(r)}\\par\n`;
        if (b.al === 'qj') return `\\pard \\qj\\sl0\\slmult1\\sb0\\sa0\\li0\\ri0\\fi0 ${this.runs(r)}\\par\n`;
        return BODY + this.runs(r) + '\\par\n';
    }
  }
  actRtf(a) {
    const mk = rtfEsc(doeMarcador(a.cabecalho, a.origem, a.data));
    const bk = mk ? `{\\*\\bkmkstart ${mk}}{\\*\\bkmkend ${mk}}` : '';
    let o = `\\pard\\plain \\s1 ${NDOC} {\\b\\f0\\fs24 ${rtfEsc(a.cabecalho)}\\tab Data de Publica\\'e7\\'e3o no DO ${rtfEsc(a.data)}\\line Origem ${rtfEsc(a.origem)} \\line ${bk}\\par }\n`;
    for (const b of a.blocks) o += this.block(b);
    return o;
  }
  get body() { return this.acts.map(a => this.actRtf(a)).join(''); }
  table(t) {
    // tabelas largas (muitas colunas ou PDF em paisagem) usam a largura de página deitada, como nas fichas da base
    const nCols = Math.max(...t.rows.map(r => r.cells.length));
    const span = Math.max(1, t.right - t.left), total = nCols >= 6 || span > 560 ? 15400 : 10535;
    // larguras: cada coluna recebe pelo menos o espaço da maior palavra/número dela (Calibri 10 ≈ 105 twips/caractere);
    // o que sobra é repartido na proporção do PDF
    const bx = uniq(t.rows.flatMap(r => r.cells.flatMap(c => [c.x0, c.x1])), 1.5).sort((p, q) => p - q);
    const idx = x => bx.reduce((bi, v, i) => Math.abs(v - x) < Math.abs(bx[bi] - x) ? i : bi, 0);
    const tw = n => Math.min(n, 22) * 115 + 220;
    let wd = new Array(bx.length - 1).fill(160);
    const spans = t.rows.flatMap(r => r.cells.map(c => ({ i0: idx(c.x0), i1: idx(c.x1), n: Math.max(0, ...String(c.text || '').split(/\s+/).map(w => w.length)) })))
      .filter(c => c.i1 > c.i0 && c.n).sort((p, q) => (p.i1 - p.i0) - (q.i1 - q.i0));
    for (const c of spans) { // célula que ocupa várias colunas elementares: o que faltar é dividido entre elas
      const have = wd.slice(c.i0, c.i1).reduce((p, q) => p + q, 0), want = tw(c.n);
      if (want > have) for (let i = c.i0; i < c.i1; i++) wd[i] += (want - have) / (c.i1 - c.i0);
    }
    if (t.semBordas) wd = bx.slice(1).map((x, i) => (x - bx[i]) * 20); // tabela sem réguas: proporções do PDF
    const sumNeed = wd.reduce((p, q) => p + q, 0);
    // não coube: diminui a fonte da tabela (até 7 pt) antes de apertar as colunas
    const fs = t.semBordas ? 14 : sumNeed > total ? Math.max(14, Math.floor(20 * total / sumNeed) - 1) : 20;
    const escala = total / Math.max(1, bx[bx.length - 1] - bx[0]); // twips por ponto do PDF
    if (sumNeed >= total) wd = wd.map(w => w * total / sumNeed);
    else { const rest = total - sumNeed; wd = wd.map((w, i) => w + rest * (bx[i + 1] - bx[i]) / Math.max(1, bx[bx.length - 1] - bx[0])); }
    const cx = [0]; wd.forEach(w => cx.push(cx[cx.length - 1] + w));
    const cellX = x => Math.round(cx[idx(x)]);
    let o = '';
    // linhas vazias (espaçadores do PDF) saem; célula "continua a de cima" vira mesclagem vertical
    const rows = t.rows.filter(r => r.cells.some(c => c.text || c.vcont));
    rows.forEach((row, ri) => row.cells.forEach(c => {
      const below = rows[ri + 1] && rows[ri + 1].cells.find(d => Math.abs(d.x0 - c.x0) < 1.5 && Math.abs(d.x1 - c.x1) < 1.5);
      c.vfirst = !c.vcont && !!(below && below.vcont);
    }));
    for (const row of rows) {
      o += '\\trowd\\trgaph75\\trqc\\trleft-75\\trautofit1 ';
      for (const c of row.cells) {
        if (c.vcont) o += '\\clvmrg'; else if (c.vfirst) o += '\\clvmgf';
        o += t.semBordas ? '\\clvertalc' : '\\clvertalc\\clbrdrl\\brdrs\\brdrw15\\brdrcf0\\clbrdrr\\brdrs\\brdrw15\\brdrcf0\\clbrdrt\\brdrs\\brdrw15\\brdrcf0\\clbrdrb\\brdrs\\brdrw15\\brdrcf0';
        if (c.fill) { const k = this.color(c.fill); o += `\\clcfpat${k}\\clcbpat${k}\\clshdng10000`; }
        o += `\\cellx${cellX(c.x1)}`;
      }
      o += '\n';
      for (const c of row.cells) {
        const tx = c.vcont ? '' : c.text;
        if (!tx && t.semBordas) { o += '\\pard\\intbl \\s35 \\cell'; continue; }
        if (row.grupo) c.bold = true; // célula vazia enxuta (tabelas de milhares de linhas)
        const quebra = tx.includes('\n') || /\S\s+(Ano|Placa|Chassi|Renavam|Cor|Modelo):/.test(tx);
        const corpo = quebra ? tx.split(/\n|\s+(?=(?:Ano|Placa|Chassi|Renavam|Cor|Modelo):)/).map(rtfEsc).join('\\line ') : rtfEsc(tx);
        const al = quebra ? '\\ql' : t.semBordas && c.al ? '\\' + c.al + (c.li ? `\\li${Math.round(c.li * escala)}` : '') : '\\qc';
        o += `\\pard\\intbl \\s35 ${al}\\sl240\\slmult1 {${c.bold ? '\\b' : '\\b0'}${CH}\\fs${fs} ${corpo}\\cell}`;
      }
      o += '\\pard\\intbl \\row\n';
    }
    return o;
  }
  toBlob() {
    const corpo = this.body; // gera antes: as tabelas registram cores na colortbl
    const ct = '{\\colortbl' + this.colors.map(c => `\\red${c[0]}\\green${c[1]}\\blue${c[2]};`).join('') + '}';
    // Estilo 0 com o nome "Nível normal": o Folio liga o texto comum ao Nível normal e mantém o negrito.
    // (com o nome "Normal" ele cria um estilo à parte; sem estilo 0 o negrito some; sem nome vira "Parágrafo")
    const st = '{\\stylesheet{\\s0\\qj\\sl0\\slmult1\\sb0\\sa0\\li0\\ri0\\fi0 \\b0\\i0\\ul0\\strike0\\v0\\expnd0\\expndtw0\\outl0\\shad0\\f0\\fs24\\cf0\\nosupersub N\\\'edvel normal;}'
      + `{\\s1${NDOC} \\b\\f0\\fs24 NDoc;}`
      + `{\\s10\\qc\\sb180\\sa180 \\b\\f0\\fs24 Altera\\'e7\\'e3o;}{\\s11\\qc\\sa200\\brdrb\\brdrs\\brdrw14\\brsp0\\brdrcf1 \\b\\f0\\fs24\\cf0 Anexo;}`
      + `{\\s12\\qc \\b\\f0\\fs24\\cf0 Assinatura;}{\\s35\\sl240\\slmult1 \\b\\f0\\fs20\\cf0 Tabela;}`
      + `{\\s38\\qc\\sl240\\slmult1\\sa200 \\b\\f0\\fs32 T\\'edtulo 1;}{\\s39\\qc\\sb216\\sa216 \\b\\f0\\fs24\\cf0 T\\'edtulo 2;}}`;
    const doc = '{\\rtf1\\ansi\\ansicpg1252\\deff0{\\fonttbl{\\f0\\fswiss\\fcharset0 Calibri;}}' + ct + st
      + '\\paperw12240\\paperh15840\\margl1800\\margt1440\\margr1800\\margb1440\\widowctrl\\sectd\n' + corpo + '}';
    return new Blob([doc], { type: 'application/rtf' });
  }
}

/* ===================== Base de Boletins (pidap_boletim) ===================== */
function doeBoletimInfo(paras) {
  for (let i = 0; i < Math.min(5, paras.length); i++) {
    const p = paras[i]; if (p.table) break;
    const m = /BOLETIM\s*(?:N\s*[º°o.]?)?\s*(\d+)\s*[\/\-]\s*(\d{4})/i.exec(paraText(p));
    if (m) return { num: +m[1], ano: +m[2], tituloIndex: i };
  }
  return null;
}
const BOL_ROTULO = /^[A-ZÀ-Ý][A-ZÀ-Ý ./()-]{1,40}:\s/; // PROCESSO: / NOME: / CARGO: …

/** RTF no padrão da base de boletins: NDoc "BOLETIM  N - AAAA" com destino BOLETIM_N_AAAA, portarias em
 *  Subtítulo, todo o resto em Nível normal justificado com 12 pt depois, sem linhas vazias, e a assinatura
 *  "Nome,↵Cargo.↵(Publicado no DOE em …)" num parágrafo só. */
class BoletimRtf extends FolioRtf {
  addBoletim({ num, ano, paras, tituloIndex, rodape }) {
    const B = [];
    const P = (st, al, runs) => B.push({ t: 'p', st, al, runs: runs.map(r => ({ ...r })) });
    const txt = p => paraText(p).replace(/\s+/g, ' ').trim();
    const ps0 = paras.filter((p, i) => i > tituloIndex && !p.pular);
    // frase que o PDF quebrou num "§" no começo da linha: volta para o parágrafo anterior
    const ps = [];
    for (const p of ps0) {
      const ant = ps[ps.length - 1];
      if (ant && !ant.table && !p.table && !p.center && !ant.center && /^§/.test(txt(p)) && /[,a-zà-ÿ\d]$/.test(txt(ant)))
        ps[ps.length - 1] = { ...ant, parts: ant.parts.concat([{ text: ' ' }], p.parts) };
      else ps.push(p);
    }
    // "1 ) RECONHECE" → "1) RECONHECE"
    for (const p of ps) if (p.parts && p.parts[0] && !p.parts[0].br) p.parts = [{ ...p.parts[0], text: p.parts[0].text.replace(/^(\s*\d+)\s+\)/, '$1)') }].concat(p.parts.slice(1));
    // assinatura final: depois do último "Registre-se e publique-se." (ou o último bloco nome,/cargo)
    let ia = -1;
    for (let i = ps.length - 1; i >= 0; i--) if (!ps[i].table && /^Registre-se/i.test(txt(ps[i]))) { ia = i + 1; break; }
    if (ia < 0) for (let i = ps.length - 1; i >= Math.max(0, ps.length - 3); i--) if (!ps[i].table && /^[^,\n]{3,70},$/.test(paraText(ps[i]).split('\n')[0].trim())) { ia = i; break; }
    const corpo = ia >= 0 ? ps.slice(0, ia) : ps, fim = ia >= 0 ? ps.slice(ia) : [];
    for (let i = 0; i < corpo.length; i++) {
      const p = corpo[i];
      if (p.table) { B.push({ t: 'table', table: p.table }); P('normal', '', []); continue; }
      let parts = p.parts;
      // afastamentos: PROCESSO:, NOME:, CARGO: … num parágrafo só, separados por quebra de linha
      if (BOL_ROTULO.test(txt(p))) {
        while (corpo[i + 1] && !corpo[i + 1].table && BOL_ROTULO.test(txt(corpo[i + 1]))) { parts = parts.concat([{ br: true }], corpo[i + 1].parts); i++; }
      }
      const t = txt(p);
      const titulo = p.center && t.length < 200 && !/,$/.test(t);
      if (titulo) P('subtitulo', 'qc', parts.map(x => x.br ? x : { ...x, bold: true }));
      else P('normal', '', parts);
    }
    // assinatura: nome (negrito, com vírgula) ↵ cargo ↵ (Publicado no DOE …)
    const linhas = fim.filter(p => !p.table).flatMap(p => paraText(p).split('\n')).map(l => l.trim()).filter(Boolean);
    if (linhas.length) {
      const nome = /,$/.test(linhas[0]) ? linhas[0] : linhas[0] + ',';
      const runs = [{ text: nome, bold: true }];
      for (const l of linhas.slice(1)) runs.push({ br: true }, { text: l });
      if (rodape) runs.push({ br: true }, { text: rodape });
      P('normal', '', runs);
    } else if (rodape) P('normal', '', [{ text: rodape }]);
    this.acts.push({ boletim: true, cabecalho: `BOLETIM  ${num} - ${ano}`, data: '', origem: '', blocks: B });
  }
  block(b) {
    if (b.t === 'table') return super.block(b).replace(/\\s35 /g, ''); // células em Nível normal, como na base
    const r = b.runs || [];
    const N = al => `\\pard \\${al || 'qj'}\\sl0\\slmult1\\sb0\\sa240\\li0\\ri0\\fi0 `;
    switch (b.st) {
      case 'subtitulo': case 'titulo1': case 'titulo2': case 'anexo':
        return `\\pard \\s24 \\qc\\sb180\\sa240 ${this.runs(r)}\\par\n`;
      case 'alteracao': return `\\pard \\s10 \\qc\\sb180\\sa240\\li454\\ri454 ${this.runs(r)}\\par\n`;
      case 'tabela': return '';
      default: return `${N(b.al)}${this.runs(r)}\\par\n`;
    }
  }
  actRtf(a) {
    const m = /(\d+)\s*-\s*(\d{4})/.exec(a.cabecalho || '');
    const bk = m ? `BOLETIM_${+m[1]}_${m[2]}` : '';
    let o = `\\pard\\plain \\s2 \\qc\\sb180\\sa180 ${bk ? `{\\*\\bkmkstart ${bk}}{\\*\\bkmkend ${bk}}` : ''}{\\b\\f0\\fs32 ${rtfEsc(a.cabecalho)}\\par }\n`;
    for (const b of a.blocks) o += this.block(b);
    return o;
  }
  toBlob() {
    const corpo = this.body;
    const ct = '{\\colortbl' + this.colors.map(c => `\\red${c[0]}\\green${c[1]}\\blue${c[2]};`).join('') + '}';
    const st = '{\\stylesheet{\\s0\\qj\\sl0\\slmult1\\sb0\\sa200\\li0\\ri0\\fi0 \\b0\\i0\\ul0\\strike0\\v0\\expnd0\\expndtw0\\outl0\\shad0\\f0\\fs24\\cf0\\nosupersub N\\\'edvel normal;}'
      + '{\\s2\\qc\\sb180\\sa180 \\b\\f0\\fs32 NDoc;}'
      + '{\\s10\\qc\\sb180\\sa180\\li454\\ri454 \\b\\f0\\fs24 Altera\\\'e7\\\'e3o;}'
      + '{\\s24\\qc\\sb180\\sa180 \\b\\f0\\fs24\\cf0 Subt\\\'edtulo;}'
      + '{\\s25\\sl240\\slmult1\\sa0 \\b\\f0\\fs20\\cf0 Tabela;}}';
    const doc = '{\\rtf1\\ansi\\ansicpg1252\\deff0{\\fonttbl{\\f0\\fswiss\\fcharset0 Calibri;}}' + ct + st
      + '\\paperw12240\\paperh15840\\margl1800\\margt1440\\margr1800\\margb1440\\widowctrl\\sectd\n' + corpo + '}';
    return new Blob([doc], { type: 'application/rtf' });
  }
}

/** Nome do arquivo do boletim (guia): DOE_16-12-2026_p.042_Boletim_PGE-RS_196-2026 — "+" para 2 páginas, "-" para mais. */
function doeNomeBoletim(r, data, bol) {
  const [a, b] = String(r.doePag || r.range).split(/\s*-\s*/).map(x => parseInt(x, 10));
  const pag = Util.pad(a, 3) + (b && b !== a ? (b === a + 1 ? '+' : '-') + Util.pad(b, 3) : '');
  return `DOE_${data}_p.${pag}_Boletim_PGE-RS_${Util.pad(bol.num, 3)}-${bol.ano}`;
}

function doeRodape(tpl, r, data) {
  const [a, b] = String(r.doePag || r.range).split(/\s*-\s*/).map(x => parseInt(x, 10));
  return String(tpl || '').replace(/\{data\}/g, (data || '').replace(/-/g, '/'))
    .replace(/\{paginas\}/g, b && b !== a ? `${a}-${b}` : String(a)).replace(/\{protocolo\}/g, r.protocolo).trim();
}
