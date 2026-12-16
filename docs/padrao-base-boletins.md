# Padrão da base de Boletins (pidap_boletim)

Levantado a partir do `pidap_boletim.RTF`, exportado pelo Folio: 6.673 boletins de 1991 a 2026. As regras abaixo valem para 2025 e 2026.

## Estilos
| Estilo | Uso |
|---|---|
| N1 | O ano ("2026"), uma vez por ano, acima do primeiro boletim. O site não gera. |
| NDoc | Título do boletim: `BOLETIM  195 - 2026`, com dois espaços e o número sem zeros à esquerda. Destino de desvio `BOLETIM_195_2026`, presente em 394 de 400 boletins. |
| Subtítulo | Título de cada portaria: `**PORTARIA Nº 792, DE 10 DE DEZEMBRO DE 2026.**`, em negrito, centralizado, exatamente como está no DOE. Também vale para Portaria Conjunta. |
| Alteração | Notas como "VER RETIFICAÇÃO - DOE 02/12/2026, p.07." e "(Republicada em função de erro material…)", logo abaixo do Subtítulo. |
| Nível normal | Todo o resto. Justificado, com 12 pt depois (`\qj … \sa240`). **Não existe estilo Assinatura nesta base.** |
| Tabela | Raro. As células das tabelas ficam em Nível normal. |

## Estrutura de um boletim
```
BOLETIM  N - AAAA                                   (NDoc, destino BOLETIM_N_AAAA)
Foram registrados neste Departamento, para os devidos e correspondentes efeitos, os seguintes atos[ do Senhor …]:
- do Senhor Governador do Estado:                   (seção, quando há atos de mais de uma autoridade)
O **GOVERNADOR DO ESTADO…**, … aprova o **PARECER Nº …**
1) **RECONHECE…** …                                  (itens 1), 2)… com os verbos em negrito, como no DOE)
À Procuradoria-Geral do Estado para adoção…
**PALÁCIO PIRATINI**, em Porto Alegre, dd de mês de aaaa.
- do Senhor Procurador-Geral do Estado:
PORTARIA Nº …, DE … .                               (Subtítulo)
O PROCURADOR-GERAL DO ESTADO, … DESIGNA …
**RESOLVEM**                                        (Portarias Conjuntas)
**Art. 1º** …
PROCESSO: …↵NOME: …↵CARGO: …↵…                      (afastamentos: um parágrafo, campos separados por quebra de linha)
Porto Alegre, dd de mês de aaaa.
**RETIFICAÇÃO**                                     (centralizado, negrito)
Na Portaria nº …:  /  onde se lê:  /  "…"  /  leia-se:  /  "…"
Registre-se e publique-se.
**Nome,**↵Cargo.↵(Publicado no DOE em dd/mm/aaaa, p. X-Y)
```
- **Sem linhas vazias** entre os parágrafos: o espaçamento vem dos 12 pt depois de cada um. A única linha vazia fica logo depois de uma tabela.
- **Assinatura:** nome em negrito com vírgula, quebra de linha, cargo sem negrito, quebra de linha e o "(Publicado no DOE em …)", tudo **no mesmo parágrafo**, em Nível normal.
- **Negrito:** vem do DOE (autoridade, PARECER, verbos das decisões, Art.).
- **Destinos nas portarias** (`Portaria PGE-RS 764-2026`, `RETIFICAÇÃO - Portaria PGE-RS …`): só existem quando há retificação ou apostila, e são feitos à mão.
- **Nome do arquivo** (guia): `DOE_dd-mm-aaaa_p.006+007_Boletim_PGE-RS_050-2025.rtf`, com "+" para 2 páginas e "-" para 3 ou mais.
