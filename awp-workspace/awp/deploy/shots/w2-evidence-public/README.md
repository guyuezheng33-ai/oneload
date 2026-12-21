# 公网四站的真实跨站运行（2026-12-16 19:00 UTC）

这份目录是一次**在公网四站**上跑出来的证据，不是本地四站，也不是模拟。

- 入口：`https://guyue001aaa-oneload-desk.static.hf.space/`（公网 desk）
- 提问：`Ask SouthBay Fresh for quote Q-115 using its shared quote read. Report the unit price, freight and certificate status exactly as the read returns them.`
- 模型：`nvidia/nemotron-3.5-lightning:free`，用参赛者自己的 OpenRouter key，`keySource: "local BYOK (not shown)"`
- 结果：consent card 显示 `guyue001aaa-oneload-southbay.static.hf.space`，点 Allow 后供应商自己的 agent 在它自己的源上执行共享读，回答 Q-115 单价 1.38 USD/kg、运费 0.30 USD/kg、证书在办。

| 文件 | 内容 |
| --- | --- |
| `w2-real-run-southbay.png` | 页面截图：consent card 的 Allowed 与 SouthBay 的回答 |
| `w2-real-run-dom.txt` | 同一轮的聊天文本（`tour.html#recorded-run` 就是这段） |
| `w2-real-run-trace.json` | 运行时结构化 trace：模型调用、工具调用、`servingOrigin` 出现在供应商回答里 |
| `w2-real-run-summary.json` | 脚本自检：`consentAllowed: 1`、`sawSupplierQuoteTool: true` |
| `w2-real-run-console.log` | 浏览器 console |

## 诚实的边界

- 供应商的读取戳（`readStamp.servingOrigin` / `servingSince`）在**工具结果**里，公网那次 trace 记录到了（`https://guyue001aaa-oneload-southbay.static.hf.space`、`2026-12-16T18:51:50.912Z`）。但 desk 的**回答文字**是否转述这两行，取决于模型：同一问题的四次公网运行里，有一次供应商 agent 明确写了 "Read stamp"，desk 的最终答复没有带上。文案因此只说"读取带戳，trace 里可查"，不承诺回复正文一定印出来。
- 免费模型共享池会 429。两次失败运行（`oaw-w2-public2`、`oaw-w2-public3`）就是 429 与"模型直接用本页数据作答、没有发起跨站调用"，未入库。这也是为什么 `challenge_agent` 的指令现在要求"访客点名供应商时必须先问供应商，不得用本页副本作答"。
