/* Consulta CST x cClassTrib (IBS/CBS e Imposto Seletivo) — app 100% client-side. */
"use strict";

const DFES = [
  ["IndNfe", "NFe"], ["IndNfce", "NFCe"], ["IndCte", "CTe"],
  ["IndCteos", "CTe-OS"], ["IndBpe", "BPe"], ["IndBpeta", "BPe-TA"],
  ["IndBpetm", "BPe-TM"], ["IndNf3e", "NF3e"], ["IndNfcom", "NFCom"],
  ["IndNfse", "NFSe"], ["IndNfsvia", "NFSVia"], ["IndNfgas", "NFGAS"],
  ["IndNfabi", "NF-ABI"], ["IndNfag", "NFAg"], ["IndDere", "DERE"],
  ["IndDir", "DIR"], ["IndDuimp", "DUIMP"],
];

const TIPO_ALIQ = {
  1: "Fixa", 2: "Padrão", 3: "Sem alíquota",
  4: "Uniforme nacional", 5: "Uniforme setorial",
};

const PAI_CHECKS = [
  "IndExigeTrib", "IndReducaoBc", "IndReducaoAliq", "IndTransferenciaCred",
  "IndDiferimento", "IndMonofasica", "IndCredPresIbsZfm", "IndAjusteCompet",
];

const PAI_BADGES = {
  IndExigeTrib: "Exige tributação", IndReducaoBc: "Redução de BC",
  IndReducaoAliq: "Redução de alíquota", IndTransferenciaCred: "Transf. crédito",
  IndDiferimento: "Diferimento", IndMonofasica: "Monofásica",
  IndCredPresIbsZfm: "Cred.pres. IBS ZFM", IndAjusteCompet: "Ajuste competência",
};

const FILHO_FLAGS = ["IndTribRegular", "IndPermiteCredPres", "IndEstornoCred"];

// Versão dos assets para cache-busting (?v=). Lida do <meta name="asset-v">
// para que o preload do resumo.json use exatamente a mesma URL do fetch.
const ASSET_V = document.querySelector('meta[name="asset-v"]')?.content || "20270101b";
const urlV = (p) => `${p}?v=${ASSET_V}`;

let DATA = [];
let MAP_CCT = new Map();
let fullCache = null; // full JSON (anexos), carregado sob demanda
let IDX = null;       // indice reverso NCM/NBS, carregado sob demanda
let NCM_DESC = null;  // descricoes NCM (g: grupos, i: itens), sob demanda
let NCM_NORM = null;  // cache codigo -> descricao normalizada (busca textual)
let ANEXO8 = null;    // dados do Anexo VIII (NBS x IndOp x cClassTrib), sob demanda
let ANEXO8_NORM = null;  // haystack normalizado (evita recalcular a cada tecla)
let ANEXO8_BY_CCT = null; // indice cClassTrib -> correlações do Anexo VIII
let INDOP_V103 = null; // descrições do IndOp conforme Anexo VII v1.03.00 (NT009)
let carregando8 = null; // promessa compartilhada do carregamento do Anexo VIII

let tBusca = null;
let tBusca8 = null;
let tAnuncio = null;
let VIEW_STATE = null; // dados do último render, usados no carregamento preguiçoso dos grupos

const $ = (id) => document.getElementById(id);

/* ---------- utils ---------- */
const norm = (s) =>
  (s ?? "").toString().toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "");

const esc = (s) =>
  (s ?? "").toString().replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const fmtDate = (iso) => {
  if (!iso) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : esc(iso);
};

const fmtPerc = (v) => {
  if (v === null || v === undefined || Number(v) === 0) return "—";
  const n = Number(v);
  const s = Number.isInteger(n)
    ? String(n)
    : String(n).replace(/0+$/, "").replace(/\.$/, "").replace(".", ",");
  return `${s}%`;
};

const celBool = (v) =>
  v ? '<span class="sim">✓</span>' : '<span class="nao">—</span>';

const dfesOf = (f) =>
  DFES.filter(([k]) => f[k]).map(([, label]) => label);

function showStatus(msg) {
  const el = $("status");
  el.hidden = !msg;
  el.textContent = msg || "";
}

// Live region única e curta: anuncia só o resumo, nunca a tabela inteira.
function anunciar(msg) {
  const el = $("anuncio");
  if (!el) return;
  clearTimeout(tAnuncio);
  tAnuncio = setTimeout(() => { el.textContent = msg; }, 300);
}

const urlSegura = (u) => {
  try {
    const x = new URL(u, location.href);
    return (x.protocol === "https:" || x.protocol === "http:") ? x.href : null;
  } catch (e) {
    return null;
  }
};

/* ---------- filtros ---------- */
function collectFilters() {
  const selDfe = [...document.querySelectorAll('#dfes input[type="checkbox"]:checked')]
    .map((c) => c.value);
  return {
    q: norm($("q").value.trim()),
    view: document.querySelector('input[name="view"]:checked').value,
    cst: $("fCst").value,
    nomeCst: norm($("fNomeCst").value.trim()),
    paiInd: PAI_CHECKS.filter((k) => $("ind" + k.slice(3)) && $("ind" + k.slice(3)).checked),
    cod: $("fCod").value,
    nomeRed: norm($("fNomeRed").value.trim()),
    tipoAliq: $("fTipoAliq").value,
    filhoFlags: FILHO_FLAGS.filter((k) => $("ind" + k.slice(3)).checked),
    dfes: selDfe,
    op: document.querySelector('input[name="op"]:checked').value,
  };
}

const paiMatchesQ = (p, q) =>
  !q || norm(p.Cst).includes(q) || norm(p.NomeCst).includes(q);

const filhoMatchesQ = (f, q) =>
  !q || norm(f.CodClassTrib).includes(q) ||
  norm(f.NomeReduzido).includes(q) || norm(f.NomeClassTrib).includes(q);

function passaPai(p, F) {
  if (F.cst && p.Cst !== F.cst) return false;
  if (F.nomeCst && !norm(p.NomeCst).includes(F.nomeCst)) return false;
  for (const k of F.paiInd) if (!p[k]) return false;
  return true;
}

function passaFilhoBase(f, F) {
  if (F.cod && f.CodClassTrib !== F.cod) return false;
  if (F.nomeRed && !norm(f.NomeReduzido).includes(F.nomeRed)) return false;
  if (F.tipoAliq && String(f.TipoAliq) !== F.tipoAliq) return false;
  for (const k of F.filhoFlags) if (!f[k]) return false;
  if (F.dfes.length) {
    const vals = F.dfes.map((k) => !!f[k]);
    if (F.op === "E" ? vals.includes(false) : !vals.includes(true)) return false;
  }
  return true;
}

function detalheNcm(q) {
  const d = normCod(q);
  if (!IDX || !IDX.codes || d.length < 7) return null;
  const map = {};
  for (const g of buscarNcm(IDX, q, 1000)) {
    for (const it of g.itens) {
      (map[it.cod] = map[it.cod] || []).push({ codigo: g.codigo, perm: it.perm });
    }
  }
  return map;
}

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function variantesTermo(t) {
  const v = new Set([t, t + "s", t + "es"]);
  if (t.endsWith("s")) v.add(t.slice(0, -1));
  if (t.endsWith("es")) v.add(t.slice(0, -2));
  if (t.endsWith("ao")) v.add(t.slice(0, -2) + "oes");
  if (t.endsWith("oes")) v.add(t.slice(0, -3) + "ao");
  if (t.endsWith("m")) v.add(t + "ns");
  if (t.endsWith("ns")) v.add(t.slice(0, -2) + "m");
  return [...v].map((x) => new RegExp("\\b" + escRe(x)));
}

function descsParaTexto(q) {
  // Pesquisa textual nas descricoes NCM. So quando ha letras, para nao
  // colidir com CST (3 digitos), cClassTrib (6) nem NCM/NBS numericos.
  const t = norm(q).trim();
  if (!NCM_DESC || !IDX || !IDX.codes || !/[a-z]/.test(t)) return null;
  if (!NCM_NORM) {
    NCM_NORM = {};
    for (const c of Object.keys(NCM_DESC.i)) {
      const d = descNcm(c);
      if (d) NCM_NORM[c] = norm(d);
    }
  }
  const termos = t.split(/\s+/).filter((w) => w.length >= 2);
  if (!termos.length) return null;
  if (termos.length === 1 && termos[0].length < 3) return null; // "de","do","em"...
  const res = termos.map(variantesTermo);
  const achados = [];
  for (const c of Object.keys(NCM_NORM)) {
    const dn = NCM_NORM[c];
    if (res.every((rx) => rx.some((r) => r.test(dn)))) achados.push(c);
    if (achados.length >= 40) break;
  }
  achados.sort();
  const map = {}, avulsos = [];
  for (const c of achados) {
    const e = IDX.codes[c];
    if (e && e.ref && e.ref.length) {
      for (const r of e.ref) {
        const arr = (map[r[1]] = map[r[1]] || []);
        if (!arr.some((x) => x.codigo === c)) arr.push({ codigo: c, perm: r[2] || "—" });
      }
    } else {
      const d = descNcm(c);
      if (d) avulsos.push({ codigo: c, desc: d });
    }
  }
  return { map, avulsos, parcial: achados.length >= 40 };
}

function applyFilters(data, F) {
  // Janela 1 (NCM, mercadorias): filtra a grade por CST/cClassTrib,
  // NCM (7+ digitos, via IDX dos anexos do CST) e palavras da
  // descricao do produto. NBS/servicos ficam exclusivos na
  // janela 2 (Anexo VIII).
  let ncmMap = F.q ? detalheNcm(F.q) : null;
  const txt = F.q ? descsParaTexto(F.q) : null;
  let avulsos = [];
  let parcial = false;
  if (txt) {
    ncmMap = ncmMap || {};
    for (const [cod, arr] of Object.entries(txt.map)) {
      const base = (ncmMap[cod] = ncmMap[cod] || []);
      for (const x of arr) {
        if (!base.some((y) => y.codigo === x.codigo)) base.push(x);
      }
    }
    avulsos = txt.avulsos;
    parcial = txt.parcial;
  }
  const ncmSet = ncmMap ? new Set(Object.keys(ncmMap)) : null;
  const out = [];
  let viaNcm = false;
  for (const p of data) {
    if (!passaPai(p, F)) continue;
    const pm = paiMatchesQ(p, F.q);
    let filhos = p.ClassificacoesTributarias.filter((f) => passaFilhoBase(f, F));
    if (F.q) {
      if (pm) {
        // pai casou textualmente: mostra todos os filhos (comportamento atual)
      } else {
        filhos = filhos.filter((f) =>
          filhoMatchesQ(f, F.q) || (ncmSet && ncmSet.has(f.CodClassTrib)));
        if (filhos.some((f) => !filhoMatchesQ(f, F.q))) viaNcm = true;
      }
      if (!pm && !filhos.length) continue;
    }
    if (!filhos.length) continue;
    out.push({ pai: p, filhos });
  }
  out.viaNcm = viaNcm;
  out.ncmInfo = ncmMap || {};
  out.ncmDesc = {};
  out.ncmParcial = parcial;
  if (NCM_DESC) {
    const vistos = new Set();
    for (const g of Object.values(out.ncmInfo)) {
      for (const e of g) {
        if (!vistos.has(e.codigo)) {
          vistos.add(e.codigo);
          const d = descNcm(e.codigo);
          if (d) out.ncmDesc[e.codigo] = d;
        }
      }
    }
    for (const a of avulsos) {
      if (!out.ncmDesc[a.codigo]) out.ncmDesc[a.codigo] = a.desc;
    }
  }
  // NCM valido (8 digitos) com descricao, mesmo sem vinculo nos anexos
  out.ncmAvulso = avulsos.slice();
  if (!out.length && F.q && normCod(F.q).length === 8 &&
      (!ncmMap || !Object.keys(ncmMap).length)) {
    const qc = normCod(F.q);
    const d = descNcm(qc);
    if (d && !out.ncmAvulso.some((a) => a.codigo === qc)) {
      out.ncmAvulso.push({ codigo: qc, desc: d });
    }
  }
  return out;
}

/* ---------- busca reversa NCM/NBS ---------- */
const normCod = (s) => (s ?? "").toString().replace(/\D/g, "");

function grupoNcm(cod, e) {
  return {
    codigo: cod,
    tipo: e.t || "—",
    itens: (e.ref || []).map((r) => ({
      cst: r[0], cod: r[1], perm: r[2] || "—",
      ini: r[3] || "", fim: r[4] || "",
    })),
  };
}

function buscarNcm(idx, query, limite = 200) {
  const q = normCod(query);
  if (!q || !idx || !idx.codes) return [];
  const codes = idx.codes;
  if (codes[q]) return [grupoNcm(q, codes[q])];
  const out = [];
  for (const cod of Object.keys(codes)) {
    if (cod.startsWith(q)) {
      out.push(grupoNcm(cod, codes[cod]));
      if (out.length >= limite) break;
    }
  }
  out.sort((a, b) => (a.codigo < b.codigo ? -1 : 1));
  return out;
}

/* ---------- Anexo VIII (NBS x IndOp x cClassTrib) ---------- */
let pagina8 = 0;
const PAGE8 = 100;

function infoVersao8() {
  if (!ANEXO8 || !ANEXO8.meta) return "";
  const m = ANEXO8.meta;
  const ver = m.versao ? ` ${m.versao}` : "";
  const gen = m.geradoEm ? ` (${fmtDate(m.geradoEm)})` : "";
  return `Anexo VIII${ver}${gen} · ${m.correlacoes} correlações · ${m.nbsUnicos} NBS · ${m.cClassTribUnicos} cClassTrib`;
}

function mostrarVersao8() {
  const txt = infoVersao8();
  if ($("versao8")) $("versao8").textContent = txt ? `— ${txt}` : "";
  if ($("rodape8") && ANEXO8 && ANEXO8.meta) {
    const m = ANEXO8.meta;
    $("rodape8").textContent = `Anexo VIII ${m.versao || ""} (${fmtDate(m.geradoEm) || ""})`.trim();
  }
}

async function garantirIndopV103(silencioso) {
  if (INDOP_V103) return true;
  if (!silencioso) showStatus("Carregando IndOp Anexo VII v1.03.00…");
  try {
    INDOP_V103 = await carregarJson(urlV("data/indop-v103.json"));
  } catch (e) {
    if (!silencioso) showStatus("Não foi possível carregar data/indop-v103.json (" + e.message + ").");
    return false;
  }
  if (!silencioso) showStatus("");
  return true;
}

async function garantirAnexo8(silencioso) {
  if (ANEXO8) return true;
  if (!silencioso) showStatus("Carregando Anexo VIII…");
  try {
    ANEXO8 = await carregarJson(urlV("data/anexo-viii.json"));
    indexarAnexo8();
    mostrarVersao8();
  } catch (e) {
    showStatus("Não foi possível carregar data/anexo-viii.json (" + e.message + ").");
    return false;
  }
  if (!silencioso) showStatus("");
  return true;
}

function indexarAnexo8() {
  if (!ANEXO8) return;
  ANEXO8_BY_CCT = new Map();
  ANEXO8_NORM = new Array(ANEXO8.itens.length);
  for (let i = 0; i < ANEXO8.itens.length; i++) {
    const it = ANEXO8.itens[i];
    ANEXO8_NORM[i] = norm(
      it.itemLc116 + " " + it.descItem + " " + it.nbs + " " + it.nbsDigits + " " +
      it.descNbs + " " + it.psOnerosa + " " + it.adqExterior + " " + it.indop + " " +
      it.localIncidencia + " " + it.cClassTrib + " " + it.nomeClassTrib
    );
    const arr = ANEXO8_BY_CCT.get(it.cClassTrib);
    if (arr) arr.push(it);
    else ANEXO8_BY_CCT.set(it.cClassTrib, [it]);
  }
}

function filtroAnexo8(q) {
  if (!ANEXO8 || !ANEXO8_NORM) return [];
  const t = norm(q).trim();
  if (!t) return ANEXO8.itens;
  const termos = t.split(/\s+/).filter((w) => w.length >= 2);
  if (!termos.length) return [];
  return ANEXO8.itens.filter((it, i) => {
    const hay = ANEXO8_NORM[i];
    return termos.every((term) => hay.includes(term));
  });
}

// ---------- Anexo VIII: janela 2, exclusiva NBS/serviços ----------

function renderAnexo8() {
  const box = $("resultados8");
  if (!ANEXO8) {
    box.innerHTML = `<div class="vazio">Digite NBS, IndOp, cClassTrib ou palavra para carregar o Anexo VIII.</div>`;
    return;
  }
  const q = $("q8").value;
  const filtrando = q.trim().length > 0;
  const itens = filtrando ? filtroAnexo8(q) : [];
  const m = ANEXO8.meta || {};
  $("contador8").textContent = filtrando
    ? `${itens.length} correlação(ões) em ${m.correlacoes} totais`
    : `${m.correlacoes} correlações disponíveis — digite para filtrar`;
  if (!filtrando) {
    const maxPag = Math.max(1, Math.ceil(ANEXO8.itens.length / PAGE8));
    pagina8 = Math.min(pagina8, maxPag - 1);
    box.innerHTML = `<div class="vazio">Digite NBS, IndOp, cClassTrib ou palavra para listar. ` +
      `Nada é renderizado até filtrar, para preservar performance.</div>`;
    anunciar(`${m.correlacoes} correlações disponíveis no Anexo VIII. Digite para filtrar.`);
    return;
  }
  if (!itens.length) {
    const curto = q.trim().length > 0 && !q.trim().split(/\s+/).some((w) => w.length >= 2);
    box.innerHTML = curto
      ? `<div class="vazio">Termo muito curto — digite ao menos 2 letras ou um código (NBS, IndOp, cClassTrib).</div>`
      : `<div class="vazio"><strong>Nada encontrado para “${esc(q.trim())}” nos serviços.</strong><br>Confira a digitação e tente uma palavra do serviço (ex.: desinfecção), o NBS ou o item da LC 116. Se for mercadoria, use a caixa 1.</div>`;
    anunciar(curto
      ? "Termo muito curto para a busca do Anexo VIII."
      : `Nenhum resultado no Anexo VIII para ${q.trim()}.`);
    return;
  }
  const totalPag = Math.max(1, Math.ceil(itens.length / PAGE8));
  pagina8 = Math.min(Math.max(0, pagina8), totalPag - 1);
  const ini = pagina8 * PAGE8;
  const fatia = itens.slice(ini, ini + PAGE8);
  const linhas = fatia.map((it) => {
    const ind = INDOP_V103 && INDOP_V103.indops ? INDOP_V103.indops[it.indop] : null;
    const indopDesc = ind ? `${ind.tipoOperacao} · ${ind.caracteristica}` : "";
    return `<tr>
    <td class="cod">${esc(it.itemLc116)}</td>
    <td>${esc(it.descItem)}</td>
    <td class="cod">${esc(it.nbs || "—")}</td>
    <td>${esc(it.descNbs || "—")}</td>
    <td>${esc(it.codAtivSn || "—")}</td>
    <td>${esc(it.descAtivSn || "—")}</td>
    <td>${esc(it.psOnerosa || "—")}</td>
    <td>${esc(it.adqExterior || "—")}</td>
    <td class="cod"${indopDesc ? ` title="${esc(indopDesc)}"` : ""}>${esc(it.indop)}${indopDesc ? `<span class="visually-hidden"> — ${esc(indopDesc)}</span>` : ""}</td>
    <td>${esc(it.localIncidencia || "—")}</td>
    <td class="cod">${esc(it.cClassTrib || "—")}</td>
    <td>${esc(it.nomeClassTrib || "—")}</td>
  </tr>`;
  }).join("");
  box.innerHTML = `<div class="grupo"><div class="tab-wrap" tabindex="0" role="region" aria-label="Correlações do Anexo VIII">
    <table>
    <caption class="visually-hidden">Correlações do Anexo VIII entre item da LC 116, NBS, IndOp e cClassTrib</caption>
    <thead><tr>
      <th scope="col">Item LC 116</th><th scope="col">Descrição do item (LC 116)</th><th scope="col">NBS</th><th scope="col">Descrição NBS</th>
      <th scope="col" class="th-centro">Cód.<br>Ativ. SN</th><th scope="col" class="th-centro">Descrição<br>Ativ. SN</th>
      <th scope="col" class="th-centro">PS<br>Onerosa</th><th scope="col" class="th-centro">Adq.<br>Exterior</th><th scope="col" class="th-centro">IndOp</th><th scope="col">Local de incidência IBS</th>
      <th scope="col" class="th-centro">cClassTrib</th><th scope="col">Nome cClassTrib</th>
    </tr></thead>
    <tbody>${linhas}</tbody></table></div>
    <div class="paginacao">
      <button type="button" class="btn btn-mini" id="pgAnt8" ${pagina8 === 0 ? "disabled" : ""}>← Anterior</button>
      <span class="contador">Página ${pagina8 + 1} de ${totalPag} · mostrando ${ini + 1}–${Math.min(ini + PAGE8, itens.length)} de ${itens.length}</span>
      <button type="button" class="btn btn-mini" id="pgProx8" ${pagina8 >= totalPag - 1 ? "disabled" : ""}>Próxima →</button>
    </div>
  </div>`;
  const ant = $("pgAnt8"), prox = $("pgProx8");
  if (ant) ant.onclick = () => { if (pagina8 > 0) { pagina8--; renderAnexo8(); } };
  if (prox) prox.onclick = () => { if (pagina8 < totalPag - 1) { pagina8++; renderAnexo8(); } };
  anunciar(`${itens.length} correlações encontradas no Anexo VIII. Página ${pagina8 + 1} de ${totalPag}.`);
}

function renderRegra8() {
  if (!ANEXO8 || !ANEXO8.regraIndOp || !$("regra8")) return;
  const linhas = ANEXO8.regraIndOp.map((r) => `<tr>
    <td>${r.psOnerosa === "S" ? "Sim" : "Não"}</td>
    <td>${r.adqExterior === "S" ? "Sim" : "Não"}</td>
    <td class="cod">${esc(r.indop.join(", ") || "—")}</td>
  </tr>`).join("");
  $("regra8").innerHTML = `<table>
    <caption class="visually-hidden">Matriz de regra de incidência: PS Onerosa, Adq. Exterior e IndOp</caption>
    <thead><tr><th scope="col" class="th-centro">PS<br>Onerosa</th><th scope="col" class="th-centro">Adq.<br>Exterior</th><th scope="col" class="th-centro">IndOp</th></tr></thead>
    <tbody>${linhas}</tbody></table>`;
}

async function exportarCSVAnexo8() {
  if (!ANEXO8 && !(await garantirAnexo8(true))) return;
  const head = ["Item LC 116", "Descrição item", "NBS", "Descrição NBS",
    "Cód. Ativ. SN", "Descrição Ativ. SN",
    "PS Onerosa", "Adq. Exterior", "IndOp", "Local de incidência IBS",
    "cClassTrib", "Nome cClassTrib"];
  const linhas = [head.map(csvCell).join(";")];
  for (const it of filtroAnexo8($("q8").value)) {
    linhas.push([
      it.itemLc116, it.descItem, it.nbs, it.descNbs,
      it.codAtivSn, it.descAtivSn,
      it.psOnerosa, it.adqExterior, it.indop, it.localIncidencia,
      it.cClassTrib, it.nomeClassTrib,
    ].map(csvCell).join(";"));
  }
  baixar("anexo-viii-nbs-indop-cclasstrib.csv",
    "﻿" + linhas.join("\r\n"), "text/csv;charset=utf-8");
}

/* ---------- render ---------- */
function badgesPai(p) {
  return Object.entries(PAI_BADGES)
    .filter(([k]) => p[k])
    .map(([, label]) => `<span class="badge">${esc(label)}</span>`)
    .join("");
}

function badgeNcm(info, cod, descs) {
  return (info[cod] || []).map((e) => {
    const d = (descs || {})[e.codigo];
    return `<span class="via-ncm${e.perm === "VEDADO" ? " ved" : ""}"` +
      (d ? ` title="${esc(d)}"` : "") +
      `>${esc(e.codigo)} · ${esc(e.perm)}</span>`;
  }).join("");
}

function descNcm(code) {
  if (!NCM_DESC || !code || code.length !== 8) return null;
  const frag = NCM_DESC.i[code];
  if (!frag) return null;
  const parts = [];
  for (let i = 1; i < code.length; i++) {
    const g = NCM_DESC.g[code.slice(0, i)];
    if (g) parts.push(g);
  }
  parts.push(frag);
  return parts.join(" — ");
}

function linhaFilho(f, comCst, ncmBadge) {
  const red = [fmtPerc(f.PercRedIbs), fmtPerc(f.PercRedCbs)];
  const redTxt = red[0] === "—" && red[1] === "—" ? "—" : `IBS ${red[0]} · CBS ${red[1]}`;
  const dfes = dfesOf(f);
  return `<tr>
    ${comCst ? `<td class="cod">${esc(f.Cst)}</td>` : ""}
    <td class="cod">${esc(f.CodClassTrib)}</td>
    <td>${esc(f.NomeReduzido || "")}${ncmBadge || ""}</td>
    <td class="num">${f.TipoAliq ? esc(`${f.TipoAliq} — ${TIPO_ALIQ[f.TipoAliq] || ""}`) : "—"}</td>
    <td class="num">${esc(redTxt)}</td>
    <td>${celBool(f.IndTribRegular)}</td>
    <td>${celBool(f.IndPermiteCredPres)}</td>
    <td>${celBool(f.IndEstornoCred)}</td>
    <td class="dfes" title="${esc(dfes.join(", "))}">${esc(dfes.join(", ") || "—")}</td>
    <td class="num">${f.qtdAnexos ? esc(String(f.qtdAnexos)) : "—"}</td>
    <td><button type="button" class="btn btn-mini" data-detalhe="${esc(f.CodClassTrib)}" aria-label="Detalhe da classificação ${esc(f.CodClassTrib)}">Detalhe</button></td>
  </tr>`;
}

const headFilho = (comCst, caption) => `<caption class="visually-hidden">${esc(caption)}</caption><thead><tr>
  ${comCst ? '<th scope="col">CST</th>' : ""}
  <th scope="col">cClassTrib</th><th scope="col">Descrição</th><th scope="col">Tipo alíq.</th><th scope="col">Redução</th>
  <th scope="col" title="Tributação regular">TR<span class="visually-hidden"> — tributação regular</span></th>
  <th scope="col" title="Permite crédito presumido">CP<span class="visually-hidden"> — permite crédito presumido</span></th>
  <th scope="col" title="Estorno de crédito">EC<span class="visually-hidden"> — estorno de crédito</span></th>
  <th scope="col" title="Documentos fiscais eletrônicos em que a classificação pode ser usada">DF-e</th>
  <th scope="col">Anexos<span class="visually-hidden"> — itens de anexo NCM/NBS</span></th><th scope="col"><span class="visually-hidden">Ações</span></th>
</tr></thead>`;

function descBox(descs) {
  // Lista de NCM localizados: vem DEPOIS das classificações (a resposta).
  // Curta, fica aberta; longa, recolhível com a contagem, sem perder itens.
  const cods = Object.keys(descs).sort();
  const linhas = cods.map((cod) =>
    `<div><code>${esc(cod)}</code> — ${esc(descs[cod])}</div>`).join("");
  if (cods.length <= 6) {
    const titulo = cods.length === 1 ? "NCM consultado:" : `NCM localizados (${cods.length}):`;
    return `<div class="ncm-desc"><strong>${titulo}</strong>${linhas}</div>`;
  }
  return `<details class="grupo-colapsado ncm-localizados"><summary class="grupo-summary">` +
    `NCM localizados (${cods.length}) — descrições dos produtos encontrados; toque para ver</summary>` +
    `<div class="grupo-body"><div class="ncm-desc ncm-desc-interna">${linhas}</div></div></details>`;
}

function textoReducao(f) {
  const ibs = Number(f.PercRedIbs || 0), cbs = Number(f.PercRedCbs || 0);
  if (ibs === 100 && cbs === 100) return "alíquota zero (redução de 100% do IBS e da CBS)";
  if (ibs === cbs && ibs > 0) return `redução de ${fmtPerc(ibs)} das alíquotas de IBS e CBS`;
  if (ibs > 0 || cbs > 0) return `redução de IBS ${fmtPerc(ibs)} e CBS ${fmtPerc(cbs)}`;
  return "sem redução indicada nesta classificação";
}

function resumoResposta(filtered, F, total) {
  if (!F.q || !total) return "";
  const termo = $("q").value.trim();
  if (total === 1) {
    const g = filtered[0], f = g.filhos[0];
    const dfes = dfesOf(f);
    return `<div class="resumo-resposta"><strong>Resposta:</strong> para “${esc(termo)}”, a classificação é ` +
      `<code>${esc(f.CodClassTrib)}</code> (CST ${esc(g.pai.Cst)} — ${esc(g.pai.NomeCst || "")}): ` +
      `${esc((f.NomeReduzido || "").trim())} — <strong>${esc(textoReducao(f))}</strong>` +
      (dfes.length ? `; documentos: ${esc(dfes.join(", "))}` : "") +
      `. Detalhes e indicadores na tabela abaixo.</div>`;
  }
  return `<div class="resumo-resposta"><strong>${total} classificações encontradas</strong> para “${esc(termo)}”. ` +
    `Compare a descrição e a redução de cada uma para escolher o enquadramento; ` +
    `se souber o código de 6 dígitos ou o NCM completo, a resposta fica direta.</div>`;
}

function render(filtered, F) {
  const box = $("resultados");
  const total = filtered.reduce((a, g) => a + g.filhos.length, 0);
  $("contador").textContent =
    `${total} classificação(ões) em ${filtered.length} CST(s)` +
    (filtered.viaNcm ? " · inclui vínculos NCM" : "") +
    (filtered.ncmParcial ? " · lista parcial, refine a busca" : "");

  if (!total) {
    const av = filtered.ncmAvulso || [];
    if (av.length) {
      $("contador").textContent = "NCM localizado · sem vínculos com cClassTrib";
      const mostrar = av.slice(0, 20);
      box.innerHTML =
        `<div class="ncm-desc"><strong>Produto localizado pelo nome, sem classificação IBS/CBS vinculada nos anexos:</strong>` +
        mostrar.map((n) => `<div><code>${esc(n.codigo)}</code> — ${esc(n.desc)}</div>`).join("") +
        (av.length > mostrar.length ? `<div>…e mais ${av.length - mostrar.length}. Refine a busca.</div>` : "") +
        `<p style="margin:8px 0 0;color:var(--muted)">Isso não significa alíquota zero: significa que esses NCM não constam nos itens de anexo das classificações desta base. ` +
        `Se houver Imposto Seletivo para o produto, ele aparece no quadro logo abaixo da busca. ` +
        `Para a classificação IBS/CBS, tente o NCM completo de 8 dígitos ou o código de 6 dígitos; serviços ficam na caixa 2.</p></div>`;
      anunciar(`${av.length} NCM localizado(s), sem vínculos com cClassTrib.`);
      return;
    }
    const termo = $("q").value.trim();
    box.innerHTML = `<div class="vazio"><strong>Nada encontrado${termo ? ` para “${esc(termo)}”` : ""}.</strong><br>` +
      `Confira a digitação e tente: o código de 6 dígitos (ex.: 200032), o NCM com ou sem pontos (ex.: 2402.20.00) ` +
      `ou uma palavra do produto (ex.: medicamentos). Se for serviço, use a caixa 2 (serviços/NBS).` +
      `<br><button type="button" class="btn" id="vLimpar" style="margin-top:10px">Limpar busca e filtros</button></div>`;
    const vl = $("vLimpar"); if (vl) vl.onclick = limpar;
    anunciar(`Nenhum resultado${termo ? " para " + termo : ""}. Tente código de 6 dígitos, NCM ou palavra do produto.`);
    return;
  }

  const info = filtered.ncmInfo || {};
  const descs = filtered.ncmDesc || {};
  const descKeys = Object.keys(descs);
  VIEW_STATE = { filtered, info, descs };
  // Poucos resultados abrem sozinhos; com até 2 grupos de CST também, para o
  // visitante comparar sem clique (teto de 24 evita página longa demais).
  const abrirTudo = !!F.q && (total <= 6 || (filtered.length <= 2 && total <= 24));
  const ncmLocalizados = descKeys.length ? descBox(descs) : "";
  if (F.view === "lista") {
    const linhas = filtered
      .flatMap((g) => g.filhos.map((f) => linhaFilho(f, true, badgeNcm(info, f.CodClassTrib, descs))))
      .join("");
    box.innerHTML = resumoResposta(filtered, F, total) +
      `<details class="grupo-colapsado"${abrirTudo ? " open" : ""}><summary class="grupo-summary">
        ${total} classificação(ões)${filtered.viaNcm ? " · inclui vínculos NCM" : ""}${filtered.ncmParcial ? " · lista parcial, refine a busca" : ""}
      </summary>
      <div class="grupo-body"><div class="tab-wrap" tabindex="0" role="region" aria-label="Classificações tributárias filtradas">
      <table>${headFilho(true, "Classificações tributárias filtradas")}<tbody>${linhas}</tbody></table></div></div>
      </details>` + ncmLocalizados;
  } else {
    // Só o resumo é criado agora; a tabela de cada grupo é montada ao abrir.
    // Ordem para o visitante: resumo → classificações → NCM localizados.
    box.innerHTML = resumoResposta(filtered, F, total) + filtered.map((g, idx) => `
      <details class="grupo-colapsado" data-grupo="${idx}"${abrirTudo ? " open" : ""}><summary class="grupo-summary">
        <code>${esc(g.pai.Cst)}</code> — ${esc(g.pai.NomeCst || "")}
        <span style="float:right;font-weight:400;font-size:0.85rem;color:var(--muted)">
          Vigência: ${fmtDate(g.pai.DthIniVig)} a ${fmtDate(g.pai.DthFimVig)} · ${g.filhos.length} classificação(ões)
        </span>
      </summary>
      ${badgesPai(g.pai) ? `<div class="badges">${badgesPai(g.pai)}</div>` : ""}
      <div class="grupo-body" data-corpo="${idx}"></div>
      </details>`).join("") + ncmLocalizados;
  }

  if (abrirTudo && F.view !== "lista") {
    box.querySelectorAll("details[data-grupo]").forEach((d) =>
      renderGrupoCorpo(d, Number(d.dataset.grupo)));
  }
  anunciar(`${total} classificação(ões) encontradas em ${filtered.length} CST(s).` +
    (filtered.viaNcm ? " Inclui vínculos por NCM." : ""));
}

function renderGrupoCorpo(details, idx) {
  if (!VIEW_STATE) return;
  const g = VIEW_STATE.filtered[idx];
  if (!g) return;
  const body = details.querySelector(`.grupo-body[data-corpo="${idx}"]`);
  if (!body || body.dataset.renderizado === "1") return;
  const info = VIEW_STATE.info;
  const descs = VIEW_STATE.descs;
  body.innerHTML = `<div class="tab-wrap" tabindex="0" role="region" aria-label="Classificações do CST ${esc(g.pai.Cst)}">
    <table>${headFilho(false, `Classificações do CST ${g.pai.Cst} — ${g.pai.NomeCst || ""}`)}
    <tbody>${g.filhos.map((f) => linhaFilho(f, false, badgeNcm(info, f.CodClassTrib, descs))).join("")}</tbody>
  </table></div>`;
  body.dataset.renderizado = "1";
}

/* ---------- indice NCM/NBS ---------- */
async function carregarJson(path, options) {
  const r = await fetch(path, options);
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r.json();
}

async function garantirIdx(silencioso) {
  if (IDX && NCM_DESC) return true;
  if (!silencioso) showStatus("Carregando índice NCM/NBS…");
  const erros = [];
  if (!IDX) {
    try {
      IDX = await carregarJson(urlV("data/ncm-nbs.json"));
    } catch (e) {
      erros.push("ncm-nbs.json (" + e.message + ")");
    }
  }
  if (!NCM_DESC) {
    try {
      NCM_DESC = await carregarJson(urlV("data/ncm-descricoes.json"));
    } catch (e) {
      erros.push("ncm-descricoes.json (" + e.message + ")");
    }
  }
  if (erros.length && !IDX) {
    showStatus("Não foi possível carregar: " + erros.join("; ") + ".");
    return false;
  }
  if (erros.length) {
    // Índice NCM carregado, só faltam as descrições: busca por código
    // funciona, só a busca por palavra do produto fica degradada.
    showStatus("Aviso: " + erros.join("; ") + ". Busca por código funciona; por palavra pode falhar.");
    return true;
  }
  showStatus("");
  return true;
}

/* ---------- detalhe ---------- */
function localizar(cod) {
  return MAP_CCT.get(cod) || null;
}

function dlRow(dt, dd) {
  return `<dt>${esc(dt)}</dt><dd>${dd}</dd>`;
}

function abrirDetalhe(cod) {
  const ach = localizar(cod);
  if (!ach) return;
  const { pai, filho: f } = ach;
  $("dlgTitulo").textContent = `${f.CodClassTrib} — ${(f.NomeReduzido || "").trim()}`;
  try {
    const url = new URL(location.href);
    url.searchParams.set("cct", f.CodClassTrib);
    history.replaceState(null, "", url);
  } catch (e) {}

  const legUrl = f.TexUrlLegislacao ? urlSegura(f.TexUrlLegislacao) : null;

  const flags = [...FILHO_FLAGS, "IndMonoRetem", "IndMonoRet", "IndMonoDif",
    "IndMonoVal", "IndPbioDiferenca", "PossuiIndDfe"]
    .map((k) => dlRow(k, f[k] ? "Sim" : "Não")).join("");

  $("dlgBody").innerHTML = `
    <dl class="dl">
      ${dlRow("CST", `<strong>${esc(pai.Cst)}</strong> — ${esc(pai.NomeCst || "")}`)}
      ${dlRow("Nome completo", esc(f.NomeClassTrib || ""))}
      ${dlRow("Tipo de alíquota", f.TipoAliq ? esc(`${f.TipoAliq} — ${TIPO_ALIQ[f.TipoAliq] || ""}`) : "—")}
      ${dlRow("Redução IBS / CBS", `${fmtPerc(f.PercRedIbs)} / ${fmtPerc(f.PercRedCbs)}`)}
      ${dlRow("Tipo RB SN", esc(f.TipoRbSn ?? "—"))}
      ${dlRow("DF-e aplicáveis", esc(dfesOf(f).join(", ") || "—"))}
      ${dlRow("Publicação", fmtDate(f.DthPublicacao))}
      ${dlRow("Início vigência", fmtDate(f.DthIniVig))}
      ${dlRow("Fim vigência", fmtDate(f.DthFimVig))}
      ${dlRow("Legislação", legUrl
        ? `<a href="${esc(legUrl)}" target="_blank" rel="noopener">abrir texto legal</a>` : "—")}
      ${flags}
    </dl>
    ${f.TexRegIbs ? `<details class="regra"><summary>Regra IBS</summary><pre>${esc(f.TexRegIbs)}</pre></details>` : ""}
    ${f.TexRegCbs ? `<details class="regra"><summary>Regra CBS</summary><pre>${esc(f.TexRegCbs)}</pre></details>` : ""}
    <div id="anexosWrap" style="margin-top:12px"></div>` +
    `<div id="anexo8Wrap" style="margin-top:12px"></div>`;

  const wrap = $("anexosWrap");
  if (f.qtdAnexos > 0) {
    wrap.innerHTML = `<button type="button" class="btn" id="btnAnexos">
      Carregar ${f.qtdAnexos} item(ns) de anexo (NCM/NBS)</button><div id="anexosTab"></div>`;
    $("btnAnexos").onclick = () => carregarAnexosToggle(cod, f.qtdAnexos);
  } else {
    wrap.innerHTML = `<p style="color:var(--muted)">Sem itens de anexo (NCM/NBS) para este código.</p>`;
  }
  const dlg = $("dlg");
  if (!dlg.open) dlg.showModal();
  preencherAnexo8Dlg(cod);
}

async function carregarAnexos(cod) {
  const tab = $("anexosTab");
  tab.innerHTML = "<p>Carregando…</p>";
  const mostra = (anexos) => {
    if (!anexos.length) { tab.innerHTML = "<p>Nenhum anexo encontrado.</p>"; return; }
    tab.innerHTML = `<div class="tab-wrap" tabindex="0" role="region" aria-label="Itens de anexo da classificação ${esc(cod)}"><table>
      <caption class="visually-hidden">Itens de anexo NCM/NBS da classificação ${esc(cod)}</caption>
      <thead><tr><th scope="col">Tipo</th><th scope="col">Código</th><th scope="col">Item</th><th scope="col">Início</th><th scope="col">Fim</th><th scope="col">Permissão</th></tr></thead>
      <tbody>${anexos.map((a) => `<tr>
        <td>${esc(a.TipoCodigo ?? "")}</td>
        <td class="cod">${esc(a.CodNcmNbs ?? "")}</td>
        <td title="${esc(a.Observacao || "")}">${esc(a.DescItemAnexo || a.DescAnexo || "")}</td>
        <td class="num">${fmtDate(a.DthIniVig)}</td>
        <td class="num">${fmtDate(a.DthFimVig)}</td>
        <td class="${a.TipoPermissao === "VEDADO" ? "vedado" : "permitido"}">${esc(a.TipoPermissao ?? "")}</td>
      </tr>`).join("")}</tbody></table></div>`;
  };
  // 1) fragmento por código (KB, gerado por scripts/gerar_anexos.py)
  try {
    const r = await fetch(urlV(`data/anexos/${cod}.json`));
    if (r.ok) { mostra((await r.json()).anexos || []); return; }
  } catch (e) { /* cai para o snapshot completo */ }
  // 2) fallback: snapshot completo (MB, só quando o fragmento não existe)
  try {
    if (!fullCache) {
      const r = await fetch(urlV("data/classificacao-tributaria.json"));
      if (!r.ok) throw new Error("HTTP " + r.status);
      fullCache = await r.json();
    }
    let anexos = [];
    if (MAP_CCT && MAP_CCT.get(cod)) {
      anexos = (MAP_CCT.get(cod).filho.Anexos) || [];
    } else {
      outer: for (const p of fullCache)
        for (const f of p.ClassificacoesTributarias)
          if (f.CodClassTrib === cod) { anexos = f.Anexos || []; break outer; }
    }
    mostra(anexos);
  } catch (e) {
    tab.innerHTML = `<p>Não foi possível carregar os anexos (${esc(e.message)}).</p>`;
  }
}

async function carregarAnexosToggle(cod, qtd) {
  const tab = $("anexosTab");
  const btn = $("btnAnexos");
  if (tab.innerHTML.trim() !== "") {
    tab.innerHTML = "";
    btn.textContent = `Carregar ${qtd} item(ns) de anexo (NCM/NBS)`;
    return;
  }
  btn.disabled = true;
  btn.textContent = "Carregando…";
  await carregarAnexos(cod);
  btn.disabled = false;
  btn.textContent = `Recolher anexos (${qtd})`;
}

async function preencherAnexo8Dlg(cod) {
  const ok = await garantirAnexo8(true);
  if (!ok || !ANEXO8) return;
  if (!$("dlg").open) return; // diálogo fechado durante a carga
  const titulo = $("dlgTitulo").textContent || "";
  if (!titulo.startsWith(cod + " —")) return; // diálogo trocou de código
  const wrap = $("anexo8Wrap");
  if (!wrap) return;
  const ach = (ANEXO8_BY_CCT && ANEXO8_BY_CCT.get(cod)) || [];
  if (!ach.length) {
    wrap.innerHTML = `<p style="color:var(--muted)">Sem correlações do Anexo VIII (NBS/IndOp) para este cClassTrib.</p>`;
    return;
  }
  // Hierarquia de nomes: prevalece o Portal (IT 1.70, cabeçalho do detalhe);
  // a planilha do Anexo VIII v1.02.00 diverge em alguns códigos — avisa.
  const nomePortal = ((localizar(cod) || {}).filho || {}).NomeReduzido;
  const nomePlan = ach[0].nomeClassTrib || "";
  const divergente = nomePortal && nomePlan &&
    nomePortal.trim() !== nomePlan.trim();
  const notaNome = divergente
    ? `<p style="color:var(--muted)">Nome no Portal (IT 1.70): “${esc(nomePortal.trim())}”. ` +
      `Abaixo, nome conforme a planilha do Anexo VIII v1.02.00.</p>`
    : "";
  const MAX = 200;
  const linhas = ach.slice(0, MAX).map((it) => {
    const ind = INDOP_V103 && INDOP_V103.indops ? INDOP_V103.indops[it.indop] : null;
    const indopDesc = ind ? `${ind.tipoOperacao} · ${ind.caracteristica}` : "";
    return `<tr>
    <td class="cod">${esc(it.nbs || "—")}</td>
    <td>${esc(it.descNbs || "")}</td>
    <td class="cod"${indopDesc ? ` title="${esc(indopDesc)}"` : ""}>${esc(it.indop)}${indopDesc ? `<span class="visually-hidden"> — ${esc(indopDesc)}</span>` : ""}</td>
    <td>${esc(it.localIncidencia || "—")}</td>
    <td>${esc(it.psOnerosa || "—")}</td>
    <td>${esc(it.adqExterior || "—")}</td>
    <td class="cod">${esc(it.codAtivSn || "—")}</td>
    <td>${esc(it.descAtivSn || "—")}</td>
    <td class="cod">${esc(it.itemLc116)}</td>
  </tr>`;
  }).join("");
  wrap.innerHTML = `<details class="regra" open><summary>Anexo VIII — ${ach.length} correlação(ões) NBS/IndOp</summary>
    ${notaNome}
    <p style="color:var(--muted);font-size:0.85rem">IndOp conforme Anexo VII-IndOp_IBSCBS v1.03.00 (tooltip com tipo de operação e característica).</p>
    <div class="tab-wrap" tabindex="0" role="region" aria-label="Correlações do Anexo VIII para o cClassTrib ${esc(cod)}"><table>
    <caption class="visually-hidden">Correlações do Anexo VIII para a classificação ${esc(cod)}</caption>
    <thead><tr><th scope="col">NBS</th><th scope="col">Descrição NBS</th><th scope="col" class="th-centro">IndOp</th><th scope="col">Local de incidência</th><th scope="col" class="th-centro">PS<br>Onerosa</th><th scope="col" class="th-centro">Adq.<br>Exterior</th><th scope="col" class="th-centro">Cód.<br>Ativ. SN</th><th scope="col" class="th-centro">Descrição<br>Ativ. SN</th><th scope="col">Item LC 116</th></tr></thead>
    <tbody>${linhas}</tbody></table></div>
    ${ach.length > MAX ? `<p style="color:var(--muted)">…e mais ${ach.length - MAX}.</p>` : ""}
    </details>`;
}

/* ---------- exportação ---------- */
const csvCell = (v) => {
  let s = (v ?? "").toString();
  // Mitiga injeção de fórmula em planilhas (CSV injection).
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

function baixar(nome, conteudo, tipo) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([conteudo], { type: tipo }));
  a.download = nome;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

function exportarCSV(filtered) {
  const head = ["CST", "Nome CST", "cClassTrib", "Descrição", "Tipo alíquota",
    "Red IBS %", "Red CBS %", "Trib regular", "Cred presumido", "Estorno",
    "DF-e", "Início vigência", "Fim vigência", "Legislação"];
  const linhas = [head.map(csvCell).join(";")];
  for (const g of filtered)
    for (const f of g.filhos)
      linhas.push([
        g.pai.Cst, g.pai.NomeCst, f.CodClassTrib, f.NomeReduzido,
        f.TipoAliq ? `${f.TipoAliq} - ${TIPO_ALIQ[f.TipoAliq] || ""}` : "",
        f.PercRedIbs ?? "", f.PercRedCbs ?? "",
        f.IndTribRegular ? "Sim" : "Não",
        f.IndPermiteCredPres ? "Sim" : "Não",
        f.IndEstornoCred ? "Sim" : "Não",
        dfesOf(f).join(", "),
        (f.DthIniVig || "").slice(0, 10), (f.DthFimVig || "").slice(0, 10),
        f.TexUrlLegislacao || "",
      ].map(csvCell).join(";"));
  baixar("cst-cclasstrib.csv", "﻿" + linhas.join("\r\n"), "text/csv;charset=utf-8");
}

function exportarJSON(filtered) {
  baixar("cst-cclasstrib.json",
    JSON.stringify(filtered.map((g) => ({ ...g.pai, ClassificacoesTributarias: g.filhos })),
      null, 1), "application/json");
}

/* ---------- init ---------- */
function popularSelects() {
  const sCst = $("fCst");
  for (const p of DATA) {
    const o = document.createElement("option");
    o.value = p.Cst;
    o.textContent = `${p.Cst} — ${p.NomeCst}`;
    sCst.appendChild(o);
  }
  const dfeBox = $("dfes");
  for (const [key, label] of DFES) {
    const lab = document.createElement("label");
    lab.title = key;
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.value = key;
    lab.append(cb, " " + label);
    dfeBox.appendChild(lab);
  }
  reconstruirCodigos();
}

function reconstruirCodigos() {
  const cst = $("fCst").value;
  const sel = $("fCod");
  const atual = sel.value;
  sel.innerHTML = '<option value="">Todos</option>';
  for (const p of DATA) {
    if (cst && p.Cst !== cst) continue;
    for (const f of p.ClassificacoesTributarias) {
      const o = document.createElement("option");
      o.value = f.CodClassTrib;
      o.textContent = `${f.CodClassTrib} — ${(f.NomeReduzido || "").trim()}`;
      sel.appendChild(o);
    }
  }
  if ([...sel.options].some((o) => o.value === atual)) sel.value = atual;
}


/* ---------- Imposto Seletivo (IS) — incluído em 31/12/2026 ----------
   Alíquotas de 2027 da Lei nº 15.588/2026 (arts. 17 a 31, Anexos I a VI);
   códigos e tabela NCMIS do IT 2026.004 v1.00 (5 CSTIS, 39 cClassTribIS,
   149 linhas em 117 NCM, 32 com EXTIPI), incorporados em 31/12/2026 a
   partir das planilhas oficiais (data/imposto-seletivo.json, gerado por
   scripts/atualizar_is.py). As faixas abaixo são só reserva enquanto a
   base não carrega. Cobrança em 01/03/2027. */
let IS_DATA = null;
let carregandoIS = null;
function carregarIS() {
  if (IS_DATA) return Promise.resolve(true);
  if (!carregandoIS) {
    carregandoIS = fetch(urlV("data/imposto-seletivo.json"))
      .then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then((j) => { IS_DATA = j; renderIS($("q")?.value); return true; })
      .catch(() => { carregandoIS = null; return false; });
  }
  return carregandoIS;
}
const fmtPctIS = (v) => (v == null ? null : String(v).replace(".", ",") + "%");
const fmtDataIS = (v) => (v ? v.split("-").reverse().join("/") : null);
const IS_CODIGOS = {
  "000001":"Primeiro fornecimento de bem","000002":"Arrematação em leilão público",
  "000003":"Transferência não onerosa de bem produzido","000004":"Incorporação do bem ao ativo imobilizado pelo fabricante",
  "000005":"Consumo do bem pelo fabricante","000006":"Concursos de prognósticos e fantasy sport",
  "000007":"Importação de bem material","200001":"Veículo adquirido por motorista profissional (táxi)",
  "200002":"Veículo adquirido por pessoa com deficiência ou TEA","200003":"Veículo com registro de versão sustentável",
  "200004":"Embarcação sustentável","200005":"Aeronave sustentável","200006":"Ambulância, carro celular ou carro funerário",
  "200007":"Avião agrícola","200008":"Embarcação adquirida ou arrendada por empresa de turismo",
  "200009":"Aeronave de linha regular ou aerofotogrametria","200010":"Bens minerais extraídos, inclusive para exportação",
  "200011":"Venda, por loja franca, de bem recebido com suspensão","200012":"Aeronave adquirida ou arrendada por empresa de táxi-aéreo",
  "200013":"Bebida alcoólica de pequeno produtor — primeiro fornecimento","200014":"Bebida alcoólica de pequeno produtor — transferência não onerosa",
  "200015":"Bebida alcoólica de pequeno produtor — consumo pelo fabricante","400001":"Bagagem de viajante ou tripulante em regime de tributação especial",
  "400002":"Remessa internacional em regime de tributação simplificada","410001":"Exportação, exceto bens minerais extraídos",
  "410002":"Bebida alcoólica ou produto fumígeno fora de embalagem primária","410003":"Operação com bem já tributado pelo IS",
  "410004":"Remessa e retorno sem fornecimento","410005":"Bem com alíquotas do IBS e da CBS reduzidas em 60%",
  "410006":"Fornecimento para uso ou consumo de bordo internacional","410007":"Importação de bem material sem incidência",
  "410008":"Caminhão","410009":"Veículo, aeronave ou embarcação de uso operacional das Forças Armadas ou segurança pública",
  "410010":"Embarcação sem motor da posição 89.03","410011":"Nota de multa e juros de fumígeno com base de 15% do varejo",
  "550001":"Fornecimento a empresa comercial exportadora com fim específico de exportação","550002":"Importação em regime aduaneiro especial ou em ZPE",
  "550003":"Aquisição por loja franca, na importação ou no mercado interno","550004":"Admissão temporária para utilização econômica (suspensão parcial)",
};
const IS_REGRAS = [
  { p:["22021000"], produto:"Bebidas açucaradas", aliq:"2,6%", nota:"Anexo IV da Lei nº 15.588/2026." },
  { p:["2203"], produto:"Cervejas de malte", aliq:"4,2%", nota:"Anexo IV; pequeno produtor tem redução (art. 22, IV)." },
  { p:["22042100","22042211","22042219","22042910","22060090","22089000"], produto:"Vinhos do Porto, da Madeira e de Xerez, fermentados acima de 14% ou refrescantes abaixo de 8%", aliq:"16%", nota:"Anexo IV da Lei nº 15.588/2026." },
  { p:["2205"], produto:"Vermutes e demais bebidas da posição 22.05", aliq:"12%", nota:"Anexo IV da Lei nº 15.588/2026." },
  { p:["22084000"], produto:"Rum e aguardentes de cana", aliq:"20% (24% se obtidos do melaço)", nota:"Anexo IV; confira a origem no cadastro do produto." },
  { p:["2204","2206"], produto:"Vinhos e bebidas fermentadas", aliq:"8%", nota:"Anexo IV, com as exceções de 16% acima." },
  { p:["2208"], produto:"Demais bebidas alcoólicas destiladas", aliq:"24%", nota:"Anexo IV da Lei nº 15.588/2026." },
  { p:["24022000"], produto:"Cigarros", aliq:"66,7% + R$ 3,50 por vintena", nota:"Anexo IV; cigarrilhas do Ex 01 da 2402.10.00 têm o mesmo tratamento (EXTIPI)." },
  { p:["2401","2402","2403","2404"], produto:"Demais produtos fumígenos", aliq:"37,5%", nota:"Anexo IV da Lei nº 15.588/2026." },
  { p:["870421","870431","87044100","87045100","87046000","87049000"], produto:"Picapes e utilitários", aliq:"(3,9% + ajustes de sustentabilidade) × 1,21", nota:"Anexos I a III e V; caminhão não tem incidência (410008)." },
  { p:["8703"], produto:"Automóveis", aliq:"(6,3% + ajustes de sustentabilidade) × 1,21", nota:"Anexos I a III e V; táxi, PcD/TEA e versão sustentável têm alíquota zero (200001 a 200003)." },
  { p:["88026000"], produto:"Aeronave do código 8802.60.00", aliq:"fora da faixa do Anexo V", nota:"O Anexo V alcança a posição 88.02 exceto este código; confira a tabela NCMIS oficial." },
  { p:["8802"], produto:"Aeronaves", aliq:"6,8%", nota:"Anexo V; sustentável, agrícola, linha regular e táxi-aéreo têm códigos próprios (200005, 200007, 200009, 200012)." },
  { p:["89033"], produto:"Barcos a motor", aliq:"12%", nota:"Anexo V da Lei nº 15.588/2026." },
  { p:["8903"], produto:"Demais embarcações de recreio ou esporte a motor", aliq:"7,8%", nota:"Anexo V; sem motor, 410010." },
  { p:["2601","2701","27090010","27111100","27112100"], produto:"Bens minerais extraídos", aliq:"0% até 31/12/2027", cod:"200010", nota:"Art. 22, III, a, 3, da Lei nº 15.588/2026; classificação 200010 (redução de 100%)." },
];
function linhaNcmIS(r) {
  const aliq = r.pIS != null
    ? fmtPctIS(r.pIS) + (r.adRemIS != null
        ? ` + R$ ${String(r.adRemIS.toFixed(2)).replace(".", ",")} por ${r.uTrib === "20UN" ? "vintena (20 un)" : esc(r.uTrib || "")}`
        : "")
    : `${esc(r.regraAliquota || "alíquota-base + ajustes")}` +
      (r.linhaAnexo === "V-1" ? " — automóveis: (6,3% + ajustes de sustentabilidade) × 1,21 (Lei nº 15.588/2026)"
       : r.linhaAnexo === "V-2" ? " — picapes e utilitários: (3,9% + ajustes de sustentabilidade) × 1,21 (Lei nº 15.588/2026)" : "");
  const inds = [
    r.ind_adRemIS ? "adRemIS" : null,
    r.ind_qTrib ? "qTrib" : null,
    r.ind_gInfAlcool ? "gInfAlcool" : null,
  ].filter(Boolean);
  const ref = r.linhaAnexo === "MIN"
    ? "classificação <code>200010</code> (CSTIS 200, redução de 100% até 31/12/2027)"
    : "classificação de referência no primeiro fornecimento: <code>000001</code> (CSTIS 000); importação <code>000007</code>, reduções e não incidências têm códigos próprios na seção do IS";
  return `<li>NCM <code>${esc(r.ncm)}</code>${r.extipi ? `, EXTIPI <code>${esc(r.extipi)}</code>` : ", sem EXTIPI"} — ${esc(r.descricaoTipi || "")} (linha ${esc(r.linhaAnexo || "")} do anexo): alíquota de 2027 de <strong>${aliq}</strong>; fator na importação ${String(r.fatorImportacao).replace(".", ",")}` +
    (r.regraBaseCalculo ? `; base de cálculo: <code>${esc(r.regraBaseCalculo)}</code>` : "") +
    (inds.length ? `; indicadores: ${inds.join(", ")}` : "") +
    (r.dFimVig ? `; vigência da linha até ${fmtDataIS(r.dFimVig)}` : "") +
    `; ${ref}.</li>`;
}
function renderIS(qBruta) {
  const box = $("resultadoIS");
  if (!box) return;
  const q = norm(qBruta || "").trim();
  const digitos = q.replace(/\D/g, "");
  let html = "";
  if (/prognostico|fantasy|aposta/.test(q)) {
    html = `<div class="ncm-desc"><strong>Imposto Seletivo:</strong> concursos de prognósticos e fantasy sport — alíquota de <strong>0,5%</strong> (art. 23 da Lei nº 15.588/2026), classificação <code>000006</code> (CSTIS 000, documento DERE). Cobrança a partir de 01/03/2027.</div>`;
  } else if (digitos.length === 6 && (IS_DATA?.codigos.some((c) => c.cClassTribIS === digitos) || IS_CODIGOS[digitos])) {
    const c = IS_DATA?.codigos.find((x) => x.cClassTribIS === digitos);
    const detalhe = c
      ? ` — ${esc(c.nome)} (CSTIS ${esc(c.cstis)}, IT 2026.004 v1.00; NCM aplicável: ${esc(c.ncmAplicavel || "—")}; documentos: ${esc(c.documentos.join(", ") || "—")}` +
        (c.pRedIS != null ? `; redução de ${fmtPctIS(c.pRedIS)}` : "") +
        (c.pIS != null ? `; alíquota de ${fmtPctIS(c.pIS)}` : "") +
        (c.dFimVig ? `; vigência até ${fmtDataIS(c.dFimVig)}` : "") + `)`
      : ` — ${esc(IS_CODIGOS[digitos])} (CSTIS ${esc(digitos.slice(0, 3))}, IT 2026.004 v1.00)`;
    const ressalva = digitos === "200013"
      ? ` <strong>Ressalva:</strong> na planilha oficial, a célula da regra de redução deste código traz uma data em vez do texto da regra; as faixas de redução do pequeno produtor (40%, 20% e 10%) constam nos códigos 200014/200015 e no art. 22, IV, da Lei nº 15.588/2026. Confira o enquadramento final antes de emitir.`
      : "";
    html = `<div class="ncm-desc"><strong>Imposto Seletivo:</strong> <code>${esc(digitos)}</code> é cClassTribIS${detalhe}. Cobrança a partir de 01/03/2027. Códigos de 6 dígitos também existem no IBS/CBS; confira o contexto da busca.${ressalva}</div>`;
  } else if (digitos.length >= 4 && /^\d+$/.test(q.replace(/[\s.]/g, ""))) {
    if (IS_DATA) {
      const linhas = digitos.length >= 8
        ? IS_DATA.ncmis.filter((r) => r.ncm === digitos.slice(0, 8))
        : IS_DATA.ncmis.filter((r) => r.ncm.startsWith(digitos));
      if (linhas.length) {
        const mostrar = linhas.slice(0, 12);
        html = `<div class="ncm-desc"><strong>Imposto Seletivo — consta na tabela NCMIS oficial</strong> (IT 2026.004 v1.00, incorporada em 31/12/2026): ${linhas.length} linha(s) para <code>${esc(digitos)}</code>.<ul>${mostrar.map(linhaNcmIS).join("")}</ul>` +
          (linhas.length > mostrar.length ? `<p>Mostrando ${mostrar.length} de ${linhas.length} linhas; refine com o NCM completo de 8 dígitos.</p>` : "") +
          `<p>Cobrança a partir de 01/03/2027; vigência das tabelas desde 02/02/2027. Confira o EXTIPI do produto: linhas do mesmo NCM podem ter alíquotas diferentes.</p></div>`;
      } else if (digitos.length >= 8) {
        html = `<div class="ncm-desc"><strong>Imposto Seletivo:</strong> o NCM <code>${esc(digitos.slice(0, 8))}</code> não consta na tabela NCMIS oficial incorporada a esta busca (IT 2026.004 v1.00: 149 linhas, 117 NCM). Sem linha na tabela, não há incidência do IS por esse NCM na classificação atual; confira atualizações do informe antes de concluir.</div>`;
      }
    } else {
      carregarIS();
      const regra = IS_REGRAS.find((r) => r.p.some((pre) => digitos.startsWith(pre)));
      if (regra) {
        html = `<div class="ncm-desc"><strong>Imposto Seletivo — incide:</strong> NCM <code>${esc(digitos)}</code> (${esc(regra.produto)}) — alíquota de 2027 de <strong>${esc(regra.aliq)}</strong>. ${esc(regra.nota)} Classificação de referência no primeiro fornecimento: <code>${esc(regra.cod || "000001")}</code> (CSTIS ${esc((regra.cod || "000001").slice(0, 3))}). Cobrança a partir de 01/03/2027. Carregando a tabela NCMIS oficial incorporada…</div>`;
      } else if (digitos.length >= 7) {
        html = `<div class="ncm-desc"><strong>Imposto Seletivo:</strong> nenhuma incidência localizada para o NCM <code>${esc(digitos)}</code> nas faixas da Lei nº 15.588/2026. Carregando a tabela NCMIS oficial incorporada para confirmar…</div>`;
      }
    }
  } else if (/[a-z]/.test(q) && q.length >= 3) {
    // Palavra do produto (ex.: cerveja, cigarro): corresponde pela descrição
    // do NCM na tabela NCMIS oficial já incorporada — sem enquadramento novo.
    if (!IS_DATA) {
      carregarIS();
    } else {
      const termos = q.split(/\s+/).filter((w) => w.length >= 3)
        .map((w) => (w.endsWith("s") ? w.slice(0, -1) : w));
      const linhas = IS_DATA.ncmis.filter((r) => {
        const d = norm(r.descricaoTipi || "");
        return termos.every((t) => d.includes(t));
      });
      if (linhas.length) {
        const mostrar = linhas.slice(0, 8);
        html = `<div class="ncm-desc"><strong>Imposto Seletivo — produtos localizados pela descrição na tabela NCMIS oficial</strong> (IT 2026.004 v1.00): ${linhas.length} linha(s) para “${esc((qBruta || "").trim())}”.<ul>${mostrar.map(linhaNcmIS).join("")}</ul>` +
          (linhas.length > mostrar.length ? `<p>Mostrando ${mostrar.length} de ${linhas.length} linhas; refine com o NCM completo de 8 dígitos.</p>` : "") +
          `<p>Correspondência pela descrição do produto, não enquadramento definitivo: confirme o NCM e o EXTIPI do seu produto. Cobrança a partir de 01/03/2027.</p></div>`;
      }
    }
  }
  box.innerHTML = html;
}
function atualizar() {
  const F = collectFilters();
  renderIS($("q").value);
  render(applyFilters(DATA, F), F);
}

function limpar() {
  // Escopo: só a caixa 1 (mercadorias); a caixa 2 tem limpeza própria.
  $("q").value = "";
  if ($("btnLimparBusca")) $("btnLimparBusca").hidden = true;
  $("fCst").value = "";
  $("fCod").value = "";
  $("fNomeCst").value = "";
  $("fNomeRed").value = "";
  $("fTipoAliq").value = "";
  document.querySelectorAll('input[type="checkbox"]').forEach((c) => (c.checked = false));
  document.querySelector('input[name="view"][value="grupo"]').checked = true;
  document.querySelector('input[name="op"][value="E"]').checked = true;
  reconstruirCodigos();
  atualizar();
}

let debounce = null;
const agenda = () => {
  clearTimeout(debounce);
  debounce = setTimeout(atualizar, 150);
};

function gravarHash() {
  try {
    const url = new URL(location.href);
    const qv = $("q").value.trim();
    if (qv) url.searchParams.set("q", qv);
    else url.searchParams.delete("q");
    history.replaceState(null, "", url);
  } catch (e) {}
}

function prepararAnexo8() {
  if (ANEXO8) return Promise.resolve(true);
  if (!carregando8) {
    carregando8 = Promise.all([garantirAnexo8(true), garantirIndopV103(true)])
      .then(([ok8]) => {
        if (ok8) {
          renderRegra8();
          mostrarVersao8();
        } else {
          carregando8 = null;
        }
        return ok8;
      })
      .catch(() => { carregando8 = null; return false; });
  }
  return carregando8;
}

function carregarIdxEmSegundoPlano() {
  if (IDX && NCM_DESC) return Promise.resolve(true);
  return garantirIdx(true);
}

async function init() {
  $("dlgFechar").onclick = () => $("dlg").close();
  $("dlg").addEventListener("close", () => {
    try {
      const url = new URL(location.href);
      url.searchParams.delete("cct");
      history.replaceState(null, "", url);
    } catch (e) {}
  });
  // Light dismiss: só fecha se o clique foi realmente fora da caixa do diálogo.
  $("dlg").addEventListener("click", (e) => {
    const dlg = $("dlg");
    if (e.target !== dlg) return;
    const r = dlg.getBoundingClientRect();
    const fora = e.clientX < r.left || e.clientX > r.right ||
      e.clientY < r.top || e.clientY > r.bottom;
    if (fora) dlg.close();
  });
  try {
    const r = await fetch(urlV("data/resumo.json"));
    if (!r.ok) throw new Error("HTTP " + r.status);
    DATA = await r.json();
    MAP_CCT.clear();
    for (const p of DATA) {
      for (const f of p.ClassificacoesTributarias) {
        MAP_CCT.set(f.CodClassTrib, { pai: p, filho: f });
      }
    }
  } catch (e) {
    showStatus("Não foi possível carregar data/resumo.json (" + e.message + "). " +
      "Sirva esta pasta por HTTP (ex.: python -m http.server) ou publique no GitHub Pages — abrir index.html direto pelo protocolo file:// bloqueia o fetch.");
    return;
  }
  popularSelects();
  carregarIS();

  // Deep link (?q=, ?cct=) lido ANTES do primeiro render.
  let qInicial = "";
  let cctInicial = null;
  try {
    const url = new URL(location.href);
    qInicial = url.searchParams.get("q") || "";
    cctInicial = url.searchParams.get("cct");
  } catch (e) {}
  if (qInicial) $("q").value = qInicial;

  $("q").addEventListener("input", () => {
    clearTimeout(tBusca);
    tBusca = setTimeout(() => { gravarHash(); agenda(); }, 150);
    if (!IDX) {
      carregarIdxEmSegundoPlano().then((ok) => {
        if (ok && $("q").value.trim()) atualizar();
      });
    }
  });
  $("q").addEventListener("focus", () => {
    carregarIdxEmSegundoPlano().then((ok) => {
      if (ok && $("q").value.trim()) atualizar();
    });
  }, { once: true });

  const buscar8 = async () => {
    pagina8 = 0;
    if (!ANEXO8) {
      $("resultados8").innerHTML = `<div class="vazio">Carregando Anexo VIII…</div>`;
      const ok = await prepararAnexo8();
      if (!ok) {
        $("resultados8").innerHTML = `<div class="vazio">Não foi possível carregar o Anexo VIII. Tente novamente.</div>`;
        return;
      }
    }
    renderAnexo8();
  };
  let debounce8 = null;
  $("q8").addEventListener("input", () => {
    clearTimeout(debounce8);
    debounce8 = setTimeout(buscar8, 150);
  });
  $("q8").addEventListener("focus", () => { prepararAnexo8(); }, { once: true });

  $("btnCsv8").onclick = exportarCSVAnexo8;
  $("painelRegra8").addEventListener("toggle", (e) => {
    if (e.target.open) prepararAnexo8().then((ok) => { if (ok) renderRegra8(); });
  });
  $("fNomeCst").addEventListener("input", agenda);
  $("fNomeRed").addEventListener("input", agenda);
  $("fCst").addEventListener("change", () => { reconstruirCodigos(); atualizar(); });
  document.querySelectorAll("select, input").forEach((el) => {
    if (!["q", "q8", "fNomeCst", "fNomeRed"].includes(el.id)) el.addEventListener("change", atualizar);
  });
  $("btnLimpar").onclick = limpar;
  const sincronizarLimpar = (input, btn) => { if (btn) btn.hidden = !input.value; };
  sincronizarLimpar($("q"), $("btnLimparBusca"));
  sincronizarLimpar($("q8"), $("btnLimparBusca8"));
  $("q").addEventListener("input", () => sincronizarLimpar($("q"), $("btnLimparBusca")));
  $("q8").addEventListener("input", () => sincronizarLimpar($("q8"), $("btnLimparBusca8")));
  if ($("btnLimparBusca")) $("btnLimparBusca").onclick = () => {
    $("q").value = ""; sincronizarLimpar($("q"), $("btnLimparBusca"));
    gravarHash(); atualizar(); $("q").focus();
  };
  if ($("btnLimparBusca8")) $("btnLimparBusca8").onclick = () => {
    $("q8").value = ""; sincronizarLimpar($("q8"), $("btnLimparBusca8"));
    pagina8 = 0; if (ANEXO8) renderAnexo8(); $("q8").focus();
  };
  document.querySelectorAll("[data-exemplo]").forEach((chip) => {
    chip.addEventListener("click", () => {
      const alvo = $(chip.dataset.alvo);
      if (!alvo) return;
      alvo.value = chip.dataset.exemplo;
      alvo.dispatchEvent(new Event("input", { bubbles: true }));
      alvo.focus();
    });
  });
  $("btnCsv").onclick = () => exportarCSV(applyFilters(DATA, collectFilters()));
  $("btnJson").onclick = () => exportarJSON(applyFilters(DATA, collectFilters()));
  $("resultados").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-detalhe]");
    if (btn) abrirDetalhe(btn.dataset.detalhe);
  });
  $("resultados").addEventListener("toggle", (e) => {
    const d = e.target;
    if (d instanceof HTMLDetailsElement && d.open && d.dataset.grupo !== undefined) {
      renderGrupoCorpo(d, Number(d.dataset.grupo));
    }
  }, true);

  atualizar();

  // O índice NCM só é baixado quando o usuário demonstra intenção de buscar.
  if (qInicial) {
    carregarIdxEmSegundoPlano().then((ok) => { if (ok) atualizar(); });
  }
  if (cctInicial && MAP_CCT.has(cctInicial)) {
    setTimeout(() => abrirDetalhe(cctInicial), 50);
  }

  // Registro do service worker fora da janela crítica de carregamento: o cache
  // offline é um extra e não deve competir com fontes/JS/dados na primeira visita.
  if ("serviceWorker" in navigator) {
    const registrar = () => {
      if ("requestIdleCallback" in window) {
        window.requestIdleCallback(() => navigator.serviceWorker.register("sw.js").catch(() => {}), { timeout: 4000 });
      } else {
        setTimeout(() => navigator.serviceWorker.register("sw.js").catch(() => {}), 1500);
      }
    };
    if (document.readyState === "complete") registrar();
    else window.addEventListener("load", registrar, { once: true });
  }
}

document.addEventListener("DOMContentLoaded", init);
