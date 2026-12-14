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
  let ctm = [1, 0, 0, 1, 0, 0], fill = [0, 0, 0], pending = [];
  const stack = [], rects = [];
  for (let i = 0; i < ol.fnArray.length; i++) {
    const fn = ol.fnArray[i], a = ol.argsArray[i];
    if (fn === OPS.save) stack.push([ctm, fill]);
    else if (fn === OPS.restore) { const s = stack.pop(); if (s) [ctm, fill] = s; }
    else if (fn === OPS.transform) ctm = mul(ctm, a);
    else if (fn === OPS.setFillRGBColor) fill = [a[0], a[1], a[2]];
    else if (fn === OPS.constructPath) {
      const [ops, coords] = a;
      let k = 0;
      for (const op of ops) {
        if (op === OPS.rectangle) {
          const [x, y, w, h] = coords.slice(k, k + 4); k += 4;
          const p1 = pt(ctm, x, y), p2 = pt(ctm, x + w, y + h);
          pending.push({ x0: Math.min(p1[0], p2[0]), x1: Math.max(p1[0], p2[0]), y0: Math.min(p1[1], p2[1]), y1: Math.max(p1[1], p2[1]) });
        } else if (op === OPS.moveTo || op === OPS.lineTo) k += 2;
        else if (op === OPS.curveTo) k += 6;
        else if (op === OPS.curveTo2 || op === OPS.curveTo3) k += 4;
      }
    } else if (fn === OPS.fill || fn === OPS.eoFill || fn === OPS.fillStroke || fn === OPS.eoFillStroke) {
      for (const r of pending) rects.push({ ...r, fill: fill.slice(), kind: 'fill' });
      pending = [];
    } else if (fn === OPS.stroke || fn === OPS.closeStroke) {
      for (const r of pending) {
        rects.push({ x0: r.x0, x1: r.x1, y0: r.y0, y1: r.y0, fill: [0, 0, 0], kind: 'line' }, { x0: r.x0, x1: r.x1, y0: r.y1, y1: r.y1, fill: [0, 0, 0], kind: 'line' },
          { x0: r.x0, x1: r.x0, y0: r.y0, y1: r.y1, fill: [0, 0, 0], kind: 'line' }, { x0: r.x1, x1: r.x1, y0: r.y0, y1: r.y1, fill: [0, 0, 0], kind: 'line' });
      }
      pending = [];
    } else if (fn === OPS.endPath) pending = [];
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
    return { y: r.y, size: r.size, x0: r.items[0].x, x1: Math.max(...r.items.map(i => i.x + i.w)), spans, text };
  }).filter(l => l.text).sort((a, b) => a.y - b.y);
}

/** Monta tabelas a partir das linhas finas desenhadas (bordas de células). */
function doeTables(rects, items, H) {
  const thin = 1.6;
  const hs = rects.filter(r => r.y1 - r.y0 <= thin && r.x1 - r.x0 > 4 && isDark(r.fill)).map(r => ({ x0: r.x0, x1: r.x1, y: (r.y0 + r.y1) / 2 }));
  const vs = rects.filter(r => r.x1 - r.x0 <= thin && r.y1 - r.y0 > 4 && isDark(r.fill)).map(r => ({ x: (r.x0 + r.x1) / 2, y0: r.y0, y1: r.y1 }));
  const fills = rects.filter(r => r.kind === 'fill' && r.x1 - r.x0 > thin && r.y1 - r.y0 > thin && !isWhite(r.fill) && !isDark(r.fill));
  if (hs.length < 2 || vs.length < 2) return [];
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
    if (H_.length < 2 || V_.length < 2) continue;
    const ys = uniq(H_.map(h => h.y)).sort((a, b) => b - a); // de cima para baixo (y do PDF decrescente)
    if (ys.length < 2) continue;
    const left = Math.min(...g.map(s => s.x0)), right = Math.max(...g.map(s => s.x1));
    const rows = [];
    for (let i = 0; i < ys.length - 1; i++) {
      const top = ys[i], bot = ys[i + 1], mid = (top + bot) / 2;
      if (top - bot < 3) continue;
      const xs = uniq(V_.filter(v => v.y0 <= mid && v.y1 >= mid).map(v => v.x)).sort((a, b) => a - b);
      if (xs.length < 2) continue;
      const cells = [];
      for (let c = 0; c < xs.length - 1; c++) {
        const x0 = xs[c], x1 = xs[c + 1];
        if (x1 - x0 < 2) continue;
        const its = items.filter(it => { const cx = it.x + it.w / 2, cy = it.y + it.size * 0.3; return cx > x0 && cx < x1 && cy > bot && cy < top; });
        const lines = doeItemsToLines(its, H);
        const shade = fills.find(f => f.x0 <= (x0 + x1) / 2 && f.x1 >= (x0 + x1) / 2 && f.y0 <= mid && f.y1 >= mid);
        cells.push({ x0, x1, text: lines.map(l => l.text).join(' ').replace(/\s+/g, ' ').trim(), bold: its.length > 0 && its.every(i => i.bold || !i.str.trim()), fill: shade ? shade.fill : null, items: its });
      }
      if (cells.length) rows.push({ top, bot, cells });
    }
    if (!rows.length) continue;
    const used = new Set(rows.flatMap(r => r.cells.flatMap(c => c.items)));
    rows.forEach(r => r.cells.forEach(c => delete c.items));
    tables.push({ left, right, top: H - ys[0], bottom: H - ys[ys.length - 1], rows, used });
  }
  return tables;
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
async function doeActBlocks(d, protNum, startPage) {
  const out = [];
  let started = false;
  for (let n = startPage; n <= Math.min(d.numPages, startPage + 40); n++) {
    const blocks = (await doePageBlocks(await d.getPage(n))).filter(b => b.type === 'table' || (b.y > 40 && !DOE_HEADER.test(b.text)));
    for (const b of blocks) {
      if (b.type === 'line' && DOE_PROT.test(b.text)) {
        if (!started) { if (b.text.includes(protNum)) { started = true; continue; } else continue; }
        return trimNextHeader(out);
      }
      if (!started) continue;
      out.push({ ...b, page: n });
    }
    if (!started && n === startPage) return [];
  }
  return trimNextHeader(out);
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
  const body = lines.filter(l => l.text.length > 40);
  const ref = body.length ? body : lines.length ? lines : [{ x0: 28, x1: 566 }];
  const left = Math.min(...ref.map(l => l.x0)), right = Math.max(...ref.map(l => l.x1));
  const center = (left + right) / 2, width = right - left;
  for (const l of lines) l.centered = l.x0 > left + 12 && l.x1 < right - 12 && Math.abs((l.x0 + l.x1) / 2 - center) < width * 0.05;
  const out = [];
  let cur = null, prev = null;
  for (const b of blocks) {
    if (b.type === 'table') { out.push({ table: b }); cur = null; prev = null; continue; }
    const l = b, lh = l.size * 1.2;
    const gap = prev && prev.page === l.page ? l.y - prev.y : lh;
    let mode = 'new';
    if (cur && prev) {
      const prevFull = prev.x1 > right - l.size * 2.5;
      if (gap > lh * 1.6) mode = 'new';
      else if (prev.centered && l.centered) mode = 'line';
      else if (prev.centered !== l.centered) mode = 'new';
      else if (MARK.test(l.text)) mode = 'new';
      else if (prevFull) mode = 'join';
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
async function doeActInfo(d, r, data) {
  if (!r.protocolo) return null;
  const start = r.protPage || parseInt(String(r.range), 10) || r.page;
  const blocks = await doeActBlocks(d, r.protocolo, start);
  const paras = doeParagraphs(blocks);
  if (!paras.length) return null;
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
  // base: atos sem número separam o complemento com travessão ("Concessão de Licença Prêmio – Quadro de Pessoal da PGE")
  if (sug.titulo && !/\bN\.\s/.test(sug.titulo)) sug.titulo = sug.titulo.replace(/ - /g, ' – ');
  return { paras, tituloIndex: ti, ...sug };
}


// Parágrafo centralizado: na base, só nome+cargo usa o estilo Assinatura; "ANEXO ..." usa Anexo;
// CAPÍTULO/TÍTULO/Seção e demais títulos internos ficam como Normal centralizado.
const CARGOS = /(Secret[áa]ri|Procurador|Governador|Diretor|Presidente|Contador|Coordenador|Chefe|Subsecret|Superintendente|Auditor|Assessor|Delegad|Comandante|Defensor|Prefeit|Gerente|Membro|Relator|Ordenador|Respons[áa]vel)/i;
function doeTipoCentral(p) {
  const tx = (p.parts || []).map(x => x.br ? '\n' : x.text).join('').trim();
  if (/^ANEXO\b/i.test(tx)) return 'anexo';
  if (/^(CAP[ÍI]TULO|T[ÍI]TULO|SE[ÇC][ÃA]O|SUBSE[ÇC][ÃA]O|LIVRO|PARTE)\b/i.test(tx)) return 'normal';
  const linhas = tx.split('\n').map(s => s.trim()).filter(Boolean);
  if (linhas.length >= 2 && linhas.length <= 5 && linhas.slice(1).some(l => CARGOS.test(l))) return 'assinatura';
  if (linhas.length === 1 && CARGOS.test(tx) && tx.length < 90 && !/[:;]$/.test(tx)) return 'assinatura';
  if (linhas.length <= 2 && /^[A-ZÀ-Ý][A-Za-zÀ-ÿ .'-]+,$/.test(linhas[0] || '')) return 'assinatura';
  return 'normal';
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
  return linhas.slice(1).some(l => CARGOS.test(l));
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
const BODY = '\\pard \\ql\\sl0\\slmult1\\sb0\\sa0\\li0\\ri0\\fi0 ';

/** Um documento RTF com vários atos (cada um começa com o cabeçalho NDoc). */
class FolioRtf {
  constructor() { this.colors = [[0, 0, 0], [192, 192, 192], [146, 208, 80]]; this.body = ''; }
  color(c) {
    const k = this.colors.findIndex(x => Math.abs(x[0] - c[0]) < 4 && Math.abs(x[1] - c[1]) < 4 && Math.abs(x[2] - c[2]) < 4);
    if (k >= 0) return k;
    this.colors.push(c.map(v => Math.round(v))); return this.colors.length - 1;
  }
  runs(parts, size = 24) {
    return parts.map(s => s.br ? '\\line ' : `{${s.bold ? '\\b' : '\\b0'}${CH}\\fs${size} ${rtfEsc(s.text)}}`).join('');
  }
  addAct({ cabecalho, data, origem, titulo, paras, tituloIndex, rodape }) {
    const dt = (data || '').replace(/-/g, '/');
    const mk = rtfEsc(doeMarcador(cabecalho, origem, dt));
    const bk = mk ? `{\\*\\bkmkstart ${mk}}{\\*\\bkmkend ${mk}}` : '';
    let o = `\\pard\\plain \\s1 ${NDOC} {\\b\\f0\\fs24 ${rtfEsc(cabecalho || '')}\\tab Data de Publica\\'e7\\'e3o no DO ${rtfEsc(dt)}\\line Origem ${rtfEsc(origem || '')} \\line ${bk}\\par }\n`;
    if (titulo) o += `\\pard \\s38 \\qc\\sl240\\slmult1\\sa200 {\\b${CH}\\fs32 ${rtfEsc(titulo)}\\par }\n`;
    paras = doeJuntarAssinaturas(paras);
    let anexoAnterior = false;
    paras.forEach((p, i) => {
      const eraAnexo = anexoAnterior; anexoAnterior = false;
      if (p.pular) return;
      if (i === tituloIndex && titulo) return; // título do DOE substituído pelo título padronizado
      if (p.table) { o += this.table(p.table); return; }
      if (p.blankBefore && i > 0 && !(i === tituloIndex + 1 && titulo)) o += BODY + '\\par\n';
      if (p.center) {
        const k = doeTipoCentral(p);
        const anexoAnterior_ = eraAnexo && k !== 'assinatura' && paraTextoCurto(p);
        if (k === 'assinatura') o += `\\pard \\s12 \\qc ${this.runs(p.parts)}\\par\n`;
        else if (k === 'anexo' || anexoAnterior_) o += `\\pard \\s39 \\qc\\sb216\\sa216 ${this.runs(p.parts.map(x => x.br ? x : { ...x, bold: true }))}\\par\n`;
        else o += `\\pard \\qc\\sl0\\slmult1\\sb0\\sa0 ${this.runs(p.parts)}\\par\n`;
        if (k === 'anexo') anexoAnterior = true;
      }
      else if (doeTipoCentral(p) === 'anexo' && paraTextoCurto(p)) { o += `\\pard \\s39 \\qc\\sb216\\sa216 ${this.runs(p.parts.map(x => x.br ? x : { ...x, bold: true }))}\\par\n`; anexoAnterior = true; }
      else if (p.assinatura || doeEhAssinatura(p)) o += `\\pard \\s12 \\qc ${this.runs(p.parts)}\\par\n`; // base: assinatura sempre no estilo Assinatura, centralizada
      else o += BODY + this.runs(p.parts) + '\\par\n';
    });
    if (rodape) o += `\\pard {\\b0${CH}\\fs24 ${rtfEsc(rodape)}\\par }\n`;
    this.body += o;
  }
  table(t) {
    const total = 10535, span = Math.max(1, t.right - t.left);
    const scale = Math.min(20, total / span);
    let o = '';
    for (const row of t.rows) {
      o += '\\trowd\\trgaph75\\trqc\\trleft-75\\trautofit1 ';
      for (const c of row.cells) {
        o += '\\clvertalc\\clbrdrl\\brdrs\\brdrw15\\brdrcf0\\clbrdrr\\brdrs\\brdrw15\\brdrcf0\\clbrdrt\\brdrs\\brdrw15\\brdrcf0\\clbrdrb\\brdrs\\brdrw15\\brdrcf0';
        if (c.fill) o += `\\clcfpat${this.color(c.fill)}\\clshdng10000`;
        o += `\\cellx${Math.round((c.x1 - t.left) * scale)}`;
      }
      o += '\n';
      for (const c of row.cells) o += `\\pard\\intbl \\s35 \\qc\\sl240\\slmult1 {${c.bold ? '\\b' : '\\b0'}${CH}\\fs20 ${rtfEsc(c.text)}\\cell}`;
      o += '\\pard\\intbl \\row\n';
    }
    return o + '\\pard\n';
  }
  toBlob() {
    const ct = '{\\colortbl' + this.colors.map(c => `\\red${c[0]}\\green${c[1]}\\blue${c[2]};`).join('') + '}';
    const st = '{\\stylesheet{\\s0\\qj\\sl0\\slmult1\\sb0\\sa0\\li0\\ri0\\fi0 \\b0' + CH + '\\fs24 Normal;}'
      + `{\\s1${NDOC} \\b\\f0\\fs24 NDoc;}`
      + `{\\s10\\qc\\sb180\\sa180 \\b\\fs24 Altera\\'e7\\'e3o;}{\\s11\\qc\\sa200\\brdrb\\brdrs\\brdrw14\\brsp0\\brdrcf1 \\b\\fs24\\cf0 Anexo;}`
      + `{\\s12\\qc \\b\\fs24\\cf0 Assinatura;}{\\s35\\sl240\\slmult1 \\b\\fs20\\cf0 Tabela;}`
      + `{\\s38\\qc\\sl240\\slmult1\\sa200 \\b\\fs32 T\\'edtulo 1;}{\\s39\\qc\\sb216\\sa216 \\b\\fs24\\cf0 T\\'edtulo 2;}}`;
    const doc = '{\\rtf1\\ansi\\ansicpg1252\\deff0{\\fonttbl{\\f0\\fswiss\\fcharset0 Calibri;}}' + ct + st
      + '\\paperw12240\\paperh15840\\margl1800\\margt1440\\margr1800\\margb1440\\widowctrl\\sectd\n' + this.body + '}';
    return new Blob([doc], { type: 'application/rtf' });
  }
}

function doeRodape(tpl, r, data) {
  const [a, b] = String(r.range).split(/\s*-\s*/).map(x => parseInt(x, 10));
  return String(tpl || '').replace(/\{data\}/g, (data || '').replace(/-/g, '/'))
    .replace(/\{paginas\}/g, b && b !== a ? `${a}-${b}` : String(a)).replace(/\{protocolo\}/g, r.protocolo).trim();
}
