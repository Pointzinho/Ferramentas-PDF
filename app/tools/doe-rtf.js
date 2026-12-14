'use strict';
/*
 * Diário Oficial -> RTF para importar no Folio Views.
 *
 * Pega o texto do ato direto do PDF (da linha "Protocolo:" até o próximo protocolo),
 * remonta os parágrafos e mantém negrito e alinhamento centralizado, no mesmo
 * formato que o setor monta no Word: Calibri 12, título centralizado em negrito e,
 * no fim, "(Publicado no DOE em dd/mm/aaaa, p. X-Y)".
 */

/** Linhas com trechos (negrito ou não), posição e altura. y cresce para baixo. */
async function doeRichLines(pg) {
  const h = pg.view[3] - pg.view[1];
  await pg.getOperatorList(); // carrega as fontes para saber quais são negrito
  const tc = await pg.getTextContent();
  const fontBold = new Map();
  const isBold = id => {
    if (!fontBold.has(id)) {
      let b = false;
      try {
        const f = (id.startsWith('g_') ? pg.commonObjs : pg.objs).get(id);
        b = !!(f && (f.bold || f.black || /bold|black|heavy|,b\b/i.test(f.name || '')));
      } catch { /* fonte não carregada */ }
      fontBold.set(id, b);
    }
    return fontBold.get(id);
  };
  const rows = [];
  for (const it of tc.items) {
    if (!('str' in it) || it.str === '') continue;
    const y = h - it.transform[5], x = it.transform[4], size = Math.abs(it.transform[3]) || it.height || 9;
    let r = rows.find(r => Math.abs(r.y - y) < size * 0.45);
    if (!r) rows.push(r = { y, size, items: [] });
    r.items.push({ x, w: it.width, str: it.str, bold: isBold(it.fontName) });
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
    const x0 = r.items[0].x, x1 = Math.max(...r.items.map(i => i.x + i.w));
    return { y: r.y, size: r.size, x0, x1, spans, text };
  }).filter(l => l.text).sort((a, b) => a.y - b.y);
}

const DOE_PROT = /^Protocolo:\s*\d{8,}/i;
const DOE_HEADER = /Diário Oficial N[ºo°]|^Porto Alegre, [a-zç-]+-feira|^Porto Alegre, (sábado|domingo)/i;
const DOE_CEP = /\/\s*RS\s*\/\s*\d{5}-?\d{3}/;
const DOE_ADDR = /(^|\s)(Av\.|Avenida|Rua|R\.|Praça|Pça\.?|Palácio|Estrada|Rodovia|Travessa|Largo|Alameda)\s|\bs\/n\b|\bandar\b|\bsala\b|\bbloco\b|\bCEP\b/i;
const isUpper = t => /[A-ZÁÉÍÓÚÂÊÔÃÕÇ]/.test(t) && t === t.toUpperCase();

/** Linhas do ato: do protocolo informado até o próximo "Protocolo:". */
async function doeActLines(d, protNum, startPage) {
  const out = [];
  let started = false;
  for (let n = startPage; n <= Math.min(d.numPages, startPage + 25); n++) {
    const lines = (await doeRichLines(await d.getPage(n))).filter(l => l.y > 40 && !DOE_HEADER.test(l.text));
    for (const l of lines) {
      if (!started) { if (DOE_PROT.test(l.text) && l.text.includes(protNum)) started = true; continue; }
      if (DOE_PROT.test(l.text)) return trimNextHeader(out);
      out.push({ ...l, page: n });
    }
    if (!started && n === startPage) return []; // protocolo não está onde deveria
  }
  return trimNextHeader(out);
}

/** Tira do fim o cabeçalho do próximo ato (seção, órgão, endereço) que fica antes do próximo protocolo. */
function trimNextHeader(lines) {
  const L = lines.slice();
  const label = l => l && l.text.length < 60 && !/[.,;:]$/.test(l.text) && l.spans.every(s => s.bold);
  // rótulo da seção (ex.: "Atos Administrativos", "Portarias")
  if (label(L[L.length - 1]) && !isUpper(L[L.length - 1].text)) L.pop();
  // bloco de órgão com endereço: ... NOME / ENDEREÇO / Cidade / RS / CEP (pode haver dois seguidos)
  for (let guard = 0; guard < 3; guard++) {
    let k = L.length - 1;
    if (k < 0 || !DOE_CEP.test(L[k].text)) break;
    k--;
    // sobe no máximo 4 linhas: endereço, nome do responsável e nome do órgão (maiúsculas)
    for (let up = 0; up < 4 && k >= 0; up++) {
      const s = L[k].text;
      if (/[.;:]$/.test(s) || s.length > 110) break;
      if (DOE_ADDR.test(s) || isUpper(s) || (/\d/.test(s) && s.length < 70)) k--; else break;
    }
    // nome da subunidade logo acima (ex.: "Gabinete", "Departamento de Administração") em negrito
    if (k >= 0 && label(L[k]) && !isUpper(L[k].text)) k--;
    L.length = k + 1;
    if (label(L[L.length - 1]) && !isUpper(L[L.length - 1].text)) L.pop();
  }
  return L;
}

const MARK = /^(Art\.?\s*\d|§|Parágrafo único|[IVXLC]+\s*[-–—.)]\s|[a-z]\)\s|[a-z]\.\s|\d+(\.\d+)*[.)]\s|\d+\s*[-–]\s)/;

/** Remonta parágrafos a partir das linhas. */
function doeParagraphs(lines) {
  if (!lines.length) return [];
  const body = lines.filter(l => l.text.length > 40);
  const left = Math.min(...(body.length ? body : lines).map(l => l.x0));
  const right = Math.max(...(body.length ? body : lines).map(l => l.x1));
  const center = (left + right) / 2, width = right - left;
  for (const l of lines) l.centered = l.x0 > left + 12 && Math.abs((l.x0 + l.x1) / 2 - center) < width * 0.06 && (l.x1 - l.x0) < width * 0.85;
  const paras = [];
  let cur = null, prev = null;
  for (const l of lines) {
    const lh = l.size * 1.2;
    const gap = prev && prev.page === l.page ? l.y - prev.y : lh; // quebra de página conta como linha normal
    let mode = 'new';
    if (cur && prev) {
      const prevFull = prev.x1 > right - l.size * 2.5;
      if (gap > lh * 1.6) mode = 'new';
      else if (prev.centered && l.centered) mode = 'line';      // assinatura / título em 2 linhas
      else if (prev.centered !== l.centered) mode = 'new';
      else if (MARK.test(l.text)) mode = 'new';
      else if (prevFull) mode = 'join';
      else mode = 'new';
    }
    if (mode === 'new') {
      cur = { center: l.centered, blankBefore: !!(prev && prev.page === l.page && gap > lh * 1.6), parts: [] };
      paras.push(cur);
    } else cur.parts.push(mode === 'line' ? { br: true } : { text: ' ' });
    for (const s of l.spans) cur.parts.push({ text: s.text, bold: s.bold });
    prev = l;
  }
  // limpeza: espaço antes de pontuação, travessão de incisos, espaços repetidos
  for (const p of paras) {
    for (const s of p.parts) if (s.text) s.text = s.text.replace(/\s+/g, ' ');
    const merged = [];
    for (const s of p.parts) {
      const m = merged[merged.length - 1];
      if (m && !m.br && !s.br && !!m.bold === !!s.bold) m.text += s.text; else merged.push({ ...s });
    }
    for (let i = 0; i < merged.length; i++) {
      const s = merged[i]; if (s.br) continue;
      s.text = s.text.replace(/\s+([,;:.])/g, '$1').replace(/^(\s*[IVXLC]+)\s*[–—]\s*/, '$1 - ').replace(/\s+[–—]\s+/g, ' - ');
      if (merged[i + 1] && /^\s*[,;:.]/.test(merged[i + 1].text || '')) s.text = s.text.replace(/\s+$/, '');
    }
    merged[0] && !merged[0].br && (merged[0].text = merged[0].text.replace(/^\s+/, ''));
    const last = merged[merged.length - 1]; if (last && !last.br) last.text = last.text.replace(/\s+$/, '');
    p.parts = merged.filter(s => s.br || s.text !== '');
  }
  return paras.filter(p => p.parts.some(s => s.text && s.text.trim()));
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

function doeRtf(paras, { titulo, rodape }) {
  const P = (align, inner) => `\\pard\\plain ${align}\\sl276\\slmult1\\f0\\fs24 ${inner}\\par\n`;
  const runs = parts => parts.map(s => s.br ? '\\line ' : (s.bold ? `{\\b ${rtfEsc(s.text)}}` : rtfEsc(s.text))).join('');
  let body = '';
  paras.forEach((p, i) => {
    if (p.blankBefore && i > 1) body += P('\\ql', '');
    body += P(p.center ? '\\qc' : '\\qj', runs(p.parts));
    if (i === 0 && titulo) body += P('\\ql', ''); // linha em branco depois do título
  });
  if (rodape) body += P('\\qj', rtfEsc(rodape));
  return '{\\rtf1\\ansi\\ansicpg1252\\deff0\\deflang1046{\\fonttbl{\\f0\\fswiss\\fcharset0 Calibri;}}\n'
    + '\\paperw11906\\paperh16838\\margl720\\margr720\\margt720\\margb720\\widowctrl\n' + body + '}';
}

const MESES_EXT = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
/** "PORTARIA Nº 236, DE 04 DE DEZEMBRO DE 2026" -> "Portaria SEMA N. 236, de 14 de dezembro de 2026" (data da publicação). */
function doeTituloPadrao(titulo, orgao, data) {
  // só atos normativos; contratos e termos aditivos seguem outra convenção na base
  const m = /^\s*(Portaria|Resolução|Decreto|Instrução Normativa|Lei Complementar|Lei|Boletim|Ordem de Serviço|Despacho|Deliberação|Parecer|Edital|Ato)\s+(?:([A-Z]{2,})\s+)?N\s*[º°o.]?\s*([\d.]+)/i.exec(titulo);
  if (!m || !data) return null;
  const tipo = m[1].trim().toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase()).replace(/\s(De|Da|Do|Das|Dos|E)\s/g, s => s.toLowerCase());
  const sigla = (m[2] || orgao || '').toUpperCase();
  const [dd, mm, aa] = data.split('-').map(Number);
  return `${tipo}${sigla ? ' ' + sigla : ''} N. ${m[3].replace(/\.$/, '')}, de ${dd} de ${MESES_EXT[mm - 1]} de ${aa}`;
}

/** Gera o RTF de um comentário (linha da tabela). Retorna null se não achar o ato. */
async function doeActRtf(d, r, data, rodapeTpl, tituloModo) {
  if (!r.protocolo) return null;
  const start = r.protPage || parseInt(String(r.range), 10) || r.page;
  const lines = await doeActLines(d, r.protocolo, start);
  const paras = doeParagraphs(lines);
  if (!paras.length) return null;
  if (tituloModo === 'padrao') {
    const t = paras.find(p => p.center && p.parts.some(s => s.bold));
    const novo = t && doeTituloPadrao(t.parts.filter(s => s.text).map(s => s.text).join(''), r.orgao, data);
    if (novo) t.parts = [{ text: novo, bold: true }];
  }
  const [a, b] = String(r.range).split(/\s*-\s*/).map(x => parseInt(x, 10));
  const rodape = String(rodapeTpl || '').replace(/\{data\}/g, (data || '').replace(/-/g, '/'))
    .replace(/\{paginas\}/g, b && b !== a ? `${a}-${b}` : String(a)).replace(/\{protocolo\}/g, r.protocolo).trim();
  return new Blob([doeRtf(paras, { titulo: true, rodape })], { type: 'application/rtf' });
}
