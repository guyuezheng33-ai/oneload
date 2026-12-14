# awp-workspace v2 · 三品类 × 六市场 × 价格时效

一个能对**食品报价**给出可否签署结论的判价台：给定品类、国家、报价与报价有效期，输出 `within / above / below / insufficient_data` 四态判定，连同价格带、带宽、陈旧度档位、可比性说明，签一份**可离线复算**的回执。

它不是"价格查询器"。它回答的是一个更窄、更需要承担责任的问题：**这个报价，今天还能不能拿去签合同？**

## 一句话结论

19 个价格带、15,941 条真实观测（WFP/HDX，CC BY 4.0）、30 份回执、8 项闸门通过。
时效分布是 4 格 `fresh`、1 格 `aging`、14 格 `stale`——这个结果本身就是作品要展示的东西：**公开食品价格带，大多数两个月就老了**。

## 运行

```powershell
cd quote_desk_v2
python -c "from qd.pipeline import run_all; run_all()"   # 全链路：ingest → normalize → backtest → calibrate → bands → receipts → gates → NUMBERS
python -m pytest tests -q                                # 11 条
```

单步：`python -m qd ingest | normalize | backtest | bands | receipts | gates | numbers`

依赖：pandas / numpy / pyyaml / cryptography / pytest（**无 scipy**，BCa 的正态分位用 Acklam 近似自实现）。

## HTTP 面

```powershell
python -m qd serve --port 9300
```

| 端点 | 用途 |
|---|---|
| `GET /v1/health` | 存活 + `params_hash` + 已有格 |
| `GET /v1/band?commodity=C1&country=SYR&as_of=…` | 定价带（含 `snapshot_hash`、统计、窗口） |
| `POST /v1/quote` | 报价 → 四态判定 + 回执（同时落盘到 `artifacts/runtime/`） |
| `GET /v1/receipt/{id}` | 逐字节取回已签回执（运行时或已发布都可） |
| `GET /v1/oos` | 走查样本外的覆盖 / MAE / 出界率与原始先验 |
| `GET /v1/params` | 每品类半衰期与 κ，供调用方锁定口径 |

`POST /v1/quote` 收的是规范报价：`price{value,unit,incoterm}`、`destination{country,port}`、`qty{value,unit}`、`quote_id`、`quote_date`、`grade`。字段缺失或形状不对返回 `400`；格不存在返回 `422`。HTTP 层没有第二套算法——它调的就是 CLI 用的那几个函数。

## 目录

```
config/     commodities.yaml（三品类×四市场，含原始先验）
            grades.yaml（WFP 无 grade → 规格为载体，confidence=low）
            params.yaml（分位 0.10/0.90、B=2000、seed、档位边界 15/45/90…）
            incoterm_adjust.yaml（系数故意留空：CIF→零售不可折算）
            half_life.calibrated.yaml（由 backtest 自动写出，勿手改）
qd/         canon（JCS 规范化+Ed25519）、ingest、normalize、band、staleness、
            verdict、receipt、backtest、gates、pipeline、report
data/       observations.jsonl / normalized.jsonl / *_report.json / backtest.json
            snapshots/*.json（B7 离线复算用）
artifacts/  bands.json、gates.json、receipt_index.json、receipts/*.json
NUMBERS.md  自动生成的数字台账（每个数字都能追到上游文件）
```

## 判定链

```
报价 + 品类 + 国家 + 报价有效期
  → 找到该格的价格带（市场×月中位 → 半衰期加权 → 加权 Q10/Q90 → 按市场 cluster 的 BCa bootstrap）
  → 算陈旧度（age = 今天 − 该格最新观测）
  → 按档位膨胀带宽（对数空间：median * exp(±ln(ratio) * (1+κ*age/λ) )）
  → 四态判定 + 理由
  → 签回执（receipt_id = rc_qd_<sha256[:14]>，不含时间 → 逐字节可复现）
```

硬规则（不是建议，是拒绝）：

| 条件 | 行为 |
|---|---|
| `n_markets < 3` | `insufficient_data`，拒判 |
| 档位 `expired`（>90 天） | 撤带，`insufficient_data` |
| 报价日早于该格最新观测 | 附 `quote_date_precedes_data` |
| `below` | 必附最低 3 条观测线索 |
| CIF 报价 vs 零售境内带 | 不折算，只标 `comparability` |
| 归一化失败率 > 30% | 拒判 |

## 闸门（`artifacts/gates.json`）

| 闸门 | 内容 | 结果 |
|---|---|---|
| B1 | 每格观测 ≥ 门槛 | 9/9 过 |
| B1' | 每格 ≥3 个独立来源 | **未兑现**（每格仅 WFP 一个发布方） |
| B2 | trace 四步完整率 | 1.0 |
| B3 | 样本外覆盖 ≥75% | 三个品类均过（76.1 / 82.5 / 77.2） |
| B4 | 贴边误判率 | 0（三品类） |
| B5 | 档位边界精确 | 15/16/45/46/90/91 全过 |
| B6 | 回执逐字节一致 + 防篡改 | 过 |
| B7 | 快照离线复算一致 | 过 |
| B8 | 四 origin 实测：一个报价 → 同一个 desk 回执 | 过（`awp/tools/b8_origins.mjs`，证据在 `artifacts/gates_b8_live.json`） |

`B1'` 是如实标记为 false 的。**观测门槛过了，不等于来源足够。** 这条不写成 pass。

## 校准规则（以及为什么不选另外三种）

对每个半衰期先找"能达到 75% 覆盖所需的最小 κ"，再选所需 κ 最小的半衰期（MAE、更长半衰期依次打平），κ 不低于 0.35 先验。

被否掉的三版：

1. **覆盖最大化** → 全落网格边界（半衰期 15、κ 0.65），等于把带推到最宽，没有信息量；
2. **MAE 最小** → 全落 7 天下限，月频数据下等价于只用最新一个月，语义不成立；
3. **κ=0.35 下覆盖最高** → C1 由 0.0005 的噪声在 60 与 30 之间决定。

第四版的原则：**不许靠加宽取胜**。拟合结果 C1 30d/κ0.5、C2 30d/κ0.35、C3 30d/κ0.35；原始先验 21d/90d/120d 保留在 `commodities.yaml`，反标定基线取原始先验而不是上一轮拟合值（否则是自证）。

## 已知边界（写在 NUMBERS §6，不藏）

1. 每格仅 1 个发布方 → B1' 不宣称；
2. WFP 无 grade → 规格当载体，`confidence=low`；
3. 无成交量 → `qty_weight` 恒 1；
4. 无 incoterm 依据 → CIF 不折算，三段链降级为跨市场横向比较；
5. 六市场 SYR/MWI/LBY/ETH/IRQ/TJK 是**数据准入结果**，不是贸易链；
6. USD 由 WFP 发布，SYR/LBY 存在平行汇率风险；
7. MWI/SYR 近期行多为月聚合（`priceflag=aggregate`），按 0.9 权重准入并单独标 `month_aggregate`——不写成逐日实采。

## 复算一份回执

```powershell
python -m qd verify --receipt artifacts/receipts/rc_qd_xxxxxxxxxxxx.json
```

五项检查逐条打印：`signature`（用回执内嵌公钥验签）、`receipt_id_derived`（从 quote/snapshot/params 重算）、`params_match`、`snapshot_hash_match`、`band_recompute`（只用快照重跑价格带）、`inflation_recompute`（按回执自己的 κ/半衰期/年龄重算膨胀带）。30 份回执全部 `all_pass: true`。

回执含 `snapshot_hash`、`params_hash`、签名与 keyId；验签只需公钥，不信任本机任何状态。
