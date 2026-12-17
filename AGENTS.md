# AGENTS.md —— Agent 开发指南

先读 §1–2 和 §4–5，按改动模块查 §3、§6–7。发现新的项目约束时同步更新本文。

**教程同步要求**：功能、交互、设置或布局变更必须同步更新 [`docs/GUIDE.md`](docs/GUIDE.md) 与 [`lib/guide-docs.js`](lib/guide-docs.js)（`/guide` 和 `/guide/[slug]`）。界面或交互改变时，在本地启动服务，运行 `node scripts/capture-guide.mjs`，核对 `docs/images/guide/` 和 `public/images/guide/` 两份相关截图。非默认端口用 `BASE_URL` 指定。

## 1. 项目速览

**AC 题库**自动抓取 AtCoder、Codeforces、Codeforces Gyms、牛客竞赛、洛谷五个平台的题目。
生产站点 <https://ac.yslsy.top>，仓库 <https://github.com/Sam5440/ac.isam.top>，
Next.js 15 App Router + React 19 + Tailwind 4 + Node 22，部署 Vercel。

`scripts/` 抓取并生成 `data/` 下的 JSON。Next.js 页面与 API 读取随部署发布的文件，无后端数据库。IDE、编译器和个人记录在浏览器中运行，翻译与 AI 可经站内 API 转发。

1. 开工前运行 `git status -sb`，检查工作树和暂存区。两种构建和 `npm run index` 都会写 `data/index.json`。若已有改动，用隔离副本构建，避免覆盖原文件。
2. `lib/pwa/sw-source.js` 用外层模板字符串导出 Service Worker。内部禁用反引号，修改后运行 §2 的两条 SW 检查和 §3.4 的回归。
3. `main` 是生产分支。部署后 SW 对照 `X-AC-Build` 处理旧页面缓存，详见 §3.4。

## 2. 命令速查

```bash
npm ci                 # 全新检出时按锁文件安装，Node 22.x（.nvmrc）
npm run dev            # predev 校验或下载 C++ 运行时，再启动 http://localhost:3000
npm run build          # 重建索引，检查或下载编译器运行时，执行 next build
npm run build:fast     # 同样重建索引并检查运行时，跳过公开题目和比赛详情的批量预渲染
npm run start          # 启动已构建的站点
npm test               # node --test "test/*.test.mjs"，浏览器检查另跑（§4）

# 以下命令会写数据或下载资源。使用已有快照开发时无需抓取。
npm run fetch:init     # ABC 10 / ARC 5 / AGC 5 / CF 10 / 牛客 10 场
npm run fetch:ci       # 本地增量预设，实际定时参数见 .github/workflows/fetch.yml
npm run translate      # 只补 AI 翻译
node scripts/backfill-judges.mjs --contests 30 # 按公开比赛时间补题型和非传统题检查器，复用 TRANSLATE_* 配置
npm run index          # 只重建 data/index.json
npm run normalize-ids  # 题目 id/文件名归一（Windows 安全字符集，幂等；加 --dry-run 只报告）
npm run runtime        # 只下载浏览器编译器运行时
npm run language-services # 按锁定依赖准备 clangd 与 BasedPyright，dev 和两种 build 均自动执行
npm run ext:pack       # 校验全平台对齐并打包本地开发版至 dist/dev/ac-bridge-extension.zip
npm run ext:pack:store # 生成符合 Edge Add-ons 商店规范的生产包与图标/宣传图至 dist/edge-store/，并同步手动下载包至 public/downloads/ac-bridge-extension.zip

# 私有化平台（加密题面，见 §3.6b）
node scripts/private-vault.mjs list                      # 已入库场次与密文体积
node scripts/private-vault.mjs verify                    # 校验结构，提供 VAULT_PASSWORD 时也校验解密
```

cf-gyms 有独立工作流，`fetch.mjs` 尾阶段也会调用题面回填：

```bash
node scripts/fetch-cf-gyms.mjs                # 增量（列表前3页新赛+ID补扫+题面，38min 预算）
node scripts/fetch-cf-gyms.mjs --mode problems  # 只跑题面 + 每轮推 200 个老 ID 补扫
node scripts/fetch-cf-gyms.mjs --mode verify    # 完整性校验（缺漏退出码 1；--repair 回填后复验）
node scripts/fetch-cf-gyms.mjs --mode status    # JSON 进度统计
node scripts/fetch-cf-gyms.mjs --mode problems --title-match 'icpc|ccpc' --since 2006-01-01 --no-sweep --fast-problems
node scripts/fetch-cf-gyms.mjs --mode attachments --shard 1/3 --minutes 110  # 整场题册 PDF 拆分
```

验证 SW 改动（两条都必须通过）：

```bash
node --check lib/pwa/sw-source.js
node --input-type=module -e "const {SW_SOURCE}=await import('./lib/pwa/sw-source.js'); new Function(SW_SOURCE)"
```

## 3. 架构地图

### 3.1 页面路由（app/，App Router）

| 路由 | 类型 | 内容 | 关键组件 |
| --- | --- | --- | --- |
| `/` | 静态 | 可配置仪表盘，个人记录来自本机 | `getHomeData`、`HomeDashboard` |
| `/problems`、`/api/problems` | 静态首屏 + 动态查询 | 平台、难度、关键词筛选，每页 50 题 | `ProblemsBrowser`、`lib/problem-query.mjs` |
| `/problems/[platform]/[problemId]` | 按需 SSG | 题目详情（含底部原站完整网页内嵌与提交） | `ProblemViewShell`、`ProblemStatementViewer`、`OriginPanel`、`AiFab`、`ProblemIde` |
| `/contests` | 静态首屏 + 动态查询 | 比赛列表（类型/站点筛选、关键词搜索，50条/页；筛选项在 URL 中） | `ContestsBrowser`、`lib/contest-query.mjs` |
| `/contests/[platform]/[contestId]` | 按需 SSG | 比赛详情 + 题目清单 | `ContestDetailsView` |
| `/contests/private` | 静态 | 私有化平台入口（加密场次 + 添加提示词 + 加密用法） | `PrivateHub` |
| `/contests/private/[contestId]` | SSG | 私有化比赛：输密码解锁后的题目清单 | `PrivateContestView`、`VaultUnlock` |
| `/contests/private/[contestId]/problems/[index]` | 强制动态 | 私有化题面（浏览器内解密后渲染） | `PrivateProblemView` |
| `/contests/sim/[contestId]` | 强制动态 | 自定义模拟赛详情、题单与统计（题单分享数据在 `#data=` 里）；静态段优先于 `[platform]` | `SimulatorContestView`、`SimTimer` |
| `/contests/sim/[contestId]/problems/[number]` | 强制动态 | 模拟赛专属题面，按题单序号切题并共用比赛计时 | `SimulatorProblemView`、`ProblemViewShell` |
| `/calendar` | 静态 | 比赛日历（读取 CI 的 Clist 快照） | `CalendarView` |
| `/history` | 静态 | 浏览历史（本机 IndexedDB/localStorage） | `HistoryList` |
| `/ci` | ISR 5min | 仓库级 Actions 按页同步近 60 天所有工作流，展开时读取 jobs/steps；`data/ci-log.json` 只补充主抓取产出 | `CiDashboard`、`lib/ci-actions.mjs` |
| `/simulator` | 静态壳 + 客户端题目核验 | 本地比赛列表、搜索分页、新建编辑和批量导入导出 | `components/simulator/Simulator.jsx`、`lib/sim-contest.mjs` |
| `/api/simulator/problems` | 动态 | 核验模拟赛题单并读取题面的抓取、翻译和评级状态 | `lib/data.js`、`lib/sim-contest.mjs` |
| `/ide` | 静态 | IDE 工作台 | `IdePage` → `IdeShell`/`Workbench` |
| `/guide`、`/guide/[slug]` | 静态 / SSG | 站内分级图文使用教程中心 | `GuideHub`、`lib/guide-docs.js` |
| `/settings` | 静态 | 设置（6 分区单页切换） | `settings/` 各分区 |
| `/api/mt/[channel]` | 动态 | 浏览器 MT 转发（deepl/youdao/caiyun/iflyrec） | `lib/mt-protect.js` 防滥用 |
| `/api/ai/proxy` | 动态 | AI 接口转发（混合内容降级 + 域名白名单） | `lib/ai-proxy.mjs`、`AI_PROXY_ALLOWED_HOSTS` |
| `/api/img` | 动态 | 题面图片同源代理（PDF canvas；HTTPS + 图床域名白名单） | `lib/image-proxy.mjs`、`lib/secure-proxy.mjs` |
| `/private/vault/[file]` | 预渲染 | 私有化密文信封（AES-GCM，服务端不解密） | `lib/private-data.mjs` |
| `/sw.js`、`/ac-build.json`、`/offline-manifest.json` | 预渲染 | PWA 基础设施 | — |

**原站内嵌面板**（`components/origin/OriginPanel.jsx` + `extensions/ac-bridge/`）的五条硬约束
（2026-12-08）：

1. **默认不加载原站网页**：`DEFAULT_ORIGIN_EMBED.autoLoad = false`，只有用户点「一键提交」/
   「填码进原站」/「打开原题网页」时才渲染 iframe（此前每道题都拉整页，带宽与渲染成本高）。
   改面板交互时别把 reveal 逻辑去掉，`e2e/origin-embed.js` 会校验「默认无 iframe、点提交后出现」。
2. **薄原语扩展 + 网页端适配器（v2.0.0）**：扩展包（`extensions/ac-bridge/`）不包含任何 OJ 业务解析或远程代码执行，只提供受白名单约束的固定原语（`FETCH`、`FILL_FRAME`、`FRAME_SNAPSHOT`、`SYNC_COOKIES`、`CONFIGURE_FRAME`、`GET_AUTH_STATUS`）；全部五平台适配器与人机验证判定在网页端 `lib/origin-adapters/`（`captcha.mjs`、`atcoder.mjs`、`codeforces.mjs`、`nowcoder.mjs`、`luogu.mjs`）完成，后续平台规则变更无需更新扩展。`OriginPanel` 在一键提交条下方渲染 `PlatformSyncBar` 展示五平台登录 Cookie 同步状态与官网登录入口（按钮名「刷新登录状态」，切回页面自动重新检测）。**任何情况下都不自动绕过验证码**。
3. **CF Gym 与 Codeforces 共用域名**：`platformByHostname(host, url)` 按 `/gym/` 路径区分，
   内嵌帧匹配（填码 / 一键提交挑帧）依赖它——只按 hostname 判断会把 gym 帧误判成 codeforces。
4. **三端扩展版本严格对齐与商店合规**：`extensions/ac-bridge/manifest.json` 的 `version`、`extensions/ac-bridge/src/config.js` 的 `EXTENSION_VERSION` 与 `lib/origin-bridge.mjs` 的 `LATEST_EXTENSION_VERSION` 必须保持一致（由 `scripts/pack-extension.mjs` 与 `test/origin-bridge.test.mjs` 守卫）；注意 `chrome.cookies` 权限按 Cookie 实际域与是否 Secure 校验 `manifest.host_permissions`，因此五平台除 HTTPS 页面权限外还需登记 `collectAllOriginDomains().cookieHostPatterns`（含牛客 `nowcoder.com` 与洛谷 `luogu.com.cn` 父域及 `http://` Cookie 权限，`content_scripts` 与 `FETCH` 仍仅限 HTTPS 原站）；`npm run ext:pack:store` 会剥离 `localhost` 权限、将 `STORE_BUILD` 置为 `true` 并审计零 `eval`/远程脚本；公开隐私政策位于 `/privacy/extension`。题目页与模拟赛题面页中
   `OriginPanel` 位于「题目信息」卡片下方，「题目信息」用 `@container` 自适应双栏。
   按 Edge 政策 1.2.4，Edge 版由 Partner Center 和 Microsoft Edge 加载项商店分发更新，网站不提供站外更新机制。题目页面板标题行与设置页扩展分区始终并排显示「Edge 商店安装 / 更新」与「手动下载扩展包」，已连接版本低于 `LATEST_EXTENSION_VERSION` 时显示版本对比、更新提示与变更列表。手动下载包位于 `public/downloads/ac-bridge-extension.zip`，由 `npm run ext:pack:store` 与商店包同步生成，必须与 `LATEST_EXTENSION_VERSION` 一致（`test/origin-bridge.test.mjs` 守卫）。商店包内仍不得含开发文档、`update_url` 或站外更新机制。
   所有构建（含开发版与商店版）默认开启 OJ Cookie 跨站兼容（`cookieCompat: true`）、DeepSeek Cookie 读取（`deepseekCookieSync: true`）及 DeepSeek 后台静默读取（`deepseekBgTab: true`）；Edge 商店上架说明与 `/privacy/extension` 提供中文/English/日本語三语「安装即知情」声明，并在弹窗与选项页提供独立关闭开关。题目页的 `data-login-prompt` 仅在用户主动关闭登录兼容后才触发弹窗；仅扩展弹窗和选项页可保存设置，网页消息不能代替用户修改开关。`chrome.storage.session` 记录本次提示，`chrome.storage.local` 保存不再提醒偏好。

5. **提交与评测分离**：提交前核对目标题目，牛客需交叉检查比赛题单与题面标识。`FILL_FRAME` 必须传本题 `submitUrl`。仅可靠的原站编号可关联判题，未知结果禁止自动重投。`lib/origin-submissions.mjs` 按平台、题号、独立流水持久化到 `ac-origin-submission-v1:`（仅设备本地，不进设置导出，不存代码和认证信息）；刷新只续查本题待判记录。回归运行 `node e2e/origin-submissions.js` 和 `node e2e/origin-nowcoder.js`，均使用模拟回执。

根布局 `app/layout.jsx` 的 `<head>` 有三样东西：`<meta name="ac-build">`、主题引导内联脚本
`THEME_BOOTSTRAP`、**百度统计**。百度统计的脚本标签必须真的出现在 HTML 源码里（百度
「代码安装检查」抓的是源码，客户端动态插入的 tag 它看不到），所以是
`<script async src={BAIDU_HM_SRC}>` 而不是 `next/script`；`window._hmt` 队列在同一
`<head>` 里先初始化。站内是客户端路由，`<BaiduAnalytics />`
（`components/BaiduAnalytics.jsx`）补报 `_trackPageview`：**用 History API
（pushState/replaceState + popstate）而不是 `usePathname`/`useSearchParams`**——
布局里的组件在「只改查询串」的跳转（题库翻页、切平台）时拿不到新的 searchParams，
会整批漏报（2026-11-25 浏览器实测；`history.pushState.name` 为空是 Next 自己的匿名
包装链回我们的函数，属正常）。首屏不补报（否则与 hm.js 自动上报重复），上报路径由
`lib/baidu-analytics.mjs` 的 `trackPath` 生成并丢弃 hash（模拟赛 `#data=`
分享载荷不进统计）。换站点标识只改 `lib/baidu-analytics.mjs`。

`app/error.jsx` 与 `global-error.jsx` 是最后防线，不要移除。错误边界的三件事
（2026-11-17 起，见 §3.4）：

1. **归类**：消息经 `lib/error-classify.mjs`（纯函数，有单测）分成
   `stale`（旧构建残留：`ChunkLoadError` / `reading 'call'` / Safari 的
   `Importing a module script failed.` / 旧 chunk 被 404 成 HTML 的 MIME 报错…）、
   `server`（RSC 渲染期异常）、`unknown`，文案各自不同；
2. **自愈**：页面 HTML 里的 `<meta name="ac-build">`（`app/layout.jsx` 注入，值来自
   `lib/build-id.mjs`）与线上 `/ac-build.json` 不一致 → 删掉「本页」缓存条目并
   `location.reload()` 一次（`sessionStorage['ac-stale-reload']` 按构建号去重，
   与 `PwaRegister` 共用同一键）；
3. **出口**：主动作是「刷新页面」（旧版是 `reset()` 原地重渲同一棵坏树，对缓存引起
   的错误无效），另有「清理页面缓存并刷新」（只删 `ac-pages`/`ac-shell`，
   保留离线题库 `ac-assets` 与编译器运行时）与折叠的「排障信息」。

### 3.2 服务端数据层

- 非传统题的 `check(input, expected, actual)` 通过时返回 `true`，拒绝时返回 1–300 字的中文原因，源码包含中文注释。`JUDGE_SHOW_REASONS=0` 在构建时关闭原因显示。`checkedResult` 将检验通过的不同输出计为通过，同时保留 `textVerdict` 和原始差异用于展示。

- 公开题的 `judge` 保存题型、原文与样例指纹和非传统题检查器源码。索引只带 `judgeType`。抓取后优先处理新题和变更题，主抓取还会重试最近 30 场，每轮默认最多 60 题，`JUDGE_LIMIT=0` 可关闭自动生成。检查器只在 QuickJS 中运行，浏览器端由独立 Worker 加载外置 WASM（单文件版的二进制转义可能被生产压缩破坏）。变更后在生产构建上跑 `node e2e/sample-checker.js`。

- 公开题的切题条使用 `getContestNavigation`，从同一份摘要索引按平台与题号取数据，避免逐题读取整场题面。当前题的 `getProblemWithReuse` 结果也传给 `ProblemIde`，仅当平台和题号匹配时复用。
- `ProblemMetaCard` 的「出现时间」取原比赛 `startTime`（公开题 `contest`、模拟赛 `entry`、私有题解锁后的 `payload`），用 `formatDateTime` 显示北京时间。无可靠时间时显示「暂无记录」，不使用抓取、入库或模拟赛计时替代。
- 「提交 Issue」只预填「题目有误」草稿。`lib/problem-issue.mjs` 从公开原题构造链接，禁止附加模拟赛别名、题单或 URL 片段；私有题仅用路由参数构造无密码地址，不传解密数据。
- `lib/data.js` 按需读完整题面，`lib/problem-index.js` 读取 `data/index.json`。题库首屏与 API 共用 `queryProblems`。比赛首屏与 API 直接使用 `lib/contest-data.mjs` 的 `getContestPage`，避免函数包追踪全部题面。索引和各平台 `contests.json` 按 `mtimeMs:size` 缓存，比赛排序也按快照复用，不要原地修改缓存数组。
- 两个列表通过 `components/usePagedQuery.js` 统一处理 URL、取消请求与重试。只有键入关键词时防抖，原始输入与规范化查询键分离，相同键不得中断在途请求。页码钳制只替换当前历史条目。
- 同页点击顶栏「题库」或「比赛」时，Next.js 不会重新挂载列表，也不会触发 `popstate`。`SiteHeader` 的 `onNavigate` 通过 `resetCurrentList` 让已挂载的列表清空筛选并保留后退记录。回归见 `e2e/site-shell.js`。
- `scripts/build-index.mjs` 按 `lib/platforms.js` 的 `PLATFORMS` 汇总五个平台。`stats.byPlatform` 记录规模，`problems` 是全量摘要。`recentProblems` 按比赛时间排序，`recentFetchedProblems` 按抓取时间排序，最多 200 条。后者缺失时回退扫描题面，空数组表示没有记录。两条路径共用 `lib/recent-problems.mjs`，重建用 `npm run index`。
- 题目记录字段：`id/platform/index/title/titleZh/statementMd/statementZhMd/samples/
  timeLimitMs/memoryLimitMb/tags/difficulty/translateModel/reuseOf?`，以及样例说明
  译文的题级元数据 `noteTranslatedAt/noteTranslateModel`。
- `samples[]` 结构：`{input, output, note?, noteZh?}`。**AtCoder 的样例说明挂在
  「Sample Output N」小节末尾，抓取时被摘进 `samples[].note`，不在 `statementMd`
  里**——所以题面翻译管线覆盖不到它，必须走独立的「样例说明翻译」阶段（2026-11-17
  起：`scripts/fetch.mjs` runTranslate 第 3 段 / `scripts/translate-web.py --notes`），
  队列口径由 `lib/sample-notes.js` 统一（有实质 note、无 noteZh、`language !== 'zh'`）。
  渲染在 `components/SamplesSection.jsx`，随 `useProblemLang` 的 en/zh/both 模式切换。
  `reuseOf`（cf-gyms → codeforces 原题）在题目页渲染时合并原题面——见
  `lib/data.js` 的 `getProblemWithReuse()`，题目页、单题 API 和模拟赛核验共用此入口。
- `outputFileTracingIncludes`（next.config.mjs）按路由声明 data 文件依赖——**新增读
  data 的路由必须同步加**，否则 Vercel 函数里缺文件。
- `data/metadata.json` 在构建期由 `scripts/build-index.mjs` 从索引摘要生成。题目与比赛
  详情路由明确保留按需题面文件；schema v1 的动态模拟赛核验回退需要逐题文件。Next.js
  将部分静态预渲染路由的 trace 合并，因此不能把静态 HTML/JSON 路由 `.nft.json` 的题面数
  当成部署函数依赖；以实际预渲染 `.html`/`.body` 为产物边界。动态的 schema v2 模拟赛 API
  必须只追踪摘要。两种构建末尾都执行 `scripts/check-build-traces.mjs`，纯函数回归在
  `test/build-trace-check.test.mjs`；修改 `outputFileTracingIncludes` 时同时检查实际部署路由。

### 3.3 客户端状态与设置（最大的一致性约束）

主设置存储于 `localStorage['stmt-settings-v1']`，由
`components/settings.jsx` 统一管理：

- `DEFAULT_SETTINGS`（~L69）是唯一事实来源；读取时经**逐字段迁移/归一化**（旧键
  `stmt-lang`、旧 `ai`/`chat` 字段迁移进来）。**新增设置项必须同时改三处**：
  1. `DEFAULT_SETTINGS` 加默认值；
  2. `loadSettings()` 里的归一化逻辑（容忍缺失/旧格式，绝不信任存储内容）;
  3. 对应分区 UI（`components/settings/` 或 compiler 分区）。
- 消费方：`useSettings()` Context；题面语言用 `useProblemLang(platform)`（牛客有独立
  「默认翻译」开关）。
- 译文样式定义与校验在 `lib/translation-style.mjs`（纯模块），视觉库在
  `app/translation-style.css`；`TranslationBlock` 把统一设置应用于题目标题、译文
  及样例说明。译文效果保存在 `zhStyle.presets` 数组中，可组合下划线、边框/背景和
  文字效果；同一互斥组（如下划线类型）再次选择会替换旧效果，「无」清空全部效果。
  译文经 `renderRich(..., { translation: true })` 标记纯文本，代码、公式、图像与来源
  标签不会被样式覆盖；样式测试在 `test/translation-style.test.mjs`，浏览器回归在
  `e2e/translation-style.js`。
- 设置导出/导入由 `lib/settings-io.js` 管理。新增 localStorage 键时区分设置和设备数据，只有 `SETTING_KEYS` 中的设置参与导出。导出内容可能含 AI 配置，测试使用模拟存储，不把真实备份放进仓库或日志。
- 键位规划（勿新增前缀冲突）：
  - `stmt-settings-v1` 全部站点设置 / `stmt-custom-themes-v1` 自定义主题
  - `ysc-cp-settings-v1` 编译器偏好 / `ysc-cp-draft-<problem>-<lang>` 代码草稿
  - `ysc-vec-mdppy-i6` IDE 侧栏布局（含嵌入题目页的 `compact`）/ `ysc-tbs-kqmwjz-r9` IDE 已打开标签 / `ysc-uia-qznhxe-b3` IDE 界面偏好（Markdown 模式与分屏、展开的文件夹、最近文件）——均为设备本地数据，不进设置导出
  - `stmt-chat-sessions-v1-<scope>` 站内 AI 多会话（`lib/chat-store.js` 从 `stmt-chat-v1-<scope>` 迁移旧单会话数组）；`stmt-chat-group-v1-<scope>` 题名、平台与 DeepSeek 本地书签。`scope` 为题目 ID，未绑定题目用 `global`。清空本机对话时覆盖这三种键。
  - `stmt-chat-float-v1` AI 浮窗位置与尺寸（`ChatWindow`）；与会话、书签一样属于设备数据，不进设置导出。
  - `ac-deepseek-opened-day-v1` 当天是否主动打开过 DeepSeek 官网的本地日历日期 `YYYY-MM-DD`（`lib/deepseek-login-prompt.mjs`，设备本地数据，不进设置导出）
  - `ac-simulator-contests-v1` 模拟赛定义与本机计时（设备本地数据，不进设置导出）
  - `ac-private-unlock-v1` 私有化平台「记住 30 天」的密码（设备本地数据，不进设置导出）
  - IndexedDB：MT 翻译缓存（`lib/zh-store.js`）、编译运行时（Cache API）
- 主题：`lib/themes.js` 模板主题 + `<html>` 上 `data-theme`/`dark`/`eink` 类。首帧防
  闪白靠 `app/layout.jsx` 的 `THEME_BOOTSTRAP` 内联脚本（服务端生成）——改主题机制时
  两侧必须同步。`SettingsProvider` 读取本机配置后才能同步主题和自定义 CSS，手动模式不写 IDE 配色。全局设置只从 `lib/home-config.mjs` 引入首页校验，避免通过 `lib/home-layout.mjs` 把 HTML 解析器带入所有页面。

模拟赛定义、总计时、每题用时与完成状态保存在 `ac-simulator-contests-v1`，
`useSimContest` 在详情和专属题面之间同步。分享链接的 `#data=` 只携带比赛定义，
接收者独立保存计时；旧 `/simulator` 分享链接仍可导入编辑。分享有两种编码：
默认百分号编码 JSON，`shareMode: 'base64'` 时改用 Base64URL（只含字母数字与 `-_`，
避免短链接服务破坏 `%`/`+` 等字符）；`decodeSimShare` 自动识别两种格式并容忍一次性
百分号重编码。模式随比赛保存在本机，比赛内切题沿用同一模式。题目用 `platform:id`
和重复出现次数生成状态键，题面导航则用题单序号区分重复题。暂停后修改题单时，
`reconcileSimProblems` 按原题、别名和分值迁移状态；导入同 ID 的比赛生成新 ID，
导出运行中的比赛按导出时刻结算并暂停。右侧平均评级只计算有数值评级的题目。
题目显示标签为「位置编号 + Excel 列名式字母」（1A、2B…、27AA），由 `simProblemLabel`
生成；排序（`sort: { by: 'original'|'time'|'difficulty', dir: 'asc'|'desc' }`）保存
在比赛定义里并随分享链接携带，`orderSimProblems` 返回 `{ problem, sourceIndex }`——
`sourceIndex` 始终是题单原始下标，题目链接/计时键/编译器草稿都不随排序改变；缺少
原比赛时间或难度评级的题恒排最后。`/api/simulator/problems` 返回 `startTime`
（该路由的 `outputFileTracingIncludes` 必须包含 `./data/*/contests.json`）。
模拟赛编译器按题单序号选题，草稿与自定义样例按 `platform:id` 存储。`problems/layout.jsx` 中的 `SimulatorProblemSession` 按比赛常驻，共享核验结果和当前题面。整批链接用 `simContestLinks` 编码一次。切题或退出时先按原键保存待写入内容。端到端回归为
`node e2e/simulator-flow.js`（可设 `BASE_URL`），纯逻辑测试在 `test/sim-contest.test.mjs`。

首页布局（`/settings#home`）只用主设置键，点击「保存布局」才写入模式 `homeLayoutMode`、可视组件 `homeWidgets` 和高级 HTML `homeLayout`。组件按优先级排列为 `{ id, type, params, w, h }`，可重复类型，不存坐标。读取与导入都走 `lib/home-grid.mjs` 的 `normalizeHomeConfig`。无显式模式时，非经典的合法旧 HTML（含空字符串）继续用 HTML。无旧自定义内容则用 `DEFAULT_WIDGETS` 的五个组件。空数组是有效布局。

编辑画布用 `packWidgets`（行优先找首个能容纳整个矩形的空位），首页则用 `packMasonry` 按实际内容高度放入当前较短列；窄屏只收拢显示列数，不改存储尺寸。新增可视组件时同步登记 `CATALOG` 的参数白名单、编辑器图标及首页 `WidgetNode` 映射。设置页下方的 `HomeLivePreview` 通过 `/api/home` 取构建期首页数据，并把当前草稿传给同一个 `HomeDashboard` 渲染，不能再用无数据的示意图代替；HTML 仍经过 `parseHomeLayout`。浏览器回归：`node e2e/home-layout-visual.js`、`node e2e/home-widget-grid.js` 与 `node e2e/home-presets-visual.js`（可设 `BASE_URL`）。

桌面默认四列，新组件占两列、高度按类型，画布随最下方组件伸缩，不设固定视口高度。列表组件的 `params.limit` 由高度自动匹配（`height * 2 - 1`，最高 15 条），`createWidget` 与指针/面板共用的 `resizeWidget` 都会同步条数，编辑器不再提供手工条数输入。读取旧设置会按已存高度重算，切换屏宽不重算；「恢复默认四列布局」只替换可视草稿。

手机回归 `node e2e/mobile-layout.js`（支持 `BASE_URL`）覆盖 320 / 390 / 430px。顶栏「更多」在手机上按顶栏而非触发按钮定位；设置行的多个操作允许换行，首页编辑器底部操作栏与语言浮钮需分别可点。

手机单列首页按内容自然高度纵向排列；多列首页由 `ResizeObserver` 测量每个模块的实际高度，再用绝对定位紧凑补位，避免长列表通过共享网格行把其他列的后续模块推远。所有小组件禁止单独滚动条。编辑器仍使用固定行高网格。检查稀疏列表时要量末条内容到下一模块的距离，只检查页面宽度会漏掉大段留白。

`e2e/home-presets-visual.js` 会按 `CATALOG` 与允许的宽高枚举组件，在 639/640、1023/1024 和 1440px 测量。`test/home-grid.test.mjs` 用固定种子检查跨列回填：每次放置时，任何更高且尺寸足够的空位都不应被跳过。

### 3.4 Service Worker / PWA

- HTML 与 RSC 并发切页共用在途构建号探测。成功的网络响应直接交给页面，副本通过 `event.waitUntil` 后台写缓存。慢缓存、换版与离线回退回归见 `test/sw-runtime.test.mjs`。

源码 `lib/pwa/sw-source.js`（字符串）→ `app/sw.js/route.js` 注入
`__AC_SW_VERSION__`（构建时间 + commit SHA）→ 预渲染 `/sw.js`。缓存桶：
`ac-shell`（首页壳）/ `ac-pages`（页面+RSC）/ `ac-assets`（`/_next/static`）/
`ac-runtime`（编译器 WASM）/ `ac-imgs`（牛客图床）。

**导航版本门卫**（2026-11-14，根治「用户偶发看到旧版界面/旧设置弹窗/翻页失灵」）：

- `next.config.mjs` 全站注入 `X-AC-Build` 响应头（= `VERCEL_GIT_COMMIT_SHA`）；
  `app/ac-build.json/route.js` 是轻量探测端点。
- `navigationHandler`：缓存命中时先 `getBuild()`（TTL 5min + 800ms 超时，离线零等待）
  → 缓存构建号 ≠ 线上（含无版本头的存量旧条目）→ **网络优先**、失败回退缓存；
  一致或探测失败 → 照旧 SWR 秒开 + 后台 revalidate。
- **`rscHandler` 同样有门卫**（2026-11-17 补）：`_rsc` 缓存键只是几个请求头的哈希、
  与构建号无关（Next 15 的 `setCacheBustingSearchParam`），部署后同一链接算出的 URL
  不变 → 旧构建的载荷必然命中。现在缓存载荷的 `x-ac-build` ≠ 线上 → 网络优先
  （失败回缓存），并且 `revalidate(req, servedBuild, event.clientId)` 带上 servedBuild
  ——RSC 路径也能触发 `AC_STALE_RELOAD`（旧实现的 `revalidate(req)` 让它永远不触发）。
- **探测失败不再长时间盲判**：`getBuild()` 的 catch 只把已知值顺延
  `BUILD_RETRY_TTL`（60s），旧实现每次失败都顺延满 `BUILD_TTL`(5min)，网络抖动时
  会连续五分钟把旧构建当成「线上最新」。
- `revalidate()` 发现秒开页属旧构建 → postMessage `AC_STALE_RELOAD` →
  `components/PwaRegister.jsx` 按 sessionStorage 构建号去重后 `location.reload()`
  一次（防循环）。**最后一道防线是错误边界自愈**：页面 `<meta name="ac-build">`
  与 `/ac-build.json` 不一致时 `app/error.jsx` 会删掉本页缓存条目再重载一次
  （见 §3.1）；手动出口「清理页面缓存并刷新」只删 `ac-pages`/`ac-shell`。
- 改 SW 的检查单：① 无模板字符串；② `node --check` + `new Function` 通过；
  ③ `test/sw-build-guard.test.mjs` 跑过；④ 离线回退路径仍然可用（门卫网络失败要
  回缓存，不能白屏）；⑤ 缓存桶名不随版本换（换桶会清掉用户离线题库）。

其它 SW 要点：RSC 离线未命中 307 回整页导航（绝不能把 503 HTML 当 flight 载荷）；
`pruneAssets` 用 `asset_refs__` 保护仍在被引用的 chunk；`activate` 不删
`compiler-runtime-v1`（用户手动下载的运行时）。编译器 worker 与 `/compiler-js/*` 依赖
使用 `<meta name="ac-build">` 的 BUILD_ID 版本查询串；SW 预取键、主线程 Worker URL、
C++ 的 bridge/shared 必须同版本，离线依赖固定 `ac-runtime` 桶里的精确 URL。不改变桶名，
保留已缓存的旧 worker 以服务旧页面；更新 WASM 时按 §3.6 的显式运行时下载策略另行处理。

### 3.5 题面渲染链

`statementMd`（英文）+ `statementZhMd`（中文）→ `lib/statement-segments.js`
`pairSegments()` 按段配对（`splitBlocks` 会跟踪公式状态，跨空行的大公式不切段）→ `ProblemStatementViewer`（来源芯片/浮标）→
`StatementBody`（marked + KaTeX + highlight.js；`MathPre`/`math-detect.js`
先探测公式再决定渲染路径；`img-dedup.js` 去掉中英段重复图片）。样例渲染
`SamplesSection`（支持 LaTeX，复制原始文本）。改动这条链注意： KaTeX/highlight
客户端运行时（`KatexRuntime`/`HighlightRuntime`）是全局挂载的，别在页面里重复初始化。

**数学处理全在 `lib/render.js` 的 `renderRich`（2026-11-17 重构，改动前先读文件头）**：
公式被抽成惰性 token（`<code class="zs-math">`），客户端 `KatexRuntime` 再换成 KaTeX，
服务端只输出 token。抽公式的顺序本身就带语义，别随意调换：

1. fenced/`inline code` 先进 token —— 但**单反引号里的成对 `$…$` 会被切出来**单独渲染
   （CF 交互题把输出格式写成行内代码，公式得能显示；围栏代码块与 `<pre>` 一律不动）；
2. 丢弃 `\style{opacity:0…}` 这类不可见 TeX（CF 愚人节题的隐藏提示）；
3. 兼容 CF 源码级 `$$$`/`$$$$$$`；交互表这类 `$ / $$` 紧跟 `\begin{env}` 的块先按
   「找配对 `\end{env}` + 同种收尾定界符」整块抽出（1552h 体内夹着行内 `$`、1060h 定界符
   写成单个 `$` 却跨空行），再处理 `$$…$$`（只认块边界，行内降级为行内公式）；
4. 严格行内 `$…$` → 宽松行内（容忍定界符内侧空白，带金额/CJK/跨段/跨句守卫）→
   **裸 TeX 抢救**（定界符彻底丢失的历史数据，按「不含空格的长命令 + 括号/单词边界」包回 `$…$`）
   → **裸下标/上标抢救**（只剩 `p_i`/`t_{k}`/`c_{i,j}`/`10^9` 这种没有 TeX 命令的公式片段，
   全库曾有 165 个题面直接显示下划线原文；带「不跨空格 + 标识符/文件名/URL/代码段/纠 ext」守卫）；
5. 最后一遍清掉配不成对的 `$` 残标。

所有公式内容统一过 `decodeMathEntities`（`&lt;` 这类实体）+ `fixDoubleEscape`，
非 ASCII 数学字形（U+1D400 区）的「字形 + ASCII 孪生」重复会被折叠成一份。

**体检脚本**：`node scripts/audit-statement-render.mjs`（`--list N`/`--only cf-gyms`/`--json`）
把全库题面渲染一遍，统计「渲染后仍能看到裸 TeX / 字面 `$` / 字形重复 / 未解析占位符」——
动渲染层或改抓取解析后跑一次，数字应只降不升。

**XSS 最后兜底**：所有 HTML 出口——包括 MT/AI 译文这类绕过正常管线的入口——最终
都过 `lib/render.js` 的 `sanitizeRichHtml`（parse5 白名单重建，URL 解码后校验协议）。
新增任何「用户/外部内容进 DOM」的入口时，确认它也被这条链覆盖。PDF 题面经
AI 整理生成的静态 `<svg>` 配图在 `renderRich` 中先行隔离再包裹为 `<figure class="stmt-svg">`，
同样必须经过 `sanitizeRichHtml`（放行静态几何/渐变/marker/text 元素与安全颜色/坐标属性，
拦截 `<script>`/`<foreignObject>`/`<image>`/动画标签、`on*` 事件与外链 `url(...)`）；
`splitBlocks` 追踪 `inSvg` 防止多行 `<svg>` 被空行拆段，`lib/img-dedup.js` 的
`extractVisualKeys` / `dedupVisuals` 负责对照模式下的同图与同指纹 SVG 去重。

### 3.6 编译器与 IDE

- 同一入口内新运行先终止旧 Worker，旧回调不得更新新任务。独立 IDE 的右侧样例对拍与底部终端是两个独立运行通道：各自持有 C++/Python Worker、状态、输入回调和错误展示，可以并行；样例重跑/停止不得终止终端，终端重跑/停止不得终止样例。`lib/task-scheduler.mjs` 按 channel/lane 统一取消、超时、重试与清理，后台补全和自动检查不得抢占前台任务。运行 `node --test test/task-scheduler.test.mjs test/compiler-worker-client.test.mjs`、`node e2e/compiler-restart.js` 和 `node e2e/compiler-parallel.js` 验证取消、并行隔离、重启与真实 C++ 输出。

- `ProblemNavigation` 在根布局跟踪已经显示的题目，`ProblemViewShell` 传入 `motionGroup` 与显示顺序 `motionPosition`。切题只对 `[data-problem-card]` 播放动效，禁止移动整个页面、固定竖条、计时器或 IDE。返回上级只淡入 `main`，不要覆盖浏览器滚动恢复。减少动态效果和墨水屏跳过动效。
- `ProblemIdeHost` 跨题保留 Monaco，注册、分栏尺寸和退出清理要在绘制前完成。`#compiler-dock-root` 为空时不占宽度，只有手动开合才需要过渡。切换文件和卸载要写回正在防抖的草稿。
- 模拟赛的 `CompilerDock` 首次展开才挂载 Monaco 和检查运行时，收起后保留实例。手机初始收起不写回 `panelOpen`。`CompilerDock` 自己注册代码读取器，普通 IDE 由 `CodeEditor` 注册。题目相关的代码读取传入 `platform:id` 校验绑定，避免手动跨题切换时读错代码。
- IDE 工作区破坏性文件操作统一经过 `lib/ide-save-queue.mjs` 按路径串行写入。重命名/移动/删除必须先写入在途草稿并在持久化失败时取消结构操作；Monaco / Markdown 编辑器须对受影响路径设只读，避免异步刷新与编辑交错。`lib/ide-file-operations.mjs` 保留目录树共享读取与原子冲突检查；回归使用 `node e2e/ide-file-operations.js`。
- `createIdeProblemLoader` 只缓存最近 32 条公开题，私有题永不缓存；在途同键合并、页面显式题面优先。改容量、迟到请求处理或 IDE 题面加载时运行 `node --test test/ide-problem.test.mjs`。
- `components/compiler/CompilerDock.jsx`：题目页悬浮台。运行时 C++ 走
  `/compiler/*`（构建期下载，`scripts/fetch-runtime.mjs`），Python 走 Pyodide CDN。
- `lib/compiler/*` 全是**纯模块**（window 缺失时降级），`node --test` 直接可测——
  新逻辑写进 lib 而不是组件里。
- COOP/COEP（`credentialless`）在 `next.config.mjs` 全站设置，交互运行依赖
  SharedArrayBuffer——别删。
- `components/ide/`：独立 `/ide` 工作台（Workbench 布局、文件管理、zip 导入导出、
  终端、CiLogPanel 联动 /ci）。与 CompilerDock 通过 `lib/editor-bridge.js` /
  `lib/ide-bus.js` 通信。
- **`/ide` 铺满整个视口**（2026-12-01）：非嵌入模式不再有 `max-w-[1600px]`、外边距
  与圆角，铺满由 `app/globals.css` 的 `body:has(.ide-fullbleed)` 规则接管——
  `site-shell` 钉死 `100dvh`、`main` 变 flex 且取消 `max-w-6xl`/内边距、
  `.ide-fullbleed` 用 `flex:1` 填满，页脚在 `/ide` 下隐藏（否则多出一条滚动条）。
  `IdePage` 的 `shellStyle.height` 因此写 `100%` 而不是 `calc(100dvh - 3.5rem)`：
  header 有 1px 下边框，硬减 3.5rem 会让页面溢出 1px。题目页内嵌与模拟赛分栏
  不走这条规则，别把两侧样式混用。
- 运行语义：C++ 只对「运行」阶段计时，编译/链接走独立硬上限
  （`COMPILE_HARD_CAP_MS = 180s`）；wasm 无法从外部抢占，**超时/停止 =
  `terminate worker`**；交互运行 = SharedArrayBuffer + `Atomics.wait` 阻塞喂 stdin。
  Python worker 必须是 **module worker**，别改成经典 worker。
- **编辑器只有一个实现**：题目页 IDE（`ProblemIde` → `IdePage`）、模拟赛题目页
  `CompilerDock` 与 `/ide` 都用
  `components/compiler/CodeEditor.jsx`（Monaco 0.58），补全/签名/hover/格式化/AI
  ghost 全在这一个文件里注册；两处要一致的行为改这里，别在 IDE 侧另写一份。
- 三处编辑器共用 `components/compiler/useCodeAnalysis.js`。`cp.languageMode` 默认 `enhanced`，通过 `lib/compiler/language-service.mjs` 在独立 Worker 中运行 clangd WASM 或 BasedPyright，按当前文件版本同步 LSP。`light` 和引擎不可用时的临时回退复用空闲的终端或模拟赛 Worker。两条自动检查路径互斥，`cp.autoCheck=false` 停止两者。只在增强服务就绪、编辑器可见且空闲时测量输入到下一帧的延迟，20 秒内独立卡顿三次才提示，禁止自动改偏好。
- C++ 的 `cppOptimization` 默认 `O0`，可选 `O1`、`O2`。clangd、Clang 检查、补全、预编译头、终端、样例和 AI 运行沿用同一等级。`cppPrewarm` 默认开，只准备工具链和标准库头。`predictiveCompile` 默认关，开启时仅在当前文件自动检查无错误、空闲后完整编译，不执行。卡顿时暂停准备任务，前台可抢占。未改动的初始模板跳过准备任务。
- `public/compiler-js/cpp-worker.js` 的工具链版本与 `scripts/fetch-runtime.mjs` 的运行时提交同步更新。仅标准库 `bits/stdc++.h` 的 PCH 按工具链、头文件及参数写入 `ac-compiler-pch-v1`（最多三份，单份上限 40 MiB），读取校验 SHA-256。`lib/compiler/cpp-client.js` 仅在当前页面缓存至多四份匹配完整源码、工具链和参数的 `WebAssembly.Module`。每次运行创建新实例，不共享程序状态。回归用 `node e2e/compiler-settings.js`、`node e2e/compiler-cache.js`、`node --test test/compiler-pch.test.mjs test/compiler-worker-client.test.mjs`。测速见 `docs/COMPILER-BENCHMARK.md`。
- 诊断绑定文件、源码、服务和语言版本。`diagnostics` 为一基行号、零基 UTF-16 列，`endCol` 右开，界面显示列号要加一。`all` 保留编译器原始坐标。语义候选与签名、悬浮提示映射在 `lib/compiler/monaco-language.mjs`。生产站回归用 `node e2e/language-services.js`、`node e2e/language-python.js`、`node e2e/language-offline.js` 和 `node e2e/compiler-analysis.js`。
- `/language-services/` 由 `scripts/prepare-{clangd,pyright}.mjs` 生成，按版本路径在 `ac-runtime` 缓存，按需加载。改 Worker、依赖或胶水时同步升级引擎的资源目录版本，核对许可证、clangd 脚本校验值及 WASI 头文件路径。离线切语言还依赖 Monaco 初始化时预加载的 C++ 和 Python 高亮模块。
- **补全的数据层在 `lib/compiler/completions.js` 和 `lib/compiler/local-symbols.js`**（纯表 + 纯函数，可单测）。
  成员访问（`.` / `->`）的静态表**按接收者类型过滤**：`CPP_CONTAINER_MEMBERS`
  是「容器 → 合法成员 label」白名单，`cppReceiverMembers()` 从光标前的可见声明中
  猜变量声明类型（`queue<int> q` → queue），推不出来就回整表——**这是有意为之**
  （宁可多给也不错给：`queue` 曾经能补出 `push_back`）。白名单里的 label 必须
  真实存在于 `CPP_MEMBERS`，有单测守着（`test/compiler-completions.test.mjs`）。
  增强模式收到语义结果后替换通用成员表，轻量模式用 clang `-code-completion-at` 异步合并。
- **Monaco 的整行复制/剪切是自己接的**（`CodeEditor.jsx` 的 `installLineClipboard`）：
  编辑器容器**捕获阶段**监听 `copy`/`cut`，空选区时写剪贴板并删除整行，有选区
  一律放行。别依赖 Monaco 的 `emptySelectionClipboard`（默认值按内核判断，行为
  不稳）。区块计算在 `lib/compiler/line-clipboard.js`（纯函数 + 单测）。
  踩坑记录：Monaco 的 ITextModel **没有 `getLines()`**（那是 `getLinesContent()`），
  用错会让 copy 事件抛异常、连默认复制一起废掉，而且异常在事件里不显眼。
- **题目页 IDE 是 /ide 的嵌入复用**（2026-11-25）：`components/ide/ProblemIde.jsx`
  把 `IdePage embedded` 放进 `#compiler-dock-root` 的右半屏（`body.problem-ide-open`
  覆盖 `--compiler-w: 50vw`，复用 `body.compiler-open` 分栏动画；移动端沿用
  `compiler-cover-mode` 全屏）。模拟赛题目页仍用 `CompilerDock`，别把两套入口混用。
  题目区与 IDE 中间的分隔条复用 `CompilerDock` 的 `.compiler-resize-w` 手柄：
  拖动/双击复位/键盘微调都把 px 宽度**内联写到 `body`** 的 `--compiler-w`（覆盖
  `body.problem-ide-open` 的 50vw；写 `<html>` 会被 body 规则压掉），钳制范围
  360～(innerWidth-320)。
  `IdePage` 收到 `problemSeed` 时会调 `lib/problem-workspace.mjs` 自动建
  `<比赛编号>-<名字>/<题号>.cpp|.py` 与同名 `.md`（只补缺，不覆盖用户内容）——
  **一场比赛只有一个目录**，同场全部题目都在里面；没有比赛归属的题目落到
  `未归属比赛/`，文件名带平台前缀。**代码文件写入 `cp.templates[lang]` 默认模板**
  （设置里可改；存量空白文件也补写），并把样例绑定到代码文件。每次进入题目页都会
  把该题文件移到标签栏最左、设为置顶（`pinnedPath`）并打开。
- **目录级绑定清单 `workspace.json`**（`lib/ide-bindings.mjs`，format
  `ac-ide-bindings` v1）：每个公开比赛目录一份，`files: { 文件名: { problem,
  samples, chat } }`，记录文件↔题目、样例、这道题的 AI 对话。它是纯文本，随
  「下载全部 ZIP」一起导出；挂载时只补本地缺失的绑定，不覆盖用户已有数据。AI 对话
  通过 `storage` 事件 + `ysc-chat-saved` 自定义事件（1.5s 防抖）镜像进来。
  从 `readWorkspace` 快照恢复样例。切题时只写绑定发生变化的目录，比较时忽略清单时间戳，保留各目录自己的比赛信息。用 `node e2e/navigation-workspace.js` 检查无关目录的单条读写。
- **旧「一题一目录」自动合并**（`lib/ide-folder-merge.mjs`，纯函数 + 单测）：
  旧目录名是 `<比赛id>-<比赛名>-<题目id>`，启动时按每个目录 `workspace.json` 的
  `contest` 元数据算出目标名并合并（幂等）。合并时**文件重名加 `-2` 不覆盖**，
  多个旧目录的 `workspace.json` 会并成目标目录唯一的一份（不是 `workspace-2.json`）；
  样例绑定（localStorage）与标签栏路径同步改写。没有清单的目录一律不动。
- **标签栏**（`components/ide/TabList.jsx`，横排/竖排共用）：按路径取稳定色相
  （`pathHue`）做相邻色差、长名换行、右键「置顶 / 关闭其他 / 关闭全部 / 关闭左（上）
  侧 / 关闭右（下）侧」。竖排开关与自动换行存 `ysc-cp-settings-v1` 的
  `verticalTabs` / `wordWrap`（**代码默认开启自动换行**）。
- **文件管理**（`components/ide/FileManager.jsx`）：`⌘/Ctrl` 点选 + `Shift` 连选
  （macOS 上 Ctrl+click 是系统右键，多选要用 ⌘），行背景按 `pathHue` 着色；工具栏
  可按名称 / 创建时间 / 最后编辑正反排序。注意 macOS 上 Playwright 的
  `click({modifiers:['Control']})` 会触发右键菜单，多选回归要用 `Meta`。
  多选项目可直接复制、剪切、粘贴和删除（键盘快捷键、行内操作或右键菜单）；目录操作
  会保留层级、自动处理重名，并同步样例绑定、运行结果、打开标签和置顶状态。纯计划
  逻辑在 `lib/ide-file-ops.mjs`，IndexedDB 批量事务在 `lib/ide-workspace.js`，回归脚本
  为 `e2e/ide-file-operations.js`。
  文件树行高是 `min-h-[22px]` 而不是固定 `h-[22px]`——长文件夹名会换行，固定行高
  会让第二行文字压到下一项上；改回固定高度时 `e2e/ide-workspace-v3.js` 的
  「换行文件名不压住下一行」会失败。
- **侧栏模块与详情/设置（2026-11-29 调整）**：`useWorkbenchLayout` 的 `MODULES` 顺序为 `files / statement / outline / tabs / samples / chat / settings`（`layoutSchema: 2` 自动一次性迁移旧偏好）。「结构」（`outline`，`lib/ide-outline.mjs`）默认在左侧，右侧紧邻「活动标签」（`tabs`，竖排展示全部已打开标签，与编辑器顶部横排标签栏常驻并存）；「详情」不再单独占侧栏标签，已合并到「设置」（`IdeSettingsPanel`）顶部。右键菜单（`components/ide/vsc.jsx` 的 `ContextMenu`）经 `createPortal` 挂到 `document.fullscreenElement || document.body`（带 `.vsc` 类以继承配色变量），规避 `.compiler-box` 的 `transform` 与玻璃主题 `backdrop-filter` 造成的 `position: fixed` 偏移，并用 `lib/ide-context-menu.mjs` 按实测尺寸紧贴鼠标定位。底部状态栏的字符统计、编码与语言版本由 `ysc-cp-settings-v1` 的 `statusShowCharStats` / `statusShowEncoding` / `statusShowLangVersion` 控制，默认全部 `false`（隐藏）。
- **分级数据清理与版本更新弹窗（2026-11-29 新增）**：设置页 `#data` 与 IDE 设置内置三个清理子界面（`lib/data-cleanup.js`、`components/settings/DataCleanupSection.jsx`）：清除全部缓存 UI（确保更新版本，保留设置/IDE 文件/编译器运行时）、清除全部 IDE 内文件（只清 `ac-ide` 的 `files` 与 IDE 标签/样例/界面状态，保留 `view-history` 与站点设置）、一键清除全部本机数据。全局 `<VersionUpdateModal />`（`app/layout.jsx`，纯逻辑在 `lib/version-update.mjs`，设备本地键 `ac-seen-version-v1` 已入 `lib/settings-io.js` 忽略名单）在发现本机已看版本落后于 `APP_VERSION` 或 `/ac-version.json` 线上版本更新时弹窗列出旧版到最新版之间的全部 `CHANGELOG` 变更。

- **页面级快捷键统一走注册表（2026-12-01 新增，改前必读）**：`lib/ide-keymap.mjs`
  是唯一的快捷键定义（`save/quickOpen/newFile/closeTab/leftBar/terminal/run/zoomIn/help…`），
  `components/ide/useIdeShortcuts.js` 是唯一的键盘入口（document **capture** 阶段，
  命中后 `preventDefault + stopPropagation`）。三个入口共用同一份注册表：`/ide`
  （`routeLevel: !embedded`，整文档生效）、题目页内嵌 IDE（`scopeRef: ideRef`）、模拟赛
  `CompilerDock`（`scopeRef: panelRef`）。**不要再在组件里挂第二份 keydown 处理同一个键**
  ——旧的 `IdePage` ⌘S 监听已删除，改成注册表的 `save`，双监听会让一次按键保存两次。
  作用域由 `focusScope()` 归类：`editor`（Monaco）、`input`（聊天/样例/重命名）、`terminal`、
  `ide`；输入框与终端**只放行** `save`/`help`（终端里 Ctrl+C 必须是 SIGINT）。总开关是
  `ysc-cp-settings-v1` 的 `keymap`（默认 true，设置 → 编程 → 快捷键 可关），关掉后浏览器
  默认行为回归、Monaco 编辑键与 `ctrlS` 三档不受影响。浏览器进程保留键（⌘W/⌘N/⌘T/⌃Tab/
  ⌘1–9/⌘=/F5）**网页拦不住**，注册表为它们另配安全键并在 `BLOCKED_SHORTCUTS`（帮助面板
  底部）标注——别把它们写进注册表指望生效。`ShortcutsHelp` 经 `createPortal` 挂到
  `document.fullscreenElement || document.body`，因为 `.compiler-box` 的 transform /
  backdrop-filter 会让 `fixed` 相对面板定位（半屏浮层）。帮助/调试快捷键时按 ⇧⌘/。

### 3.6c AI 浮窗、Agent 与 DeepSeek 网页

题目页 `AiFab` 与 IDE 的「AI 对话」入口在手机和电脑上都打开 `ChatPanel` 浮窗，不能把聊天正文塞回 IDE 侧栏。`ChatWindow` 用原生 dialog，挂到全屏元素或 body；小屏跟随可视视口，桌面拖动标题栏移动和四个角拖拽缩放（纯几何计算在 `lib/chat-window.mjs`，回归在 `e2e/chat-window-resize.js`）后记住位置与大小。电脑端浮窗两侧分别提供默认折叠的「历史对话」侧边栏（复用 `HistoryMenu`）与「代码与 HTML 预览」侧边栏（`ChatArtifactSidebar` + `lib/chat-artifacts.mjs`）：仅提取最后一次对话中的代码或 HTML，有 HTML 出现时自动展开并在 `sandbox="allow-scripts"`（禁止 `allow-same-origin`）与 `referrerPolicy="no-referrer"` 的 `iframe srcDoc` 中实时渲染，回归在 `e2e/chat-sidebars.js`。

**消息正文的长代码默认折叠**（`lib/chat-code-fold.mjs`，纯函数 + 单测 `test/chat-code-fold.test.mjs`）：超过 10 行的 HTML、超过 100 行的 C++ 代码块只显示前 5 行，下面给「展开全部 N 行（已折叠 M 行）」按钮，点击后用同一份 `renderRich` 输出重渲染完整代码。折叠在 `ChatMessages` 里对 `renderRich` 生成的 `<pre class="code-block" data-lang>` 做字符串包裹（`foldCodeBlocksInHtml`），折叠键是 `<消息下标>/<块序号>`，**不要**改成在消息里塞 React 子树（正文是 `dangerouslySetInnerHTML`）。其它语言不参与折叠，侧边栏始终显示完整代码。

**HTML 产物可离开浮窗**：`ChatArtifactSidebar` 提供「在新窗口打开网页」（`window.open` + `blob:` 自包含文档、`noopener`）与「下载网页文件」（自包含 `.html`，文件名取 `<title>`），文档组装在 `lib/chat-html-window.mjs`（`buildStandaloneHtmlDoc` 给片段补骨架并注入亮暗主题基础样式、完整文档原样保留并插入同一份样式），端到端回归在 `e2e/chat-code-fold.js`。

**空状态预设提问**：`lib/chat-presets.mjs` 统一维护（`presetPrompts` 返回 `[Icon, label, prompt, hint?]` 四元组，图标由 `ChatPanel` 传入）。除三个通用问题外，`ANIMATION_PRESET`（「动画讲解」）固定要求模型用 shadcn/ui 风格的网页动画分步讲解本题、亮暗双主题、`prefers-color-scheme`、上一步/下一步/播放控制条与单文件 `<!doctype html>`；改预设文案后同步单测 `test/chat-presets.test.mjs` 与教程。主界面区分「站内 AI」和「DeepSeek」网页，只有站内 AI 使用对话模型配置与「对话 / Agent」模式。

- `ChatMenus` 的模型菜单跨已配置服务商搜索，选中同步 `aiAssign.chat.providerId` 与 `model`；思考强度写 `aiAssign.chat.thinking`（`off` 显示「自动」，不传额外参数）。不要另存密钥或端点，也不要联动翻译、补全的指派。切换模式同时写 `session.agent.mode` 和新会话默认值 `chat.mode`。
- `chatGroups` 汇总本机各题会话与书签，当前题优先，按题号、题名或会话名称搜索。站内会话通过 `chatClient.session` 新建、切换、重命名和删除，导出 Markdown 用 `lib/chat-export.js`。书签只用 `updateChatGroup` 操作，不改 DeepSeek 远端记录。
- 跨题选择历史时按原平台、题号请求公开题目，校验返回值后使用所选题目的上下文续聊。旧记录缺少来源或加载失败时只读，不能回退到页面当前题的代码。「返回当前题」或再次切换须取消未完成的题目请求，防止迟到响应覆盖新选择。私有题禁用浮窗。
- AI 对话默认来源为 `deepseek`（`lib/chat.js` 的 `resolveChatSource` 与 `DEFAULT_CHAT`），通过扩展受控消息通道（`DEEPSEEK_API` / `DEEPSEEK_ABORT` / `DEEPSEEK_ACK` / `DEEPSEEK_CHUNK`）转发 `https://chat.deepseek.com/api/v0/` 请求；PoW 求解（`public/deepseek/sha3_wasm_bg.wasm`）与 SSE 解析（`lib/deepseek-sse.mjs`）及多轮会话映射（`lib/deepseek-web.mjs`，本机键 `ac-deepseek-conv-v1`）均在网页端完成，主线程经 `lib/deepseek-bridge.js` 与 `lib/chat-worker-client.js` 衔接 `chat-worker`。`useExtensionReady` 探测 `READY.caps` 含 `DEEPSEEK_API` 后即就绪，无扩展或旧扩展在浮窗与设置页提示安装/更新并允许切回「站内 AI」。
- 扩展只在 `extensions/ac-bridge/src/content-deepseek.js` 读取 `chat.deepseek.com` 的 `localStorage`（`userToken` 与 `deepseek-device-id:chat`）并同步给后台缓存（登出时清理）；Cookie 读取（`deepseekCookieSync`）与后台静默读取（`deepseekBgTab`）默认均为 `true`（均可在 `options.html` 随时关闭），在安装/启动、`GET_AUTH_STATUS`、`DEEPSEEK_API` 未缓存或 401 刷新时若未禁用后台读取且无已打开官网标签，由 `readAuthFromBackgroundTab()` 在后台静默创建非活动临时标签页优先加载轻量 `https://chat.deepseek.com/robots.txt` 并在未命中时回退官网首页 `/` 最多重试 3 次、严格受 10 秒总超时控制并立即关闭临时标签页（确认已提交目标源后才允许关闭宽限计时，避免无 `"tabs"` 权限时 `about:blank` 提前 `complete` 误杀；并发共用一次探测、`writeStoredDeepSeekAuth` 实时唤醒、失败后带 15s 冷却、遇到 `chrome-error://` 立即关闭、与 `lastAuthSavedAt` 竞态防误毒冷却；冷启动单次探测，打开 AI 对话与手动同步跳过冷却）。`ChatPanel` 打开且扩展就绪时以最多 3 次、10 秒总超时检测同步，若失败或超时且当天尚未主动打开过 DeepSeek（`lib/deepseek-login-prompt.mjs`），自动弹出登录提示弹窗询问并支持直达 `https://chat.deepseek.com/` 登录（点击任意官网入口即记录当天日期）。`src/deepseek.js` 代理时在开启 `deepseekCookieSync` 时附加官网 Cookie 与 `credentials: 'include'`（关闭时清理会话 Cookie 规则并改用 `credentials: 'omit'`）；`ChatPanel` 在就绪且具有 `AUTH_STATUS` 能力时自动展示 `DeepSeekAuthBar`（同步态、未同步跳转 `https://chat.deepseek.com/` 登录及 `e2e/chat-deepseek-fallback.js` 320px/单链接约束兼容）；不注入界面元素，不保存对话正文，不把 DeepSeek 加入 OJ 请求、Cookie 兼容或响应头改写范围。弹窗与选项页提供 DeepSeek 登录态摘要（不暴露原始 token）、开关、手动同步与清缓存按钮。旧版分屏与 TXT 附加已移除，历史书签仅在新标签打开原会话。回归：`node --test test/origin-deepseek.test.mjs test/deepseek-web.test.mjs test/deepseek-login-prompt.test.mjs`、`node e2e/origin-deepseek.js`、`node e2e/chat-workspace.js`、`node e2e/chat-deepseek-fallback.js`。

**站内 AI 引擎跑在 Web Worker 里**：`lib/chat-worker.js`（入口）+
`lib/chat-worker-core.mjs`（编排，纯逻辑、可单测）+ `lib/chat-worker-client.js`
（主线程单例客户端）。题目页切换只会卸载 `AiFab`/`ChatPanel`，worker 不属于
任何组件树，所以**切页 / 关面板都不会中断在途的流式回复**（改造前 `ChatPanel`
卸载时会 `abort()`）。`ChatPanel` 现在只是订阅者：消息、会话与流式状态全部来自
`chatClient.subscribe(scope, …)`，UI 只发指令（`send` / `stop` / `session`）。

三条硬约束（改这里必须先读）：
1. **worker 没有 `localStorage`**：会话落盘由 `persist` 消息回到主线程写
   `lib/chat-store.js` 并派发 `ysc-chat-saved`（IDE 镜像 `workspace.json` 依赖它）；
2. **worker 没有 Monaco**：`system` 提示词（`lib/chat-context.mjs`）必须在主线程
   用 `getCurrentCode(problemKey)` 构建后随 `send` 消息传入；
3. **worker 里不嵌套 wasm worker**：Agent 沙盒经 `sandbox-run` RPC 回到主线程执行
   （`runAgentSandbox` 依赖 `cp-settings` 的 localStorage 与 `/compiler-js/*`）。
`Worker` 不可用或脚本加载失败时，`chat-worker-client` 自动改用同一份编排逻辑
在主线程内联运行（`e2e/chat-background.js` 两个分支都覆盖）。

- **手动试跑和 Agent 分开取消**：`CodeRunner` 可临时修改 C++ / Python 源码，选本题样例或最多 12 组自定义输入，按文本比对，期望输出留空只报告运行结果。手动试跑使用独立 `Symbol` 作用域，不回写编辑器、不自动回传模型；停止或关闭只取消这次试跑。
- **Agent 用文本协议而不是 tool calling**（`lib/ai-agent.mjs`，纯函数 + 单测）：
  模型输出 `<run language="cpp|python" name="..." timeout="秒">…</run>`，块后可跟
  `<stdin>…</stdin>`（任意输入）与 `<stdout>…</stdout>`（期望输出，按出现顺序与
  `<stdin>` 一一配对，可重复多组），一次回复可给多个 `<run>`（每段绑定自己之后的
  输入/期望块，用于暴力+正解对拍）。前端 `extractRunRequests` 解析后交给
  `lib/ai-agent-runner.js` 在**浏览器沙盒**（`CppClient` / `PyClient`，wasm）真实运行：
  给了 `<stdin>` 就按它跑（给了 `<stdout>` 判 AC/WA，否则只回报实际输出，verdict 为
  `OUT`），没给 `<stdin>` 才回落到题目样例。`formatAgentReport` 把真实结果作为下一条
  user 消息回传模型，最多 `AGENT_MAX_ROUNDS`（4）轮、单轮最多 `AGENT_MAX_RUNS`（6）段代码、
  单段最多 `AGENT_MAX_CASES`（12）组输入。仅沙盒内的程序不联网、不落盘；
  不要将本地执行与对话请求、报告回传混为一谈，也不要改成服务端执行。
  **改这里最容易踩的坑**：旧实现是「有样例就只跑样例」，`req.stdin` 被静默丢弃，
  表现为「Agent 只能测样例数据」；`planAgentCases()` 的优先级（自定义输入 > 题目样例 >
  空输入）就是这条能力的开关，别调回去。纯函数（`planAgentCases` / `buildCaseResult`）
  都在 `lib/ai-agent.mjs` 里，有单测。
- 回灌消息带 `hidden/agentReport` 标记，UI 渲染为可折叠的「沙盒运行结果」；
  停止生成时 `stopAgentSandbox(scope)` 只终止对应题目的沙盒。回归：`node --test test/ai-agent-runner.test.mjs test/chat-requests.test.mjs`。
- **IDE 默认布局（2026-11-25 起）**：文件管理在左、样例测试在右（`useWorkbenchLayout`
  的 `LAYOUT_DEFAULTS`），读取旧偏好时对「旧默认配对（样例左 / 文件右）」做一次
  幂等换位迁移；嵌入题目页（`compact`）强制 `files: left` + `rightTab: samples`、
  右侧栏默认以最小宽度（`LIMITS.rightW[0]` = 220px）展开，左侧栏与终端收起。
- **IDE 标签栏会持久化**（`lib/ide-tabs.js`，键 `ysc-tbs-kqmwjz-r9`，设备本地数据）：
  启动时恢复上次的 `openPaths` / `activePath`（过滤已删除文件），**不再固定打开工作区
  前 4 个文件**——用户关掉的标签刷新后不会自己回来；空标签栏也是有效记录（欢迎页）。
  题目页的自动铺开只在该题第一次出现或文件被重建时执行（`seeded` 记录问题键），
  否则每次刷新都会把用户关掉的 `.md` 重新塞回标签栏。问题是「关闭后刷新又出现」
  时先查这里，别再往缓存/IndexedDB 方向找。
- **其它 IDE 界面状态同样要持久化**（2026-11-25 全局排查）：
  - 题目页 IDE 的开合与分栏宽度存 `ysc-cp-settings-v1` 的 `problemIdeOpen` /
    `problemIdeWidth`（与 CompilerDock 的 `panelOpen` 同思路；只有用户主动开合才写，
    避免把视口默认写死）；
  - 嵌入题目页的侧栏布局写在 `ysc-vec-mdppy-i6` 的 `compact` 字段（首次默认仍是
    文件左 / 样例右 / 220px，之后用户调整刷新后保持，且不污染完整 `/ide` 布局）；
  - Markdown 编辑模式与分屏比例、文件管理展开的文件夹、快速打开最近文件存
    `ysc-uia-qznhxe-b3`（`lib/ide-ui.js`）。
  新增「关闭 / 调整后刷新应保持」的 IDE 状态时，按上面三类选存放位置并补测试；
  纯瞬时态（全屏、面板内的搜索框、样例运行结果）不要持久化。
- **Markdown 编辑在 `components/ide/MarkdownEditor.jsx`**：默认左 Monaco 原文 / 右
  `renderRich` 预览，另有 contentEditable 所见即所得与纯预览；DOM→Markdown 的唯一
  序列化器是 `lib/markdown-dom.js`（公式在可编辑态保持 `$...$` 原始文本，不能先交给
  全局 KatexRuntime，否则无法回写）。导出/分享在 `lib/markdown-export.mjs`：打印走
  隐藏 iframe，PDF 是手写的最小 PDF（每页 JPEG，无额外依赖），图片走 SVG
  foreignObject → canvas；导出用 KaTeX 的 **MathML** 输出，不依赖站内 CSS。
  `lib/ide-workspace.js` 的 `langOf` 决定 Monaco 语言，新扩展名在那里登记。
  分屏细节（2026-11-25 修）：原文 Monaco 传 `wordWrap`（`CodeEditor` 的新可选 prop，
  代码编辑器默认关闭）；中间分隔条可拖拽调左右宽度（20%–80%，双击回 50%，键盘 ←/→
  微调）；三种模式的 DOM 分支必须带**显式 key**——contentEditable 的内容是命令式
  写进 innerHTML 的（React 不认识它的子节点），若与分屏左栏复用同一个 DIV，切回分屏
  时旧渲染节点会残留、Monaco 被挤到内容下方（表现为「左侧显示错乱 / 只有一行」）。
  切走分屏时 Monaco 实例会销毁，光标/滚动位置靠 `saveViewState` 在每次光标与滚动
  变化时持续快照，切回后 `restoreViewState` 恢复。

### 3.6b 私有化平台（加密题面）

`platform = private`（展示名「私有化」）的题目**只以密文进仓库**：构建期、服务端、
CDN、PR diff 都只见到 PBKDF2 + AES-256-GCM 密文，明文只在访客浏览器里输入密码后
才出现。没有服务端数据库，也没有「找回密码」接口。

- **文件布局**：`data/private/vault.json` 是明文索引（id / 场次名 / 体积 / 时间），
  `data/private/vault/<id>.json` 是单场密文信封。索引里保留场次名是刻意的——访客
  解锁前得先认出「这是哪一场」；题名、题面、样例、图片全部在密文里。
- **格式**（`lib/private-vault.mjs`，Node/浏览器同构纯模块）：信封
  `{format:'ac-private-vault',version,id,label,createdAt,bytes,kdf:{name:'PBKDF2',
  hash:'SHA-256',iterations:310000,salt},cipher:{name:'AES-GCM',iv,tagLength:128},
  ciphertext}`；载荷 `{format:'ac-private-contest',version:1,id,label,title,titleZh,
  source,startTime,durationSeconds,note,problems[]}`。`validateVaultPayload` 是加解密
  两侧的同一道闸：坏 format、重复题 id、空 `statementMd`、`statementPdf` 一律拒绝。
- **入库**：`node scripts/private-vault.mjs pack --from-html <题册> --id <id>`（解析
  `<article class="problem">` 题册，图片压到 ≤1100px webp）或 `--from-json <载荷>`；
  打包可交互输入密码，自动校验可通过 `VAULT_PASSWORD` 注入。避免把密码写入命令历史、日志或仓库。
- **前端**：`/contests/private` 是入口（场次列表 + 「添加提示词」+「加密脚本用法」，
  文案在 `lib/private-guide.mjs`，别在组件里另写一份）；`/contests/private/<id>` 解锁
  后看题单，`/contests/private/<id>/problems/<题号>` 渲染题面。密文由
  `/private/vault/<id>.json` 提供（`force-static` + CDN 缓存；不放 `/api` 下是为了让
  SW 页面缓存覆盖，离线也能解锁已下载过的场次）。
- **明文只在内存中**（`lib/private-store.js`）：解密结果（题名/题面/样例/图片）永远
  不进 localStorage / sessionStorage / IndexedDB。**任何新入口都要守住这条**。
- 私有题的 `ideWorkspacePlan` 只创建 `private-<比赛编号>/<题号>.cpp|.py`，首次创建可读取旧目录同题代码。禁止自动生成 `.md`、持久化样例和绑定清单，禁止向单题 API 请求或自动附带到 AI 对话。旧文件由用户管理。
- **免密 30 天与带密码链接**（2026-11-28，用户显式要求的便利功能，覆盖旧版「密码一律
  不落盘」）：密码在用户勾选「记住 30 天」或打开带密码链接时写进
  `localStorage['ac-private-unlock-v1']`（`lib/private-unlock-store.js`，数据类键，
  已登记进 `lib/settings-io.js` 的忽略名单，不进设置导出），记录形如
  `{ [id]: { password, savedAt, expiresAt } }`，过期项读取时顺手清理，单机最多 50 场。
  URL 分享用 `/contests/private/<id>#p=v1.<base64url(密码)>`（`lib/private-unlock.mjs`）：
  用 hash 是为了不随请求发给服务器、不进 Referer；**密码只是编码不是加密**，
  拿到链接即可解锁。`useAutoUnlock` 的优先级是「URL 密码 → 本机记住的密码 → 解锁卡」，
  同一场只自动尝试一次，失败即清掉失效记录；URL 里的 `#p=` 在尝试结束后用
  `history.replaceState` 抹掉（成功失败都抹，避免截图/复制地址泄漏）。
  解锁页保留「复制带密码链接」与「重新上锁（清除本机记录）」两个出口，私有化首页有
  「清除本机记住的密码」。页面文案的安全边界写在 `lib/private-guide.mjs` 的
  `PRIVATE_SHARE_NOTES`，改机制时同步改它。
- **题面渲染必须传 `offlineOnly`**：`ProblemStatementViewer` → `StatementBody` 的
  `offlineOnly` 会关掉 MT 转发与用户 AI 接口，只显示载荷自带的中文。否则缺中文的段落
  会把明文发到 `/api/mt/*`，「明文不出前端」就成了空话。
- **IDE 不能走 `/api/problems`**：服务端没有私有化明文，请求必然 404。`ProblemIde`
  的 `problemData` → `IdePage` 的 `problemOverride` 直接把已解密对象塞进
  `problemCache`，自动建工作区/样例绑定都复用同一份。
- **不要**把 `private` 加进 `lib/platforms.js` 的 `PLATFORMS`（那是抓取管线 + 全量
  索引的五平台口径，会去遍历不存在的明文目录）；展示层用 `ALL_PLATFORMS` /
  `platformOf()`。新增读 `data/private/**` 的路由时同步补
  `next.config.mjs` 的 `outputFileTracingIncludes`。
- 题面分段（`lib/statement-segments.js`）：中英块数不等时先剔除「纯图片块」再配对
  （题册解析把插图单独成段、英文侧去重），否则整节会退化成一个段、其余段全丢译文。

### 3.7 AI 功能

- 配置中枢：`lib/ai-providers.js`（纯函数：`normalizeProviders`/`normalizeAssign`/
  `needsProxy`/`resolveModuleCfg`）。服务商列表 + 三模块（翻译/对话/补全）各自挑
  服务商与模型，UI 在 `components/settings/AiProviderSection.jsx` +
  `ModuleAssignPicker.jsx`。
- 对话：`components/chat/`（`AiFab` 与 IDE 共用浮窗，见 §3.6c）、`lib/chat.js`（站内模型请求）、`lib/chat-worker-client.js` 的 `readChatContext`（按设置读取最新题目、代码和运行结果）、`lib/chat-store.js`（多会话与书签）、`lib/chat-export.js`。
- 浏览器 MT：`components/ai-translate.js`（编排）+ `lib/client-mt.js`（四渠道客户端）
  + `/api/mt/[channel]`（服务端转发）+ `lib/mt-protect.js`（防滥用）+
  `lib/mt-health.js`（渠道健康度/熔断轮转）。
- 服务端抓取用 AI 翻译：`scripts/lib/llm.mjs` + `translate.mjs`（系统提示词约定见
  README「翻译质量约定」；公式逐字符保留是硬约束）。
- 出站代理安全参数（改前必读，`lib/ai-proxy.mjs` + `lib/secure-proxy.mjs`）：同源
  校验；目标主机白名单（内置 18 家 AI 域名 + `AI_PROXY_ALLOWED_HOSTS`）；**DNS 预解析
  全部地址必须公网 + 连接钉死解析结果**（防 rebinding SSRF）；禁重定向；方法/头白名单；
  请求 4MB / 响应 8MB 上限；55s 超时；120 req/min/IP；SSE 透传。`/api/mt/[channel]`：
  渠道白名单 + 串行 500ms + 超限 429，两者由 `test/security-and-query.test.mjs`
  部分守卫——放宽任何一项先想清攻击面。`/api/img` 复用同一套 DNS 钉死连接，
  只允许 HTTPS、题库图床域名、图片 Content-Type、8MB 与 3 次重定向；开发环境因
  本地 DNS 常解析到 198.18/15 透明代理段会关闭私网拦截，生产环境必须保留。
  `/api/contests/clist` 只读
  `data/clist.json`，不访问上游；区间/排序/分页过滤在 `lib/clist-snapshot.mjs`，
  由 `test/clist-snapshot.test.mjs` 守卫（含禁用网络仍可读）。此接口只用于兼容；
  比赛日历通过 `lib/contest-schedule.js` 读取随构建发布的快照并在本地筛选。首页先显示随构建发布的数据或本机缓存，再通过动态 `/api/home` 检查最新题库与赛程快照；接口只读取部署文件，不访问 Clist 上游。
  `/calendar` 构建时用 `calendarContestLinks` 从官网链接识别平台和比赛号，再经 `contestLookup` 核对，只把命中链接传给客户端。Clist 的 `id` 不是原站比赛号。滑条按本地日历日平移窗口，边界与 CI 共用 `lib/calendar-dates.mjs`；回归运行 `node e2e/calendar.js`。

### 3.8 抓取管线（scripts/）

- 批处理共享 `scripts/lib/util.mjs` 导出的 `pLimit`（实现位于 `lib/task-queue.mjs`）：
  并发数必须是正安全整数，FIFO 入/出队 O(1)，同步返回、同步异常与异步拒绝都会
  释放名额。围栏散文补译在每题任务名额内串行，不能在同一限流池中嵌套排队造成死锁。
  HTTP 非成功响应应取消未读 body；4xx（除 429）不重试，失败重试耗尽立即返回。纯逻辑
  回归位于 `test/task-queue.test.mjs`、`test/http-get.test.mjs` 与 `test/fence-translate.test.mjs`。
- `fetch.mjs` 主管道：`updateClistSnapshot()`（Clist 前 62 天～后 92 天，含时区余量，分页写
  `data/clist.json`，失败保留旧快照）→ `runAtCoder()` / `runCodeforces()`（Playwright 过 CF）/
  `runNowcoder()` → `collectProblems()` → `runTranslate()` → **`runGymPhase()`** →
  `writeCiLog()`。CI 参数 `--abc 3 --arc 1 --agc 1 --cf 3 --nc 2 --backfill 10
  --translate-limit 120 --gym-pages 60 --gym-minutes 10 --gym-translate-limit 40`。
  CF 按结束时间排序，并额外扫描最近 14 天内仍缺题面的场次，补偿定时任务延迟或漏触发。
  缺失题单元数据或本地题单不完整的比赛也要重试，扫描判定取题库 API 与 contests.json 已登记题号的并集。
  平台阶段互相隔离（单平台失败不阻断）；翻译阶段先 `pingLLM` 探活，401/403 中止
  整轮（Key 失效时别打满无效请求），并发池收到 401/403 置 `authAborted` 跳过余量。
  **原文语言前置判定（2026-12-07 起，改翻译队列前必读）**：`runTranslate()` 一进来先跑
  `markSourceLanguageProblems()`（逻辑在 `scripts/lib/source-lang-fix.mjs`，判定在
  `lib/zh-source.mjs`），把两类题在送 LLM 之前写成稳定状态 ——
  ① 原文已是中文（`language='zh'` 或「汉字 / (汉字+英文词) ≥ 0.2 且无假名」）→
  `statementZhMd=statementMd`、`translateModel='官方原文'`、删 `translatedAt`；
  ② 没有可翻译正文（纯图片/公式，`cjk===0 && words===0`；章节标题是中文的算①）→
  `translateModel='无需翻译'`，`statementZhMd` 保持空，队列过滤按这个标记跳过。
  **判定口径三处共用**（牛客抓取端 `scripts/lib/nowcoder.mjs` 的 `detectLanguage`、
  翻译队列、数据修复脚本），别各写一份正则：分母必须是**英文词**而不是字母（C++ 代码
  标识符会把「中文正文 + 大段代码」拉到阈值以下，nc370pa 按字母 0.152 误判、按词 0.471
  正确）；**不能剥 ``` 围栏**（牛客正文常整段在围栏里）；日文靠**假名**排除（汉字占比
  再高也不算中文）。旧口径的后果是 19 道题「译完 === 原文」白挂 AI 来源芯片。
  **围栏散文解包（同日）**：牛客正文整段包在 ``` 里时模型会按「代码块原样保留」抄回原文，
  `lib/fence-translate.mjs` 在送翻前把这类散文围栏换成 `[[FENCE_n]]` 标记、译完回填，
  回填后还逐块复查（仍是英文就单独补翻一次，见 `scripts/lib/llm.mjs` 的 `finishFences`）。
  **PDF 题面多模态整理（2026-12-01 起）**：`runTranslate()` 阶段 0 先对未整理的 PDF
  题面（`needsPdfFormat`，纯逻辑在 `lib/pdf-format.mjs`）用 `scripts/lib/pdf-statement.mjs`
  拉取 PDF 并经 `pdftotext` + `pdftoppm` 渲染截图，调用 `formatPdfStatement()`（可用
  `PDF_FORMAT_BASE_URL/API_KEY/MODEL` 单独指定多模态模型，缺省回落 `TRANSLATE_*`；
  `--pdf-format-limit` 默认 20、`--no-pdf-format` 关闭）整理为标准 Codeforces Markdown
  （补全公式、提取 `samples`、把插图绘制为自适应亮暗主题的静态 `<svg>`）并置空译文，
  随后由阶段 1 紧接着翻成中文；抓取阶段的 `fetch-cf-gyms.mjs` 在 `savePdfProblem` 时也会
  尝试同步整理。补跑历史存量用 `node scripts/format-pdf-statements.mjs`（`npm run format-pdf`，
  支持 `--stats` / `--only` / `--pdf-file` / `--pages` / `--translate`）或 `scripts/translate-web.py --format-pdf`。
  **样例说明翻译（2026-11-17 起）**：题面阶段之后单独一段 `samples[].note →
  noteZh`（默认只 atcoder，`--notes-limit`/`NOTES_TRANSLATE_LIMIT` 默认 60 题/轮，
  0 关闭、负数不限）；与题面分开计预算，AtCoder 存量约 2800 题待补。
  **cf-gyms 尾阶段（2026-11-15 起）**：三平台「拉取+翻译」全部完成之后才执行——
  子进程调用 `fetch-cf-gyms.mjs --mode problems`（自执行脚本只能子进程复用）做
  小预算题面回填，随后 `runTranslate({ platforms: ['cf-gyms'], ... })` 把 gym
  缺译题面并入 CI 翻译（reuseOf 存根无 statementMd 天然跳过，PDF 提取文本可译；
  gym 比赛名暂不翻）。`--no-gyms` 整体跳过；ID 补扫（`--gym-sweep` 默认 0）与
  大批量回填仍由每日工作流承担。`--translate-only`（npm run translate）会把
  cf-gyms 与三平台一起翻。
- `fetch-cf-gyms.mjs` cf-gyms：**完整性契约**（列表全扫 → ID 区间 `[100001, max+25]`
  逐个探测，隐藏 gym 也入库 → 题面以 gym 页链接为权威集合并集 → 失败进
  `.attempts.json` 重试账本 → verify 枚举缺漏退出码 1）。准入规则与 `reuseOf` 见
  README。改这里先读文件头 60 行注释，契约细节都在。它被主管道子进程调用时
  SIGTERM 走自身存档退出（完成当前题面 → 保存 attempts/state），超时是收尾不是
  丢弃；注意 `--minutes`/`--max-problem-pages` 在**场次粒度**检查——单场 gym 内
  会超出预算（2026-11-15 实测：pages=3 跑出 pages=10），父进程 `GYM_MINUTES+5`
  分钟的 SIGTERM 才是硬上限。
- **ICPC/CCPC 定向回填与整场题册 PDF（2026-12-07）**：`--title-match 'icpc|ccpc'
  --since 2006-01-01 --no-sweep` 只跑命中场次的题面（准入规则 2 被覆盖，不落
  `pullDecision`）；`--fast-problems` 复用浏览器 cookie 的 `APIRequestContext`
  直取题面 HTML（实测 3.5s/页 vs 页面导航 7.6s/页），识别到质询/解析失败即回退
  nav。`--mode attachments` 处理「整场题面只在 PDF 附件里」的 gym：下载题册 →
  `pdftotext -layout` 按题号标题拆页（目录页识别排除）→ `pdftoppm` 渲染该题页 →
  多模态整理成 CF 格式 + SVG 配图 + 中文译文，`statementPdf` 带 `#page=N`。
  队列合并 `.cache/icpc-gyms/attachments-map.json`（侦察产出）、现场链接与
  `.attempts.json`；缺题库的场次先开 dashboard 解析 `/problem/<X>` 写回
  `contests.json`（磁盘 read-modify-write，避免与长跑互相覆盖）。`--shard i/n`
  按下标取模分片，**每片必须用独立 `CFG_BROWSER_DIR`/`CFG_LIVE_FILE`**——两个
  进程共用同一 Chrome profile 会互相拿到 562B 空白页。本机必须
  `CF_HEADLESS=0 CF_BROWSER_CHANNEL=chrome`（内置 Chromium 会被 Turnstile 挡）。
  `scripts/run-icpc-gyms-loop.sh` 是长跑监督（默认 80 轮 × 50min，SIGTERM 先
  结束 node 子进程并存档）。
- 抓取注意：一律走 `scripts/lib/http.mjs`（超时/UA/重试统一）；对 CF 的任何新抓取
  必须考虑 Cloudflare 质询（现有方案是 Playwright 真实 Chromium，见
  `scripts/lib/cf.mjs`）；风暴熔断（连续质询→全局冷却 5-10min）参数勿随意放宽。
- **AtCoder 题面解析别按 DOM 嵌套猜分支**（`scripts/lib/atcoder.mjs` 的
  `parseAtCoderStatementHtml`）：历史上有四种版式——现代 `div.part > section > h3`、
  2015 年平铺 `section > h3`（abc034/036/041、arc046/050/052/053/055）、2012 年
  h3 与 section 平级（arc001）、`div.part` 内 h3 + section 平级（abc001/arc002）。
  现在统一走「深度遍历 + 遇 h3 切段」，`hr` 丢弃、正文用 `contents()` 取（含裸
  文本节点）。2026-11-16 前的实现按「有没有 div.part」选分支，让上述 28 道老题
  每小时报 `empty statement`、永远进不了库；回归测试见
  `test/atcoder-statement.test.mjs`。
- **CF 题面 HTML→Markdown 别过滤掉 `<script>` 节点**（`scripts/lib/html2md.mjs`，
  2026-11-17 根治 142 道题面数学重复乱码）：CF 页面上 MathJax 已先跑过一遍，原始 TeX
  只剩在 `<script type="math/tex">` 里，页面上能抓到的其它东西（`MathJax_Preview`、
  `nobr[aria-hidden]` 字形树、`MJX_Assistive_MathML`）都是**渲染副产物**。htmlparser2
  把 `<script>` 的 `node.type` 记成 `'script'` 而不是 `'tag'`——按 `type === 'tag'` 过滤
  节点就会把 TeX 原文整段丢掉，只剩字形 + MathML 两份重复（站上的 `𝑛n`）。现在的口径：
  `isContentNode()` 接受 tag/script/style，`isMathJaxArtifact()` 整段跳过生成物，
  `<table>` 走独立块（含嵌在 `<p>` 里的极端情况）。回归测试
  `test/cf-mathjax.test.mjs` + 两个 fixture（原始 `$$$` 版 / MathJax 渲染版）。
- **存量脏题面用 `scripts/repair-statement-math.mjs` 重抓**（`--stats` 枚举 /
  `--dry-run` / `--ids-file` / `--persistent`，断点状态在 `data/cf-gyms/.repair-state.json`，
  不入库）：只改 `statementMd`（+ `fetchedAt`），**绝不覆盖 `statementZhMd`**，写盘前校验
  （无 U+1D400 区字形、去公式后无裸 TeX、长度 ≥ 旧 0.5、英文词重合）。CF 现在必须用
  「真实 Chrome + 持久 profile」（`--persistent`）：headless shell 第二次导航就被
  Cloudflare Turnstile 拦住且不会自过。
- `scripts/lib/ci-log.mjs` 写 `data/ci-log.json`，`/ci` 页与 `CiDashboard` 消费——
  改字段两边同步。`aiCalls` 是请求粒度（含探活和重试），未知用量保留 null。`archive-logs.yml` 归档已结束作业的文本输出到 `ci-logs:jobs/<jobId>.log`，新增业务工作流时同步加入监听名单。日志路由优先匿名读文件；`CI_LOG_READ_TOKEN` 仅用于旧日志回退，签名跳转不能携带 Authorization。
- `.github/workflows/` 有六个工作流。`fetch.yml` 每小时运行主管道，`fetch-cf-gyms.yml`、`fetch-luogu.yml` 和 `nowcoder-history.yml` 每日补库。Gym 的两项 `verify` 设有 `continue-on-error: true`，需要查看报告确认缺漏。另有 `ci.yml` 验证代码（§5）和 `archive-logs.yml` 归档日志。参数以各工作流为准。
- **data/ 纪律**：入库 = `index.json` / `ci-log.json` / `clist.json`（CI 比赛日程快照）/ `cf-gyms/sweep-state.json`
  （ID 补扫游标，CI 续扫依赖）/ 各平台 `contests.json` + `problems/`；**不入库、绝不
  `git add -f`** = `data.zip`、机器本地状态（`.attempts.json` / `.backfill-state.json`
  / `.scan-cursor.json` / `.fetch-state.json` / `.live*.json`）、`data/*/pdf/`
  （PDF 原件只落系统临时目录取字后即删，仓库只存 pdftotext 提取文本 `statementMd`
  + 远端地址 `statementPdf`）。`build-index.mjs` 内容未变时沿用旧 `generatedAt`，
  不产生空 data 提交。

### 3.9 整场题目导出

正式赛（`ContestDetailsView`）与模拟赛（`SimulatorContestView`）共用一个
`components/ContestExportButton.jsx`：三种版式（`zh` / `en` / `both`）。`both`
是**中文整段在前、英文整段在后**的顺序排版（不是左右两栏），避免窄栏把公式和
表格挤坏。两个出口都按 ICPC 题集排版：封面 + 题目清单，**每题强制从新页开始**，
绝不让两道题共享一页。轻量常量与文件名工具在 `lib/contest-export-modes.mjs`
（首屏可静态引用；按钮内部再**动态 import** 生成器，避免把 KaTeX 塞进比赛页首屏包）。

**PDF 出口（主路径，直接下载文件，不调用 `window.print`）**：

- `lib/contest-pdf.mjs`（浏览器专用）：每题先渲染成一张 682px 宽的窄画布
  （`foreignObject` + `data:image/svg+xml,...`，**不能用 `blob:`**，Chrome 会把
  画布标记为污染），再按首页/续页高度切片，重新合成 794×1123 的 A4 页面；
  题头、续页页眉、页脚线与页码由 canvas 绘制，页码/书签在 PDF 里是矢量对象。
- `lib/contest-pdf-layout.mjs` 是纯排版参数（页高、题头高度、切片、封面分栏、
  页码），`lib/pdf-images.mjs` 是无依赖的图片 PDF 写入器（JPEG `DCTDecode`、
  UTF-16BE 中文书签、矢量 ASCII 页脚），两者都有单测。
- 分页保护：`table` / `pre` / `img` / `figure` 是原子块，**`.sample-block` 不是**
  （一个样例说明可能很长，锁成整块会浪费半页；样例框本身是 `pre`，仍然受保护）。
  AtCoder 常见的「一个段落 + 多个 `<br>`」输入格式块（高度 ≤ 420px）也按原子块处理，
  尽量让格式块整体留在同一页；紧邻的引导句（“如下”“as follows”）和前置的
  `h2/h3/h4` 会并进同一区间。DOM 测量与 SVG 栅格化可能差一行，断点会额外提前
  `BLOCK_KEEP_SLACK`（16px）；**不要**把 slack 写进区间坐标，否则相邻块会重叠并
  触发连续回退（会把整页内容挤到下一页）。
- `analyzeRenderedCanvas()` 会扫描画布，用最后一个非白像素行估算 `yScale`，并按
  `#f7f8fa` 背景带找出每个 `pre` 的真实像素范围；`alignPreRanges()` 再把这些范围
  映射回 DOM 坐标（标题/引导句用相对偏移带入）。精确区间只留 2px 间隙，标题跟随
  区间只保留约两行（`HEADING_KEEP_NEXT`），普通原子块才用 16px 漂移保护。
  `planSlices()` 的 `findBreak` 可返回 `{ y, force }`：原子块给出的强制提前断点
  不再被“切得太靠前就丢弃”的保护逻辑覆盖，否则表格/样例框会被硬切。
- 第三方图床图片必须经 `/api/img?url=` 同源代理（`inlineImages(root, { proxy: true })`），
  否则 CORS / 画布污染会让导出失败；代理只放行题库图床域名、HTTPS、8MB 以内的图片。
- `marked` 留下的空 `<p></p>` 会在 DOM 与 SVG 之间产生不同的外边距折叠，导出前
  已在 `lib/contest-export.mjs` 清掉，别再加回来。

- 题面按需从 `/api/problems/<platform>/<id>` 拉取（并发 4、组件内缓存），所以
  正式赛页面不需要把整场题面塞进 RSC 载荷；模拟赛题单来自 URL hash / localStorage。
  模拟赛的「本站比赛」链接只用 `/contests/sim/<id>`，不要把 `#data=` 分享载荷写进
  导出文档（300 题时可达数百 KB）。
- 每题固定输出两个链接：本站 `/problems/<platform>/<id>` 与原题 `problem.url`
  （缺失时用 `originalProblemUrl`）。未收录的模拟赛题输出占位页 + 原题链接。
- HTML 出口：`lib/contest-export.mjs` 生成自包含文档（公式用 KaTeX 的 MathML
  输出，离线可排版），每题同样 `break-before: page`。缺译/缺英文时在页面内标注
  回退，不要输出空题。
- 回归：`test/contest-export.test.mjs`、`test/contest-pdf-layout.test.mjs`、
  `test/pdf-images.test.mjs`；端到端 `e2e/contest-export.js` 直接监听下载事件，
  校验 `%PDF-1.4`、页数 ≥ 题目数 + 1、HTML 单栏结构与模拟赛导出。

## 4. 测试约定

- 使用 `node:test` 和 `node:assert/strict`。测试文件按模块命名为 `<模块>.test.mjs`，用例标题描述触发条件与可观察结果，按行为类别用 `describe()` 分组。
- 优先测纯逻辑。用 Node 22 的 `context.mock.timers` 和 Promise 调度器验证时间边界，避免真实等待。文件、网络与浏览器状态用注入、临时目录或内存模拟，避免写入发布数据。
- 用 `npm run test:ai`、`test:ide`、`test:compiler`、`test:settings`、`test:data`、`test:origin` 和 `test:calendar` 按模块分组；常规回归仍运行完整的 `npm test`。用 `npm run test:coverage` 检查覆盖趋势，不设单文件覆盖率门槛。
- 保留 `package.json` 中的显式测试 glob。裸 `node --test` 会误收脚本，`e2e/` 下不要使用 `.test.*`、`.spec.*` 等测试后缀，详见 `test/guard-test-discovery.test.mjs`。
- Playwright 单独运行。先启动本地服务，按改动选跑 `node e2e/problems-browser.js`（题库）或 `node e2e/mobile-layout.js`（移动端）。两者默认访问 `http://127.0.0.1:3000`，可用 `BASE_URL` 指定本地端口。
- 比赛分页/查询改动运行 `node e2e/contests-browser.js`；浏览历史交互改动运行 `node e2e/history-browser.js`；二者也支持 `BASE_URL`。
- `node e2e/compiler-motion.js` 覆盖题面 IDE 与模拟赛编译器的宽度恢复、横竖屏、键盘和减少动态效果。`node e2e/ide-ci.js` 用当前快照复核 IDE 底部 CI 面板。两者支持 `BASE_URL`。
- `node e2e/problem-motion.js` 检查方向、慢请求、长题单和返回动效。`node e2e/problem-ide-switch.js` 与 `node e2e/sim-switch-motion.js` 检查编辑器实例、首帧宽度、请求和草稿。`node e2e/private-switch.js` 使用纯虚构密文验证切题与存储隔离。均用 `BASE_URL` 指向本地生产构建。
- `node e2e/site-shell.js` 检查主题引导、IDE 配色联动、预取和导航进度。`node e2e/contest-mobile.js` 检查模拟赛管理、长别名和私有化说明键盘操作。用 `BASE_URL` 指向本地生产构建。
## 5. 提交与部署约定

- 提交用中文说明和 conventional 前缀，如 `fix(pwa): 修复离线回退`。推送前运行 `npm test` 与 `npm run build:fast`。`ci.yml` 在 main 推送及 PR 时用 Node 22 执行 `npm ci`、`npm test` 和完整 `npm run build`。
- 对照初始状态检查 `git status -sb`、`git diff` 和 `git diff --cached`，特别留意 `data/index.json` 与 `package-lock.json`。只逐项 `git add <path>`，不用 `git add -A`。保留用户已有修改和暂存内容，不无条件回滚文件或变基。
- 推送前核对目标分支。经确认合并 CI 数据时若索引冲突，先合并各平台数据，再运行 `node scripts/build-index.mjs` 并检查差异。脚本写 JSON 用 `scripts/lib/util.mjs` 的 `writeJson` 原子写入。
- 数据提交的 `[skip ci]` 只跳过 GitHub Actions。Vercel 仍需构建新快照，`vercel.json` 的 `ignoreCommand` 仅匹配 `[vercel skip]`。纯日志分支参照 `ci-logs` 禁用部署（§6 第 16、24 条）。
- 其它约定：文档型报告（`FIX-REPORT` / `OPTIMIZATION-REPORT-*` / `review-*/` /
  `TEST-REPORT*`）是历史存档，更新时**只增不改**已有结论；Tailwind 暗色变体是
  `@custom-variant dark (&:is(.dark *))`，靠根元素类切换而非 media query；改配色走
  `lib/themes.js` 三层体系（内置 / 模板 / 用户自定义），别在组件里写死颜色。

## 6. 已知陷阱清单（历史教训，勿重蹈）

以下每条都真实付出过修复成本（对应 git log 或仓库内报告文档）：

1. **SW 无条件 SWR 回旧 HTML = 用户看到整套旧版界面**（2026-11-14 版本门卫修复）。
   任何「HTML 可以先回缓存」的新想法都要先回答：部署换版后旧页怎么自愈？
2. **SW 里写模板字符串** → 外层字面量提前终止 → 构建产物语法错误。守卫测试会拦，
   但别靠它兜底。
3. **旧 HTML 引用的旧 chunk 被 prune 掉** → 离线刷新 504 → hydration 白屏。所以有
   `asset_refs__` 保护集；动淘汰逻辑（`pruneCache`）必须理解 keepPaths 前缀保护与
   RSC 优先逐出。
4. **RSC 请求失败返回 503 HTML** → Next 客户端路由解析 flight 失败 → 白屏无出口。
   必须走 307 回退整页导航（`rscHandler`）。
5. **hydration mismatch**：任何 `Date`/时区/`navigator` 相关的 SSR 输出都要固定时区
   或客户端守卫。`/ci` 页踩过两次（`resolvedOptions` 与 `toLocaleString` 在
   SSR/客户端不同）。
6. **窄屏 flex 不换行**：`flex-1`（basis:0%）在 flex-wrap 下恒不换行，标题被压到 0
   宽溢出盖按钮（编译-13）。需要换行的弹性盒用 `flex-1 basis-56` 这类真实 basis。
7. **元数据缓存桶被 `caches.open()` 意外创建**：页面统计前先 `caches.has()`（审查
   P3-15）。所有「只读检查」的 Storage API 都要注意副作用创建。
8. **`navigator.serviceWorker.ready` 只在挂载时读一次**：SW 晚激活则按钮永久禁用
   （PWA-15）。状态消费要用事件/轮询刷新。
9. **离线同步必须 `await` 进 extendable event 生命周期**：脱离 waitUntil 的任务在 SW
   回收时被杀（实测 616 页 0 入库）。
10. **设置读取必须逐字段归一化**：localStorage 是用户数据，可能是旧版本/半截/被插件
    篡改的 JSON。任何新字段走「DEFAULT 兜底 + 显式类型检查」。
11. **AI Key 永不进仓库**：`.env.example` 曾真实泄露（已轮换）。示例文件只放占位符；
    用户侧 AI Key 只存 localStorage，经 `/api/ai/proxy` 转发，服务端无状态。
12. **`/api/*` 与 SW**：fetch handler 对 `/api/` 直接放行不缓存（MT/AI 必须走网络），
    新增 API 路由自动享受该规则，别在 SW 里给它加缓存分支。
13. **仓库里的大 JSON 是不可再生的历史快照之外的一切来源**：`data/` 下任何文件不要
    手改；修复数据用对应脚本的 backfill/repair 模式。
14. **Vercel 上 `os.tmpdir()` 与项目目录跨设备**：`rename` 必 EXDEV（`copy` 不受限）。
    安装/构建类脚本的 staging 一律建在**项目盘内**再落位（`scripts/fetch-runtime.mjs`
    已如此），别写跨盘 rename。
15. **测试文件命名会被 npm test 的 glob 误收**：类测试命名（`*.test.*`/`*.spec.*`/
    `*-test.*`）只允许出现在 `test/`，且 `test/` 内必须是 `.test.mjs`；E2E / Playwright
    脚本的文件名**不得含 test/spec 字样**（`e2e/` 目录名也是刻意起的）。三守卫见
    `test/guard-test-discovery.test.mjs`——违反它 CI 连红过 4 次。
16. **Vercel Ignored Build Step 与数据提交的 `[skip ci]` 撞车 = 生产永不更新**
    （2026-11-16）。`[skip ci]` 只是给 GitHub Actions 看的；Vercel 项目面板曾配置
    `git log -1 --pretty=%s | grep -q '\[skip ci\]' && exit 0 || exit 1`，于是每小时
    数据提交全部 `Canceled by Ignored Build Step`，站点停在最后一个非数据提交的 build
    （实测停了 29 小时：牛客 Round 170 六道题早在仓库里，生产 `/contests/nowcoder/143406`
    仍 404）。现由 `vercel.json` 的 `ignoreCommand`（仅 `[vercel skip]` 跳过）接管。
    **排查「数据在仓库里但页面 404」先比对 `/ac-build.json` 的 build SHA 与 main 头**；
    `vercel ls` 里 Status=Canceled 的生产部署就是被忽略步跳过的。
17. **题号里的 URL 查询串会变成文件名里的 `?`**（2026-11-17）。CF 的题面链接形如
    `/gym/106728/problem/E?statementsLocale=ru`（切换题面语言），旧版
    `fetch-cf-gyms.mjs` 的 `parseGymPage` 只按 `/problem/` 切一刀就把后半段整段当题号
    → 同一题出现两个 index（`E` 与 `E?statementsLocale=ru`）→ 落成
    `data/cf-gyms/problems/106728e?statementslocale=ru.json`。`?` 是 Windows 保留字符，
    这类文件在 Windows 上永远 checkout 不出来，而 `lib/data.js` 的 id 白名单又拒绝它
    → 索引里挂着、点进去 404。**教训：任何「从 URL 推导出来的字符串」在变成 id /
    文件名之前必须过 `lib/problem-id.mjs` 的 `sanitizeProblemId`**；查询与写入共用同一条
    规则（`problemFileName`），否则改名后查询规则不同步就会全站 404。存量修复脚本
    `scripts/normalize-problem-ids.mjs`（幂等，可反复跑），回归测试
    `test/problem-id.test.mjs`。

18. **错误边界只会 `reset()` = 用户被迫自己清缓存**（2026-11-17 排查）。部署换版后
    SW 缓存里可能留着旧构建的整页 HTML / RSC 载荷，浏览器抛出的消息因引擎而异
    （webpack 模块表错配的 `Cannot read properties of undefined (reading 'call')`、
    Safari 的 `Importing a module script failed.`、旧 chunk 被 CDN 404 成 HTML 的
    `MIME type of "text/html"`），旧版 `CHUNK_FAIL_RE` 一条都认不出来 → 落到通用
    文案「渲染此页面时发生了意外错误。」，而按钮走 `reset()`（原地重渲同一棵坏树）
    → 刷不掉旧缓存，用户只能自己去「清缓存 + 硬刷」。现在：归类集中在
    `lib/error-classify.mjs`（有单测）、主动作是整页刷新、构建号不一致时自动丢本页
    缓存重载。**教训：任何「换版后旧缓存」引发的错误，恢复动作必须是重载/清缓存，
    不能是原地重试；错误文案的识别规则要跟着浏览器真实消息走，并写成测试。**
    排查同类问题先看错误页折叠的「排障信息」（错误原文 + 本页/线上构建号）。

19. **「MathJax 渲染过的页面」是抓取解析的暗礁**（2026-11-17，142 道题面受影响）。
    CF 的题面 HTML 里既有 `$$$…$$$` 源码标记，也可能已被 MathJax 换成「预览 + 字形树 +
    MathML + `<script type="math/tex">`」四件套。旧解析器两件事同时做错：丢掉 script 节点
    （TeX 原文没了）、把字形树与 MathML 当正文（重复两份）。**教训：解析外部 HTML 时先问
    「这个元素是内容还是它的渲染副产物」，再决定 `node.type` 的过滤范围；htmlparser2 对
    script/style 有独立 type，别只认 `tag`。** 影响面是全域的（`sanitizeText` 都未必能救），
    所以存量只能靠重抓修；重抓脚本把校验写成硬门（见 §3.8）。
20. **题名是纯文本出口**（2026-11-17）：`document.title`、题目切换 `<select>`、面包屑、
    列表卡片、复制题目都用裸 `title`/`titleZh`，而题名（尤其 AI 译名）里常带 `$k$`
    ——不做处理就会显示 LaTeX 源码（`codeforces/1282b2` 的「一份的钱买 $k$ 份」曾被用户
    看到）。统一在数据出口拍平：`lib/problem-title.mjs` 的 `plainTitle()`/`plainTitled()`，
    在 `lib/data.js` 的 `getProblem` 与 `scripts/build-index.mjs` 两处生效。**新增任何
    「题名出口」别自己写正则，走这个模块；题面正文的公式不受影响。**
21. **存量题面有三种数学脏形态，靠渲染层兜底 + 抓取端根治，别只修一头**（2026-11-17）：
    ① 定界符彻底丢失、只剩裸 TeX（约 1400 题面）；② 定界符内侧带空白（`$ 1 \le n \$`）；
    ③ MathJax 竞态导致的字形重复。渲染层（`renderRich` 的宽松/抢救/折叠四段，见 §3.5）
    兜① ②③，抓取端（§3.8 的 html2md 修复 + 重抓脚本）治根。改任一侧都要跑
    `scripts/audit-statement-render.mjs` 对比全库数字（只降不升），否则很容易修好 A 类
    又回归 B 类（本轮第一版就出现过 404 个回归：CJK 守卫把中文标点当正文证据）。
22. **CF Gym 时间不能用页面兜底日期，也不能忽略 UTC 偏移**（2026-11-19）：隐藏 gym
    详情页曾从整个 `body` 找日期，把页脚 `Server time`（即抓取时间）当成 `startTime`；
    列表页则丢掉 `UTC+8` 后缀再按 UTC 解析，造成固定时差。开始时间只从列表开始时间列 /
    `table.infos` 解析并换算偏移，官方 `contest.list` 的 `startTimeSeconds` 有值时必须覆盖
    旧值；无权威时间的隐藏 gym 留 `null`，按 id 排在有时间的比赛之后。纯函数与回归测试在
    `lib/cf-gym-time.mjs` / `test/cf-gym-time.test.mjs`。
23. **表格里 `max-w-0` + `truncate` 会把标题压成 0 宽并让相邻列文字互相覆盖**（2026-11-22，
    `/history` 错位）：auto 表格布局不会按 `max-w-0` 收缩内容，flex 项又会把可收缩的
    `truncate` 标题压到零宽，于是平台题号溢出到「首次访问」列。表格改用 `table-fixed`
    并在首个 `th` 上写明确列宽（日期列 `w-[9.5rem]`、停留 `w-[4.5rem]`、判题 `w-[5rem]`），
    标题容器加 `min-w-0 flex-1`；移动端搜索框与清空按钮单独成行（`w-full sm:w-auto`），
    避免搜索框被两个下拉框挤成一条缝。改动列表类页面后用 Playwright 在 320/390/768/1440px
    量一遍 `scrollWidth === viewport` 与首行单元格宽度。
24. **`ci-logs` 孤儿分支每次归档都会触发一次失败的 Vercel 预览部署**（2026-11-23）：
    `archive-logs.yml` 把作业日志推到只有 `jobs/*.log` 的孤儿分支 `ci-logs`，Vercel for
    GitHub 对任何分支的 push 都会建预览部署，于是每次归档都报
    `[NEXT_NO_VERSION] No Next.js version detected`（2 秒失败）。提交信息里的
    `[vercel skip]` 完全无效——`ignoreCommand` 写在 main 的 `vercel.json` 里，而这个分支
    没有该文件（**提交信息里的跳过标记只在「该提交自己的 vercel.json 定义了
    对应 ignoreCommand」时才起作用**）。修复：main 的 `vercel.json` 加
    `"git": {"deploymentEnabled": {"ci-logs": false}}`（部署创建前就跳过），同时
    `archive-logs.yml` 往分支根写一份 `vercel.json`
    （`ignoreCommand: "exit 0"`）作为兜底（已创建的部署在 Ignored Build Step 阶段取消，
    状态是 Canceled 而非 Error）。**新增「只存数据/日志的分支」时照抄这条，别指望提交
    信息标记或面板设置兜底。**

25. **「译完 === 原文」的空转翻译**（2026-12-07）：翻译队列只看 `statementMd &&
    !statementZhMd`，抓取时没标成 zh 的中文题（牛客 12 道、cf-gyms 110 道）就被 AI
    再翻一遍，模型往往把原文抄回来 —— 页面挂着「AI 翻译」来源芯片却没有译文。同类还有
    「纯图片/公式题」：模型无内容可翻，返回同一张图。修法是翻译前置判定 + 稳定标记
    （`官方原文` / `无需翻译`），见 §3.8。**教训：队列的准入条件不能只看「缺字段」，
    要先问「这段原文真的需要翻译吗」；判不出来就写成显式状态，别让它每轮重试。**

## 7. 常见任务手册

### 加一个站点设置项

1. `components/settings.jsx`：`DEFAULT_SETTINGS` 加字段（带类型合理的默认值）；
2. `loadSettings()` 归一化分支（缺失→默认，类型错→默认）；
3. UI：设置页六分区之一（`components/settings/AppearanceSection.jsx` 等）或编译器
   分区（`components/compiler/CompilerSettingsSection.jsx`）；布局用
   `SectionCard`/`controls.jsx` 的「组 → 行」结构；
4. 若影响已有行为，在 `lib/settings-io.js` 确认该键已随 `stmt-settings-v1` 整体导出
   （默认是，除非你新开了独立键）；
5. 若是编译器偏好，还要考虑 `ysc-cp-settings-changed` 事件通知已打开的 CompilerDock。

### 加一个新页面

1. `app/<route>/page.jsx`（静态页优先；读 data 用 `lib/data.js`，注意
   `next.config.mjs` 的 `outputFileTracingIncludes`）;
2. 导航入口在 `components/SiteHeader.jsx`（顶栏自适应收纳，按优先级递减）；
3. 站内跳转进度条/悬停预取由 `NavigationProgress` 全局接管，无需页面内处理；
4. 错误兜底自动落到 `app/error.jsx`，确认该页的离线提示语义是否需要定制。

### 加一个新 OJ 平台

1. `lib/platforms.js` 注册元数据（徽章/标签/颜色，客户端安全纯数据）；
2. `scripts/lib/` 新增抓取模块（走 `http.mjs`；反爬用 Playwright），
   `scripts/fetch.mjs` 加 `runXxx()` 与 CLI 参数；
3. `data/<platform>/contests.json + problems/{id}.json` 结构对齐现有平台；
4. `scripts/build-index.mjs` / `lib/data.js` 覆盖新目录；`offline-manifest.json`
   路由、`ContestsBrowser` 类型筛选（`lib/contest-type.js`）、`fetch.yml` 流程同步；
5. 若题面为中文（如牛客），抓取时直接写 `statementZhMd`，来源芯片标「官方中文」；
6. **【强制同步】原站完整网页内嵌与一键提交扩展适配**：
   - 在 `lib/origin-platforms.mjs` 的 `ORIGIN_PLATFORMS` 注册原题/提交/记录 URL 解析器、域名、会话 Cookie 与语言关键词；
   - 在 `extensions/ac-bridge/src/config.js` 的 `PLATFORM_SPECS` 与 `DEFAULT_EXT_SETTINGS.cookiePlatforms` 注册新平台；
   - 在 `extensions/ac-bridge/src/adapters/` 新增适配器（`getLanguages` / `submit` / `pollVerdict`）并登记到 `adapters/index.js`；
   - 在 `extensions/ac-bridge/manifest.json`（`host_permissions` + `content_scripts[1].matches`）与 `extensions/ac-bridge/rules/frame-headers.json`（`requestDomains`）补齐域名；
   - 运行 `npm run ext:pack` 检查开发包，`npm run ext:pack:store` 生成商店包，并确认 `node --test test/origin-bridge.test.mjs` 的平台对齐守卫通过。

### 改 Service Worker / 离线策略

见 §3.4 的检查单。特别提醒：任何新缓存桶要加入 `ALL` 数组（activate 清理白名单），
否则每次部署 activate 会把它删掉。

## 8. 相关文档

- [`docs/GUIDE.md`](docs/GUIDE.md) 和 [`lib/guide-docs.js`](lib/guide-docs.js) 为用户教程，同步规则见本文开头。
- [`docs/EXTERNAL-REFERENCES.md`](docs/EXTERNAL-REFERENCES.md)：**外部引用总表**——npm 依赖、上游仓库与二进制来源、抓取数据源、浏览器 CDN、服务端代理白名单、CI/部署外部依赖、数据正文里的 226 个外链域名与代理白名单缺口。新增/替换任何外部来源（依赖、CDN、代理白名单、抓取上游）后同步更新它。
- `README.md`：面向使用者的功能/部署/数据来源说明。
- `FIX-REPORT.md` / `OPTIMIZATION-REPORT-2026-11-10.md` / `PLAN-2026-11-11.md` /
  `TEST-REPORT*.md`：历史审查与优化记录——陷阱清单（§6）多半出自这里，改相关模块前
  值得先读对应章节。
- `lib/changelog.js`：站点版本日志（用户可见，发布功能时更新它）。
