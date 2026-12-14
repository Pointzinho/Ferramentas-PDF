# Ferramentas PDF

Suíte de ferramentas para PDF no estilo iLovePDF, que roda **100% no navegador**: sem servidor, sem internet e sem instalar nada. É só abrir o `index.html`.

Foi feita para computadores de trabalho onde não dá para instalar programas (sem Python, sem permissão de administrador): qualquer Edge ou Chrome abre direto do disco. Nenhum arquivo sai do computador.

**Acesse online:** https://pdf.pointzinho.me

Mesmo pela versão online, os arquivos são processados no seu navegador e nunca são enviados para servidor nenhum.

## Ferramentas

| Categoria | Ferramenta | O que faz |
|---|---|---|
| **Organizar** | Juntar PDF | Combina vários PDFs na ordem desejada (arrastar para reordenar, A→Z, página em branco entre arquivos, início em página ímpar) |
| | Dividir PDF | Por intervalos (`1-3, 4-fim`), a cada N páginas, em N partes ou página por página |
| | Remover páginas | Seleção por clique ou por número (`2, 5-8`), com atalhos de pares/ímpares/inverter |
| | Extrair páginas | Gera um PDF só com as páginas escolhidas, ou um PDF por página |
| | Organizar PDF | Reordena por arrastar, gira, exclui e insere páginas em branco; aceita vários PDFs |
| | Girar PDF | Gira páginas individuais ou todas |
| **Converter** | PDF para imagem | JPG, PNG ou WebP de 72 a 600 DPI; fundo transparente, tons de cinza, padrão de nome |
| | Imagem para PDF | A4, Carta, Ofício, A3, A5 ou tamanho da imagem; margens, ajuste, orientação EXIF correta |
| | PDF para texto | Exporta o texto em `.txt` (UTF-8), com OCR automático nas páginas escaneadas |
| | Extrair imagens | Salva as imagens embutidas no PDF na resolução original, sem duplicadas |
| **Editar** | Marca d'água | Texto ou imagem, posição em grade 3×3 ou mosaico, opacidade, rotação, com pré-visualização ao vivo |
| | Numerar páginas | Números, cabeçalho e rodapé com variáveis `{n}`, `{total}`, `{nome}`, `{data}`; pular capa, espelhar frente e verso |
| | Assinar / carimbar | Posiciona uma imagem de assinatura arrastando sobre a página; remove o fundo branco de assinaturas escaneadas |
| | Metadados | Edita título, autor, assunto e palavras-chave, ou apaga tudo |
| | Formulários | Preenche campos de formulários PDF e opcionalmente "achata" o resultado |
| **Segurança** | Proteger PDF | Senha para abrir (AES-256) e/ou restrições de impressão, cópia e edição |
| | Remover senha | Remove senha e restrições de PDFs que você consegue abrir |
| **Otimizar** | Comprimir PDF | Três níveis prontos ou DPI personalizado; mostra a redução e mantém o original se não diminuir |
| | Tons de cinza | Converte o PDF para preto e branco |
| **OCR** | OCR | Torna PDFs escaneados pesquisáveis (texto invisível sobre a página original) e/ou gera `.txt`; português e inglês |
| **Diário Oficial** | Recortar comentados | Lê os comentários do DOE (realce, retângulo, sublinhado, nota), encontra o protocolo de cada ato comentado e recorta só as páginas dele (nome `DOE_14-12-2026_p.101-103_...`); copia o protocolo, abre a busca no site do DOE, gera lista `.csv` e `.txt` e **RTF pronto para importar no Folio Views**: um arquivo com todos os atos do dia, no formato da base (cabeçalho NDoc preenchido, Título 1, Assinatura, tabelas com o estilo Tabela e a linha “Publicado no DOE em…”), com cabeçalho, origem e título editáveis |

Todas as ferramentas têm configurações **básicas** e **avançadas**, e lembram as últimas escolhas (senhas nunca são salvas). Marca d'água, numeração e assinatura funcionam também em páginas giradas e preservam favoritos, links e formulários do PDF original.

## Como usar

**Online:** abra https://pdf.pointzinho.me em qualquer computador.

**Offline, sem internet:**

1. Baixe o projeto: botão **Code → Download ZIP** aqui no GitHub.
2. Extraia o zip.
3. Dê dois cliques em `index.html`.

A pasta precisa ficar inteira: o `index.html` usa as pastas `app/` e `libs/`. Dica: crie um atalho do `index.html` na área de trabalho ou salve nos favoritos do navegador.

**Navegadores:** testado no Chromium (Edge e Chrome). Precisa de um navegador atualizado com suporte a WebAssembly.

Também funciona em qualquer outra hospedagem de arquivos estáticos (Cloudflare Pages, Netlify, um servidor próprio), sem build: é só servir a pasta como está.

## Como funciona

- **pdf.js** renderiza páginas e miniaturas e extrai texto e imagens.
- **pdf-lib** junta, divide, reorganiza, desenha (marca d'água, números, assinatura) e mexe em formulários e metadados.
- **qpdf** (WebAssembly) aplica e remove criptografia. PDFs com restrições que abrem sem senha são liberados automaticamente em todas as ferramentas.
- **Ghostscript** (WebAssembly) comprime e converte para tons de cinza.
- **Tesseract** (WebAssembly) faz o OCR, com vários workers em paralelo.

Quando o arquivo é aberto direto do disco (`file://`), o navegador bloqueia o carregamento de `.wasm` e de workers por `fetch`. Por isso cada programa vem empacotado em `libs/*.embed.js`, um script comum com o código e o binário (em base64) dentro. Ele roda num Worker criado a partir de um `Blob`, então a tela não trava durante o processamento. As bibliotecas pesadas só carregam quando a ferramenta que precisa delas é usada.

```
index.html          interface e estilos
app/core.js         utilidades, carregamento de bibliotecas, PDF, ZIP, workers WASM
app/workspace.js    tela das ferramentas: arquivos, miniaturas, pré-visualização, opções, resultados
app/ocr.js          pool de OCR e camada de texto invisível
app/tools/*.js      cada ferramenta (opções declarativas + função run)
app/home.js         tela inicial e navegação
libs/               bibliotecas de terceiros empacotadas
scripts/            script que remonta a pasta libs/
```

### Atualizar as bibliotecas

```bash
npm install
npm run libs
```

O script `scripts/montar_libs.py` gera `libs/` a partir das versões fixadas no `package.json`.

## Limitações

- Não converte Word, Excel ou PowerPoint ↔ PDF. Para isso seria preciso o LibreOffice, que é pesado demais para o navegador.
- Textos desenhados (marca d'água, numeração, formulários) usam as fontes padrão do PDF: acentos funcionam, mas símbolos fora do alfabeto latino (como emoji) viram `?`.
- O OCR reconhece português e inglês. A compressão de PDFs com muitas fotos leva cerca de 1 segundo por página.

## Licença

Este projeto é distribuído sob a **GNU AGPL-3.0** (veja [LICENSE](LICENSE)), porque inclui o Ghostscript, que usa essa licença.

| Componente | Licença |
|---|---|
| [pdf.js](https://github.com/mozilla/pdf.js) | Apache-2.0 |
| [pdf-lib](https://github.com/Hopding/pdf-lib) | MIT |
| [qpdf](https://github.com/qpdf/qpdf) / [qpdf-wasm](https://github.com/neslinesli93/qpdf-wasm) | Apache-2.0 / ISC |
| [Ghostscript](https://www.ghostscript.com/) / [ghostpdl-wasm](https://github.com/okathira/ghostpdl-wasm) | AGPL-3.0 |
| [Tesseract](https://github.com/tesseract-ocr/tesseract) / [tesseract.js-core](https://github.com/naptha/tesseract.js-core) | Apache-2.0 |
| Dados de idioma ([tesseract.js-data](https://github.com/naptha/tessdata), do [tessdata](https://github.com/tesseract-ocr/tessdata)) | MIT / Apache-2.0 |
