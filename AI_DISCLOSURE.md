# AI 使用披露（AI usage disclosure）

比赛要求说明 AI 在哪里被用了。这一页写清楚，不模糊。

## 运行时不调用任何模型

一车货的判价、算带、加宽、签名、出回执，全部是算术：`weighted_quantile` 加权分位、半衰期衰减、按市场-月折叠、`r6` 六位舍入、Ed25519 签名。没有 LLM、没有推理 API、没有网络请求。同一份快照 + 同一份参数 + 同一笔报价，永远是同一个回执（`output_hash` 相同，见 conformance C10）。

## 建设期用了 AI 编码助手

这辆车是「人定方向 + AI 写码」造出来的，具体分工：

| 谁定 | 内容 |
| --- | --- |
| 人 | 价格时效口径、四维评分标准、数据源与授权（WFP VAM / HDX，CC BY 4.0）、要不要承认「四站共用判价代码」、拒绝合成数据、20 t 吨位标为假设、页面文案的取舍 |
| AI 编码助手 | 按这些决定写实现与测试：`qd/` 下的引擎与 HTTP 面、`awp/` 的协议实现与四站、`tests/`、`scripts/`、文档初稿与排版 |

每一处 AI 写的代码都要求能跑给人看：`qd verify` 六项、`awp/conformance/run.py` c1–c16、两套单测、`node awp/tools/band_parity.mjs` 十九格对拍。跑不过就改，不靠形容词过关。

## 数据没有一处是生成的

- 15,941 条观测来自 WFP VAM（HDX）；每个 CSV 同目录有护照（nature/source/license），4 个表有逐表 sha256（observations.csv、grid/js.csv、grid/py.csv、raw/vnm.csv），三个 156 MB 源 CSV 仅在 raw/index.json 顶层声明且不随仓库提交，`mys.csv` 明写 `gap`（rows=0）。
- `mys.csv` 明写 `gap`（rows=0），宁缺不补。
- 没有任何一格用插值、平滑或模型外推填数；样本不够的格直接回 `insufficient_data`。

## 评审者可以怎么核

```powershell
cd awp-workspace/quote_desk_v2
python -m qd verify --receipt artifacts/receipts/rc_qd_99d28d94c4cb62.json   # 六项 + all_pass
python -m qd numbers                                                          # 复算 NUMBERS.md 里的每个数
node ../awp/tools/band_parity.mjs                                          # 19/19 cells identical
node ../awp/tools/verdict_parity.mjs                                       # 494/494 cases identical
```

## 没有做的事（免得被当成做过）

- 没有用 AI 生成用户、评价、采用记录；`ADOPTION.md` 的采用者表是空的。
- 没有用 AI 提升过任何分数：本地只有粗略的自我评估，官方结果 2027-01-11 之后才出，README 与提交文案都不引用任何自评分数。
- 没有第三方商标、版权音乐进入提交材料；截图全部来自本仓库代码的运行结果。