# -*- coding: utf-8 -*-
"""Gera data/imposto-seletivo.json das planilhas oficiais do IT 2026.004.

Uso:
  python scripts/atualizar_is.py Tabela_cClassTribIS.xlsx Tabela_NCMIS.xlsx [saida.json]

Fonte: Portal Nacional da NF-e, Documentos > Diversos — "Tabela de
Classificação Tributária do Imposto Seletivo" e "Tabela de NCM do Imposto
Seletivo", IT 2026.004 v1.00, publicadas em 18/12/2026.
Incorporado em 31/12/2026: 5 CSTIS, 39 cClassTribIS e tabela NCMIS com
149 linhas em 117 códigos de NCM (32 linhas com EXTIPI).
"""
import datetime
import json
import os
import sys

import openpyxl

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def linhas(path, aba):
    wb = openpyxl.load_workbook(path, data_only=True, read_only=True)
    ws = wb[aba]
    rows = []
    for row in ws.iter_rows(values_only=True):
        vals = list(row)
        if any(v is not None and str(v).strip() != "" for v in vals):
            rows.append(vals)
    cab, dados = rows[0], rows[1:]
    return [dict(zip(cab, r)) for r in dados]


def data(v):
    if isinstance(v, (datetime.datetime, datetime.date)):
        return v.date().isoformat() if isinstance(v, datetime.datetime) else v.isoformat()
    return v


def texto(v):
    if v is None:
        return None
    v = str(v).strip()
    return v or None


def main():
    if len(sys.argv) < 3:
        print(__doc__)
        return 2
    arq_class, arq_ncm = sys.argv[1], sys.argv[2]
    saida = sys.argv[3] if len(sys.argv) > 3 else os.path.join(
        REPO, "data", "imposto-seletivo.json")

    cstis = [{
        "cstis": str(r["CST-IS"]).zfill(3),
        "descricao": texto(r["Descrição CST-IS"]),
        "ind_gIS": r["ind_gIS"],
        "ind_gRed": r["ind_gRed"],
        "dIniVig": data(r["dIniVig"]),
        "dFimVig": data(r["dFimVig"]),
    } for r in linhas(arq_class, "CSTIS")]

    codigos = []
    for r in linhas(arq_class, "cClassIS"):
        regra_red = r["Regra de Redução"]
        # Na planilha v1.00 a célula do 200013 traz uma data no lugar do
        # texto da regra (as faixas constam no 200014/200015 e na lei);
        # não reproduzir a data como se fosse a regra.
        if isinstance(regra_red, (datetime.datetime, datetime.date)):
            regra_red = None
        docs = [d for d, col in (("NFe", "indNFe"), ("NFCe", "indNFCe"),
                                 ("DERE", "indDERE"), ("DIR", "indDIR"),
                                 ("DUIMP", "indDUIMP")) if r[col] == 1]
        codigos.append({
            "cClassTribIS": str(r["cClassTribIS"]).zfill(6),
            "cstis": str(r["CST-IS"]).zfill(3),
            "nome": texto(r["Nome cClassTribIS"]),
            "descricao": texto(r["Descrição cClassTribIS"]),
            "ncmAplicavel": texto(r["NCM Aplicável"]),
            "tipoAliquota": texto(r["Tipo de Alíquota"]),
            "pIS": r["pIS"],
            "pRedIS": r["pRedIS"],
            "regraReducao": texto(regra_red),
            "documentos": docs,
            "dIniVig": data(r["dIniVig"]),
            "dFimVig": data(r["dFimVig"]),
            "regraBaseCalculo": texto(r["Regra da base de cálculo do cClassTribIS"]),
        })

    ncmis = [{
        "ncm": str(r["NCM"]).zfill(8),
        "extipi": (str(r["EXTIPI"]).zfill(2) if r["EXTIPI"] not in (None, "") else None),
        "descricaoTipi": texto(r["Descrição na TIPI"]),
        "linhaAnexo": texto(r["Linha do Anexo"]),
        "pIS": r["pIS"],
        "regraAliquota": texto(r["Regra da Alíquota"]),
        "adRemIS": r["adRemIS"],
        "uTrib": texto(r["uTrib"]),
        "fatorImportacao": r["Fator na importação"],
        "regraBaseCalculo": texto(r["Regra da base de cálculo do produto"]),
        "ind_adRemIS": r["ind_adRemIS"],
        "ind_qTrib": r["ind_qTrib"],
        "ind_gInfAlcool": r["ind_gInfAlcool"],
        "dIniVig": data(r["dIniVig"]),
        "dFimVig": data(r["dFimVig"]),
    } for r in linhas(arq_ncm, "NCM × EXTIPI")]

    base = {
        "meta": {
            "fonte": "IT 2026.004 v1.00 (18/12/2026), Portal Nacional da NF-e, Documentos > Diversos",
            "incorporadoEm": "2026-12-31",
            "cstis": len(cstis),
            "cClassTribIS": len(codigos),
            "ncmisLinhas": len(ncmis),
            "ncmisNcm": len({r["ncm"] for r in ncmis}),
            "ncmisComExtipi": sum(1 for r in ncmis if r["extipi"]),
        },
        "cstis": cstis,
        "codigos": codigos,
        "ncmis": ncmis,
    }
    with open(saida, "w", encoding="utf-8") as f:
        json.dump(base, f, ensure_ascii=False, separators=(",", ":"))
        f.write("\n")
    print(json.dumps(base["meta"], ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
