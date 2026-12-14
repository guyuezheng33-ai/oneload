# SPEC · 怎么让一个站点被别的 agent 调用（quote.verdict@1.0）

协议正文在 [`spec/AWP-0.1.md`](spec/AWP-0.1.md)（发现 → manifest → 信任档 → 调用 → 回执 → 组合 → 一致性）。
这一页只写「照这份 spec 落地」的最小路径，让人能拿着它把自己那台站接进同一张单。

## 一个可被调用的站点必须有的四样

1. `GET /.well-known/agent.json` — 签名过的 manifest：`agent_id`、`origin`、`capabilities`、`active_key_id`、`public_key`。
2. `GET /caps/quote-verdict.method.json` 与 `/.schema.json` — 能力说明：确定性、裁决四态、拒发规则、参数 hash。
3. `POST /v1/invoke` — 带 `awp-version` 头的调用入口，返回 `{output, receipt}`。
4. `GET /v1/receipt/{id}` — 回执按 id 取回，同一个 id 永远同一份字节。

外加一份 `/.well-known/peers.json`：告诉别人这台站信任哪些 peer、各自属于哪个信任档。

## 最小示例（可以直接跑的那一份）

| 你要看什么 | 路径 |
|---|---|
| 一台站的完整身份与静态面 | `awp-workspace/awp/sites/b/`（`config.json` + `keys/` + `public/.well-known/agent.json` + `public/caps/*.json`） |
| 服务端实现（一个文件跑四台站） | `awp-workspace/awp/server.mjs`，`node server.mjs --site b --port 9202` |
| 调用方怎么写 | `awp-workspace/awp/tools/call.mjs` |
| 一次真实跨站调用留下的证据 | `awp-workspace/quote_desk_v2/artifacts/gates_b8_live.json` |

照着 `sites/b` 复制一份、改 `config.json` 里的 `slug` / `agent_id` / `origin` / `port`，重签 manifest，就能用同一套 `server.mjs` 起自己的站；它立刻可被别的 agent 发现并调用。

## 一致性：c1–c16

```
python awp-workspace/awp/conformance/run.py --base "a=http://127.0.0.1:9201,b=http://127.0.0.1:9202,c=http://127.0.0.1:9203,d=http://127.0.0.1:9204"
```

覆盖：manifest 验签、能力文档可达、幂等重放、限额与退避、跨站回调、回执确定性、离线验签、过期与轮换。

## 校验回执不需要本产品

```
python -m qd verify --receipt artifacts/receipts/rc_qd_99d28d94c4cb62.json
```

不读数据库、不联网，只用标准库 + `cryptography`：JCS 重算 → Ed25519 验签 → id 重算 → 快照重跑带 → 膨胀重算，任一步失败即 `all_pass: false`。第二份独立实现在 `awp-workspace/awp/verify/awp_verify.py`（Python 重写 JCS，与 JS 侧互为对照）。

## 边界（写在这里，免得别人误读）

四站对同一笔报价回同一份回执，证明的是**传输与签名确定性**，不证明四次独立估计——`quote_verdict.method.json` 里那句 disclosure 是原文，照抄即可。价格带由引用方（`did:awp:quote-desk-sg`）算，其余站点转发并原样返回它的签名。

**独立估计这件事单独成立，靠两条证据，不靠改上面那句话。**

第一条是第二份估计实现：`awp/tools/band_parity.mjs` 用纯 JS、零共享代码重算十九个格，与 `qd/band.py` 的 numpy 实现逐格比对，`artifacts/band_parity_js.json` 记 **19/19 格 lo/median/hi 六位小数相同**（命令 `node awp/tools/band_parity.mjs`，exit 0）。

第二条是站点侧真的算一次：B 站（GreenBank）配置里开了 `local_estimate: true`，它不走「转发就完事」，回包额外带自己的 `local_estimate`，含自己的 lo/median/hi、n_obs、以及 `matches_desk`。实测 `node awp/tools/b8_origins.mjs` 的 `gates_b8_live.json` 里 `independent_estimate: {origins:["b"], matches_desk:true, band:{lo:0.27,hi:0.46}, median:0.34}`——B 站用 JS 算出的带，与回执里的 `staleness.band_raw` 一模一样。

第三条是判价那一层也有两份实现：`awp/tools/verdict_js.mjs` 用纯 JS 重写时效分档、对数空间加宽、四态分支与 `reason_code`，`awp/tools/verdict_parity.mjs` 拿它与 `python -m qd quote` 对拍十九格 × 五档报价日 × 五个价位 + 每格一例 CIF 口径，**494/494 全部一致**（`within 264 / above 70 / below 65 / insufficient_data 95`），逐例比 verdict、reason code、生效带、tier、加宽倍数、`contractual_use` / `exploratory`。C 站（SouthBay）开着 `local_verdict: true`，回包带自己判的结果，`independent_verdict: {origins:["c"], matches_desk:true, verdict:"within", tier:"stale"}`。

三条合起来读：四个站点仍共用一份转发代码（这句照旧坦白），但**带与判价都有第二份实现**，Python 与 JS 同值，且 B 站算带、C 站判价，各自把结果写进自己的回包。
## 机器可读契约

`awp/spec/quote.verdict.schema.json` 是 JSON Schema 2020-12，把 §5 的调用信封与 §6 的回答写成结构约束，`$defs` 里分开 `invocation` / `response` / `quoteReceipt` / `invocationReceipt` / `staleness` / `stalenessSummary` / `band` / `decision` / `detachedSig`。

它不是照本文手写的。写法是：先拿真实产物去撞，撞不动为止——

```
python awp/spec/check_schema.py               # 30/30 份报价回执
python awp/spec/check_schema.py --responses   # 8/8 份：4 份抓包 + 4 份 B8 归档
python awp/spec/check_schema.py path/to/x.json   # 单份
```

三道被撞出来的口径修正，说明「文档以为的」和「它实际做的」差在哪：

1. `aging` 档的 `contractual_use` 是 `true`，只有 `stale` 才 `false` + `exploratory: true`。原先按「两个非 fresh 都不能当合同依据」写，错了。
2. 拒发的那一档不是 `stale` 而是 `expired`：`band: null`、`verdict: insufficient_data`，`staleness.tier` 的枚举必须包含 `expired`。
3. 信封顶层的 `receipt` 是**发起站自己的调用回执**（`rc_<issuer 短哈希><毫秒 base36><序号>`，字段含 `request` / `output_hash` / `recompute`），报价回执在 `output.receipt` 里（`rc_qd_<14 hex>`）。两者结构不同，必须拆成两个定义，否则 4/4 永远是 0/4。

关于回执 id：它是 `(issuer, receipt_id)` 联合唯一，不是全局唯一。为了让四家站同毫秒开具时也能分出归属，id 里带三个字符的 issuer 短哈希——这是上一版的实际缺陷（b、c、d 曾共用 `rc_mx9z9an8006`），不是设计选择。

实现 `quote.verdict@1.0` 的站点可以只依赖这份文件 + 两个公开校验器（`qd verify`、`awp/verify/awp_verify.py`）自证，不需要本仓库的引擎。
