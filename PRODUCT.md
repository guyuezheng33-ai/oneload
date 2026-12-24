# 一车货（One Load）

> **English summary.** One Load is a buyer's quote desk for fresh produce: five supplier quotes on
> one board, settled against a price band built from 15,941 public WFP observations, and a lock that
> buys 20,000 kg at one landed price — Q-114 asks 1.45, lands 1.95, and locks; Q-115 asks 1.38 and
> comes back INCOMPLETE for a missing cold-chain line, so there is nothing to lock. Refusing a quote
> that leaves out a cost line is the product. Each bought load keeps a receipt with a 48-hour window
> in a hash-chained ledger the buyer holds. Once a day the desk seals its 19 cells into a signed file,
> three supplier origins countersign what they saw, and DigiCert timestamps the file. The notes below
> are the owner's working notes in Chinese, kept as written on their dates; for the current, measured
> state read [README.md](README.md).

标语：食品价格会过期。过期的价格不该配同样的报价窗口。

一车货是一个给食品批发商老板用的作业台：把一批货进多少、几天内出手、机构客户那行签哪一行压在同一张单上；每行由 15,941 条实测观测的价格数据集算出，对外是 HTTP 接口与 CLI。测试与检查（2026-12-23 实跑）：根目录 28 个 pytest 通过、1 条按需跳过，awp-workspace/quote_desk_v2 引擎 42 个 pytest 全部通过，`npm test` 跑的浏览器侧 Node 用例 86/86 全过，repro_all 的 14 套件 100/100 全过，schema 30/30、回包 8/8、30 份回执 `qd verify` 六项全过，`verify_deploy.mjs` 全部通过。

## 主题卡（冻结 2026-12-05）

> 2026-12-16 更正（不改下方冻结原文）：下文「4 个独立站点、同一输入同一份回执、sha 相同」不准确。准确说法见 README「Scope and limits」：四站共用一套实现，同一输入返回同一份内核回执 `rc_qd_99d28d94c4cb62`，各站外层回执用各自密钥签名、不逐字节相同；独立复算在 Python 与 JavaScript 之间（19/19 带、494/494 判价）。

- 主题：这批货的单 —— 一间食品批发商的老板，同批货从订到交，手上永远是同一张单。
- 主角：一间食品批发 / 小进口商的老板，一个人，周四下午。
- 一句话价值：一车货从订到交，三次决定落在同一张单上，不用再拼三张表。
- 物件：一张单（进货行 / 出手窗口 / 客户行，三段同屏，只亮当前那一段）。
- 5 分钟动作：下单 —— 选时点、改三行量、点落单、拿到这张单。
- 依据位置：单头一行写 `quote.verdict@1.0`（4 个独立站点、同一输入同一份回执、sha 相同）；第 2 屏右下角 2 行约 40 字写回执号、价格带区间与时效档位乘数；时效→窗口的对照（7 天 ×1.117 / 38 天 ×1.633 / 68 天 ×2.133，番茄例 → 5 天 / 3 天 / 2 天）在第 1 屏下方，技术说明在附录 A。
- 算术示例（不是收益承诺，也不是已实现利润）：C1/SYR 的 stale 生效带上沿 0.647949 USD/kg 与原始中位 0.340000 USD/kg 之差为 0.307949 USD/kg，约 307.95 USD/t；按 20 t 示例车机械相乘为 6,158.98 USD。这是两个价格带统计量的量级示意，不是成交差价、更不是收益；车吨位由调用方 `qty` 决定。

## 这个产品是什么

把「这周进什么、几天内必须卖掉哪几托、机构客户那行签还是砍」压到同一张单上：三段格子同屏，按这批货走到哪一段只亮一段。价格带来自 15,941 条真实观测（WFP VAM / HDX，CC BY 4.0，隔离 0 条），每格独立拟合，数据过旧就在单行上标出来。

## 其它

仓库结构、已验证数字、边界与未兑现项见 `README.md`：19 个价格格、30 份回执通过 `qd verify` 六项离线复算（all_pass）并通过 `check_schema.py` 的 30/30 JSON Schema 校验、8 份回包 8/8、四站 B8 同回执、19 格带对拍 + 494 例判价对拍；未兑现的是「三段尚未压成三列并排」、常驻动态公网实例、每格多发布方。
## 为什么换不掉——以及为什么现在还不能叫护城河

WFP 的原始价格谁都能下，价格带谁都能算，判价规则写在一页纸上就能照抄。能留下来的不是那条带，是**买家手上那份带不走、改不了、对手也不用信你的记录**。所以产品把三件事做进回执里：

1. **会过期**：每张回执带 48 小时窗口（`expiry.js`），窗口写的是「本台的约定」这句话本身。过期后回执照样验签、照样证明当时判过什么，但不能再锁价（`checkOrder` 直接拒）。这样「食品价格会过期」不只是一句标语，它约束的是这台台子自己的输出。
2. **能串链**：每次结算按哈希挂到上一条后面（`ledger.js`），存在买家浏览器里，导出就是一个 JSON。`/ledger.html` 用浏览器自带的 Web Crypto 重算整条链，不连后端、不要密钥；改一个数字，页面直接说「第几条被改过」。签名只能证明「谁写的」，链证明的是「没人悄悄改过」——六周后要拿出去对峙时，需要的是后者。
3. **能发出去**：一键生成本来就要发给供应商的那段话（价格、区间、样本量、回执号、有效期、复核地址）。判价结果必须落到买家已经在用的那个对话里，否则它只是一个标签页。

换掉这套台子的代价因此不是「换一个更便宜的价格 API」，而是「放弃自己那份别人也能独立复核的决定史」。

**这句话要说准，否则就是吹**：哈希链本身只有两百行，任何人一天能写出来；价格带是公开数据加标准分位数，一个下午能复现。所以现在能成立的只有**差异化**，不是**护城河**：差异化在于，别人做的是「agent 去调用站点」，我们做的是「产出物本身收不回去」，而且评委能在干净克隆里把每个数字重跑一遍。护城河要等两个条件同时成立——(a) 一个买家真的开始往里存记录，(b) 这些记录能汇成单买家自己造不出来的东西（例如同一格上其他买家的真实成交 landed 价，opt-in、供应商匿名、私有上限永不出页）。在那之前，这份记录的护城河值是 0，它的价值是「换掉就要重新开始攒」，不是「换不掉」。

4. **自己也能进一笔**：五个报价是样例。页面上那张表单收任意一笔货（单位价、运费、冷链、产地证），走同一个 `record()` 出口，出同形状回执、同一 48 小时窗口、进同一个账本；空着的那一行不会被补全，只会让结论变成 `INCOMPLETE`。换掉这套台子的门槛因此不是「换一个价格 API」，而是「放弃自己那份还能继续往里加记录的东西」。

### 唯一会自己变强的东西：日期

上面三条都能被抄，所以它们不构成护城河。能随时间自己变强的是第四件：**这台台子每天说过什么，被按天封起来，接到前一天、签名、公开挂出去**（`tools/almanac.mjs`，每天一个文件，`/almanac.html` 任何人可重算）。

- 封的是当天全部 19 格、当班看板实际显示的那条带（月 11 视图，120 个样本，和 19 格不是同一条，页面明写为什么两者数值不同）、引擎 `params_hash`、以及买家提交的账本指纹。
- 数字可复现，**日期不可复现**：一个已经挂了 40 天的链条，新入场者买不回来。这也解释了为什么它现在仍不是护城河——第一天只有一天。
- 买家侧同构：账本 head 一行（`ANCHOR head=… entries=…`）提交后进次日封印，私人记录就得到一个双方都改不动的公开时间戳。只锚 head 的 64 hex，条目内容永不出页。
- 限责写进被签的字节里：链长为一不证明过去；签名只证明谁写的不证明数字对；删掉尾部在剩余文件里看不出来——所以补了下一节的见证层。

### 删尾这条缺口，用外部见证补上（2026-12-12）

一条自己签自己的链有一个天生的洞：**停下来不写、再把末尾几个文件删掉，剩下的部分照样验得过**。这不是实现缺陷，是「自证」这种结构的极限。补法只有一个方向：让台子管不到的人先替你记一笔。

- 三个供应商站（GreenBank / SouthBay / EastPort）每天各自取一次本台的 head，用**各自那把给 AWP 外层回执签名的私钥**，在自己的域名下签发一句话：`kind: oneload.almanac.witness`，里面写清 desk origin、`desk_head`、`desk_days`、以及它看见的那一天（`date / seq / hash / count`）。文件 `witness/<date>.json` + `witness/index.json`，各约 700 B 与 510 B，静态发布，本台改不了。
- `/almanac.html` 跨 origin 把这 3 份取回来，在浏览器里重算哈希、验 Ed25519，再与本链条逐日比对：一致 = `same head, same entries`；本链没有它看见的那一天 = **`this chain no longer has that day`**；同一天但 head 不同 = 两个哈希并排打印。判不出来时显示 `not checked (…)`，绝不当成通过。
- 实测（2026-12-12）：公网 desk 站 3/3 `valid`、`same head, same entries`、控制台 0 报错；把 desk 副本里那一天的封印文件删掉后，页面变成 `Chain broken — 2026-12-12: file missing`，三行见证同时报 `this chain no longer has that day`，并给出 **3 witness problem(s)**。截图：`awp-workspace/awp/deploy/shots/almanac-witness.png`、`almanac-witness-tail-deleted.png`。
- 它证不到的地方也写着：不证明数字对；不保证每家每天都看了；没被任何人看的那天就是没有外部检查的那天，表格如实标出。
- 为什么这一层比「再写一个签名」难抄：签名是代码，见证是**三家同时在线、各有私钥、各有域名**的部署事实。复制仓库的人拿到的是三把 demo 私钥；要让第四方独立见证，得先有第四方愿意用自己那把钥匙。

### 这个痛点有多大（可复算，`awp-workspace/tools/impact_30d.py`）

同一套公开数据，把 19 个格各自的月度中位价连成序列，取每两个相邻自然月的变动，再与这一格对外公布的带宽比：

- 385 个相邻 30 天窗口；**中位 |变动| 5.4%**，p75 14.1%，**p90 29.1%**。
- **13.2% 的窗口里，一个月的变动就超过半个带宽**——也就是说，「只报一个数」在约七分之一的月份里已经落在带外。
- 按 20 吨、中位 1.55 USD/kg 算，一车约 31,000 USD；中位一次月度变动约 1,674 USD，p90 约 9,021 USD。番茄三格更陡：C1/ETH、C1/IRQ、C1/SYR 的 30 天中位变动分别是 19.5%、15.4%、26.2%。
- 复算：`cd awp-workspace/quote_desk_v2 && python ../tools/impact_30d.py`（只统计引擎真的发布的 19 格，所以分母是产品本身，不是整份调查）。
- 这不是「市场规模」，是「一句话有效多久」的量化：**报价窗口 48 小时，而价格一个月就动掉半个带**，两者必须同时写在回执上，否则那张回执在第二周已经是历史文件。
- 买方一侧的规则早就在要求同一个窗口：菲律宾 PhilGEPS 的食品/餐饮询价把价格有效期写死为 30 个日历天（[RFQ 981](https://philgeps.gov.ph/Indexes/viewLiveTenderDetails/59056)）或 90 天（[RFQ 109566](https://philgeps.gov.ph/Indexes/viewLiveTenderDetails/109566)）。90 天固定价 × 每月 5.4% 的中位变动 ≈ **16% 的敞口**，还没算尾部——这正是这张回执要连同窗口、数据年龄、样本一起给出的原因。

### 评委 60 秒路径（`/tour.html`）

`deploy/public/quote-desk/tour.html` 是六步一页：① settle `Q-114` / `Q-116` / `Q-115`（PASS、FAIL 与 INCOMPLETE）→ ② 回执的 48 小时窗口与 `LAPSED` → ③ 改一个价格让账本页报 `Chain broken at entry 1` → ④ 年鉴页在浏览器里重算整条链 → ⑤ 三行供应商见证 `same head, same entries`，以及删掉一天后三行同时 `this chain no longer has that day` → ⑥ 外部时间戳页（`anchor.html`）。每步写清「点哪里 / 看到哪句原文 / 证明了什么 / 不证明什么」，并在页首给出痛点数字与 RFQ 出处。页面顶部导航第 0 项与首页都指向它。

## 功能清单

- 价格带：给定品类与国家，用 `weighted_quantile` 出 lo / median / hi，BCa 区间只作 `ci95` 参考，实现在 `qd/band.py`。
- 时效分档：`classify` 把数据年龄分成 fresh / aging / stale / expired，`width_inflation` 给出加宽倍数，实现在 `qd/staleness.py`。
- 报价判定：`judge` 输出 within / above / below / insufficient_data 四态，附 reason 与可比性说明，实现在 `qd/verdict.py`。
- 回执与验签：`canonicalize` 做 JCS 规范化、`sign` 出 Ed25519 签名、`verify` 六项离线复算，实现在 `qd/receipt.py` 与 `qd/canon.py`。
- HTTP 面：`make_handler` 提供 `/v1/quote`、`/v1/band`、`/v1/receipt/<id>` 与落单端点，实现在 `qd/serve.py`。
- 协议契约：`check_schema` 用真实产物校验 `quote.verdict.schema.json`（30 份回执 + 8 份回包），实现在 `awp/spec/check_schema.py`。
- 网格画像：`profile` 汇总每格行数 / 月数 / 点位数，`admit` 复现「10 国 6 过 4 挡」的准入漏斗，实现在 `tools/profile_grid.py`。
- 闸门自检：`gates` 逐条跑 B1–B8 并落 `gates.json`，实现在 `qd/gates.py`。
- 回执有效期：`validUntil` / `isLapsed` / `receiptState` 给出 48 小时窗口与三态（current / lapsed / no-window），实现在 `awp/deploy/public/quote-desk/expiry.js`；过期回执由 `script.js` 的 `checkOrder` 拒绝落单。
- 决定账本：`appendEntry` / `verifyChain` / `DeskLedger` 在浏览器里维护哈希链并导出，实现在 `ledger.js`；校验页 `ledger.html` + `ledger-page.js` 只用 Web Crypto。
- 发给对方的那段话：`supplierMessage` 按回执字段生成纯文本（价格、区间、样本、回执号、有效期、复核地址），实现在 `ledger.js`。
- 自填报价：`settleCustom` 把访客输入的一笔货交给与五个样例同一个 `record()`，得到同形状回执、同一窗口、同一条账本；空行不进带比较，直接 `INCOMPLETE`。实现在 `deploy/public/quote-desk/script.js`，测试在 `awp/tests/own_quote.test.mjs`。
- 每日年鉴：`almanac.mjs` 的 `--emit` 按 UTC 日封印（同日二次 `--emit` 退出码 2，append-only）、`--anchor` 把买家 head 写进被签内容、`--verify` 离线重算哈希与 Ed25519；`prepare_deploy.mjs` 逐字节复制已封印文件并在打包后重验整条链。页面 `almanac.html` + `almanac-page.js` 在浏览器里重算。测试在 `awp/tests/almanac.test.mjs`（13 例，含编辑一格、改写 hash、丢弃 anchor、同日重封）。
- 外部见证：`witness.mjs --all` 让三个供应商站用各自私钥对当日 head 签 `witness/<date>.json`，`--verify` 离线逐日比对（命名了本链没有的一天 → exit 1）。页面跨 origin 取回并在浏览器里验签比对。测试在 `awp/tests/witness.test.mjs`（9 例）；每天由 `seal_daily.mjs` 与封印同批执行。
- 痛点量化：`tools/impact_30d.py` 用同一份 `normalized.jsonl` 算 30 天变动与带宽的关系（385 个窗口，中位 5.4%、p90 29.1%、13.2% 超半个带宽），有 `--json` / `--out`。

