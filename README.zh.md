# 一车货（One Load）· 中文说明

> English (full): [README.md](README.md)

食品价格会过期。One Load 是一台买家报价台加三个供应商站：报价板上摆着五份报价，价格带是公开的 WFP 零售价（1.15–1.89 美元/公斤，836 条观测）。**Q-114** 报 1.45、落地 1.95，落在带内，两下点击就锁下 20,000 公斤；**Q-115** 报 1.38——全场最便宜——回来是 **INCOMPLETE**：没有冷链那一行、没有产地证，于是没有可锁的东西，它省下的 0.07 在整车上是 1,400 美元，但那是记在没人写下的那一行上的省钱。买家台的 agent 隔着域名去问供应商的 agent（先弹 consent 卡征得同意），供应商的 agent 在自己的 origin 上执行本站共享的报价 read、按返回的行回答。价格年龄正是台子会拒答的原因：缺一行成本的报价不参与比较，太旧的带子宁可不报也不猜。

公开的台子对自己的价格带也用同一条规则：每张回执都写明，在报价日期那天，这条带最新的价格已经有多旧。最新观测是 2026-10-15，五个示例报价的日期是 2026-11-22（38 天，`aging`，PASS 可以锁价）。在台子上手填的报价按填写当天计日期：用今天的日期只会得到 exploratory 答案、不能锁价；要看完整锁价流程，请把日期设为 2026-11-22（手填面板上有一键按钮 “Use 22 Nov 2026 — the band's own date”）。证据进入 stale 后照常结算、照常显示，但不能锁价；2027-01-13（90 天）之后，台子对这条带直接不再报价。页面上的 *How old is this band?* 面板把同一条带回放到 7、38、68 天。页面从生成文件读取引擎的分档与衰减参数，`tests/test_evidence_age_parity.py` 把浏览器算出的数字与 `qd.staleness.model` 对拍。

无 key 评委路径：首屏按 **Settle Q-114** 再按 **Lock the price**，两下就把这车货买下来，订单框印出 `O-001 · locked purchase intent`（Q-114 · GreenBank Supply · landed 1.95 USD/kg）；再按 **Settle Q-115**，看台子怎么拒掉更便宜的那一行。想直接进导览：<https://guyue001aaa-oneload-desk.static.hf.space/tour.html#step-buy>（第 1 步是锁单）。第三颗按钮「看两个 agent 做一笔交易（3 分钟，不用 key）」进的是导览第 2 步 `tour.html#step-agent`，贴有 2026-12-16 一次真实运行的截图——由参赛者用自己的 key 跑，供应商在它自己的地址 127.0.0.1:9203 执行共享 read，返回 Q-115 的 1.38 / 0.30。不想开浏览器也可以在仓库根运行 `node awp-workspace/awp/tools/judge_path.mjs`，七条检查后以 READY 结束。

## 现在是什么

- **19 个价格带**：3 个品类（番茄 C1、米 C2、糖 C3）× 7 个市场（SYR / MWI / LBY / ETH / IRQ / TJK，加 C1/PHL），15,941 行入带，隔离 0
- **四台 origin、同一份内核回执**：`quote.verdict@1.0` 由同一套服务端实现跑在四个 origin（9201–9204），同一输入四站返回同一份 desk 回执 `rc_qd_99d28d94c4cb62`，各站再用自己的密钥独立签发外层回执（外层 id/哈希不同）。其中 b 站实时跑独立 JS 估计器 `band_parity.mjs`、c 站实时跑独立 JS 判价器 `verdict_js.mjs`，均报 `matches_desk: true`；跨语言对拍 19/19 带、494/494 判价一致。这是「传输确定性 + 跨语言复算」，不是四套独立代码库
- **1,000 笔 2.70 s**：16 并发 371 笔/秒，p50 22.0 ms / p95 41.8 ms / p99 541.6 ms
- **自己填一笔也能判**：五个报价只是样例（示例报价，页面上已标明），不是产品本体。页面上的表单收任意一笔番茄货（单位价、运费、冷链、产地证），用按钮同一套规则判，出一张同为 48 小时窗口的回执，并进同一个账本。表单默认按今天计报价日期，所以回执还会写明这条带最新的价格在那天有多旧。留空一行成本，结果就是 `INCOMPLETE` 而不是替你补数。规则在标签页里跑，什么都不上传。
- **三家供应商站报的就是台子上的那几笔**：GreenBank 报 Q-114，SouthBay 报 Q-115 与 Q-117，EastPort 报 Q-116 与 Q-118，数字与台子完全一致；`tools/supplier_consistency.mjs` 逐项比对数据、页面与助手指令，不一致就让 `npm test` 和 `verify_deploy.mjs` 失败。
- **会过期的回执 + 你自己的决定账本**：每张回执带 `valid_until`（48 小时窗口，回执上写明这是「本台的约定」，不是测出来的结论）。过期的回执照样能验、照样证明当时判过什么，但不能再锁价。每次结算按哈希串进浏览器里的账本（`ledger.js`），导出一个 JSON，用 `/ledger.html` 在任何没有服务器的环境里重算整条链——改一行，页面就指出是第几条；一键还能生成真正要发给供应商的那段话。静态站上的这张回执本身不签名，签名的是下面的每日封印、供应商见证与 Python 引擎的回执。
- **一份带日期的记录，并由另外三个 origin 作证**：所有数字都能从公开数据重算，所以数字不能当承诺，日期能。每天收盘时，台子把当天的 19 格、当天实际显示的那条看板带、以及买家提交的账本指纹封成一个文件，接到前一天、用台子自己的钥签名（`tools/almanac.mjs`，离线 `node tools/almanac.mjs --verify`）。`/almanac.html` 在浏览器里重新取回并重算每一个哈希。自己签自己有一个补不上的洞——停更、再把末尾文件删掉，剩下的照样验得过——所以三个供应商站每天各自签名记下「自己看见的 head」（`tools/witness.mjs`，每天 3 份、每份约 700 B，各自域名、各自私钥）；页面跨 origin 取回并在标签页里验签比对，本链没有的那一天会被点名。买家侧的同一件事：账本面板给出一行 head，这行一旦出现在某天的封印里，买家手里那份文件就有了一个双方都改不动的公开日期。第一天就是第一天，页面如实这么写，不假装有历史，也不假装没被见证的那天有人看过。连续性也用同一套说法：页面直接印出「已封 N / 日历 M 天」并点名缺哪几天，封印本身按计划在跑（deploy/OneLoad-Almanac.task.xml：本地 22:00 每日触发、23:30 补跑一次，外加开机补跑与登录补跑；scripts/seal_watch.ps1：不需要管理员权限的看护进程，登录即起、只在当天还没封时才跑），看护是保底：你任何一次开机登录它就检查，当天没封就直接封掉——只会更早，不会更晚；机器关着而漏掉的那天会显示为缺口，而不是悄无声息。
- **一份台子自己签不了的文件**：上面所有签名用的都是台子自己的钥，怀疑的人最终还是要不要信这台子。所以每天那份封印另外交给公共的 RFC 3161 时间戳机构（DigiCert）：回来的令牌覆盖当天文件的确切 sha256，带自己的签发时间、序列号与策略 OID，和 DigiCert 的根证书一起放在同一个目录（`almanac/2026-12-12.json.tsr` 6,008 B，`node tools/verify_anchors.mjs` 出 `Verification: OK`）。它不证明数字对——没有东西能证明——但它让每天有一份文件由「不做番茄生意的人」作证。`/anchor.html` 逐字段列出令牌，并给出离线自查的两条命令；每日循环（`tools/seal_daily.mjs`）会自动盖章，机构不可达时写进日志、当天照常出链。

### 痛点有多大（可复算，`awp-workspace/tools/impact_30d.py`）

用拟合带子的同一份 15,941 条观测：19 个格各自的月度中位价，取相邻自然月的变动，和这一格公布的半个带宽比——385 个 30 天窗口，**中位 |变动| 5.4%**，p75 14.1%，**p90 29.1%**，**13.2% 的窗口里一个月就动掉半个带宽**。按 20 吨、1.55 美元/公斤算，一车约 31,000 美元，中位一次月度变动约 1,674 美元，p90 约 9,021 美元；番茄三格更陡（C1/ETH 19.5%、C1/IRQ 15.4%、C1/SYR 26.2%）。所以 48 小时窗口与数据年龄不是界面细节：**只报一个数，约七分之一的月份里已经落在带外。**

### 约一分钟自检（无需安装、不启动服务）

```bash
node awp-workspace/awp/tools/judge_path.mjs
```

七项：离线验一份回执 → 30 份回执 + 8 份回包对 schema → 浏览器侧 Node 用例（含三家供应商与台子的逐项比对）→ 四站静态包自检（工具会自己打印项数）→ 重验每日链条与三家供应商的见证声明 → 核对第三方时间戳 → MCP 服务器从公网 desk 发布的 judge.js、报价带与报价重算同三笔判价。全过才打印 `READY`（本机约 75 秒）：六项离线，MCP 一项读取公网 desk 发布的字节。

Windows / macOS / Linux 各一行：`pwsh scripts/repro.ps1` 或 `bash scripts/repro.sh`，跑同一组七项再加 schema、对拍与打包检查，最后打印 `repro: all green`。两者都是 `judge_path.mjs` 的薄封装，三个入口不会各说一套。`bash scripts/repro.sh` 已在 Windows 的 Git Bash 里实跑通过（19/19 带、494/494 判价），不是只写没跑。

## 跑起来

```bash
node scripts/demo.mjs          # 起 desk(9300)+四 origin(9201-9204)
node scripts/demo.mjs --deep   # 签名四 origin 往返，期望 B8 PASS
node scripts/demo.mjs --stop
```

起 9300 与 9201–9204，等每个端口应答，打印地址，最后报 `4/4 origins up - each one implements quote.verdict`。`--stop` 关掉，`--deep` 才跑会写产物的签名往返。

**公网四站（HTTPS，四个独立 origin，无需安装）**：

- 先看导览：<https://guyue001aaa-oneload-desk.static.hf.space/tour.html>（六步，第一步就是锁下这车货；第 2 步是台子的 agent，用 Connect with OpenRouter 免粘贴拿 key；每步写清「点哪里 / 看到哪句原文 / 说明了什么」）
- 第三方时间戳：<https://guyue001aaa-oneload-desk.static.hf.space/anchor.html>（DigiCert 的 RFC 3161 令牌，覆盖当天文件的确切字节，页面给出离线校验命令）
- 一屏架构图：<https://guyue001aaa-oneload-desk.static.hf.space/architecture.html>（谁签什么，30 秒读完；并说明哪些没被证明）
- 可复用组件：`component/`（回执格式 + witness 格式 + 48 行零依赖验签器，附两份真样例；`node component/verify_receipt.mjs component/samples/receipt.json` 打印 `"signature": true, "hash": true`，不依赖本仓、本域名或我们的私钥）
- 报价台：<https://guyue001aaa-oneload-desk.static.hf.space/>
- GreenBank Supply（Q-114）：<https://guyue001aaa-oneload-greenbank.static.hf.space/>
- SouthBay Fresh（Q-115 / Q-117）：<https://guyue001aaa-oneload-southbay.static.hf.space/>
- EastPort Produce（Q-116 / Q-118）：<https://guyue001aaa-oneload-eastport.static.hf.space/>

四站各自是独立静态 Space（独立 origin），desk 的 `allowed_peers` 恰为三个供应商 origin；官方 `check_partner.mjs` 四站全 `OK`（转录见 `PUBLIC_DEPLOY.md`）。判价按钮与回执不需要 key，agent 对话是 BYOK。报价台的 `/ledger.html` 是决定账本的校验页：拖进导出的 JSON，浏览器里重算哈希链，不连任何后端。

静态数据镜像（仅数据，不是主入口）：<https://guyue001aaa-one-load.static.hf.space/>（Python desk 的 19 格可视化单页）。

## 四个静态站：本地运行与公网部署

agentic-web 演示是 `awp-workspace/awp/deploy/public/` 下四个独立 origin（一个报价台 + 三个供应商站）的纯静态包；浏览器内用 JS 跑确定性判价（`judge.js`，与 AWP cap 源逐字节一致），自然语言对话用浏览器 BYOK key。

本地（推荐，AWP 节点同时托管静态页）：

```bash
cd awp-workspace/awp
npm run site:a   # http://127.0.0.1:9201 报价台 quote-desk
npm run site:b   # http://127.0.0.1:9202 greenbank
npm run site:c   # http://127.0.0.1:9203 southbay
npm run site:d   # http://127.0.0.1:9204 eastport
```

开 http://127.0.0.1:9201，报价台的 `/proof.html` 是已捕获的 B8 四站证据页（含 b/c 独立复算与离线验签命令）。`npm run site:*` 与 `node scripts/demo.mjs` 都占 9201–9204，**不要同时跑**。proof 页实时表单 `/demo/settle` 还需 Python desk 在 `:9300`（`cd awp-workspace/quote_desk_v2; python -m qd serve --port 9300`）；没起 desk 时页面自动回退到已捕获证据，不报错。

公网（四个免费静态项目，owner 登录一次，约 15 分钟）：

1. 在 Cloudflare Pages 或 Netlify 建**四个独立项目**（`_headers` 仅这两家原生支持；Vercel 需另加 `vercel.json`）。一个 origin 一个项目，不要把四站放同一 path 下（供应商是 peer 白名单里的独立 origin）。
2. `Copy-Item awp-workspace/awp/deploy/origins.example.json awp-workspace/awp/deploy/origins.json`，填四个稳定 `https://` origin（只填 origin，不带 path）。
3. `cd awp-workspace/awp; node tools/prepare_deploy.mjs` → 生成 `deploy/dist/<四站>`，自动改写 `agent-manifest.json` / `quote_desk.network.json` / `data/peers.js` 里的 origin 并自检 `DIST SELF-CHECK OK`（只读 `deploy/public`、不改源）。
4. 把每个 `deploy/dist/<site>/` 目录的**内容**上传到对应项目的发布根（项目根要直接是 `index.html`，不是 `quote-desk/` 文件夹）。
5. 逐站验证 `/agent-manifest.json` 返回 200 且 `allowed_peers` 恰为另外三个 https origin，再开报价台 `/proof.html`。

完整步骤、BYOK 与 AWP 协议节点（一台 VM / 四个 Workers、签名 manifest、`state/` 与密钥）见英文 [README.md](README.md) 的「The four static sites」与 `awp-workspace/awp/deploy/RUNBOOK.md`。

## 数据在仓库里（原始 CSV 除外）

三个原始 WFP CSV（156 MB）不提交；`awp-workspace/quote_desk_v2/data/` 派生表（约 60 MB，公开数据的清洗结果、无密钥）**随仓库提交**，干净克隆里 desk、四站深检、测试与 `qd numbers` 都能直接跑。产物 `awp-workspace/quote_desk_v2/artifacts/`（19 格带、闸门、对拍、吞吐）、30 份回执与 8 份回包是 README 数字的证据；schema 与回执校验器不需要任何数据。`artifacts/runtime/` 运行时回执缓存被 git 忽略（可重建；清理会让旧 `/v1/receipt/<id>` 404，需 owner 点头）；`awp/deploy/` 下 140 个 `runtime/` 文件是静态包自带框架代码，**该提交**。`data/ext/` 下的原始再生原料（PriceCatcher parquet、Comtrade JSON、菲律宾 DA-PH PDF）仅供 `tools/` 重算 19 格带与交叉对拍，没有任何界面、测试或对外数字读取它们，故**不进公开仓**；desk 与全部检查在无这些文件时照常运行。要从源头重建：从 HDX 下载三个 CSV 放进 `awp-workspace/raw/`，再

```bash
cd awp-workspace/quote_desk_v2 && python -c "from qd.pipeline import run_all; run_all()"
```

## 可复算命令

```powershell
# 仓库根
python -m pytest tests                                   # 仓库门禁（1 条按需跳过）
python awp-workspace/awp/spec/check_schema.py                    # 30/30 receipts
python awp-workspace/awp/spec/check_schema.py --responses        # 8/8 responses

# 进入 qd 目录（cwd 必须是 awp-workspace/quote_desk_v2，避免同名包冲突）
cd awp-workspace/quote_desk_v2
python -m pytest tests                     # 引擎套件：band、holdout、parity、season
python -m qd numbers                       # 重新生成 NUMBERS.md（应仅日期行不同）
node ../awp/tools/band_parity.mjs          # 19/19 带一致（JS vs Python）
node ../awp/tools/verdict_parity.mjs       # 494/494 判价一致（JS vs Python）
node ../awp/tools/witness.mjs --verify     # 三家供应商的见证声明 vs 本链条
node ../awp/tools/verify_deploy.mjs        # 四站静态包自检（工具会自己打印项数）
```

## 已知边界

- 四站共用一套服务端实现、转发并重新签发同一份 Python desk 回执，证明的是「同一计算跨四站原样传输 + 各自独立签名」（传输/签名确定性），**不是四套独立估计器**；独立复算在 Python 与 JavaScript 两份无共享代码的实现之间（19/19 带、494/494 判价），并在 B8 往返中由 b/c 两站实时执行（`matches_desk: true`）。外层 AWP 回执因各站独立签名而不逐字节相同，共享且可离线验证的内核是 desk 回执 `rc_qd_99d28d94c4cb62`
- 20 t 是假设吨位，带宽度来自真实观测，两件事分开说
- 样本不足的格回 `insufficient_data`，不硬凑数字
- 数据：WFP VAM / HDX，CC BY 4.0；每个 CSV 同目录有护照（nature/source/license），4 个表有逐表 sha256，0 字节的 `raw/mys.csv` 记为 `gap`（rows=0），不拿假数填空；三个 156 MB 源 CSV 仅在 `raw/index.json` 顶层声明、不随仓库提交

完整说明与可复算命令见英文 [README.md](README.md)。
