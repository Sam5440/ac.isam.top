# 外部引用总表（External References）

> 盘点时间：2026-12-10 · 基线 commit `613068700`
> 2026-12-15 增补了样例检验依赖、抓取期 AI 用途和 Codeforces 2296 的题面来源。汇总数量仍按原盘点基线统计。
> 范围：本仓库（`Sam5440/ac.isam.top`）代码、数据、CI、部署、扩展与文档中**一切来自仓库之外**的依赖。
> 目的：换源、审计、断网降级、合规（许可证/隐私）与供应链风险排查时，一份表就能回答「这个站点/包从哪来、谁能改、断了会怎样」。

---

## 0. 一页速览

| 类别 | 数量 | 关键事实 |
| --- | --- | --- |
| npm 直接依赖 | 23（19 运行时 + 4 开发） | 全部来自 `registry.npmjs.org`，无 git/tarball 依赖 |
| npm 传递依赖 | 148 个包 | 含 LGPL-3.0（sharp-libvips）、MPL-2.0（lightningcss）、CC-BY-4.0（caniuse-lite） |
| 上游 GitHub 仓库（非 npm） | 3 | `Sam5440/ys_problem_web`（运行时二进制 + 代码参考）、`cppstudio-io/wasm-clang-runtime`、`beijixiaohu/OJBetter` |
| 抓取数据上游 | 6 个 API + 5 个 OJ 站点 | kenkoooo / Codeforces API / Clist / AtCoder / CF / 牛客 / 洛谷 |
| 浏览器运行时 CDN | 4 类 | jsDelivr(Pyodide)、HuggingFace/魔搭/hf-mirror(WebLLM)、raw.githubusercontent(wasm 库)、百度统计 |
| 服务端转发白名单 | 18 + 9 + N | AI 服务商 18 家、图片图床 9 精确 + 5 后缀、MT 4 渠道 |
| 数据内容外链域名 | **226** 个 / 67,773 条 URL | 其中图片 21,321 张、PDF 855 个；**82 张图片域名不在代理白名单** |
| 扩展 `ac-bridge` 触达域名 | 5 个 OJ + 本站 + chat.deepseek.com | 另可用户自定义域名（可选权限 `https://*/*`）；DeepSeek 仅代理 `/api/v0/` 网页对话接口 |

**最先要记住的三件事**：

1. **代码引用**（谁在编译/运行时被 import）与**数据引用**（题面里的外链图片/PDF）是两套完全不同的东西——后者有 226 个域名，不在任何白名单里，只有导出 PDF 时才需要处理。
2. **仓库里没有 `LICENSE` 文件**，但 `scripts/lib/translate.mjs` 明确标注「ported line-by-line from OJBetter (GPL-3.0)」——见 §8 风险 2。
3. **`public/compiler/` 是外部仓库产物**（139MB，gitignored），构建期经 codeload 拉取并逐文件校验 blob SHA——它是构建链上唯一的「非 npm 外部二进制」单点。

---

## 1. npm 依赖（`package.json` + `package-lock.json`）

全部 `resolved` 指向 `https://registry.npmjs.org`，**无 git 依赖、无 tarball URL、无私有 registry**（无 `.npmrc`，lockfileVersion 3）。

### 1.1 运行时依赖

| 包 | 声明版本 | 实际安装 | 许可证 | 用途 |
| --- | --- | --- | --- | --- |
| `next` | `^15.5.4` | 15.5.28 | MIT | 框架（App Router / SSG / Route Handler） |
| `react` | `^19.1.0` | 19.3.1 | MIT | UI |
| `react-dom` | `^19.1.0` | 19.3.1 | MIT | UI |
| `tailwindcss` | `^4.3.3` | 4.3.3 | MIT | 样式 |
| `@tailwindcss/postcss` | `^4.3.3` | 4.3.3 | MIT | 构建插件 |
| `katex` | `^0.16.22` | 0.16.47 | MIT | 公式渲染（含 `katex.min.css` 与字体，随包自托管） |
| `marked` | `^15.0.12` | 15.0.12 | MIT | Markdown → HTML |
| `highlight.js` | `^11.12.0` | 11.12.0 | BSD-3-Clause | 代码高亮 |
| `monaco-editor` | `0.58.0` | 0.58.0 | MIT | IDE 编辑器（ESM 本地打包，**无 CDN loader**） |
| `quickjs-emscripten-core` | `^0.32.0` | 0.32.0 | MIT | 在浏览器 Worker 内创建 QuickJS 运行时，执行样例检验程序 |
| `@jitl/quickjs-wasmfile-release-sync` | `^0.32.0` | 0.32.0 | MIT | 随站点发布的 QuickJS WASM，按需同源加载 |
| `lucide-react` | `^1.50.0` | 1.65.0 | ISC | 图标 |
| `@radix-ui/react-accordion` | `^1.2.20` | 1.3.1 | MIT | 无障碍折叠 |
| `@radix-ui/react-slot` | `^1.3.3` | 1.5.0 | MIT | Slot 原语 |
| `class-variance-authority` | `^0.7.1` | 0.7.1 | Apache-2.0 | 变体样式 |
| `clsx` | `^2.1.1` | 2.1.1 | MIT | className 拼接 |
| `tailwind-merge` | `^3.7.0` | 3.7.0 | MIT | className 去冲突 |
| `parse5` | `^7.3.0` | 7.3.0 | MIT | 题面 XSS 白名单重建（`lib/render.js`） |
| `@mlc-ai/web-llm` | `^0.2.87` | 0.2.87 | Apache-2.0 | 浏览器 WebGPU 本地补全引擎 |
| `@vercel/analytics` | `^2.0.1` | 2.0.1 | MIT | 访问统计 |
| `@vercel/speed-insights` | `^2.1.0` | 2.1.0 | Apache-2.0 | 性能指标 |

两个 QuickJS 包共用传递依赖 `@jitl/quickjs-ffi-types`（0.32.0，MIT）。`lib/compiler/checker.worker.js` 调用 `lib/compiler/checker-vm.mjs`，在浏览器本地将样例输入、期望输出和实际输出传给检验程序。执行检验时不调用外部服务，也不外发用户代码或样例数据。

### 1.2 开发依赖

| 包 | 声明 | 实际 | 许可证 | 用途 |
| --- | --- | --- | --- | --- |
| `playwright` | `^1.63.0` | 1.64.1 | Apache-2.0 | E2E 回归 + 抓取时的真实 Chromium |
| `cheerio` | `^1.1.2` | 1.2.0 | MIT | 服务端 HTML 解析（抓取脚本） |
| `@algoproclub/clangd-wasm` | `0.2.0` | 0.2.0 | Apache-2.0 WITH LLVM-exception | C++ 语义服务，构建时校验并改写加载脚本，不分发 GNU 头文件和系统索引。第三方说明见 `public/licenses/clangd-wasm.txt` |
| `browser-basedpyright` | `1.40.2` | 1.40.2 | MIT | Python 语义服务，构建时复制含 typeshed 的 Worker 及 `LICENSE.txt` |

### 1.3 传递依赖的许可证分布（148 个包）

| 许可证 | 包数 | 代表 |
| --- | --- | --- |
| MIT | 82 | 主体 |
| Apache-2.0 | 20 | `next` 的部分工具链 |
| MPL-2.0 | 12 | `lightningcss`（Tailwind 4 依赖） |
| LGPL-3.0-or-later | 10 | `@img/sharp-libvips-*`（Next 图片优化） |
| BSD-2-Clause | 10 | `entities` 等 |
| ISC | 5 | `lucide-react` 等 |
| BSD-3-Clause | 2 | `highlight.js` |
| CC-BY-4.0 | 1 | `caniuse-lite`（浏览器数据） |

> 均为 Next/Tailwind 生态的常规组合，**不对站点分发源码**（Vercel 构建产物为打包后的 bundle），LGPL 的 sharp-libvips 以独立 `.node`/`.wasm` 形式存在，属常规可接受用法；若要「下载全部源码」分发，需单独复核。

---

## 2. 上游仓库与非 npm 代码来源

这是「代码/二进制来自别处」的全部清单，共 3 个外部仓库 + 1 个未标注仓库。

| 上游 | 关系 | 触及位置 | 固定方式 | 断了会怎样 |
| --- | --- | --- | --- | --- |
| **`Sam5440/ys_problem_web`**（同维护者） | ① C++ 编译运行时的**二进制来源**（`data/runtime` 分支）② 代码结构/UI 参考（`lib/zh-store.js` 明示移植） | `scripts/fetch-runtime.mjs:24-25`（`SLUG`/`COMMIT`）、`README.md:64`、`components/settings/AboutSection.jsx:50`、`lib/compiler/runtimes.js:9`、`lib/zh-store.js:4` | **commit 钉死** `8ef570b6173f40071c4f5852a6424ac70bbe773c` + 7 个文件逐个 blob SHA-1 校验 | `npm run build` 直接失败（`fetch-runtime` 拉不到 `public/compiler/`）。已有本地缓存时跳过。 |
| **`cppstudio-io/wasm-clang-runtime` v0.1.0** | 上游血统（Apache-2.0），经上一条间接获得 | `public/compiler-js/bridge.js:4-6`（改编自其 `compiler-bridge.js` / `error-parser.js`） | 随 `ys_problem_web` 一起分发 | 无独立依赖 |
| **`binji/wasm-clang`**（WebAssembly Community Group） | 更上游（Apache-2.0） | `public/compiler-js/shared.js:1-11` 保留原始版权头 | 文件内固定 | 无 |
| **`llvm/llvm-project`** | clang 22.1.8 二进制血统 | `public/compiler/manifest.json:3`（记录 commit `4434dabb…`） | 版本字符串 | 无 |
| **`beijixiaohu/OJBetter`**（GPL-3.0） | 零凭证翻译协议**逐行移植** | `scripts/lib/translate.mjs:1-3`；`lib/client-mt.js` 为同协议的浏览器版（未标注移植） | 无版本固定（协议实现） | 无运行时依赖，但见 §8 风险 2 |
| **`ACM-IDE-online`**（来源仓库未在本仓库内标注） | AI 补全设置（`settings.js` AI 部分）移植 | `lib/ai/ai-settings.js:2` | 无 | 无 |
| **`mlc-ai/binary-mlc-llm-libs`** | WebLLM wasm 库（`@mlc-ai/web-llm` 内置引用） | 运行时由库自行请求 `raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/main/web-llm-models/v0_2_87/…` | 库版本 0.2.87 | 浏览器本地补全无法加载（不影响其它功能） |
| **`mlc-ai/Qwen2.5-Coder-*-MLC`**（HuggingFace / 魔搭镜像） | WebLLM 权重 | `lib/ai/webllm.js:19-23`（5 个模型 ID） | 模型 ID 固定 | 同上 |

> 注：`scripts/build-cpp-runtime.mjs` 在本仓库**不存在**（只在注释里被引用），真实构建脚本在上游 `ys_problem_web` 里。

---

## 3. 数据来源（抓取管线 `scripts/`）

| 上游 | 接口/页面 | 代码位置 | 认证 |
| --- | --- | --- | --- |
| **kenkoooo.com** | `/atcoder/resources/{contests,problems,problem-models}.json` | `scripts/lib/atcoder.mjs:5` | 无 |
| **atcoder.jp** | `/contests/{cid}/tasks/{pid}?lang=en`（题面 HTML） | `scripts/lib/atcoder.mjs:6` | 无 |
| **Codeforces API** | `/api/contest.list`、`/api/problemset.problems` | `scripts/lib/cf.mjs:10,21` | 无 |
| **nerc.icpc.global** | [NEF 2026 官方题册 PDF](https://nerc.icpc.global/archive/2026/nef-2026-statement.pdf) | 用于补录 Codeforces 2296 的题目（`data/codeforces/problems/`） | 无 |
| **codeforces.com** | 比赛/题面页面（**必须真实 Chromium 过 Cloudflare**） | `scripts/lib/cf.mjs:6`、`scripts/lib/cf.mjs` 全文 | 可选 `CF_HANDLE`/`CF_PASSWORD` |
| **codeforces.com/gym/** | 列表页、gym 详情、题面、附件 PDF | `scripts/fetch-cf-gyms.mjs`、`scripts/lib/gym-attachments.mjs`、`scripts/lib/pdf-statement.mjs:215` | 同上 |
| **clist.by** | `/api/v4/json/contest/`（比赛日历快照） | `scripts/lib/clist.mjs:6` | `CLIST_API_KEY`（Authorization 头） |
| **ac.nowcoder.com** | `acm/contest/vip-index`、`problem-list`、题面页 | `scripts/lib/nowcoder.mjs:21`、`scripts/lib/nowcoder-browser.mjs:19` | 无 |
| **www.nowcoder.com** | `/equation?tex=`（公式 SVG 还原） | `scripts/lib/nowcoder.mjs:472` | 无 |
| **www.luogu.com.cn** | `/problem/{pid}`、`/contest/{id}`、`?_contentOnly=1` | `scripts/lib/luogu.mjs:24` | 匿名 Playwright 过反爬挑战 |
| **cdn.luogu.com.cn** | 题面图片（相对链接补全） | `scripts/lib/luogu.mjs:81` | 无 |
| **AI 翻译与样例检验程序生成** | OpenAI 兼容 `/chat/completions` | 抓取期通过 `scripts/lib/llm.mjs` 翻译题面、标注题型并生成检验程序 | 复用 `TRANSLATE_*`，PDF 整理可另配 `PDF_FORMAT_*` |
| **本地 `pdftotext`/`pdftoppm`** | PDF 取字与渲染（poppler-utils） | `scripts/lib/gym-attachments.mjs:71`、`gym-pdf-split.mjs` | CI 里 `apt-get install poppler-utils` |

数据落地规模（`data/index.json`）：**32,986 题 / 6,510 场**，五平台分布：

| 平台 | 比赛 | 题目 | 目录体积 |
| --- | --- | --- | --- |
| codeforces | 2,007 | 12,716 | 87 MB |
| nowcoder | 1,424 | 8,479 | 42 MB |
| cf-gyms | 2,023 | 4,874 | 38 MB |
| luogu | 259 | 3,861 | 23 MB |
| atcoder | 797 | 3,056 | 17 MB |
| private（加密） | 1 | — | 密文 |

`data/clist.json` 快照：322 场 / 36 个不同来源站点（`codechef.com`、`tlx.toki.id`、`ucup.ac`、`kep.uz`…），仅作为**构建期静态数据**，页面不再回源。

---

## 4. 浏览器直接加载的外部资源（运行时）

「提交 Issue」由 `lib/problem-issue.mjs` 生成 `https://github.com/Sam5440/ac.isam.top/issues/new` 链接，仅在用户点击后打开预填草稿。无需站点持有 GitHub 凭据，不自动发布。模拟赛使用公开原题地址，私有题只附不带密码的页面链接。

| 资源 | 域名 | 触发条件 | 代码位置 | 失败表现 |
| --- | --- | --- | --- | --- |
| **Pyodide**（4 个版本线） | `cdn.jsdelivr.net/pyodide/v{314.0.7,0.29.3,0.27.7,0.26.4}/full/` | 用户运行 Python 且未下载运行时 | `lib/compiler/runtimes.js:21,27,33,39` | Python 编译不可用；Cache API 命中时离线可用 |
| **C++ 运行时** | **同源** `/compiler/*`（由外部仓库注入） | 首次运行 C++ | `lib/compiler/runtimes.js:66`、`public/compiler-js/cpp-worker.js` | 无外部网络依赖（这是刻意的） |
| **增强语言服务** | **同源** `/language-services/` 版本目录，clangd 另复用 `/compiler/sysroot22.tar` | 首次启用相应语言或手动下载 | `scripts/prepare-clangd.mjs`、`scripts/prepare-pyright.mjs` | 独立 Worker 在本机分析当前文件，离线使用 `ac-runtime`，加载失败临时回退轻量检查 |
| **WebLLM 权重** | `huggingface.co` → 失败回落 `hf-mirror.com` / `modelscope.cn` | 用户选择 WebGPU 本地补全 | `lib/ai/webllm.js:71-73,89,117,162` | 本地补全不可用 |
| **WebLLM wasm 库** | `raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs` | 同上 | `node_modules/@mlc-ai/web-llm` 内置 | 同上 |
| **百度统计** | `hm.baidu.com/hm.js?e95fdee4…` | 全站（`<head>` 内联 `<script async src>`） | `lib/baidu-analytics.mjs:7`、`app/layout.jsx:106` | 统计丢失，无功能影响 |
| **Vercel Analytics** | 同源 `/_vercel/insights/script.js` + `/_vercel/insights/event`（debug 模式走 `va.vercel-scripts.com`） | 全站 | `app/layout.jsx:21` | 同上 |
| **Vercel Speed Insights** | 同源 `/_vercel/speed-insights/script.js`（debug 走 `va.vercel-scripts.com`） | 全站 | `app/layout.jsx:22` | 同上 |
| **CF Rating 小组件** | `codeforces.com/api/user.info?handles=` | 首页 `cf-rating` 组件存在时 | `components/home/HomeWidgets.jsx:326` | 组件显示错误态 |
| **天气小组件** | `geocoding-api.open-meteo.com/v1/search`、`api.open-meteo.com/v1/forecast` | 首页 `weather` 组件存在时 | `components/home/HomeWidgets.jsx:367,382` | 组件显示错误态 |
| **原站内嵌 iframe** | 五平台原站（见 §6） | 用户点「一键提交 / 填码进原站 / 打开原题网页」 | `components/origin/OriginPanel.jsx:984` | 面板提示需扩展或无法内嵌 |
| **题面 PDF 内嵌** | 数据里的 `statementPdf` 远端地址（819 个在 codeforces.com） | 打开 PDF 题面 | `components/ProblemStatementViewer.jsx:98` | 空白 + 提示走原站 |

**没有任何外部字体、外部 CSS、外部 JS bundle**：KaTeX 字体随 npm 包自托管、Monaco 走本地 ESM、`next/font` 未使用、`app/globals.css` 无 `@import url(https://…)`。

---

## 5. 服务端代理白名单（`/api/*` 可达的外部域名）

这三张表是「服务端会代你出站」的全部范围，放宽任何一条都要先想清攻击面。

### 5.1 `/api/ai/proxy` —— `lib/ai-proxy.mjs:3-9`

```
api.openai.com            api.anthropic.com        api.deepseek.com
openrouter.ai             api.siliconflow.cn       api.moonshot.cn
api.moonshot.ai           open.bigmodel.cn         dashscope.aliyuncs.com
dashscope-intl.aliyuncs.com  generativelanguage.googleapis.com
api.groq.com              api.together.xyz         api.mistral.ai
api.x.ai                  api.perplexity.ai        api.z.ai
api.minimax.chat
```

可经环境变量 `AI_PROXY_ALLOWED_HOSTS` 追加（逗号分隔，仅主机名，禁 scheme/路径/通配符）。防护：同源校验、DNS 解析全地址公网 + 连接钉死、禁重定向、方法/头白名单、4MB 请求 / 8MB 响应、55s 超时、120 req/min/IP。

### 5.2 `/api/img` —— `lib/image-proxy.mjs:12-26`

精确：`img.atcoder.jp`、`atcoder.jp`、`espresso.codeforces.com`、`codeforces.com`、`uploadfiles.nowcoder.com`、`japl.pl`、`cdn.luogu.com.cn`、`cdn.luogu.org`、`img.luogu.com.cn`
后缀：`.atcoder.jp`、`.codeforces.com`、`.nowcoder.com`、`.luogu.com.cn`、`.luogu.org`
仅 HTTPS、默认端口、无用户信息、8MB、3 次重定向。

### 5.3 `/api/mt/[channel]` —— `app/api/mt/[channel]/route.js`

渠道白名单：`deepl`、`youdao`、`iflyrec`（`caiyun` 由浏览器直连 `api.interpreter.caiyunai.com`）。上游域名在 `scripts/lib/translate.mjs`：

| 渠道 | 上游域名 |
| --- | --- |
| DeepL | `www2.deepl.com/jsonrpc`（Origin/Referer 伪装 `www.deepl.com`） |
| 有道 | `dict.youdao.com/webtranslate`、`dict.youdao.com/webtranslate/key`（Referer `fanyi.youdao.com`） |
| 讯飞 | `www.iflyrec.com/TranslationService/v1/textTranslation` |
| 彩云 | `api.interpreter.caiyunai.com/v1/{user/jwt/generate,translator}`（浏览器直连） |
| 彩云(备用/存档) | `fanyi.caiyunapp.com`（Origin 伪装） |
| Google | `translate.google.com/m` —— **默认关闭**，`TRANSLATE_SERVICES` 不含 |

> 这些是各产品**网页前端接口**，无官方授权、无 SLA，注释里已注明「随时可能失效，勿复活 Edge / deeplx」。

---

## 6. 原站内嵌与扩展（`ac-bridge` v2.8.0）触达的域名

| 位置 | 域名 |
| --- | --- |
| `lib/origin-platforms.mjs`（网页端适配器） | `atcoder.jp`、`codeforces.com`（含 `/gym/`）、`ac.nowcoder.com`、`www.nowcoder.com`、`www.luogu.com.cn`（Cookie 范围含父域 `nowcoder.com`、`luogu.com.cn`） |
| `extensions/ac-bridge/manifest.json` `host_permissions` | 上述 5 平台页面域名及 Cookie 读写所需的父域/HTTP 权限（`atcoder.jp`、`codeforces.com`、`nowcoder.com` / `ac.nowcoder.com` / `www.nowcoder.com`、`luogu.com.cn` / `www.luogu.com.cn`） + `ac.yslsy.top` + `localhost` / `127.0.0.1` + `chat.deepseek.com`（仅用于代理 DeepSeek 网页对话 `/api/v0/` 请求，独立于 OJ 白名单、Cookie 兼容与响应头规则） |
| `extensions/ac-bridge/manifest.json` `optional_host_permissions` | `https://*/*`（用户授权自定义域名后启用，见 `src/background.js:446`） |
| `extensions/ac-bridge/rules/frame-headers.json` `requestDomains` | 上述 5 个 OJ 域名；`initiatorDomains` = `ac.yslsy.top` / `localhost` / `127.0.0.1` |
| 商店包（`npm run ext:pack:store`） | 剥离 localhost、`STORE_BUILD=true`、`dist/edge-store/` 产物上传 Partner Center，并同步同一份构建到 `public/downloads/ac-bridge-extension.zip` |
| 题目页、设置页的扩展安装与更新入口 | 商店链接 `https://microsoftedge.microsoft.com/addons/detail/gibokamnbbipmoahpncpmigaamljlakk` 打开 Edge 加载项商店；同时提供站内手动下载包 `public/downloads/ac-bridge-extension.zip`（由 `npm run ext:pack:store` 生成，与商店包同一份构建），不提供站外自动更新机制 |

扩展**不含任何远程代码/远程配置**，所有 OJ 解析逻辑在网页端 `lib/origin-adapters/`；DeepSeek 的 PoW 求解器（`public/deepseek/sha3_wasm_bg.wasm`，随站点自托管）、协议与 SSE 解析同样在网页端完成，扩展只转发白名单内的 `/api/v0/` 请求并附带官网登录态与 Cookie。

---

## 7. CI / 部署侧外部依赖

### 7.1 GitHub Actions

| 依赖 | 位置 |
| --- | --- |
| `actions/checkout@v4` | 全部 5 个工作流 |
| `actions/setup-node@v4` | 同上 |
| `npx playwright install --with-deps chromium`（下载 Chromium 构建） | `fetch.yml:56`、`fetch-cf-gyms.yml:47`、`fetch-luogu.yml:67`、`nowcoder-history.yml:58` |
| `apt-get install poppler-utils`（`pdftotext`/`pdftoppm`） | `fetch.yml:59`、`fetch-cf-gyms.yml:50` |
| `api.github.com`（拉作业日志、Actions runs） | `lib/ci-actions.mjs:2`、`app/api/ci/jobs/[id]/log/route.js:16` |
| `raw.githubusercontent.com`（孤儿分支 `ci-logs` 归档） | `app/api/ci/jobs/[id]/log/route.js:11`、`archive-logs.yml:50` |
| `github.com/$GITHUB_REPOSITORY`（push 数据提交） | `archive-logs.yml:77` 等 |
| `openapi.vercel.sh`（`vercel.json` `$schema`，仅编辑器提示） | `vercel.json:2` |

### 7.2 仓库 Secrets / 环境变量（外部服务凭据）

| 变量 | 用途 | 出现位置 |
| --- | --- | --- |
| `TRANSLATE_BASE_URL` / `TRANSLATE_API_KEY` / `TRANSLATE_MODEL` | 抓取期 AI 翻译、题型标注与样例检验程序生成 | `scripts/lib/llm.mjs`、`.github/workflows/{fetch,fetch-cf-gyms}.yml` |
| `PDF_FORMAT_BASE_URL` / `PDF_FORMAT_API_KEY` / `PDF_FORMAT_MODEL` | PDF 题面多模态整理（缺省回落 `TRANSLATE_*`） | 同上 |
| `CLIST_API_KEY` | Clist 快照 | `scripts/lib/clist.mjs`、`fetch.yml:72` |
| `CF_HANDLE` / `CF_PASSWORD` | 受限 gym 登录兜底 | `scripts/lib/cf.mjs`、`fetch.yml`、`fetch-cf-gyms.yml` |
| `CI_LOG_READ_TOKEN` | `/ci` 读旧作业日志的 fine-grained token（仅 Actions: Read） | `app/api/ci/jobs/[id]/log/route.js:8` |
| `AI_PROXY_ALLOWED_HOSTS` | 追加 AI 转发白名单 | `lib/ai-proxy.mjs:36` |
| `NEXT_PUBLIC_SITE_URL` | `metadataBase` 和题目反馈中的站内链接 | `app/layout.jsx`、`lib/problem-issue.mjs` |
| `VAULT_PASSWORD` | 私有化平台加密密码（**绝不入库**） | `scripts/private-vault.mjs` |
| `RUNTIME_REPO` / `RUNTIME_COMMIT` | 覆盖运行时来源（默认钉死） | `scripts/fetch-runtime.mjs:24-25` |
| `VERCEL_GIT_COMMIT_SHA` / `VERCEL_DEPLOYMENT_ID` | 构建号 | `lib/build-id.mjs:17` |

### 7.3 部署

Vercel（`vercel.json`）使用 `npm run build`，依次生成索引、下载运行时、从已锁定的开发依赖准备语言服务、执行 Next 构建和路由追踪检查。安装时需包含开发依赖。`ignoreCommand` 仅在提交标题含 `[vercel skip]` 时跳过，孤儿分支 `ci-logs` 通过 `git.deploymentEnabled` 关闭部署。构建期唯一外部下载就是 §2 的运行时 tarball。

---

## 8. 数据内容里的外部引用（题面正文）

这是**最大、也最容易被忽略**的一类：抓取入库的题面 Markdown 里保留了原作者写的外部链接与图片。

### 8.1 规模

| 指标 | 数量 |
| --- | --- |
| 出现过的外部域名 | **226** |
| 外部 URL 总数（含裸链接） | 67,773 |
| Markdown 图片 `![](https://…)` | 21,321（45 个域名） |
| Markdown 链接 `[](https://…)` | 25,096 |
| 远端 PDF（`statementPdf` 等） | 855 |
| 站内自渲染 SVG（AI 整理的 PDF 配图） | 964 个 / 327 个题面文件 |

### 8.2 高频域名 Top（按出现次数）

| 域名 | 次数 | 其中图片 | 其中链接 | 在 `/api/img` 白名单 |
| --- | --- | --- | --- | --- |
| `codeforces.com` | 22,742 | — | 159 | ✅ |
| `espresso.codeforces.com` | 16,179 | 16,162 | 31 | ✅ |
| `ac.nowcoder.com` | 9,959 | 2 | 20 | ✅ |
| `www.luogu.com.cn` | 4,665 | — | 450 | ✅ |
| `atcoder.jp` | 4,239 | 350 | 10 | ✅ |
| `uploadfiles.nowcoder.com` | 2,521 | 2,337 | 168 | ✅ |
| `en.wikipedia.org` | 1,699 | — | — | — |
| `cdn.luogu.com.cn` | 1,688 | 1,684 | — | ✅ |
| `www.w3.org` | 968 | — | — | —（SVG `xmlns`，非请求） |
| `img.atcoder.jp` | 552 | 550 | — | ✅ |
| `oier.team` | 210 | — | — | — |
| `soundcloud.com` | 152 | — | — | — |
| `oi-wiki.org` | 114 | — | — | — |
| `www.youtube.com` | 110 | — | — | — |
| `assets.codeforces.com` | 67 | — | — | ✅ |
| `baike.baidu.com` | 67 | — | — | — |
| `github.com` | 64 | — | — | — |
| `hsin.hr` / `neerc.ifmo.ru` / `icpc.iisf.or.jp` / `www.ioi-jp.org` | 63 / 56 / 46 / 46 | — | — | —（多为题面 PDF 出处） |
| `music.163.com` / `open.spotify.com` / `www.bilibili.com` / `youtu.be` | 62 / 40 / 34 / 20 | — | — | —（愚人节题背景音乐） |
| `main.edu.pl` | 26 | 26 | — | ❌ |
| `pic.imgdb.cn` | 12 | 12 | — | ❌ |
| `s21.ax1x.com` + `s41.ax1x.com` | 14 | 14 | — | ❌ |
| `i.loli.net` | 10 | 8 | — | ❌ |
| `patchwiki.biligame.com` | 4 | 4 | — | ❌ |
| `tse{2,3,4}-mm.cn.bing.net` + `ts1.cn.mm.bing.net` | 10 | 10 | — | ❌ |
| `szkopul.edu.pl` / `nimg.ws.126.net` / `img.picui.cn` / `z4a.net` | 各 2 | 各 2 | — | ❌ |

完整 226 个域名（含 `ctftime.org`、`loj.ac`、`vjudge.net`、`qoj.ac`、`uoj.ac`、`oj.uz`、`dmoj.ca`、`cses.fi`、`judge.yosupo.jp`、`tlx.toki.id`、`kilonova.ro`、`ucup.ac`、`hackerrank.com`、`codechef.com`、`leetcode.com`、`acm.hdu.edu.cn`、`poj.org`、`usaco.org`、`projecteuler.net`、`adventofcode.com` 等 60 个 OJ 类；`arxiv.org`、`zh.cppreference.com`、`gcc.gnu.org`、`oeis.org`、`mathworld.wolfram.com`、`regex101.com`、`www.desmos.com` 等参考类；`docs.microsoft.com`、`pastebin.com`、`drive.google.com`、`pan.baidu.com`、`tinyurl.com`、`cutt.ly`、`rb.gy`、`goo.gl`、`gg.gg`、`b23.ru`、`b23.tv` 等短链/网盘类）可由 §9 的命令一键复现。

### 8.3 ⚠️ 代理白名单缺口（82 张图片）

`lib/image-proxy.mjs` 只放行题库实际用到的图床，**但数据里仍有 82 张图来自 14 个不在白名单的域名**：

| 域名 | 图片数 | 后果 |
| --- | --- | --- |
| `main.edu.pl` | 26 | PDF 导出走直连 → 画布可能被污染 → 该图缺失 |
| `s21.ax1x.com` + `s41.ax1x.com` | 14 | 同上 |
| `pic.imgdb.cn` | 12 | 同上 |
| `i.loli.net` | 8 | 同上 |
| `patchwiki.biligame.com` | 4 | 同上 |
| `tse2/tse3/tse4-mm.cn.bing.net` + `ts1.cn.mm.bing.net` | 10 | 同上 |
| `szkopul.edu.pl`、`nimg.ws.126.net`、`img.picui.cn`、`z4a.net` | 各 2 | 同上 |

同时注意：数据里 **120 张图是 `http://`（非 HTTPS）**，而 `/api/img` 只接受 HTTPS —— 这些图在导出时必然直连。

---

## 9. 如何复现本表

```bash
# 1) npm 依赖与许可证
node -e "const p=require('./package.json');for(const n of Object.keys({...p.dependencies,...p.devDependencies})){const j=require('./node_modules/'+n+'/package.json');console.log(n,j.version,j.license)}"
node -e "const p=require('./package-lock.json').packages;const t={};for(const[k,v]of Object.entries(p)){if(k)t[v.license||'?']=(t[v.license||'?']||0)+1}console.log(t)"

# 2) 源码里的外部域名（排除 node_modules / data / .next）
grep -rhoE "https?://[a-zA-Z0-9._-]+" app components lib scripts extensions public .github \
  --include=*.js --include=*.jsx --include=*.mjs --include=*.py --include=*.json --include=*.yml \
  | sed -E 's#https?://##' | sort | uniq -c | sort -rn

# 3) 数据内容里的外部域名（226 个）
grep -rhoE "https?://[a-zA-Z0-9.-]+/" data --include=*.json \
  | sed -E 's#https?://([^/]+)/#\1#' | sort | uniq -c | sort -rn

# 4) 数据图片域名 vs 代理白名单（缺口）
node --input-type=module -e "
import {isAllowedImageHost} from './lib/image-proxy.mjs';
import {execSync} from 'node:child_process';
const out=execSync(\`grep -rhoE '!\\\\[[^]]*\\\\]\\\\((https?://[a-zA-Z0-9.-]+)' data --include='*.json'\`,{maxBuffer:1<<28}).toString();
const m=new Map();for(const l of out.split('\n')){const h=l.replace(/.*https?:\\/\\//,'').trim();if(h)m.set(h,(m.get(h)||0)+1);}
for(const [h,c] of [...m].sort((a,b)=>b[1]-a[1])) if(!isAllowedImageHost(h)) console.log(c,h);
"

# 5) GitHub Actions 的外部 action
grep -rn "uses:" .github/workflows/
```

---

## 10. 风险与建议

| # | 风险 | 现状 | 建议 |
| --- | --- | --- | --- |
| 1 | **构建单点**：`public/compiler/` 全靠 codeload 拉 `Sam5440/ys_problem_web` | commit + blob SHA 双重钉死（这是好的），但仓库改名/删除即构建失败 | 可考虑把 tarball 镜像到 release 资产或自建对象存储；当前 SHA 校验已能防篡改 |
| 2 | **GPL-3.0 衍生代码 + 仓库无 LICENSE** | `scripts/lib/translate.mjs` 明示「ported line-by-line from OJBetter (GPL-3.0)」，仓库根目录无 `LICENSE` | 若仓库以非 GPL 方式对外授权，需二选一：① 整体改为 GPL-3.0 兼容；② 将该协议实现改写为独立实现并去掉移植声明。当前属于**合规待确认项** |
| 3 | **PDF 导出图片缺口** | 82 张图（14 个域名）不在 `/api/img` 白名单，另 120 张是 `http://` | 把这些域名补进 `EXACT_HOSTS`，或导出时对非白名单图统一替换为占位文字（现有降级路径已存在，只是会缺图） |
| 4 | **零凭证 MT 接口无 SLA** | DeepL/有道/讯飞/彩云均为网页前端接口，随时可能改签名或风控 | 已有 `lib/mt-health.js` 健康度/熔断 + 优先级回退；新增渠道前先确认 `lib/mt-protect.js` 的串行节流 |
| 5 | **`/api/mt` 让服务端代表用户出站** | 4 渠道、串行 500ms、并发 2、超限 429 | 保持 `MAX_CONC`/`GAP` 不放宽，否则风控与成本同时上升 |
| 6 | **WebLLM 权重三源** | HF 直连 → hf-mirror → 魔搭，60s/5min 探测缓存 | 已实现；注意 `hf-mirror` 对海外 IP 会 308 回源（代码已识别并提示） |
| 7 | **226 个数据域名含短链/网盘/IP 直连** | 如 `tiny.cc`、`cutt.ly`、`pan.baidu.com`、`191.101.11.174`、`212.193.37.254` | 渲染层已过 `sanitizeRichHtml`（协议白名单），但**外链仍可点**；若担心钓鱼可考虑给外链加 `rel="nofollow noopener"` 与中间跳转提示 |
| 8 | **`clist_api.txt` 为已跟踪文件** | 当前内容只有说明文字（无凭据，`git log` 显示「凭据已替换为占位符」） | 保持占位符状态；真实 Key 只走 Secrets |
| 9 | **传递依赖含 LGPL/MPL** | sharp-libvips(LGPL-3.0)、lightningcss(MPL-2.0) | 仅部署场景无义务；若要分发源码包需附许可证 |
| 10 | **`optional_host_permissions: https://*/*`** | 用户显式授权自定义 OJ 域名后启用 | 商店审核已在 `pack-extension.mjs` 做合规扫描；文档里说明「默认不启用」 |

---

## 附：外部引用「一句话归属」

```
代码依赖 → registry.npmjs.org（21 直接 / 148 总）
二进制   → Sam5440/ys_problem_web @8ef570b（commit + blob SHA 钉死）
抓取     → kenkoooo / codeforces API / clist.by / atcoder.jp / codeforces.com / ac.nowcoder.com / luogu.com.cn
AI       → 环境变量指定的 OpenAI 兼容端点 + 18 家默认转发白名单
浏览器   → cdn.jsdelivr.net(Pyodide) / huggingface·modelscope·hf-mirror(WebLLM) / hm.baidu.com(统计) / 同源 /_vercel/*
CI       → actions/checkout@v4 · setup-node@v4 · playwright chromium · poppler-utils
数据正文 → 226 个域名 / 67,773 条 URL（图片 21,321，其中 82 张不在代理白名单）
扩展     → 5 个 OJ 域名 + 本站 + chat.deepseek.com（DeepSeek 网页对话代理）
```
