# -*- coding: utf-8 -*-
"""Atualiza data/resumo.json a partir da planilha oficial de cClassTrib.

Fonte oficial (item de 23/12/2026, IT 2025.002 v1.80):
  https://dfe-portal.svrs.rs.gov.br/Cff/Documentos
  "Tabela de Código de Classificação Tributária da RT"

Uso:
  python scripts/atualizar_planilha.py <planilha.xlsx> [resumo.json]

A planilha traz todos os códigos e campos de classificação, mas não os
itens de anexo (NCM/NBS) nem alguns campos do dataset do Portal
(TexRegIbs/TexRegCbs, DthPublicacao, IndMonoDif, qtdAnexos). Por isso o
merge preserva esses campos do resumo anterior para os códigos que já
existiam e os preenche, para códigos novos, só com o que a planilha traz
(TexReg a partir das colunas Regulamento CBS/IBS; qtdAnexos=0).
O snapshot completo (data/classificacao-tributaria.json), o índice
data/ncm-nbs.json e os fragmentos data/anexos/*.json dos códigos antigos
seguem do snapshot do Portal; códigos novos ganham fragmento vazio.
"""
import json
import os
import sys

from openpyxl import load_workbook

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RESUMO = os.path.join(REPO, "data", "resumo.json")

TIPO_ALIQ = {
    "Fixa": 1,
    "Padrão": 2,
    "Sem alíquota": 3,
    "Uniforme nacional (referência)": 4,
    "Uniforme setorial": 5,
}

FLAGS = {
    "IndTribRegular": "ind_gTribRegular",
    "IndPermiteCredPres": "ind_gCredPresOper",
    "IndEstornoCred": "ind_gEstornoCred",
    "IndMonoRetem": "ind_gMonoReten",
    "IndMonoRet": "ind_gMonoRet",
    "IndMonoVal": "ind_gMonoPadrao",
    "IndPbioDiferenca": "ind_gpBioDiferenca",
}

DOCS = {
    "IndBpe": "indBPe", "IndBpeta": "indBPeTA", "IndBpetm": "indBPeTM",
    "IndCte": "indCTe", "IndCteos": "indCTeOS", "IndNf3e": "indNF3e",
    "IndNfabi": "indNFeABI", "IndNfag": "indNFAg", "IndNfce": "indNFCe",
    "IndNfcom": "indNFCom", "IndNfe": "indNFe", "IndNfse": "indNFSe",
    "IndNfsvia": "indNFSe Via", "IndNfgas": "indNFGas",
    "IndDere": "indDERE", "IndDir": "indDIR", "IndDuimp": "indDUIMP",
}


def iso(valor):
    if valor is None:
        return None
    texto = str(valor).strip()
    if not texto:
        return None
    return texto.replace(" ", "T")


def ler_planilha(caminho):
    wb = load_workbook(caminho, read_only=True, data_only=True)
    ws = next(s for s in wb.worksheets if s.title.startswith("cClass"))
    linhas = list(ws.iter_rows(values_only=True))
    cab = [str(c).strip() if c is not None else "" for c in linhas[0]]
    registros = []
    for linha in linhas[1:]:
        reg = {cab[i]: linha[i] for i in range(len(cab)) if cab[i]}
        if reg.get("cClassTrib"):
            registros.append(reg)
    return registros


def aplicar(filho, reg, novo):
    filho["CodClassTrib"] = str(reg["cClassTrib"]).strip()
    filho["Cst"] = str(reg["CST-IBS/CBS"]).strip()
    filho["NomeClassTrib"] = (reg.get("Descrição cClassTrib") or "").strip()
    filho["NomeReduzido"] = (reg.get("Nome cClassTrib") or "").strip()
    if novo:
        filho["TipoAliq"] = TIPO_ALIQ.get((reg.get("Tipo de Alíquota") or "").strip())
    filho["TipoRbSn"] = int(reg["tpRBSN"])
    filho["PercRedIbs"] = float(reg.get("pRedIBS") or 0)
    filho["PercRedCbs"] = float(reg.get("pRedCBS") or 0)
    for campo, coluna in FLAGS.items():
        filho[campo] = str(reg.get(coluna)).strip() == "1"
    for campo, coluna in DOCS.items():
        filho[campo] = str(reg.get(coluna)).strip() == "1"
    filho["PossuiIndDfe"] = any(filho[c] for c in DOCS)
    filho["DthFimVig"] = iso(reg.get("dFimVig"))
    filho["TexUrlLegislacao"] = (reg.get("Link") or "").strip() or None
    anexo = reg.get("ANEXO")
    filho["NroAnexo"] = int(anexo) if anexo not in (None, "") else None
    if novo:
        filho["IndMonoDif"] = False
        filho["DthPublicacao"] = iso(reg.get("DataAtualização"))
        filho["DthIniVig"] = iso(reg.get("dIniVig"))
        filho["TexRegIbs"] = (reg.get("Regulamento IBS") or "").strip() or None
        filho["TexRegCbs"] = (reg.get("Regulamento CBS") or "").strip() or None
        filho["qtdAnexos"] = 0
    return filho


def main():
    if len(sys.argv) < 2:
        raise SystemExit("uso: python scripts/atualizar_planilha.py <planilha.xlsx> [resumo.json]")
    destino = sys.argv[2] if len(sys.argv) > 2 else RESUMO
    registros = ler_planilha(sys.argv[1])
    with open(RESUMO, encoding="utf-8") as fh:
        pais = json.load(fh)
    existentes = {
        f["CodClassTrib"]: f
        for p in pais for f in p.get("ClassificacoesTributarias", [])
    }
    por_cst = {p["Cst"]: p for p in pais}
    novos = []
    for reg in registros:
        cod = str(reg["cClassTrib"]).strip()
        cst = str(reg["CST-IBS/CBS"]).strip()
        if cod in existentes:
            aplicar(existentes[cod], reg, novo=False)
        else:
            filho = aplicar({}, reg, novo=True)
            # mesma ordem de chaves dos registros existentes
            modelo = next(iter(existentes.values()))
            filho = {k: filho.get(k) for k in modelo}
            por_cst[cst]["ClassificacoesTributarias"].append(filho)
            novos.append(cod)
    for pai in pais:
        pai["ClassificacoesTributarias"].sort(key=lambda f: f["CodClassTrib"])
    with open(destino, "w", encoding="utf-8") as fh:
        json.dump(pais, fh, ensure_ascii=False, separators=(",", ":"))
    total = sum(len(p["ClassificacoesTributarias"]) for p in pais)
    vigentes = sum(
        1 for p in pais for f in p["ClassificacoesTributarias"] if not f["DthFimVig"]
    )
    print(f"CST: {len(pais)} | cClassTrib: {total} | vigentes: {vigentes}")
    print(f"novos: {novos}")
    print(f"gravado: {destino}")


if __name__ == "__main__":
    main()
