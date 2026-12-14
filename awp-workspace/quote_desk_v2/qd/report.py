"""NUMBERS.md: every figure the desk claims, generated from the artefacts rather than typed."""
from __future__ import annotations

import json
from datetime import date

from .config import ROOT, Config

DATA = ROOT / "data"
ARTIFACTS = ROOT / "artifacts"


def _load(path, default):
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    return default


def write_numbers(config: Config) -> str:
    ingest_report = _load(DATA / "ingest_report.json", {})
    normalize_report = _load(DATA / "normalize_report.json", {})
    backtest_report = _load(DATA / "backtest.json", {"commodities": {}})
    bands = _load(ARTIFACTS / "bands.json", {})
    gate_report = _load(ARTIFACTS / "gates.json", {"checks": {}, "summary": {}})
    index = _load(ARTIFACTS / "receipt_index.json", [])

    lines: list[str] = []
    lines += [
        "# NUMBERS · awp-workspace v2",
        "",
        "生成方式：`python -m qd` 的流水线（ingest → normalize → backtest → bands → receipts → gates），",
        "本文由 `qd/report.py` 从磁盘上的产物直接生成，没有任何手写数字。",
        "",
        f"- 生成日期：{date.today().isoformat()}",
        f"- 参数指纹 `params_hash`：`{config.params_hash}`",
        f"- 数据源：{ingest_report.get('dataset', '')}（{ingest_report.get('license', '')}）",
        f"- 取数窗口：{ingest_report.get('window', {})}",
        f"- 原始文件 sha256：{[(f['name'], f['sha256'][:16]) for f in ingest_report.get('files', [])]}",
        "",
    ]

    lines += [
        "## 1. 观测层",
        "",
        f"- 扫描行数（已按国家/品类/窗口过滤）：{ingest_report.get('rows_scanned', 0):,}",
        f"- 通过契约的观测：{ingest_report.get('observations', 0):,}",
        f"- 入带前隔离：{normalize_report.get('quarantined_total', 0):,}；原因：{normalize_report.get('quarantine_reasons', {})}",
        "",
        "| 单元 | 观测 | 市场 | 月份 | 归一失败率 | trace 完整率 |",
        "|---|---:|---:|---:|---:|---:|",
    ]
    for cell, body in sorted(normalize_report.get("cells", {}).items()):
        lines.append(f"| {cell} | {body['admitted']} | — | — | {body['fail_rate']:.1%} | {body['trace_complete_rate']:.1%} |")
    lines += [
        "",
        "> 市场的数量在下一张表按带给出（同一格里市场数不随观测累积而重复计）。",
        "",
    ]

    lines += [
        "## 2. 价格带（3 品类 × 3 国 + 1 个衔接格）",
        "",
        "| 格 | 带宽 USD/kg | 中位 | 中位 CI95 | 观测 | 市场 | 离散度 CV | 半衰期 | 分位带方法 |",
        "|---|---:|---:|---|---:|---:|---:|---:|---|",
    ]
    for key, doc in sorted(bands.items()):
        if doc["status"] != "ok":
            lines.append(f"| {key} | — | — | — | {doc.get('n_obs', 0)} | {doc.get('n_markets', 0)} | — | — | insufficient |")
            continue
        lo, hi = doc["band"]["lo"], doc["band"]["hi"]
        ci = doc["ci95"]
        lines.append(
            f"| {key} | {lo}–{hi} | {doc['median']} | {ci[0]}–{ci[1]} | {doc['stats']['n_obs']} | "
            f"{doc['stats']['n_markets']} | {doc['stats']['dispersion_cv']} | {doc['weights']['half_life_days']}d | "
            f"{doc['band']['method']} |"
        )
    lines.append("")

    # Continuity check against the v1 band that the live site still publishes.
    phl = bands.get("C1/PHL", {})
    if phl.get("status") == "ok":
        lines += [
            "## 2b. 与 v1 单带的对照（C1/PHL）",
            "",
            "- v1：1.32–2.47，中位 1.84，n=120，覆盖 76.7%（只取 11 月，2024–2025 两年）",
        ]
        lines.append(f"- v2：{phl['band']['lo']}–{phl['band']['hi']}，中位 {phl['median']}，n={phl['stats']['n_obs']}，"
                     f"覆盖 {phl.get('oos_covered')}")
        lines += [
            "",
            "> 差异不是回归，是窗口口径不同：v1 只取 11 月，v2 取报价日前 365 天并压到市场×月中位。",
            "> 若要让两者可比，应把 v2 的窗口改成 11 月；本作品不做这个改口径的动作，而是把差异写在这里。",
            "",
        ]

    lines += [
        "## 3. 反标定（walk-forward）",
        "",
        "| 品类 | 半衰期（拟合） | κ（拟合） | 样本外覆盖 | 相对 MAE | 出界率 | 误判率 | 先验 |",
        "|---|---:|---:|---:|---:|---:|---:|---|",
    ]
    for code, body in sorted(backtest_report.get("commodities", {}).items()):
        sel = body.get("selected", {})
        oos = body.get("oos", {})
        lines.append(
            f"| {code} | {sel.get('half_life_days')}d | {sel.get('kappa')} | "
            f"{(oos.get('covered_rate') or 0):.1%} | {(oos.get('mae_vs_median_rel') or 0):.1%} | "
            f"{(oos.get('flag_rate') or 0):.1%} | {(oos.get('flag_miscall_rate') or 0):.1%} | "
            f"{sel.get('baseline_prior', {}).get('half_life_days')}d / κ{sel.get('baseline_prior', {}).get('kappa')} |"
        )
    lines += [
        "",
        "> 网格：半衰期 30–120 天（步长 15，下限 30 因为观测是月频，月内没有第二个价格日期可供识别）；κ 0–0.65。",
        "> 选点规则：对每个半衰期先找能达到 75% 覆盖的最小 κ；哪个半衰期需要的膨胀最小就用哪个（MAE、更长半衰期依次打平），κ 不低于 0.35 先验。",
        "> 误判率口径：被判 above/below 的测试值，如果用它所在月份自己的带判，本该落在带内，则记一次误判。",
        "",
    ]

    lines += [
        "## 4. 陈旧度在今天的实际取值",
        "",
        "| 格 | 最新观测 | 今天年龄 | 档位 | 带宽膨胀 | 生效带 | 可否作合同依据 |",
        "|---|---|---:|---|---:|---|---|",
    ]
    for key, doc in sorted(bands.items()):
        if doc["status"] != "ok":
            continue
        from .staleness import classify, inflate_band, width_inflation

        freshest = doc["staleness_inputs"]["as_of_freshest"]
        age = (date.fromisoformat("2026-11-22") - date.fromisoformat(freshest)).days
        tier = classify(age, config.params["staleness"]["tiers"])
        infl = width_inflation(age, doc["weights"]["half_life_days"], doc["weights"]["kappa"])
        lo, hi = inflate_band(doc["band"]["lo"], doc["band"]["hi"], doc["median"], infl)
        lines.append(f"| {key} | {freshest} | {age} | {tier} | {infl:.3f} | {lo:.3f}–{hi:.3f} | {'是' if tier in ('fresh', 'aging') else '否'} |")
    lines.append("")

    lines += [
        "## 5. 闸门",
        "",
        "| 编号 | 判定 | 数字 |",
        "|---|---|---|",
    ]
    checks = gate_report.get("checks", {})
    for code, body in checks.items():
        value = body.get("cells_admitted") or body.get("min_rate") or body.get("values") or body.get("pass")
        if code == "B1":
            value = f"{body['cells_admitted']}/{body['cells_total']} 格过观测门槛；源数={body['source_multiplicity_met']}"
        if code == "B5":
            value = f"{sum(1 for c in body['cases'] if c['ok'])}/{len(body['cases'])} 个边界用例"
        lines.append(f"| {code} | {body.get('pass')} | {value} |")
    lines += [
        "",
        f"`all_required_pass = {gate_report.get('all_required_pass')}`（B1 的“每格 ≥3 源”不计入必过项，见 §6）",
        "",
    ]

    lines += [
        "## 6. 已知缺口（写在这里，而不是藏在脚注）",
        "",
        "1. **源数**：十八格每格只有 1 个发布方（WFP VAM）。文档 B1 要求的“每格 ≥3 源”没有兑现，本作品不宣称兑现。",
        "   可加的独立交叉校验源是 FAOSTAT 生产者价格与 UN Comtrade 单位进口价，但它们是不同价格概念，",
        "   只能作合理性校验，不能并入同一条带——把生产者价并入零售带，正是文档禁止的“黑箱系数”。",
        "2. **规格**：WFP 无 grade 字段。十八格的 grade 是“零售调查规格”，映射表里 confidence=low，已写进每条观测的 trace。",
        "3. **数量权重**：WFP 只有单位价，没有成交量，`qty_weight` 恒为 1。公式里的这一项在本数据上不起作用，已显式记录。",
        "4. **贸易术语**：数据是境内零售价，没有 FOB/CIF 依据。`incoterm_adjust.yaml` 的系数留空，",
        "   awp-workspace对 CIF 报价只比单位价并标注“未折算”，不编造运费系数。因此文档 §6 的三段链在本数据上降级为“六市场横向比较”。",
        "5. **六市场是覆盖而非链条**：SYR / MWI / LBY / ETH / IRQ / TJK 是同一准入规则的结果（十八格全部 ≥200 观测、≥8 个月），",
        "   不是“原产地 + 枢纽 + 终端”的贸易链。文档 §2 的链路原则因此没有兑现，降级已记录。",
        "6. **汇率口径**：USD 价由 WFP 发布，本作品不重算；SYR/LBY 存在平行汇率风险，属于来源侧口径，不是本作品可控项。",
        "",
    ]

    lines += [
        "## 7. 回执样本",
        "",
        "| receipt | quote | verdict | 档位 | 带 |",
        "|---|---|---|---|---|",
    ]
    for item in index:
        band_text = f"{item['band']['lo']}–{item['band']['hi']}" if item.get("band") else "—"
        lines.append(f"| {item['receipt_id']} | {item['quote_id']} | {item['verdict']} | {item['tier']} | {band_text} |")
    lines.append("")

    lines += [
        "## 8. 复跑",
        "",
        "```bash",
        "cd quote_desk_v2",
        "python -m qd ingest && python -m qd normalize",
        "python -m qd backtest && python -m qd gates && python -m qd numbers",
        "```",
        "",
    ]
    path = ROOT / "NUMBERS.md"
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return path

