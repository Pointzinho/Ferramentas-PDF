'use strict';
/* Segurança (qpdf) e Otimizar (Ghostscript). */

function randomPassword() {
  const a = new Uint8Array(18); crypto.getRandomValues(a);
  return btoa(String.fromCharCode(...a)).replace(/[^a-zA-Z0-9]/g, '').slice(0, 20);
}
function pctChange(a, b) { return Math.round((1 - b / a) * 100); }

/* ---------- Proteger PDF ---------- */
App.register({
  id: 'proteger', cat: 'Segurança', icon: '🔒', name: 'Proteger PDF',
  desc: 'Coloque senha para abrir e/ou bloqueie impressão, cópia e edição.',
  accept: 'pdf', workspace: 'files', action: 'Proteger PDF',
  options: [
    { id: 'modo', label: 'Tipo de proteção', type: 'seg', default: 'abrir', choices: [['abrir', 'Senha para abrir'], ['restricoes', 'Só restrições']] },
    { id: 'senha', label: 'Senha para abrir', type: 'password', default: '', secret: true, showIf: v => v.modo === 'abrir' },
    { id: 'senha2', label: 'Repita a senha', type: 'password', default: '', secret: true, showIf: v => v.modo === 'abrir' },
    { id: 'imprimir', label: 'Permitir imprimir', type: 'checkbox', default: true },
    { id: 'copiar', label: 'Permitir copiar texto e imagens', type: 'checkbox', default: true },
    { id: 'editar', label: 'Permitir editar e reorganizar páginas', type: 'checkbox', default: true },
    { id: 'anotar', label: 'Permitir comentários e preencher formulários', type: 'checkbox', default: true },
    { id: 'dono', label: 'Senha do proprietário (para mudar as permissões)', type: 'password', default: '', secret: true,
      advanced: true, hint: 'Vazia: se houver restrições, é gerada uma senha aleatória (ninguém consegue tirar as restrições); sem restrições, usa a mesma senha de abrir.' },
    { id: 'bits', label: 'Criptografia', type: 'select', default: '256', advanced: true, choices: [['256', 'AES 256 bits (recomendado)'], ['128', 'AES 128 bits (leitores muito antigos)']] },
  ],
  validate({ vals: v }) {
    const restr = !v.imprimir || !v.copiar || !v.editar || !v.anotar;
    if (v.modo === 'abrir') {
      if (!v.senha) return 'Digite a senha.';
      if (v.senha !== v.senha2) return 'As senhas não conferem.';
    } else if (!restr) return 'Desmarque pelo menos uma permissão, ou escolha "Senha para abrir".';
  },
  async run({ entries, vals: v, progress }) {
    const restr = !v.imprimir || !v.copiar || !v.editar || !v.anotar;
    const user = v.modo === 'abrir' ? v.senha : '';
    const owner = v.dono || (restr || !user ? randomPassword() : user);
    const files = [];
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      progress(i, entries.length, `Protegendo ${e.name}…`);
      const bytes = await e.bytes();
      const args = ['--encrypt', '--user-password=' + user, '--owner-password=' + owner, '--bits=' + v.bits];
      if (v.bits === '128') args.push('--use-aes=y');
      if (!v.imprimir) args.push('--print=none');
      if (!v.copiar) args.push('--extract=n');
      if (!v.editar) args.push('--modify-other=n', '--assemble=n');
      if (!v.anotar) args.push('--annotate=n', '--form=n');
      args.push('--', '/in.pdf', '/out.pdf');
      const r = await Wasm.run('qpdf', args, { '/in.pdf': bytes }, ['/out.pdf']);
      if (r.error || !r.files['/out.pdf'] || (r.code !== 0 && r.code !== 3)) {
        if (/password/i.test(r.log.join(' '))) throw new Error(`"${e.name}" já tem senha. Remova a senha antes de proteger de novo.`);
        throw new Error(`Falha ao proteger "${e.name}": ` + (r.error || r.log.slice(-2).join(' ')));
      }
      files.push({ name: Util.sanitize(Util.baseName(e.name)) + '_protegido.pdf', blob: new Blob([r.files['/out.pdf']], { type: 'application/pdf' }) });
    }
    const note = v.modo === 'abrir' ? 'Guarde a senha: sem ela não dá para abrir o arquivo.' : '';
    return { files, zipName: 'pdfs_protegidos', note };
  },
});

/* ---------- Remover senha ---------- */
App.register({
  id: 'desbloquear', cat: 'Segurança', icon: '🔓', name: 'Remover senha',
  desc: 'Tire a senha e as restrições (impressão, cópia, edição) de PDFs que você pode abrir.',
  accept: 'pdf', workspace: 'files', action: 'Remover proteção',
  options: [
    { id: 'senha', label: 'Senha do PDF', type: 'password', default: '', secret: true, placeholder: 'Deixe vazio se ele abre sem senha',
      hint: 'PDFs que abrem normalmente mas bloqueiam impressão ou cópia não precisam de senha.' },
  ],
  async run({ entries, vals: v, progress }) {
    const files = [], erros = [];
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      progress(i, entries.length, `Desbloqueando ${e.name}…`);
      const plain = await Pdf.decrypt(await e.bytes(), v.senha);
      if (!plain) { erros.push(e.name); continue; }
      files.push({ name: Util.sanitize(Util.baseName(e.name)) + '_desbloqueado.pdf', blob: new Blob([plain], { type: 'application/pdf' }) });
    }
    if (!files.length) throw new Error(v.senha ? 'Senha incorreta.' : 'Este PDF precisa da senha para abrir. Digite a senha.');
    return { files, zipName: 'pdfs_desbloqueados', note: erros.length ? `Senha incorreta para: ${erros.join(', ')}.` : '' };
  },
});

/* ---------- Ghostscript: comprimir / tons de cinza ---------- */
async function gsProcess(ctx, extraArgs, suffix, keepSmaller) {
  const { entries, progress } = ctx;
  const files = [];
  let before = 0, after = 0, kept = 0;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    let bytes = await e.bytes();
    let total = 1;
    try { total = (await e.js()).numPages; } catch { /* pode ter senha; o Ghostscript avisa */ }
    progress(i, entries.length, i === 0 ? 'Carregando o Ghostscript (a primeira vez leva alguns segundos)…' : `${e.name}: iniciando…`);
    const args = ['-sDEVICE=pdfwrite', '-dNOPAUSE', '-dBATCH', '-dSAFER', '-dCompatibilityLevel=1.5',
      '-dDetectDuplicateImages=true', '-dCompressFonts=true', '-dSubsetFonts=true', ...extraArgs, '-sOutputFile=/out.pdf', '/in.pdf'];
    const r = await Wasm.run('gs', args, { '/in.pdf': bytes }, ['/out.pdf'], line => {
      const m = /^Page (\d+)/.exec(line);
      if (m) progress(i + Math.min(1, m[1] / total), entries.length, `${e.name}: página ${m[1]} de ${total}…`);
    });
    const out = r.files && r.files['/out.pdf'];
    if (r.error || r.code !== 0 || !out || out.length < 100) {
      const log = (r.log || []).join(' ');
      if (/password/i.test(log)) throw new Error(`"${e.name}" está protegido por senha. Use "Remover senha" primeiro.`);
      throw new Error(`Falha ao processar "${e.name}": ` + (r.error || (r.log || []).filter(l => /error|erro/i.test(l)).slice(-2).join(' ') || 'código ' + r.code));
    }
    before += bytes.length;
    let blob = new Blob([out], { type: 'application/pdf' });
    if (keepSmaller && out.length >= bytes.length) { blob = new Blob([bytes], { type: 'application/pdf' }); kept++; }
    after += blob.size;
    files.push({ name: Util.sanitize(Util.baseName(e.name)) + suffix + '.pdf', blob });
  }
  return { files, before, after, kept };
}

App.register({
  id: 'comprimir', cat: 'Otimizar', icon: '⇲', name: 'Comprimir PDF',
  desc: 'Diminua o tamanho do PDF reduzindo a resolução das imagens.',
  accept: 'pdf', workspace: 'files', action: 'Comprimir PDF',
  options: [
    { id: 'nivel', label: 'Nível de compressão', type: 'select', default: 'ebook', choices: [
      ['printer', 'Leve (300 DPI)'],
      ['ebook', 'Recomendada (150 DPI)'],
      ['screen', 'Extrema (72 DPI)'],
      ['custom', 'Personalizada…']], hint: 'Leve: quase sem perda, para imprimir. Recomendada: boa para tela e e-mail. Extrema: o menor arquivo possível; imagens perdem nitidez.' },
    { id: 'dpi', label: 'Resolução máxima das imagens (DPI)', type: 'number', default: 120, min: 30, max: 600, showIf: v => v.nivel === 'custom' },
    { id: 'cinza', label: 'Converter para tons de cinza (reduz mais)', type: 'checkbox', default: false, advanced: true },
    { id: 'manter', label: 'Se não diminuir, manter o arquivo original', type: 'checkbox', default: true, advanced: true },
    { id: 'semMeta', label: 'Remover metadados', type: 'checkbox', default: false, advanced: true },
  ],
  async run(ctx) {
    const v = ctx.vals, args = [];
    if (v.nivel === 'custom') {
      const d = Math.round(+v.dpi || 120);
      args.push('-dPDFSETTINGS=/ebook', '-dDownsampleColorImages=true', '-dDownsampleGrayImages=true', '-dDownsampleMonoImages=true',
        '-dColorImageDownsampleType=/Bicubic', '-dGrayImageDownsampleType=/Bicubic',
        `-dColorImageResolution=${d}`, `-dGrayImageResolution=${d}`, `-dMonoImageResolution=${Math.max(d * 2, 300)}`);
    } else args.push(`-dPDFSETTINGS=/${v.nivel}`);
    if (v.cinza) args.push('-sColorConversionStrategy=Gray', '-dProcessColorModel=/DeviceGray');
    const r = await gsProcess(ctx, args, '_comprimido', v.manter);
    if (v.semMeta) {
      const L = await Libs.pdflib();
      for (const f of r.files) {
        const doc = await L.PDFDocument.load(new Uint8Array(await f.blob.arrayBuffer()), { updateMetadata: false });
        const info = doc.getInfoDict(); for (const k of info.keys()) info.delete(k);
        doc.catalog.delete(L.PDFName.of('Metadata'));
        r.after -= f.blob.size; f.blob = await Pdf.save(doc); r.after += f.blob.size;
      }
    }
    const pct = pctChange(r.before, r.after);
    let note = `${Util.fmtSize(r.before)} → ${Util.fmtSize(r.after)} (${pct > 0 ? '−' + pct : '+' + -pct}%).`;
    if (r.kept) note += r.kept === r.files.length ? ' O arquivo já estava otimizado; mantive o original.' : ` ${r.kept} arquivo(s) já estavam otimizados e ficaram como estavam.`;
    return { files: r.files, zipName: 'pdfs_comprimidos', note };
  },
});

App.register({
  id: 'cinza', cat: 'Otimizar', icon: '◐', name: 'Tons de cinza',
  desc: 'Converta o PDF para preto e branco (tons de cinza).',
  accept: 'pdf', workspace: 'files', action: 'Converter para cinza',
  options: [
    { id: 'comprimir', label: 'Também comprimir imagens (150 DPI)', type: 'checkbox', default: false },
  ],
  async run(ctx) {
    const args = ['-sColorConversionStrategy=Gray', '-dProcessColorModel=/DeviceGray', ctx.vals.comprimir ? '-dPDFSETTINGS=/ebook' : '-dPDFSETTINGS=/default'];
    if (!ctx.vals.comprimir) args.push('-dDownsampleColorImages=false', '-dDownsampleGrayImages=false', '-dDownsampleMonoImages=false');
    const r = await gsProcess(ctx, args, '_cinza', false);
    return { files: r.files, zipName: 'pdfs_cinza', note: `${Util.fmtSize(r.before)} → ${Util.fmtSize(r.after)}.` };
  },
});
