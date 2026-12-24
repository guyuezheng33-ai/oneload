# AI usage disclosure

The challenge asks entrants to say where AI was used. This page says it plainly. The Chinese
original follows the English text.

## No model decides anything in the running product

Pricing, band construction, widening, signing and receipts are arithmetic: weighted quantiles
(`weighted_quantile`), half-life decay, market-month folding, six-decimal rounding (`r6`) and
Ed25519 signatures. The settlement rule makes no LLM call and no inference request. The same
snapshot, the same parameters and the same quote always produce the same receipt (the same
`output_hash`, conformance case C10).

The optional in-page assistant is the one place a model runs. It uses the visitor's own provider
and key (BYOK), it calls the same deterministic page actions the buttons call, and it may explain a
verdict but never produce one.

## AI coding assistants were used to build it

| Decided by a person | Written with AI coding assistants |
| --- | --- |
| how price staleness is defined, the four judging criteria the work was held to, the data source and licence (WFP VAM / HDX, CC BY 4.0), the decision to say that the four origins share one implementation, the refusal of synthetic data, labelling 20 t as an assumption, and what the pages say | the implementation and tests under `qd/` (engine and HTTP surface), the `awp/` protocol and the four sites, `tests/`, `scripts/`, and the first drafts and layout of the documentation |

Every piece of AI-written code has to run in front of a person: `qd verify` (six checks),
`awp/conformance/run.py` (c1–c16), the test suites, and `node awp/tools/band_parity.mjs`
(19 cells). If it does not pass, it is changed; adjectives do not count as passing. This English
version was translated and updated on 2026-12-16 with an AI coding assistant.

## No data is generated

- The 15,941 observations come from WFP VAM via HDX. Every CSV has a passport file (nature,
  source, licence); four tables carry a per-file sha256 (`observations.csv`, `grid/js.csv`,
  `grid/py.csv`, `raw/vnm.csv`). The three 156 MB source CSVs are declared at the top level of
  `raw/index.json` and are not committed.
- `mys.csv` is recorded as a `gap` (rows=0) rather than filled in.
- No cell is filled by interpolation, smoothing or model extrapolation; a cell without enough
  samples answers `insufficient_data`.
- The five supplier quotes on the desk (Q-114 to Q-118) are illustrative and labelled as such on
  the page. The band they are judged against is built from real public prices.

## The demo video

The submitted video is narrated by the entrant. The working cut in `_video/` was assembled with a
synthesised guide track for timing only (`_video/oneload-60s-timing.mp4`, 57.6 s), and the uploaded
`_video/oneload-60s.mp4` is rebuilt from the entrant's own voice recordings in `_video/vo60/` by
`_video/film_assemble_60s.mjs`, which uses the guide track only when those files are absent. Every
picture in either cut is a screenshot of the public sites running.

## How a judge can check

```powershell
cd awp-workspace/quote_desk_v2
python -m qd verify --receipt artifacts/receipts/rc_qd_99d28d94c4cb62.json   # six checks + all_pass
python -m qd numbers                                                          # recomputes every number in NUMBERS.md
node ../awp/tools/band_parity.mjs                                             # 19/19 cells identical
node ../awp/tools/verdict_parity.mjs                                          # 494/494 cases identical
```

## What was not done, so it is not mistaken for done

- No AI-generated users, reviews or adoption records; the adopter table in `ADOPTION.md` is empty.
- No score was raised with AI help. There is only a rough local self-assessment, official results
  come after 2027-01-11, and neither the README nor the submission copy quotes a self-assessed
  score.
- No third-party trademarks or copyrighted music in the submission; every screenshot comes from
  running this repository's code.

---

## 中文原文（AI 使用披露）

比赛要求说明 AI 在哪里被用了。这一页写清楚，不模糊。

### 判价不调用任何模型

一车货的判价、算带、加宽、签名、出回执，全部是算术：`weighted_quantile` 加权分位、半衰期衰减、按市场-月折叠、`r6` 六位舍入、Ed25519 签名。没有 LLM、没有推理 API、没有网络请求。同一份快照 + 同一份参数 + 同一笔报价，永远是同一个回执（`output_hash` 相同，见 conformance C10）。页面里可选的助手是唯一会调用模型的地方：它用访客自己的提供方和密钥（BYOK），调用的是按钮背后同一套确定性页面动作，只能解释判价，不能产生判价。

### 建设期用了 AI 编码助手

这辆车是「人定方向 + AI 写码」造出来的，具体分工：

| 谁定 | 内容 |
| --- | --- |
| 人 | 价格时效口径、四维评分标准、数据源与授权（WFP VAM / HDX，CC BY 4.0）、要不要承认「四站共用判价代码」、拒绝合成数据、20 t 吨位标为假设、页面文案的取舍 |
| AI 编码助手 | 按这些决定写实现与测试：`qd/` 下的引擎与 HTTP 面、`awp/` 的协议实现与四站、`tests/`、`scripts/`、文档初稿与排版 |

每一处 AI 写的代码都要求能跑给人看：`qd verify` 六项、`awp/conformance/run.py` c1–c16、两套单测、`node awp/tools/band_parity.mjs` 十九格对拍。跑不过就改，不靠形容词过关。

### 数据没有一处是生成的

- 15,941 条观测来自 WFP VAM（HDX）；每个 CSV 同目录有护照（nature/source/license），4 个表有逐表 sha256（observations.csv、grid/js.csv、grid/py.csv、raw/vnm.csv），三个 156 MB 源 CSV 仅在 raw/index.json 顶层声明且不随仓库提交。
- `mys.csv` 明写 `gap`（rows=0），宁缺不补。
- 没有任何一格用插值、平滑或模型外推填数；样本不够的格直接回 `insufficient_data`。
- 报价台上的五笔供应商报价（Q-114 至 Q-118）是示例，页面上已标明；它们所对照的价格带来自真实公开数据。

### 评审者可以怎么核

```powershell
cd awp-workspace/quote_desk_v2
python -m qd verify --receipt artifacts/receipts/rc_qd_99d28d94c4cb62.json   # 六项 + all_pass
python -m qd numbers                                                          # 复算 NUMBERS.md 里的每个数
node ../awp/tools/band_parity.mjs                                          # 19/19 cells identical
node ../awp/tools/verdict_parity.mjs                                       # 494/494 cases identical
```

### 没有做的事（免得被当成做过）

- 没有用 AI 生成用户、评价、采用记录；`ADOPTION.md` 的采用者表是空的。
- 没有用 AI 提升过任何分数：本地只有粗略的自我评估，官方结果 2027-01-11 之后才出，README 与提交文案都不引用任何自评分数。
- 没有第三方商标、版权音乐进入提交材料；截图全部来自本仓库代码的运行结果。
