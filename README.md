# AC 题库 · ac.yslsy.top

**AtCoder / Codeforces / Codeforces Gyms / 牛客竞赛 / 洛谷的自动抓取中文题库**：完整题面、样例数据、难度分级，AI 翻译为简体中文，随 GitHub Actions 持续更新，部署于 Vercel。

> 当前收录 **26,000+ 道题目 / 6,000+ 场比赛**（五平台合计，随 CI 每日增长）。UI 与工程结构参考 [ys_problem_web](https://github.com/Sam5440/ys_problem_web)（[ysdaily.isam.top](https://ysdaily.isam.top/)）。
>
> 📖 **新手必看**：查看带有完整图文细节的 **[完整使用教程（docs/GUIDE.md）](docs/GUIDE.md)**，3 分钟快速上手读题、编译对拍、AI 助手、模拟赛与离线使用。

**技术栈**：Next.js 15（App Router）· React 19 · Tailwind CSS 4 · Monaco Editor · KaTeX · highlight.js · Node 22 · Vercel。无后端数据库——数据全部以 JSON 提交进仓库，构建期读取。

## 功能一览

### 题库与比赛
- **题库**（`/problems`）：全部收录题目，按平台 / 难度带 / 关键词筛选，服务端分页
- **比赛**（`/contests`）：ABC / ARC / AGC、Codeforces Div. 1–4 / Div. 1+2、Codeforces Gym、牛客周赛 / 小白月赛 / 练习赛 / 挑战赛、洛谷公开赛；按类型与站点分组筛选，50 条/页分页；进入单场查看题目清单
- **五平台**：AtCoder / Codeforces / CF Gyms / 牛客 / 洛谷。洛谷与牛客为服务端中文官方题面（来源芯片「官方中文」），其余平台走 AI 翻译；CF Gym 另按标题匹配持续抓取 ICPC / CCPC 近二十年真题，牛客历史场次由独立工作流逐轮补齐题面
- **比赛日历**（`/calendar`）：按站点筛选 Clist 赛程，拖动滑条或按周、按月移动起始日。已收录的比赛直接打开本站详情，其余跳转官网。
- **题目页**（`/problems/[platform]/[id]`）：
  - 完整题面**逐段对照**翻译：CI 存档 AI 译文 + 访客浏览器本机实时机器翻译（DeepL / 有道 / 彩云 / 讯飞，3s 节流轮转，IndexedDB 缓存）+ **AI 外置**（用户自己的 OpenAI 兼容接口，Key 仅存本机），每段标注来源芯片
  - 左下角**译字浮标**随时切换语言模式；题面语言、对照优先级链、译文样式均在设置中配置
  - 样例输入输出一键复制（支持 LaTeX 公式渲染）、时间/内存限制、难度徽章（CF rating / AtCoder 实验难度）、算法标签中文
  - **比赛内题目切换**：顶部切换条（← / 下拉 / →）与悬浮题号栏按题单显示顺序切换。只移动题面卡片，保留 IDE 宽度和编辑器实例，返回题单时立即释放分栏。兼容减少动态效果和墨水屏主题。
  - 对照模式下中英段落重复图片自动去重
- **浏览历史**（`/history`）：累计前台停留满 1 分钟的题目与最近判题状态，可筛选并清空本机记录
- **抓取日志**（`/ci`）：GitHub Actions 运行状态实时同步、抓取明细 / 未完成任务 / 下次计划、活动柱状图 / 成功率环 / 单轮产出对比图表

### 在线编程
- **编译器悬浮台**（题目页「编译器」按钮 / ⌘J）：C++（Clang/LLVM 22 WASM，c++11–26 + bits/stdc++.h）与 Python（Pyodide），**样例对拍**（AC/WA + 差异定位）/ **交互运行**（SharedArrayBuffer 阻塞喂入）/ **编译检查**（编辑停顿自动跑）；代码草稿按题按语言自动保存，运行时可下载到本机（Cache API，离线可用）；手机端专用代码键盘
- **IDE 工作台**（`/ide`）：类 CPH 测试面板 + VS Code 风格编辑区 + 多文件管理 + 一键打包/上传/下载（zip）+ 终端 + 页面内全屏；可从抓取日志页跳转查看 CI 运行日志

### AI 助手
- **AI 对话**（题目页右下角悬浮窗 / 侧边栏）：多会话管理、思考过程折叠、自动附带样例与最近编译报错上下文、Markdown/KaTeX 渲染、位置记忆；按需加载不占首屏
- **AI 代码补全**（编辑器内）：与翻译、对话共用「AI 服务商」配置，可分别为三个功能挑选不同模型；支持思考深度（关/低/中/高）
- **服务商管理**：OpenAI 兼容接口统一配置；https 站点请求 http 接口自动经本站转发（混合内容限制），本地 localhost 直连

### 外观与设置
- **主题系统**：夜间 / 日间 / 墨水屏三内置 + 模板主题库 + 自定义主题（CSS 在本机）+ 全局自定义 CSS；网页主题自动联动 IDE 编辑器主题（可改手动）
- **设置页**（`/settings`）分为题面与翻译、首页布局、外观、编程、AI 助手、离线与数据。首页布局需点击「保存布局」。可用 JSON 导出和导入设置，备份可能含 AI 服务商密钥，请勿公开分享。
- **长耗时操作**统一加载动画 + 3 秒浮窗提醒

### PWA 离线
- **离线题库**：设置中一键同步最近 30–200 场比赛的全部题目页（含 KaTeX / 高亮 / 字体 / Monaco chunk），离线可完整阅读与编译（C++ 运行时约 150MB 由同步预取；Pyodide 手动下载）
- **版本门卫**（2026-11-14 修复）：全站响应携带 `X-AC-Build` 构建号，Service Worker 导航时核对缓存 HTML 与线上构建号——一致或离线时秒开缓存；已知过期改走网络，杜绝部署新版后偶发看到旧版界面 / 旧设置弹窗 / 翻页失灵的问题；后台发现换版会通知页面自动刷新一次
- **离线兜底**：未缓存页面显示离线引导页，恢复联网自动刷新

## 数据来源

| 平台 | 元数据 | 题面 | 难度 |
| --- | --- | --- | --- |
| AtCoder (ABC/ARC/AGC) | [kenkoooo](https://kenkoooo.com/atcoder/) `resources/*.json` | `atcoder.jp/contests/{cid}/tasks/{pid}?lang=en`（HTTP 抓取） | problem-models 实验难度 ⌀ |
| Codeforces | [CF API](https://codeforces.com/api) `contest.list` / `problemset.problems` | `codeforces.com/contest/{id}/problems`（**Playwright 真实 Chromium** 过 Cloudflare） | CF rating |
| Codeforces Gyms（`data/cf-gyms`） | `codeforces.com/gyms/page/N` 全列表扫描 + **ID 区间逐个补扫**（隐藏 gym 也不漏） | gym 页面题面链接为权威集合逐题抓取；PDF 题面提取文字入库；另有每日 `--title-match 'icpc\|ccpc' --since 2006-01-01` 定向回填 ICPC/CCPC 真题 | 未评级（准入规则见下） |
| 牛客竞赛（官方赛） | `ac.nowcoder.com/acm/contest/vip-index?topCategoryFilter=13`（HTML 内嵌 `data-json`）；历史场次经 `vip-end-index` 列表 + contest id 探测补齐 | `problem-list` JSON + `/acm/contest/{cid}/{index}` 服务端渲染题面（`equation?tex=` SVG 公式还原为 `$…$`）；历史题面由每日工作流分轮补 | 未评级 |
| 洛谷（`data/luogu`） | 匿名 Playwright（首次访问让挑战 cookie 落地），题号从 P1000 起递增探测 + 比赛列表翻页 | `luogu.com.cn/problem/P{n}` 服务端渲染中文题面（官方原文直接入库） | 未评级 |

**Gym 拉取准入**（两条规则，判定持久化在 `contests.json` 的 `pullDecision` / `reuseOf`）：① 题名唯一命中站内 Codeforces 题库 → 只存 `reuseOf` 存根复用原题面，不重复保存；② gym 官方发起或任一题 standings 通过人数 > 100，二者都不满足的场次不拉题面。

**完整性契约**（cf-gyms 零缺漏四层保障）：列表全扫 → ID 区间补扫（`100001..最大+25`）→ 题面失败进 `.attempts.json` 重试账本 → `--mode verify` 枚举一切缺失并以退出码 1 告警，缺漏永远可见不静默。**ICPC/CCPC 定向补齐**用 `--title-match` 显式覆盖准入规则 ②（标题命中即视为准入），并支持 `--since` 按年份下限过滤；该判定只对当次运行生效、不落盘，`--mode verify` 同样接受这两个参数（只对命中集合报缺口）。

牛客与洛谷题面为中文，抓取时直接存为译文（来源芯片显示「官方中文」），不消耗 AI 翻译额度；洛谷带英文原版的少量题目仍会走 AI 翻译。

**历史存量持续补齐**：CF Gym 的 ICPC/CCPC 真题、牛客历史官方赛与其题面分别由两个每日工作流分轮抓取，跑不完存档退出、下一轮从断点继续，因此题库数量会随时间增长而非一次性到位。

浏览器端编译器：C++ 运行时构建期经 codeload 自 `Sam5440/ys_problem_web` 的 `data/runtime` 分支注入 `public/compiler/`（同一维护者的构建）；Python 走 jsDelivr CDN + Cache API。

## 目录结构

```
app/                        # Next.js 15 App Router
  page.jsx                  # 自定义首页（getHomeData + HomeDashboard）
  problems/                 # 题库浏览 + 题目详情（逐段对照翻译）
  contests/                 # 比赛列表 + 比赛详情
  calendar/  history/  ci/  # 比赛日历 / 浏览历史 / 抓取日志
  ide/                      # IDE 工作台入口
  settings/                 # 设置页（6 分区单页切换）
  ac-build.json/route.js    # SW 版本门卫的构建号探测端点
  sw.js/route.js            # /sw.js 预渲染输出（构建期注入版本号）
  offline-manifest.json/    # 离线同步清单（最近 200 场比赛 URL）
  api/mt/[channel]/         # 浏览器机器翻译转发（DeepL/有道/彩云/讯飞）
  api/ai/proxy/             # AI 接口转发（混合内容降级 + 域名白名单）
  api/contests/clist/       # 比赛日历（只读 CI 生成的 data/clist.json）
  api/problems/             # 题目查询 API（IDE 终端等使用）
components/                 # UI 组件
  ProblemStatementViewer / StatementBody   # 题面渲染（公式/图片去重/来源芯片）
  ProblemViewShell          # 题目页外壳（切换条/题号竖条/顶栏）
  compiler/                 # CompilerDock 悬浮台 + Monaco 编辑器 + 手机键盘
  ide/                      # IDE 工作台（Workbench/编辑区/文件/终端/对拍）
  chat/                     # AI 对话（AiFab 悬浮窗 + ChatPanel）
  settings.jsx              # SettingsProvider + 主设置定义与迁移
  usePagedQuery.js          # 题库与比赛共享查询、历史记录与请求取消
  settings/                 # 设置分区组件（reading/home/appearance/coding/ai/data）
  calendar/ ci/ history/    # 三个独立页面组件
  KatexRuntime / HighlightRuntime / MathPre # 公式与代码高亮客户端运行时
  PwaRegister / OfflineIndicator / OfflineCacheSection # PWA 注册与离线管理
lib/
  data.js                   # ★ 服务端数据读取（构建期生成的 data/*.json）
  problem-index.js problem-query.mjs  # 题库索引读取、筛选与分页
  contest-data.mjs contest-query.mjs  # 赛事快照、筛选与分页
  home-config.mjs           # 全局使用的首页偏好校验，独立于 HTML 解析器
  recent-problems.mjs       # 构建索引和旧索引回退共用的题目摘要与抓取时间排序
  pwa/sw-source.js          # ★ Service Worker 源码（字符串导出，构建期注入版本）
  ai-providers.js           # AI 服务商/模块挑选/代理判定（纯函数可单测）
  themes.js                 # 模板主题库
  compiler/                 # 编译器纯模块（偏好/草稿/运行时/diff/补全，node 可直接单测）
  client-mt.js mt-health.js mt-protect.js zh-store.js # 浏览器 MT 四渠道 + IndexedDB
  statement-segments.js render.js math-detect.js img-dedup.js # 题面分段/渲染/公式检测/图片去重
  chat.js chat-store.js chat-export.js ide-bus.js ide-*.js editor-bridge.js
  changelog.js              # 站点更新日志（设置页「关于」的唯一来源）
  view-history.js tags.js contest-type.js platforms.js toast.js settings-io.js
scripts/
  fetch.mjs                 # ★ 主数据管道（AtCoder/CF/牛客 抓取 + 回填 + AI 翻译 + 索引，翻译含洛谷）
  fetch-cf-gyms.mjs         # ★ cf-gyms 抓取（列表全扫/ID 补扫/题面/verify；--title-match 定向 ICPC/CCPC）
  fetch-luogu.mjs           # ★ 洛谷抓取（题号递增补库 + 比赛题单，游标在 .cache/luogu-state.json）
  nowcoder-history.mjs      # ★ 牛客历史场次/开始时间/题面补齐（--scan --times --statements，断点续跑）
  build-index.mjs           # 重建 data/index.json
  fetch-runtime.mjs         # 构建期下载浏览器 C++ 编译运行时到 public/compiler/
  lib/                      # 抓取子模块（atcoder/cf/nowcoder/luogu/html2md/llm/translate/store/http/ci-log）
  cf_gyms_ui.py translate-web.py refetch-nowcoder.mjs backfill-all.mjs # 辅助工具
data/                       # 提交进仓库的数据（构建期读取，勿手改）
  {platform}/contests.json + problems/{id}.json
  index.json                # 全量摘要、统计和首页列表，由 build-index.mjs 生成
  ci-log.json               # 抓取日志（/ci 页展示）
test/                       # node --test 单元测试（纯函数 + 注入，无 window/网络依赖）
e2e/                        # Playwright 视觉验证脚本
.github/workflows/
  fetch.yml                 # 每小时主管道（三平台抓取+翻译 → gym 尾阶段回填+翻译）
  fetch-cf-gyms.yml         # 每天 20:47 UTC cf-gyms 增量 + ICPC/CCPC backlog + verify 校验
  fetch-luogu.yml           # 每天 02:13 UTC 洛谷题库补库 + 比赛题单
  nowcoder-history.yml      # 每天 03:37 UTC 牛客历史场次 / 开始时间 / 题面补齐
  ci.yml                    # main 推送和 PR 检查（单测 + 完整构建）
  archive-logs.yml          # 将已结束的工作流日志归档至 ci-logs 分支
```

## 本地使用

使用 Node.js 22.x。仓库自带题库快照，启动站点和运行测试无需额外抓取或配置翻译服务。

```bash
npm ci                               # 全新检出时安装依赖
npm test                             # node --test "test/*.test.mjs"
npm run dev                          # 先校验 C++ 运行时，缺失时下载，再启动 http://localhost:3000

# 浏览器测试在另一终端运行，可用 BASE_URL 指定本地服务地址
npx playwright install chromium      # 首次运行 Playwright 前按需安装
node e2e/problems-browser.js         # 筛选、错误重试、键盘与亮暗主题
node e2e/contests-browser.js         # 比赛分页、筛选 URL、详情回跳与窄屏
node e2e/history-browser.js          # 浏览历史筛选、清空确认与窄屏
node e2e/compiler-motion.js          # 分栏宽度、手机旋转、减弱动效与焦点
node e2e/ide-ci.js                   # IDE 底部 CI 明细与计数
node e2e/mobile-layout.js            # 移动端主要路由与设置
node e2e/contest-mobile.js           # 模拟赛管理、长别名与私有化入口
node e2e/site-shell.js               # 首帧主题、IDE 配色、按需预取与导航进度
```

`npm run build` 和 `npm run build:fast` 都会重建 `data/index.json`，检查或下载浏览器编译器运行时。快速构建跳过公开题目与比赛详情的批量预渲染。构建完成后用 `npm run start` 启动。构建前后请核对本地数据差异。

### 可选的数据维护

以下操作可能联网或写入数据。需要翻译或抓取日历时，参照 `.env.example` 在 `.env.local` 中配置相关服务，保留已有设置。

```bash

# 初始化：拉取 ABC/ARC/AGC/CF/牛客 各最新若干场全部题目并翻译
npm run fetch:init

# 本地增量预设，定时工作流参数见 .github/workflows/fetch.yml
npm run fetch:ci

# 只补翻译 / 只重建索引 / 只下载编译器运行时
npm run translate
npm run index
npm run runtime

# cf-gyms 专用脚本，主管道尾阶段也会调用
node scripts/fetch-cf-gyms.mjs               # 增量
node scripts/fetch-cf-gyms.mjs --mode verify # 完整性校验（缺漏退出码 1）
node scripts/fetch-cf-gyms.mjs --mode status # 进度统计
# 只抓标题命中 ICPC/CCPC 的 gym（跳过 standings 准入）
node scripts/fetch-cf-gyms.mjs --mode problems --title-match 'icpc|ccpc' --since 2006-01-01 --no-sweep --minutes 15

# 洛谷（独立管线，游标在 .cache/luogu-state.json，断点续跑）
node scripts/fetch-luogu.mjs --problems --target 3500 --minutes 30
node scripts/fetch-luogu.mjs --contests --pages 10 --problem-budget 200 --minutes 15
node scripts/fetch-luogu.mjs --status

# 牛客历史场次 / 开始时间 / 题面补齐（断点续跑）
node scripts/nowcoder-history.mjs --scan --times --statements --budget 1500 --minutes 45
node scripts/nowcoder-history.mjs --status
```

`.env.local`（已 gitignore）：

```
TRANSLATE_BASE_URL=https://your-llm-proxy.example.com/v1   # OpenAI 兼容
TRANSLATE_API_KEY=sk-…
TRANSLATE_MODEL=your-model-name                            # 默认 gpt-6.1-sol
CLIST_API_KEY=…                                            # 仅本地/CI 抓取比赛日程快照时使用
# 可选：TRANSLATE_CONCURRENCY / TRANSLATE_LIMIT / ABC_SCAN / CF_SCAN / BACKFILL
```

## GitHub Actions CI

| Workflow | 频率 | 内容 |
| --- | --- | --- |
| `fetch.yml` | 计划每小时（cron `23 * * * *`，GitHub Actions 可能延迟或漏触发） | 抓取 Clist 前 62 天～后 92 天日程快照 → 扫描最近 3 场 ABC / 1 场 ARC / 1 场 AGC / 按结束时间排序的最近 3 场 CF / 2 场牛客，并补扫 14 天内仍缺数据的 CF 赛事 → 回填 10 道历史题面 → AI 翻译（并发 4，失败下次重试，单次上限 120，含洛谷英文题）→ **cf-gyms 尾阶段**：小预算 gym 题面回填（10 分钟 / 60 页）+ gym 缺译题面 CI 翻译（上限 40，gym 题默认走 CI 翻译）→ 重建索引 → 有变更则 bot 提交推送 |
| `fetch-cf-gyms.yml` | 每天 20:47 UTC | 新赛列表、ID 补扫和题面回填，另补 ICPC/CCPC 历史记录。提交后分别运行两项 `verify`，两者均启用 `continue-on-error`，需查看校验报告确认缺漏。 |
| `fetch-luogu.yml` | 每天 02:13 UTC | 洛谷题库补库（P1000 起递增，`--target` 默认 3500，30 分钟）+ 比赛列表与题单（10 页 / 200 题 / 15 分钟）；题面为中文原文直接入库，不跑翻译，英文题交由每小时主管道 |
| `nowcoder-history.yml` | 每天 03:37 UTC | 牛客历史补齐：`--scan` 枚举历史官方赛 → `--times` 补开始时间 → `--statements` 补题面（`--budget` 默认 1500、`--minutes` 默认 45），断点续跑 |
| `ci.yml` | main 推送 / PR | Node 22 下执行 `npm ci`、`npm test` 和 `npm run build` |
| `archive-logs.yml` | 上述工作流结束或手动触发 | 归档作业文本日志至 `ci-logs` 分支 |

每轮定时抓取 CI 分页读取 Clist 后只更新一次 `data/clist.json`，失败保留上一份。快照随 Vercel 构建打包，比赛日历与首页未来比赛在本地筛选；首页会在现有页面与本机缓存立即显示后，向当前站点检查最新构建发布的比赛与 Clist 快照，有更新时重绘列表，无需直接请求 Clist 上游。

### 需要配置的仓库 Secrets（Settings → Secrets and variables → Actions）

| Secret | 值 |
| --- | --- |
| `TRANSLATE_BASE_URL` | OpenAI 兼容翻译端点（如 `https://your-llm-proxy.example.com/v1`） |
| `TRANSLATE_API_KEY` | `sk-…` |
| `TRANSLATE_MODEL` | 翻译模型名（当前 `gpt-6.1-sol`） |
| `CLIST_API_KEY` | [clist.by](https://clist.by) API Key（比赛日历） |
| `AI_PROXY_ALLOWED_HOSTS` | 可选：AI 转发额外放行的自定义服务商域名 |

命令行配置（`gh` CLI）：

```bash
gh secret set TRANSLATE_BASE_URL -b "https://your-llm-proxy.example.com/v1"
gh secret set TRANSLATE_API_KEY  -b "sk-…"
gh secret set TRANSLATE_MODEL    -b "gpt-6.1-sol"
gh secret set CLIST_API_KEY      -b "…"
```

## Vercel 部署

1. 仓库推送到 GitHub（`data/` 一并提交）
2. [vercel.com](https://vercel.com) → Add New Project → 导入仓库；Framework preset 自动识别 Next.js
3. `vercel.json` 已固定构建命令 `node scripts/build-index.mjs && node scripts/fetch-runtime.mjs && next build`；项目环境变量配置 `NEXT_PUBLIC_SITE_URL`（生产域名）；Clist Key 只需配置在 GitHub Actions，Vercel 不需要
4. Deploy —— 之后每次 CI 推送 `data/`，Vercel 自动重新构建部署

> 构建号 `X-AC-Build` 取自 Vercel 注入的 `VERCEL_GIT_COMMIT_SHA`，随每次部署变化——Service Worker 版本门卫据此识别过期缓存（见上文 PWA 章节），无需任何手动配置。

CLI 方式：

```bash
npm i -g vercel
vercel login
vercel --prod
```

## 翻译质量约定

`scripts/lib/llm.mjs` 中的系统提示词约束：

- 数学公式 `$…$` / `$$…$$` **逐字符保留**，代码块/行内代码不翻译
- Markdown 结构与段落顺序不变；小节标题按 OJ 惯例翻译
  （Problem Statement→题目描述、Constraints→约束条件、Input→输入格式、Output→输出格式、Note→说明）
- 输出严格 JSON（`titleZh` / `bodyZh`），解析失败时整体降级为译文文本，不影响管道
- 样例说明（`samples[].note`，AtCoder 的「Sample Output N」下方解释）单独一轮翻译
  （`NOTES_SYSTEM` → `{"notes": [...]}`，条数必须与输入一致），写在 `samples[].noteZh`，
  随题面语言模式（对照 / 中文 / 英文）展示

## 声明

题面与样例版权归 AtCoder / Codeforces / 牛客 / 洛谷及各出题人所有；中文翻译由 AI 生成，仅供学习交流。
`/ci` → 展开运行和作业 →「查看完整过程日志」读取 `ci-logs` 分支的 `jobs/<jobId>.log`，支持搜索、阶段筛选和用量解析。`archive-logs.yml` 在 CI 或四个抓取工作流结束后用自带的 `GITHUB_TOKEN` 下载 GitHub 已脱敏的输出并写入文本文件。该孤儿分支只存日志，因此在根目录带一份 `vercel.json`（`ignoreCommand: "exit 0"`），加上 main 的 `git.deploymentEnabled: { "ci-logs": false }`，保证归档 push 不会触发 Vercel 构建，也不会再报 `NEXT_NO_VERSION`。查看归档无需配置 Vercel 凭据。要补录旧运行，可执行 `gh workflow run archive-logs.yml -f run_id=<运行ID>`。GitHub 已清理或未生成的日志无法补录。可选的 `CI_LOG_READ_TOKEN`（仅本仓库 Actions: Read）只用于未归档日志的兼容回退。

CI 翻译会把逐次请求的服务商 `usage` 存入 `ci-log.json`，并写入作业日志的 `[ai-usage]` 行。缓存命中率为缓存命中的输入 token 除以该请求的全部输入 token；历史未记录、服务商未报告或输入为零时显示「未知」。
