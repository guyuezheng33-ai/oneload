# 首位采用者：四步，十一分钟

这个文件只做一件事——把「有人真的用过」变成一条别人照着能走完的路径，不留空话。

## 第 1 步：打开页面（1 分钟）

公网报价台：https://guyue001aaa-oneload-desk.static.hf.space/

不用装东西、不用 key。页面中间点 `Settle Q-115`（最便宜的那笔）：它会立刻回 **INCOMPLETE** —— 缺冷库附加费和产地证，所以不进带比较。再点 `Settle Q-114`：回 **PASS**，`unit 1.45` 落在 1.15–1.89 的带内、距上沿 23.3%（`landed 1.95`），下面列出它用的每一条来源。同一张表里还能点开三个供应商自己的站（Q-114 的 GreenBank、Q-115 的 SouthBay、Q-116 的 EastPort），那是三个独立地址的独立站点，不是同一个页面的三个 tab。

这五个只是样例。再往下翻到 `Put your own number in`，把你的价填进去——那才是这台台子对你有用的地方。

十九格的全量表在 https://guyue001aaa-one-load.static.hf.space/ （Low / Median / High / Obs / Markets / Out-of-sample，以及「数据旧了会怎样」那张小表）。看完如果这格的数和你在市场里听到的对不上，第 2 步就是为此准备的。

## 第 2 步：用自己的一笔跑一次（5 分钟，或 30 秒）

**不用装任何东西**：就在同一条页面上，`Put your own number in` 那张表单填四个数——单位价、运费、冷链、产地证打勾——点 `Settle my quote`。得到的是同形状回执（`Y-001`，和五个样例共用一条回执序号）、同一 48 小时窗口、同一条账本。故意空着运费再点一次，你会拿到 `INCOMPLETE`：那是有洞的价格，不是便宜。

想批量跑、想拿回执文件，再用下面这条（需要 Python 3.11+，不需要 API key、不联网）：

```powershell
cd awp-workspace/quote_desk_v2
python -m qd serve --port 9300
```

浏览器打开 `http://127.0.0.1:9300/`，把你自己的一笔报价填进去（商品、市场、USD/kg、吨位、报价日期），得到一个回执 id、一个判定（`within` / `above` / `below` / `insufficient_data`）和一个陈旧档（`fresh` / `aging` / `stale`；陈旧档是数据年龄，不是判定结果）。

命令行同样一条（`quote.json` 里放商品、市场、USD/kg、吨位、报价日期，字段照 `awp-workspace/awp/conformance/b8_quote.json`）：

```powershell
python -m qd quote --file quote.json
# {"receipt_id": "rc_qd_99d28d94c4cb62", "verdict": "within", "band": {"lo": 0.207922, "hi": 0.647949}, "tier": "stale", ...}
```

## 第 3 步：把回执交给对方（2 分钟）

回执是给对方的，不是给自己的。一条命令把它变成一页可以直接转发的信（英文，一页，不装东西、不联网）：

```powershell
python scripts/supplier_letter.py receipt.json --quote quote.json --out letter.md
```

`receipt.json` 是第 2 步 `python -m qd quote` 写出的回执，`quote.json` 是你填的那笔报价。输出包含：你报的价与吨位、比的是哪一段带（含样本量、市场数、覆盖率的 held-out 比例）、带为什么被放宽（数据几天、×几倍、原始带是多少）、判定与它的理由行原文、以及对方怎么自己复核（合成参数 hash、报价 hash、签名 key_id、离线复算命令、公开数据源）。

样例（用仓库里 B8 那笔真实回执生成）：`awp-workspace/quote_desk_v2/examples/supplier_letter_sample.md`。

对方不认这个带，就让他给一份更新的报价单——**这一步就是全部的价值**：把「我觉得贵」换成「你的价在我这格 68 天的带外面」。信里也明说了这不是指责、不是价格意见；带错了，正确的答案是那格更新的观测。

## 第 4 步：留一份你自己也能复核的记录（1 分钟）

回执在你自己的浏览器里也是账本：每结一笔就按哈希接到上一条后面。页面上点 `Copy the message to send`，得到的就是本来要发给供应商的那段话（价格、区间、样本量、回执号、48 小时有效期、复核地址）——不用再手打。

再点 `Export JSON`，得到一个文件。打开 https://guyue001aaa-oneload-desk.static.hf.space/ledger.html ，把它拖进去：页面会用浏览器自带的加密函数把整条链重算一遍，不连后端、不要 key、不用信任这台台子。改掉里面一个价格再拖一次，它会直接说「第 1 条被改过」。

这一步是**你**的证据：签名只证明「这台台子写过什么」，链证明「事后没人悄悄改过」。六周后有人问「你当时为什么同意这个价」，你能拿出来的就是这个文件，不需要这台台子还活着。

## 采用者登记（现在是空的）

| 谁 | 什么时候 | 跑的是哪一格 | 回执 id | 结果 |
| --- | --- | --- | --- | --- |
| 待填 | — | — | — | — |

第一行填真人真事，包含你自己以外的一个人。填之前这一栏就是空的。

## 覆盖范围（先自己说清楚）

- 数据：15,941 条观测，WFP VAM / HDX，CC BY 4.0；8 个 CSV 各有同目录护照（nature/source/license），其中 4 个表有逐表 sha256（observations.csv、grid/js.csv、grid/py.csv、raw/vnm.csv），空文件 raw/mys.csv 记为 gap。
- 格：3 个商品（番茄 C1、米 C2、糖 C3）× 7 个市场（SYR / MWI / LBY / ETH / IRQ / TJK，加 C1/PHL），够样本的是 **19 格**；每格的样本量在公网页面上逐行列出（`Obs` / `Markets`），不藏。
- 不够样本的格会直接回 `insufficient_data`，不硬凑一个数出来。
- 20 t 是假设吨位；带宽度来自真实观测。两件事分开说。