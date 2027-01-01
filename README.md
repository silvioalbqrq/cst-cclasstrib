# Consulta CST × cClassTrib (IBS/CBS e Imposto Seletivo)

Site estático de consulta aos **Códigos de Situação Tributária (CST)** e **Códigos de Classificação Tributária (cClassTrib)** do IBS/CBS, espelhando a página oficial do Portal da Conformidade Fácil (SEFAZ-RS), com seção do **Imposto Seletivo** (CSTIS, cClassTribIS e alíquotas de 2027 da Lei nº 15.588/2026).

Fonte oficial: <https://dfe-portal.svrs.rs.gov.br/CFF/ClassificacaoTributaria>

## Uso online (GitHub Pages)

1. Suba este repositório para o GitHub como `cst-cclasstrib`.
2. Em **Settings → Pages**, selecione **Deploy from a branch**, branch `main`, pasta `/ (root)`.
3. Acesse `https://<seu-usuario>.github.io/cst-cclasstrib/`.

## Uso local

Arquivos estáticos não funcionam bem via `file://` (o `fetch` do JSON é bloqueado). Sirva por HTTP:

```bash
cd cst-cclasstrib
python -m http.server 8000
# abrir http://localhost:8000
```

## Funcionalidades

- **Consulta no topo da página (01/01/2027)**: caixa 1 de mercadorias e caixa 2 de serviços logo na primeira tela, com exemplos clicáveis, botão Limpar, resposta resumida em linguagem simples, poucos resultados já abertos, filtros avançados recolhidos, avisos técnicos recolhíveis abaixo dos resultados e glossário de siglas.
- **Busca de mercadorias (caixa 1)** por CST, cClassTrib, NCM (com ou sem pontos) ou palavras da descrição do produto — ex. `200032`, `medicamentos`, `cerveja`, `2402.20.00`. Palavra de produto sujeito ao Imposto Seletivo (ex.: `cerveja`, `cigarro`) também mostra as linhas correspondentes da tabela NCMIS oficial, por correspondência de descrição.
- **Busca de serviços (caixa 2, lado a lado)** por NBS (9 dígitos), palavra do serviço, IndOp, cClassTrib ou item da LC 116 — ex. `1.1502.10.00`, `desinfecção`, `030101`, `200029`, `saúde` — com paginação e exportação CSV própria.
- NCM/NBS com 7+ dígitos lista os cClassTrib vinculados nos anexos, com badge de origem na linha (`07082000 · PERMITIDO`; VEDADO em destaque vermelho). NCM válido sem vínculo exibe a descrição do produto mesmo assim.
- Descrição do produto NCM exibida acima dos resultados e no badge (fonte: https://silvioalbqrq.github.io/consulta-ncm/, `data/ncm-descricoes.json`).
- **Duas visões**: agrupada por CST ou aberta por cClassTrib.
- **Filtros** por CST, descrição, indicadores do CST, cClassTrib, tipo de alíquota, tributação regular / crédito presumido / estorno e DF-e aplicáveis (operador E/OU).
- **Detalhe** por código: vigência, percentuais de redução, DF-e, regra IBS/CBS, link da legislação e itens de anexo (NCM/NBS, carregados sob demanda).
- **Anexo VIII** — correlação Item LC 116 → NBS → PS Onerosa / Adq. Exterior / IndOp / Local de incidência → cClassTrib: seção própria de consulta, matriz de regra de incidência → IndOp, caixa de correlações na busca de NBS (9 dígitos) e no detalhe do cClassTrib.
- **Exportação** do resultado filtrado em CSV (abre no Excel) e JSON.
- **PWA/offline**: manifest corrigido para o subcaminho do GitHub Pages e service worker que guarda o shell e os dados já visitados.
- **Imposto Seletivo (31/12/2026)**: seção com os 5 CSTIS, os 39 cClassTribIS do IT 2026.004 v1.00 e as alíquotas de 2027 da Lei nº 15.588/2026; a busca por NCM usa a **tabela NCMIS oficial incorporada** (`data/imposto-seletivo.json`, gerado por `scripts/atualizar_is.py` das planilhas do Portal Nacional da NF-e): 149 linhas em 117 NCM, 32 com EXTIPI, com alíquota, linha do anexo, fator na importação, indicadores e vigência por linha. Ressalva: na planilha, a regra de redução do `200013` traz uma data em vez do texto (faixas no `200014`/`200015` e na lei).
- **Tema claro/escuro** nativo (`prefers-color-scheme`), com contraste ajustado nos dois modos.
- **Fonte auto-hospedada** (Plus Jakarta Sans, licença OFL) — sem requisição ao Google Fonts no caminho crítico.

## Estrutura

```
cst-cclasstrib/
├── index.html                  # página única
├── sw.js                       # service worker (shell + dados já visitados)
├── assets/
│   ├── styles.css              # visual base (sem frameworks)
│   ├── corporativo.css         # tema institucional VMF (marinho + dourado)
│   ├── fonts/                  # Plus Jakarta Sans variável + OFL.txt
│   └── app.js                  # filtros, visões, detalhe, exportação (vanilla JS)
├── data/
│   ├── resumo.json             # dataset enxuto carregado pelo app (~300 KB)
│   ├── ncm-nbs.json            # índice reverso NCM/NBS → cClassTribs (carga sob demanda)
│   ├── ncm-descricoes.json     # descrições NCM hierárquicas (carga sob demanda)
│   ├── anexo-viii.json         # correlação NBS × IndOp × cClassTrib do Anexo VIII (carga sob demanda)
│   ├── anexos/                 # fragmentos por cClassTrib (Detalhe baixa só o fragmento, em KB)
│   └── classificacao-tributaria.json  # snapshot completo, inclui anexos NCM/NBS (fallback do Detalhe)
└── scripts/
    ├── atualizar.py            # regenera os JSONs a partir da página oficial salva
    ├── atualizar_planilha.py   # atualiza resumo.json a partir da planilha oficial cClassTrib
    ├── atualizar_descricoes.py # regenera ncm-descricoes.json a partir do tipi-data.js
    ├── atualizar_anexo8.py     # regenera anexo-viii.json a partir da planilha do Anexo VIII
    ├── gerar_anexos.py         # fatia os anexos por cClassTrib em data/anexos/
    └── test_dados.py           # regressão: contagens, cruzamentos, fragmentos, ASSET_V
```

## Atualizar os dados

A página oficial embute o dataset completo em JavaScript (`var dadosOriginais`), então a atualização é determinística:

```bash
# 1. Abra a URL oficial no navegador e salve a página completa como portal.html
# 2. Rode:
python scripts/atualizar.py portal.html
# 3. Confira e commite data/resumo.json + data/classificacao-tributaria.json
```

Descrições NCM (fonte: https://silvioalbqrq.github.io/consulta-ncm/tipi-data.js):

```bash
# 1. Baixe o tipi-data.js do site consulta-ncm
# 2. Rode:
python scripts/atualizar_descricoes.py tipi-data.js
# 3. Confira e commite data/ncm-descricoes.json
```

Anexo VIII — correlação NBS × IndOp × cClassTrib (planilha do Anexo VIII, V1.02.00):

```bash
# 1. Salve a planilha do Anexo VIII (.xlsx)
# 2. Rode:
python scripts/atualizar_anexo8.py "AnexoVIII-CorrelacaoItemNBSIndOpCClassTrib_IBSCBS_V1.02.00.xlsx"
# 3. Confira e commite data/anexo-viii.json
```

Notas do Anexo VIII:
- `99.01.01` (“Outros serviços sem incidência de ISSQN/ICMS”) vem na planilha sem NBS/IndOp/cClassTrib e é descartado pelo script — por isso 207 itens com correlação em 208 grupos da aba.
- 15 correlações têm NBS vazio na própria planilha (ex. `07.13` pulverização → `200038`, `99.03.0x` imóveis → `200027`): alcançáveis só por descrição/IndOp, nunca por dígito NBS.
- `regraIndOp` (aba `REGRA OP NÃO ONE_EXT`) é a matriz PS Onerosa × Adq. Exterior → IndOp exibida em “Regra de incidência → IndOp”; para operações **NÃO ONEROSAS e/ou ADQUIRENTES ESTABELECIDOS EM OUTRO PAÍS**, utilizar a correlação dessa aba da planilha. Linhas sem IndOp (ex. N/S) são mantidas como lista vazia.
- Novas colunas da planilha v1.02.00: `COD_ATIV_SN` (Código da Atividade do Simples Nacional) e `DESCRIÇÃO ATIV_SN` (Descrição da Atividade do Simples Nacional) — exibidas na consulta NBS e no detalhe do cClassTrib.
- Códigos IndOp atualizados de acordo com o Anexo VII-IndOp_IBSCBS_V1.03.00 (tooltip com tipo de operação e característica do fornecimento).
- Hierarquia de nomes: em divergência entre a base da busca (IT 2025.002 v1.80) e a planilha do Anexo VIII (v1.02.00), prevalece a base v1.80 — a UI avisa no detalhe. Divergências conhecidas: `200039`, `200042`, `820001`, `221001` (ver `DIVERGENCIAS_CONHECIDAS` em `scripts/test_dados.py`); as de `200044` e `820002` foram resolvidas pela planilha v1.80 em 30/12/2026.
- Detalhe baixa `data/anexos/<cod>.json` (KB, gerado por `scripts/gerar_anexos.py`); o snapshot completo só é usado como fallback.
- `scripts/gerar_indop_v103.py` gera `data/indop-v103.json` a partir da planilha `AnexoVII-IndOp_IBSCBS_v1-03-00-nt009.xlsx` (NT009 v1.01).

Testes:

```bash
python scripts/test_dados.py
# CI (.github/workflows/ci.yml): node --check assets/app.js + node --check sw.js + teste acima
```

## Versão de cache

A versão dos assets aparece em cinco pontos: `<meta name="asset-v">` no `index.html`, fallback de `ASSET_V` em `assets/app.js`, URLs `?v=` de CSS/JS no HTML, preload de `data/resumo.json` e `VERSION` no `sw.js`. `python scripts/test_dados.py` falha se algum divergir. Ao publicar uma nova versão, atualize os cinco pontos juntos.

O service worker usa `network-first` para HTML e dados (com fallback ao cache) e `cache-first` para assets versionados. O snapshot completo `data/classificacao-tributaria.json` (5 MB) fica fora do cache.

Base da busca: **IT 2025.002 v1.80** (planilha oficial de 23/12/2026, incorporada em 30/12/2026) — 18 CSTs, 182 cClassTrib (179 vigentes). Itens de anexo (NCM/NBS) dos códigos anteriores e snapshot completo seguem do Portal (07/10/2026, v1.70); códigos novos sem itens de anexo nesta base.
Anexo VIII **V1.02.00 (08/11/2026)** — 1608 correlações, 731 NBS, 32 cClassTrib.

## Histórico de atualizações

- **01/01/2027** — **Usabilidade para o visitante**, sem alteração dos dados tributários:
  consulta movida para a primeira tela (mercadorias e serviços, exemplos clicáveis e botão
  Limpar), avisos técnicos recolhíveis abaixo dos resultados, filtros avançados fechados por
  padrão, resumo da resposta em linguagem simples, poucos resultados abertos automaticamente,
  Imposto Seletivo também por palavra do produto (correspondência pela descrição na tabela
  NCMIS oficial, ex.: `cerveja` 4,2% e `cigarro` 66,7% + R$ 3,50), busca vazia orientativa,
  glossário de siglas, botão Detalhe sem quebra e rodapé sem instruções internas de
  atualização (que seguem neste README). Versão de cache `20270101a`. Ajuste no mesmo dia:
  no resultado de mercadorias, as classificações vêm antes da lista de NCM localizados
  (longa, recolhível com a contagem) e buscas com até 2 grupos de CST já abrem os grupos
  para comparação. Versão de cache `20270101b`.

- **31/12/2026** — Aviso da **Portaria Conjunta MF/CGIBS nº 19/2026**: lista revisada de
  **116 insumos** para fabricação de defensivos agropecuários, com redução de 60% de
  IBS/CBS (Anexo IX da LC nº 214/2025), por NCM, descrição e registro no MAPA, vigência
  imediata e cobrança a partir de 01/03/2027. **Lacuna:** a lista dos 116 itens não está
  incorporada a esta busca (itens de anexo seguem o snapshot v1.70; sem entrada no índice
  NCM → cClassTrib) — conferir por NCM, descrição, registro no MAPA e destinação exclusiva
  à fabricação de defensivos, não só pelo NCM. Códigos de referência: `200038` (CST 200,
  art. 138), diferimento `515001` (interno) e `510002` (só Duimp). Versão de cache
  `20261231c` nos cinco pontos.

- **31/12/2026** — **Imposto Seletivo incluído**: seção própria com os 5 CSTIS e os 39
  cClassTribIS do **IT 2026.004 v1.00** (18/12/2026), alíquotas de 2027 da **Lei
  nº 15.588/2026** por produto e serviço (bebidas 2,6% a 24%, fumígenos 37,5% e 66,7%
  + R$ 3,50, veículos com base de 6,3%/3,9% mais ajustes, aeronaves 6,8%, embarcações
  12%/7,8%, minerais 0% até 31/12/2027, prognósticos 0,5%), cobrança em 01/03/2027 e
  resultado do IS na busca por NCM. Ainda em 31/12/2026, as planilhas oficiais do
  IT 2026.004 foram incorporadas (`scripts/atualizar_is.py` → `data/imposto-seletivo.json`):
  conferidos 5 CSTIS, 39 cClassTribIS (vigência desde 02/02/2027; 10 códigos com fim em
  31/12/2027) e a tabela NCMIS com 149 linhas em 117 NCM, 32 com EXTIPI — a busca por
  NCM passou a responder direto da tabela oficial, fechando a lacuna registrada na
  inclusão. Ressalva: célula da regra de redução do `200013` com data na planilha.
  Versão de cache `20261231b` nos cinco pontos.

- **30/12/2026** — Base completa do **IT 2025.002 v1.80 incorporada à busca** a partir da
  planilha oficial "Tabela de Código de Classificação Tributária da RT" (23/12/2026, Portal
  da Conformidade Fácil/SEFAZ-RS), com `scripts/atualizar_planilha.py`: 182 códigos,
  179 vigentes, 18 CST; os 9 códigos novos entram na busca e nos filtros, com fragmentos
  de anexo vazios (a planilha não traz itens de anexo NCM/NBS). Indicadores conferidos:
  `550024`/`550025` na NF-e, `410029` na NFCom, `200015` fora da NFC-e, `200032` fora da
  DIR, `515001` fora da Duimp; a planilha também marca `410003`/`410999` na DIR e ajusta
  `tpRBSN` de `220001`/`220002`/`220003`. Aviso de lacuna de 29/12/2026 retirado.
  Versão de cache `20261230a` nos cinco pontos.

- **29/12/2026** — Aviso datado do **IT 2025.002 v1.80** (divulgado em 23/12/2026): 182 códigos,
  179 vigentes, 18 CST sem mudança, 9 códigos novos (`200057`, `200058`, `200059`, `410038`,
  `410039`, `510002`, `550030`, `550031`, `820010`) e indicadores alterados (`550024`/`550025`
  passam a valer na NF-e; `410029` na NFCom; `200015` sai da NFC-e; `200032` sai da DIR;
  `515001` sai da Duimp), com implantação até 04/01/2027 e marco de cobrança em 01/03/2027.
  **Lacuna:** a base completa v1.80 conferível não estava acessível para regenerar os JSONs sem
  inventar campos, então a busca segue no snapshot v1.70 e os códigos novos ainda não entram
  nos filtros; regenerar com `scripts/atualizar.py` a partir da fonte oficial v1.80 e atualizar
  `ESPERADO` em `scripts/test_dados.py` quando a base estiver disponível. Versão de cache
  `20261229a` nos cinco pontos.

## Aviso

Consulta **não oficial**, sem vínculo com SEFAZ/Receita Federal. Para fins fiscais, confirme sempre no portal oficial.
