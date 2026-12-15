# Padrão de formatação da base "Leis e Normas" (pidap_leg)

Levantado a partir do `pidap_leg.FFF`, com 3.403 documentos de 2019 a 2026. O gerador de RTF do "Recortar comentados" segue estas regras.

## Estilos
| Estilo | Uso |
|---|---|
| NDoc | Retângulo do cabeçalho: tipo e número, data de publicação e origem. |
| Título 1 | Título do ato. |
| Nível normal | Todo o texto comum. Não confundir com "Normal", que vem do Word. A base não força alinhamento nos parágrafos: eles herdam o do estilo. No RTF, o estilo 0 se chama "Nível normal" (com "Normal" o Folio cria outro estilo; sem estilo 0, o negrito se perde). |
| Título 2 | Subtítulos dentro do documento, como CAPÍTULO, TÍTULO, Seção e afins. Ficam num parágrafo só, com quebra de linha: `CAPÍTULO I↵DAS DISPOSIÇÕES GERAIS`. |
| Anexo | Conteúdo de anexo, como `ANEXO ÚNICO↵CALENDÁRIO` e "VER ANEXOS…". |
| Assinatura | `**Nome**,↵Cargo.` O nome vai em negrito com vírgula e o cargo sem negrito. |
| Alteração | Notas como "ALTERADO PELA…" e "VER: 1º TERMO ADITIVO…", logo abaixo do Título 1. |
| Tabela | Texto das células. |

## Normas: Lei, Decreto, Portaria, IN, Resolução e Ordem de Serviço
```
Título 1
ementa
(vazio)
preâmbulo          ← autoridade em negrito: O **GOVERNADOR DO ESTADO…**
(vazio)
DECRETA: / RESOLVE: / DETERMINA:   (na Lei: "Faço saber…")
(vazio)
**Art. 1º** …
(vazio)
**§ 1º** …
(vazio)
I - …              ← incisos, alíneas e itens colados entre si
II - …
(vazio)            ← linha vazia entre o grupo e os demais elementos
a) …
b) …
(vazio)
**PALÁCIO PIRATINI**, em Porto Alegre, …
(vazio)
Assinatura
(Publicado no DOE em …)   ← colado na assinatura e antes dos anexos
ANEXO …
```
- Não há linha vazia junto de Título 1 ou Título 2, nem antes ou depois de tabelas, que já levam um parágrafo vazio no estilo Tabela.

## Contrato, Termo Aditivo e Súmula
- Cada classe é um parágrafo, sem linha vazia entre eles: Processo, CONTRATANTE, CONTRATADA, OBJETO, PRAZO, VALOR e as demais. Os rótulos vão em negrito na Súmula.
- Depois vêm a Assinatura e o "(Publicado no DOE…)", colado nela.

## Editais e atos de pessoal
- Título 1 → texto → (vazio) → Assinatura → Publicado.
