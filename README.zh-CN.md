# GSC Bing Dashboard 搜索数据看板

[English](README.md) | 简体中文

一个本机页面里同时看谷歌（Search Console）和 Bing（站长工具）的点击、展示、点击率、平均排名、热门搜索词和页面，以及每个站被收录了多少页。只在你自己的电脑上跑，不用服务器、不用注册，什么都不上传。

![搜索数据看板总览](assets/screenshot.png)

*截图里是假数据：三个示例站，由 `node tools/demo-data.mjs --showcase` 生成，不用密钥、不联网。还没配置时也可以自己跑一次先看看页面。*

- `fetch.mjs` 拉两家的数据，存进 `data/store.json`（历史越攒越多），再生成页面用的 `data/board-data.js`。
- `index.html` 直接双击用浏览器打开（file://），不用起服务、不用联网。
- 零依赖：只用 Node 24 自带的 `fetch` 和 `node:crypto`，不用 `npm install`。页面用的 mx.js 已经拷在 `vendor/` 里。

## 要求

- Node.js 24 或更新（`node --version` 看）。
- macOS、Linux 或 Windows。设置脚本分别用 launchd、cron、任务计划程序装每天的定时拉取。
- 一个能访问你 Search Console 资源的 Google Cloud 服务账号，和（或）一个 Bing 站长工具 API Key。只配一家也行，另一家显示“未配置密钥”。

## 三步上手

```sh
git clone <本仓库地址> gsc-bing-dashboard
cd gsc-bing-dashboard
node setup.mjs
```

`setup.mjs` 一问一答，把麻烦的部分做掉：

1. 建密钥目录（`~/.config/search-board/`，Windows 是 `%APPDATA%\search-board\`），macOS 和 Linux 上只有你自己能读（Windows 上依赖你用户目录的权限）；
2. 把谷歌服务账号 JSON 密钥复制进去（可以直接把文件拖进终端），并打印出要加到 Search Console 里的服务账号邮箱；
3. 存 Bing API Key（输入时不显示）；
4. 当场测两家连不连得通，连不通用大白话说原因；
5. 跑第一次拉取（第一次会往回拉 16 个月，要几十秒到几分钟）；
6. 装每天的定时拉取（09:30 和 15:30）。

然后用浏览器打开 `index.html`。设置脚本会打印它的完整路径和可以直接粘进地址栏的 `file://` 地址。

其他命令：

```sh
node setup.mjs --check               # 只测连通，不问问题；退出码 0 = 配了密钥的都通，1 = 有不通的或一家都没配
node setup.mjs --uninstall-schedule  # 只卸载定时拉取，密钥和数据不动
node fetch.mjs                       # 现在拉一次
node fetch.mjs --board-only          # 不联网，只用 data/store.json 重新生成 data/board-data.js
node tools/demo-data.mjs             # 还没配密钥？生成一份假的演示数据先看看页面（已有真数据时拒绝）
node tools/demo-data.mjs --showcase  # 一切正常的假数据，就是上面截图的样子
npm test                             # 跑测试（= node --test）
```

终端输出的语言：`LANG` / `LC_ALL` 以 `zh` 开头用中文，否则英文。上面每个命令都可以加 `--lang zh` 或 `--lang en` 指定。页面本身跟浏览器语言走，顶栏有 中文 / EN 切换。

`fetch.mjs` 的退出码：0 全部成功；2 有某一家、某个站或收录检查失败（页面数据照样生成）；1 程序本身出错。

## 手动配置（不想用 setup.mjs）

### 配密钥

两把钥匙都放在仓库外面的 `~/.config/search-board/`（Windows：`%APPDATA%\search-board\`）。缺哪把，那一家在页面上就显示“未配置密钥”，另一家照常。想换个目录，设环境变量 `SEARCH_BOARD_CONFIG_DIR`，或者给 `fetch.mjs` 加 `--config-dir <目录>`（下面的定时任务就是这么传的）。

```sh
mkdir -p ~/.config/search-board && chmod 700 ~/.config/search-board
```

#### 第 1 步　谷歌：服务账号 JSON 密钥 → `google-sa.json`

1. 打开 Google Cloud Console，选一个项目（没有就新建），在“API 和服务 → 库”里启用 **Google Search Console API**。
2. “IAM 和管理 → 服务账号”新建一个服务账号，不用给任何角色。
3. 进这个服务账号的“密钥”页，添加密钥，类型选 JSON，下载下来。
4. 把文件挪成 `~/.config/search-board/google-sa.json`，然后 `chmod 600` 它。
5. **把服务账号的邮箱（形如 `名字@项目.iam.gserviceaccount.com`）加到每个站的 Search Console 里**：Search Console → 设置 → 用户和权限 → 添加用户，权限选“受限”就够。只有站点的“所有者”才能添加用户。不加的话这个站会显示“拉取失败：HTTP 403”。

#### 第 2 步　Bing：API Key → `bing-apikey.txt`

1. 打开 Bing 站长工具，右上角齿轮 → API 访问 → API 密钥，生成一个。
2. 把这串 Key 单独存成一行：`~/.config/search-board/bing-apikey.txt`，然后 `chmod 600` 它。

Bing 账号下有哪些站，看板就列哪些。

### 定时跑（每天两次）

三个系统都要写 node 的**绝对路径**（计划任务不读 shell 的 PATH），并用 `--config-dir` 传密钥目录。用 `command -v node`（Windows：`where node`）看。用 Homebrew 装的，优先用不带版本号的链接（比如 `/opt/homebrew/opt/node@24/bin/node`），别用 `.../Cellar/node@24/<版本号>/...`，那个路径升级 Node 后就没了。

**macOS（launchd）**，模板在 `launchd/local.search-board.fetch.plist.template`：

```sh
REPO="$(pwd)"                      # 在本仓库目录里执行
NODE="$(command -v node)"
LOGDIR="$HOME/Library/Logs/search-board"
mkdir -p "$LOGDIR"
CONFIG="$HOME/.config/search-board"
sed -e "s#__NODE__#$NODE#g" -e "s#__REPO__#$REPO#g" -e "s#__LOGDIR__#$LOGDIR#g" -e "s#__CONFIG__#$CONFIG#g" -e "s#__LANG__#zh#g" \
    launchd/local.search-board.fetch.plist.template > ~/Library/LaunchAgents/local.search-board.fetch.plist
plutil -lint ~/Library/LaunchAgents/local.search-board.fetch.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/local.search-board.fetch.plist
```

**Linux（cron）**，`crontab -e` 加两行（路径换成你的；路径里的 `%` 要写成 `\%`）。正常输出进 `fetch.log`，报错进 `fetch.err.log`，和 `setup.mjs` 装的一样：

```
30 9 * * * cd '/path/to/gsc-bing-dashboard' && '/usr/bin/node' fetch.mjs --lang zh --config-dir '/home/you/.config/search-board' >> '/home/you/.local/state/search-board/fetch.log' 2>> '/home/you/.local/state/search-board/fetch.err.log'
30 15 * * * cd '/path/to/gsc-bing-dashboard' && '/usr/bin/node' fetch.mjs --lang zh --config-dir '/home/you/.config/search-board' >> '/home/you/.local/state/search-board/fetch.log' 2>> '/home/you/.local/state/search-board/fetch.err.log'
```

先建好日志目录：`mkdir -p ~/.local/state/search-board`。

**Windows（任务计划程序）**：把下面这几行存成 `%LOCALAPPDATA%\search-board\run-fetch.cmd`（路径换成你的；路径里的 `%` 要写成 `%%`），并在它旁边建好 `logs` 文件夹：

```bat
@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
cd /d "C:\path\to\gsc-bing-dashboard"
"C:\Program Files\nodejs\node.exe" "C:\path\to\gsc-bing-dashboard\fetch.mjs" --lang zh --config-dir "C:\Users\you\AppData\Roaming\search-board" >> "C:\Users\you\AppData\Local\search-board\logs\fetch.log" 2>> "C:\Users\you\AppData\Local\search-board\logs\fetch.err.log"
```

然后注册两次：

```bat
schtasks /Create /TN search-board-fetch-0930 /TR "\"%LOCALAPPDATA%\search-board\run-fetch.cmd\"" /SC DAILY /ST 09:30 /F
schtasks /Create /TN search-board-fetch-1530 /TR "\"%LOCALAPPDATA%\search-board\run-fetch.cmd\"" /SC DAILY /ST 15:30 /F
```

`node setup.mjs` 会替你写好这个文件，所以最省事的还是跑 setup，不想做的步骤答 “n”。

## 怎么看

用浏览器打开 `index.html`。页面默认深色，右上角“深色 / 浅色”可以切换，选择记在本机浏览器里（不跟系统设置）。

默认是**多站总览**，从上到下：

- **标题区**：产品标记和名字、大标题、副标题，“更新时间：上次拉取的时间”，后面一个刷新图标。点它弹一句说明：数据由定时任务拉取，页面上不能直接刷新，想马上更新就在终端跑 `node fetch.mjs`。右上是界面语言（中文 / EN，默认跟浏览器，以 zh 开头用中文）和深色 / 浅色，下面是时间范围（7 天 / 28 天 / 3 个月 / 全部，默认 28 天）。
- **离上次拉取超过 36 小时**（按浏览器当前时间算），页面最上面整条标红：“定时拉取已经 N 天没跑了”，并写出定时任务日志在哪。
- **需要注意**：拉取失败、未配置密钥、0 展示、还没数据、收录为 0、Bing 收录页数骤降、某家数据落后、sitemap 没抓到、谷歌网址检查全部失败。每行四栏：左边图标（Bing 相关是橙色 b 字母块、谷歌相关是蓝色 G 字母块、获取失败是云、收录骤降是下跌折线、落后是时钟），站名，加粗的短标题加一行灰色说明（说明后面接一句建议：去哪里确认什么、跑哪条命令，不猜原因），右边红色胶囊标签。点一行进该站详情。超过 4 条时只显示前 4 条，“查看全部”展开。清单固定按最近 28 天判断，不跟顶部范围走。
- **四个合计块**：总点击、总展示、总收录页面、网站数量。大数字是谷歌 + Bing 相加，各站按自己最近 N 个已确认的日子（跟着所选范围）加起来；下面是和上一段（紧挨着之前同样天数）比的变化，“+18.7% 对比上期”，上一段为 0 时写“新增”。两家口径不同，只能看个大概，谷歌、Bing 各自的数和口径说明在鼠标悬停里。总收录页面 = 谷歌已收录网址数 + Bing 收录页数，同一页会算两次；收录数还不知道的站不当 0 加（悬停里注明哪家未知），收录的变化要每个站都有 N 天前的收录记录才算。
- **每站一行**：站点图标（站点自己的 favicon，拿不到时用站名首字母）、站名和外链图标（新标签页打开首页）、站点简介（首页的 meta description）；谷歌、Bing 各一行，右边“点击 / 展示”的数和变化；中间“收录页面”（谷歌已收录网址数和变化，两家分别多少在悬停里）；右边展示趋势小图（谷歌实线、Bing 虚线）。点一行进该站详情。

**站点详情**：顶部“返回总览”，右边“更新数据”（弹同一句说明）和时间范围下拉。站点头：图标、站名、外链、简介，右边一个状态胶囊（这个站在“需要注意”里没有条目时是绿色“正常收录”，有就是那条的红色标签；鼠标停上去看两家的状态）。下面五个页签：

- **概览**：四个指标块（总点击、总展示、点击率 (CTR)、收录页面；点击率的变化写“个百分点”，谷歌、Bing 各自的数在悬停里）；“展示次数与点击次数趋势”大图，右上切换展示 / 点击，两条线（谷歌实线、Bing 虚线），悬停看每天两家的数；热门搜索词（Top 5）和新出现的搜索词并排；来访国家/地区（按展示，环形图 + 前 5 个和“其他”的占比、展示数）和设备（按点击）；页面详情表。
- **关键词**：谷歌搜索词完整表（跟着范围走，筛选框，默认 10 行，“展开全部”）、新出现的搜索词（这段有展示、上一段没有的，最多 20 条；上一段没整段查过时写没法比）、Bing 最近一份词报（不跟时间范围走，有多份时可以切日期）。
- **页面**：收录摘要（“谷歌已收录 x/共 y，Bing 已收录 z 页”，Bing 只给总数），和页面详情表：sitemap 里的网址并上谷歌有数据的页面，列是页面 URL（点开新标签页）、页面标题（抓的 `<title>`）、收录状态（绿色“已收录”、红色“未收录”、灰色“未查”；鼠标停上去看谷歌给的原因、上次抓取、查询时间）、点击、展示、CTR，默认按点击排，搜索框按网址或标题筛。下面是 Bing 词报里的热门页面。
- **国家/地区**、**设备**：环形图和完整表。
- **时间范围的终点**是两家“已经确认查到哪天”里较新的那天（见下面“数据口径”）。范围起点早于“开始查的那天”时，图的左边浅灰底标“还没有数据”。
- 数字旁边只在真有变化时写变化（涨绿跌红，“新增”）；持平、上一段没有数据、上一段只有 N 天数据这类原因不写在格子里，鼠标停在数字上看。选“全部”不比。
- **Bing 收录页数骤降**：Bing 最近一天的已收录页数，比 28 天前（那天没有记录就取之前最近的一条）少一半以上时，“需要注意”里报一条。历史不够 28 天时不判断。

## 数据口径（重要）

| | 谷歌 Search Console | Bing 站长工具 |
|---|---|---|
| 每日点击、展示 | `searchanalytics.query` 按 `date` 维度 | `GetRankAndTrafficStats`，按天 |
| 数据延迟 | 一般晚 2 到 3 天；最近几天的数会被修正，所以每次往回重拉 5 天 | 文档说每天更新 |
| 历史长度 | 官方只留 16 个月 | 大约半年 |
| “已确认到哪天” | 每日汇总用 `dataState: all` 请求，谷歌返回 `firstIncompleteDate`（第一个还没统计完的日子），它的前一天就是已确认日；还没统计完的日子不存，下次再拉 | 每日流量 0 展示的日子也给一行，拿到的最后一天就是已确认日 |
| 搜索词、页面 | 按天拉 `date+query`、`date+page`，范围内加起来 | `GetQueryStats`、`GetPageStats`，文档说 “updated every week”。实测一个真实站点（2026-11-27）只有一个日期 11-20，合计 22 展示，和任何 7 天的每日合计都对不上，**统计区间不明**，所以不跟范围走，只当“最近一份词报” |
| 国家、设备 | 按天拉 `date+country`、`date+device` | 不做 |
| 平均排名 | 每日数据自带排名，范围内按展示加权平均 | 每日流量接口**没有排名**，不显示 |
| 收录 | 从 sitemap 拿网址，逐个调网址检查接口（`urlInspection/index:inspect`），`verdict` 为 PASS 算已收录。多久再查：没查过的、上次没查到的这次查；未收录的隔 1 天、已收录的隔 7 天（按本地日历日算）；每站每次最多 50 个防大站爆量。sitemap 接口里的 `indexed` 永远是 0，不用 | 已收录页数来自 `GetCrawlStats` 的 `InIndex`（按天），只有总数。**不逐个网址查**：`GetUrlInfo` 本来就不说收没收录，而且实测每轮十几次就被限流（HTTP 400 ThrottleUser），2026-11-27 去掉。旧版 store.json 里存过的 Bing 逐网址结果，读进来时清掉 |
| 2023 年起 Bing 的点击展示 | | 文档说包含 Web、Chat、News、Images、Videos、Knowledge Panel 所有板块 |

几点要知道的：

- **两家的点击、展示定义不一样**，合计只能看个大概，不要拿来精确比。比如 Bing 把聊天、图片等板块都算进去了，谷歌默认只算网页搜索。
- **谷歌会隐去少量搜索词**（隐私原因），所以热门搜索词加起来比每日汇总的总点击少，这是正常的。
- **Bing 的搜索词/页面**：每份词报的日期按 Bing 给的原样显示，统计的是哪几天 Bing 没说，只能当个参考。
- **平均排名按展示加权**：`Σ(排名 × 展示) / Σ展示`，不是每天排名的简单平均。点击率是 `总点击 / 总展示`，不是每天点击率的平均。
- **谷歌网址检查有额度**：每个资源每天 2000 次。按上面的频率，平时一天只查几个到期的网址。额度用完（HTTP 429）会立刻停下，并在收录区写明。
- **sitemap 从哪来**：优先用谷歌里提交过的 sitemap（支持 sitemap 索引，展开一层）；谷歌没提交过或没接入时，试 `https://域名/sitemap.xml`。谷歌的 sitemap 列表这次没拿到时沿用上次的地址。一份都抓不到时沿用上次的网址列表；**有几份没抓到时，那几份上次的网址照留，这次一个检查结论都不删**，记为问题（退出码 2）。
- Bing 的日期格式是 `/Date(毫秒-0800)/`，按后面的时区换成当地日历日。
- **“开始查的那天”（coveredFrom）**：每家每类数据（每日、搜索词、页面、国家、设备）记下实际请求过的最早日期（谷歌 = 每次请求的起点取最早；Bing 每日 = 返回的最早日期）。从这天到“已确认到哪天”之间没行的日子按 **0** 算（查过了，没有就是 0），这天之前才是“还没有数据”。所以谷歌查询成功但一行都没有的站，显示的是确认的 0，不是“没数据”。“全部”范围从两家里**第一天有展示**的那天开始（前面一长串 0 不画）；一次展示都没有的站，退回最近 28 天（覆盖起点更晚就从覆盖起点开始）。灰底“还没有数据”仍以两家覆盖起点里较早的那天为界。
- **旧数据怎么推断“开始查的那天”**（以前的 store.json 没有这个字段，读的时候推断一次）：谷歌第一次拉会请求 16 个月，所以每类取“这类已存最早日期”和“上次成功拉取那天往前 486 天”里较早的；例外是某类比“有展示的每日数据”起得晚或一行都没有（比如国家、设备是后来才加的，没回填过），这类只认已存的最早日期（没有就当没查过），下一次拉取会把这类从每日的起点补回填一次。Bing 每日取已存最早日期。宁可往晚了推：推晚了只是多一段“还没有数据”，推早了会把没查过的日子当成 0。
- 确认终点往回退时（比如 Bing 这次少给了最后两天），之后存过的旧行全部删掉，不留着当真。
- 谷歌同一个域名有多个资源时，优先用网域资源（`sc-domain:`），其次 https。资源换了会用新资源从头拉，**全部拉成功后才整体替换**；中途失败时旧资源和旧数据保持不变。`www.` 和不带 www 算同一个站。
- Bing 某个接口返回的行里有日期解析不出来的，这一家这次整体算失败（报错写明哪个接口、几行坏），不写入，免得把那几天当成 0。

## 隐私

- 密钥只放在 `~/.config/search-board/`（Windows：`%APPDATA%\search-board\`），在仓库外面。macOS 和 Linux 上目录权限 700、文件 600，只有你自己能读；Windows 上设置脚本不改权限，电脑上别的账号能不能读，依赖你用户目录本身的权限。密钥绝不打印、不写进日志；报错信息里的密钥和令牌会被抹掉。
- 数据只存在你电脑上的 `data/` 里。`data/` 在 `.gitignore` 里，不会被提交。
- `fetch.mjs` 只连谷歌和 Bing 的接口，以及你自己的站：sitemap、首页（取简介和站点图标，每天最多一次）、sitemap 里同域名页面的 `<title>`（抓到过的 7 天内不重抓，每站每次最多 200 页、同时 4 个、每个 10 秒超时）。这些网页抓不到不影响搜索数据，也不算这次拉取失败，下次再试。页面不从网上加载任何东西：字体、mx.js、站点图标（存成 data URL）都在本地。
- 抓你的站时只连公网地址（不连本机和局域网），跳转最多跟 5 次、每次都检查。有一处防不完全：查完 DNS 到真正连接之间，如果对方换了解析结果，这一下拦不住。工具只抓你自己账号和 sitemap 里的站，风险很低。

## 常见问题

**某个站谷歌显示“拉取失败：HTTP 403”。** 多半是服务账号还没加到这个站的 Search Console 里。把 `node setup.mjs --check` 打印出来的邮箱加进去（Search Console → 设置 → 用户和权限 → 添加用户，“受限”）。如果 `--check` 说 Search Console API 没启用，打开它给的链接启用。403 也可能是配额用完或被限流，谷歌的报错里写明是哪种时，`--check` 会分开说。

**`--check` 说换访问令牌时被拒绝。** 要么这把密钥已经在 Cloud Console 里删掉或停用了（重新下载一份 JSON 密钥），要么本机时钟差了几分钟（打开系统的自动校时）。

**Bing 没数据。** 确认这个站已经在同一个 Bing 账号（就是生成 API Key 的那个）里添加并验证；新站要过几天 Bing 才报流量。“已接入，这段时间 0 展示”说明接口是通的，Bing 确实没给展示。`--check` 说“Key 不对”（Bing 回的是 `InvalidApiKey`）就重新生成一个；别的 Bing 报错它会原样打印出来。

**Google Cloud 不让下载服务账号密钥。** 公司的 Google Workspace 组织常用 `iam.disableServiceAccountKeyCreation` 这条组织政策禁止下载密钥。找 Workspace 管理员给一个项目放开，或者用个人 Google 账号另建一个 Cloud 项目（服务账号只要加进 Search Console 的站点用户里就行，不必在同一个组织）。

**Search Console 里加不了服务账号。** 只有这个资源的“所有者”才能添加用户。请所有者帮你加服务账号邮箱，或者先把你设成所有者。

**macOS：定时任务跑了，但 `fetch.err.log` 里是 “Operation not permitted”。** 仓库放在 `~/Documents`、`~/Desktop`、`~/Downloads` 里时，macOS 的隐私保护可能不让后台任务读它。两个办法：把仓库挪到别处（比如 `~/search-board`），再跑一次 `node setup.mjs`；或者在“系统设置 → 隐私与安全性 → 完全磁盘访问权限”里给定时任务用的那个 node（`setup.mjs` 会打印它的路径）打开权限。

**页面顶部整条标红“定时拉取已经 N 天没跑了”。** 查定时任务装没装上，再看日志：

- macOS：`launchctl print gui/$(id -u)/local.search-board.fetch | grep -E "state|last exit"`，日志在 `~/Library/Logs/search-board/`（`fetch.log`、`fetch.err.log`）。`last exit code = 0` 是成功，`2` 是有一部分失败（看日志），别的值（1、78、127）是没跑起来，多半是 node 路径或仓库路径不对。
- Linux：`crontab -l | grep search-board`，日志在 `~/.local/state/search-board/`（`fetch.log`、`fetch.err.log`）。
- Windows：`schtasks /Query /TN search-board-fetch-0930 /V /FO LIST`，日志在 `%LOCALAPPDATA%\search-board\logs\`（`fetch.log`、`fetch.err.log`）。

页面红条里显示的日志目录，是跑拉取的那台电脑的系统对应的目录。

电脑睡着会错过定时：launchd 醒来后会补跑一次，cron 和 Windows 任务计划不补。挪过仓库位置或重装过 Node，重跑一次 `node setup.mjs`。

**第一次拉取很慢。** 大头是对 sitemap 里每个网址做谷歌网址检查。之后每次只查到期的网址。

## 卸载

```sh
node setup.mjs --uninstall-schedule   # 卸掉每天的定时拉取
```

然后删掉密钥目录（`~/.config/search-board/`，Windows `%APPDATA%\search-board\`）、日志（位置见常见问题）和这个仓库文件夹。也可以顺手在 Search Console 里移除服务账号、在 Bing 站长工具里删掉 API Key。

## 文件

| 文件 | 干什么 |
|---|---|
| `setup.mjs` | 设置脚本（逻辑在 `lib/setup.mjs`，连通检查在 `lib/check.mjs`，定时任务在 `lib/schedule.mjs`） |
| `fetch.mjs` | 拉数据的入口 |
| `lib/google.mjs` | 谷歌：自己签 JWT 换令牌、站点列表、分页查询、已确认日期、sitemap 列表、网址检查 |
| `lib/bing.mjs` | Bing：站点列表、每日流量、词报、抓取统计、日期解析 |
| `lib/sitemap.mjs` | 解析 sitemap、部分失败时并回上次的网址、按频率选这次要查的网址、小并发 |
| `lib/sitemeta.mjs` | 首页简介、站点图标、每页标题的抓取和缓存 |
| `lib/sites.mjs` | 两家站点按域名配对 |
| `lib/store.mjs` | 本地历史，按日期覆盖写入；“开始查的那天”记录和旧数据推断；确认终点回退时删旧行 |
| `lib/run.mjs` | 一次完整拉取，两家互不影响 |
| `lib/board.mjs` | 生成页面数据 |
| `lib/keys.mjs`、`lib/http.mjs` | 读密钥、发请求、错误信息脱敏 |
| `calc.js` | 页面和 Node 共用的纯函数：范围、对比、汇总、加权排名、图表坐标、状态、总览和“需要注意”清单 |
| `i18n.js` | 页面和终端的文字字典（中文 / 英文），按语言格式化数字、日期 |
| `index.html`、`app.js`、`app.css` | 页面（mx.js） |
| `tests/` | `node --test`，两家 API 都用按官方文档造的假响应 |
| `data/` | 本地数据，git 忽略 |

## 许可证

MIT，见 [LICENSE](LICENSE)。

仓库里带的第三方文件：

- `vendor/mx.min.js`：mx.js 1.6.5（npm 包 `@tltdsh/mx`），0BSD 许可，见 `vendor/mx.LICENSE`。
- `fonts/instrument-sans.woff2`：Instrument Sans，SIL Open Font License 1.1，见 `fonts/instrument-sans.OFL.txt` 和 `fonts/SOURCES.txt`。
