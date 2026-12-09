#!/usr/bin/env python3
"""
Remonta a pasta libs/ a partir dos pacotes do npm (npm install antes).

Por que existe: o app abre direto do disco (file://), onde o navegador não deixa
carregar .wasm nem workers por fetch. Então cada programa vira um único .js comum
com o código e o binário (base64) dentro, carregado por <script> e rodado num Worker
criado a partir de um Blob.

Uso:  npm install && npm run libs
"""
import base64, json, os, shutil

NM = 'node_modules'
OUT = 'libs'
os.makedirs(OUT, exist_ok=True)

def b64(path):
    return base64.b64encode(open(path, 'rb').read()).decode()

def write(name, obj_js):
    with open(os.path.join(OUT, name), 'w', encoding='utf-8') as f:
        f.write(obj_js)
    print('ok', name, os.path.getsize(os.path.join(OUT, name)) // 1024, 'KB')

# pdf.js e pdf-lib: copiados como estão; o worker do pdf.js vira string
shutil.copy(f'{NM}/pdfjs-dist/build/pdf.min.js', OUT)
shutil.copy(f'{NM}/pdf-lib/dist/pdf-lib.min.js', OUT)
worker = open(f'{NM}/pdfjs-dist/build/pdf.worker.min.js', encoding='utf-8').read()
write('pdf.worker.embed.js', 'window.__PDFJS_WORKER_SRC=' + json.dumps(worker) + ';')

# Ghostscript: o build é ES module; vira script comum (sem import.meta / export)
gs = open(f'{NM}/@okathira/ghostpdl-wasm/dist/gs.js', encoding='utf-8').read()
gs = gs.replace('import.meta.url', '"https://local/gs.js"')
assert 'import.meta' not in gs
gs = gs.rstrip()
assert gs.endswith('export default Module;')
gs = gs[:-len('export default Module;')]
write('gs.embed.js', 'window.__WASM_GS={glue:' + json.dumps(gs) + ',wasm:"' + b64(f'{NM}/@okathira/ghostpdl-wasm/dist/gs.wasm') + '"};')

# qpdf: o build escreve direto no console; faz respeitar print/printErr
q = open(f'{NM}/@neslinesli93/qpdf-wasm/dist/qpdf.js', encoding='utf-8').read()
a = 'var oa=console.log.bind(console),r=console.error.bind(console);'
assert q.count(a) == 1, 'qpdf.js mudou: revisar o patch de log'
q = q.replace(a, 'var oa=f.print||console.log.bind(console),r=f.printErr||console.error.bind(console);')
write('qpdf.embed.js', 'window.__WASM_QPDF={glue:' + json.dumps(q) + ',wasm:"' + b64(f'{NM}/@neslinesli93/qpdf-wasm/dist/qpdf.wasm') + '"};')

# Tesseract: build com wasm embutido + idiomas (gzip, descompactado no worker)
t = open(f'{NM}/tesseract.js-core/tesseract-core-simd-lstm.wasm.js', encoding='utf-8').read()
langs = {l: b64(f'{NM}/@tesseract.js-data/{l}/4.0.0_best_int/{l}.traineddata.gz') for l in ['por', 'eng']}
write('ocr.embed.js', 'window.__WASM_OCR={glue:' + json.dumps(t) + ',langs:' + json.dumps(langs) + '};')

shutil.copy(f'{NM}/@okathira/ghostpdl-wasm/LICENSE', os.path.join(OUT, 'LICENSE-ghostscript-AGPL.txt'))
shutil.copy(f'{NM}/@neslinesli93/qpdf-wasm/LICENSE', os.path.join(OUT, 'LICENSE-qpdf-wasm.txt'))
shutil.copy(f'{NM}/tesseract.js-core/LICENSE', os.path.join(OUT, 'LICENSE-tesseract-Apache-2.0.txt'))
