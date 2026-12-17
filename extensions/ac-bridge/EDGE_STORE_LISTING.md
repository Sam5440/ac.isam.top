# Microsoft Edge Add-ons 商店上架资料清单（v2.8.0）

运行 `npm run ext:pack:store` 生成扩展包、图标和宣传图，另用已连接商店包的浏览器拍摄截图。

- **扩展安装包（上传至 Partner Center → Packages）** `dist/edge-store/ac-bridge-edge-store-v2.8.0.zip`
- **商店图标（300×300 PNG，必填）**：`dist/edge-store/logo-300x300.png`
- **小宣传图（440×280 PNG，推荐）**：`dist/edge-store/promo-440x280.png`
- **功能截图（1280×800 PNG）**：重拍题目页和 `/settings#origin` 的已连接状态，核对版本号，勿复用包含站外更新入口的历史截图。

## 送审记录

| 版本 | 送审时间 | 结果 | 备注 |
| --- | --- | --- | --- |
| 2.8.0 | 2026-12-17 | In review | 补全牛客/洛谷父域与非 Secure `http://` Cookie 宿主权限（修复登录态显示未同步）；DeepSeek 静默同步改为 3 次重试 + 10 秒总超时 + 每日首次未登录提示；商店描述同步补充该行为（中/英/日三语）。商店截图仍为 v2.7.0 版本，下次送审时一并重拍。 |
| 2.7.0 | 2026-12-17 | Live | — |

---

## Store Listing（中文）

- **扩展名称**：AC 题库 · 原站内嵌与一键提交
- **简短说明（Short description）**：在 ac.yslsy.top 题目页内嵌各 OJ 原站完整网页并同步登录态、支持自动填码、一键提交与 DeepSeek 网页代理；安装即知情自动读取相关站点 Cookie 进行跨站点访问。
- **分类（Category）**：Developer Tools（开发者工具）
- **隐私政策网址（Privacy policy URL）**：`https://ac.yslsy.top/privacy/extension`
- **网站网址（Website URL）**：`https://ac.yslsy.top/guide`
- **详细说明（Description）**：
  > **【安装即知情与自动跨站访问声明】**
  > 安装本扩展即表示您知情并同意以下默认开启的自动化行为：
  > 1. **自动读取相关站点 Cookie**：扩展会自动读取您在 **AtCoder**（`atcoder.jp`）、**Codeforces / CF Gym**（`codeforces.com`）、**牛客竞赛**（`nowcoder.com`、`ac.nowcoder.com`、`www.nowcoder.com`）、**洛谷**（`luogu.com.cn`、`www.luogu.com.cn`）与 **DeepSeek**（`chat.deepseek.com`）的本机 Cookie 与登录态。
  > 2. **默认开启跨站点访问兼容**：安装或启动后，扩展会默认将所选 OJ 站点的会话 Cookie 调整为 `SameSite=None; Secure`，以便在 `https://ac.yslsy.top` 的内嵌网页中保持登录并完成跨站点请求（这也可能影响其他网站发起的跨站请求；关闭后续同步不会自动还原既有 Cookie 属性）。
  > 3. **默认开启 DeepSeek Cookie 读取与后台静默同步**：向 DeepSeek 发起网页对话请求时，扩展会自动读取并附带 `chat.deepseek.com` 的 Cookie 与本机登录态；当本机尚未缓存登录态、遇到 401 刷新或安装/启动浏览器时，扩展会在后台静默打开并立即关闭一次临时非活动 `chat.deepseek.com` 标签页以读取本机 `localStorage` 中的 `userToken` 与设备标识。打开站内 AI 对话时会在 10 秒总预算内最多静默重试 3 次（首次探测 `chat.deepseek.com/robots.txt`，未命中时回退官网首页），每次探测结束立即关闭临时标签页；仅当静默同步失败或超过 10 秒时，站内才按本机自然日最多提示一次，询问是否打开 `chat.deepseek.com` 手动登录，当天已访问过官网后不再重复提示。
  > 4. **全部在本机处理且可随时关闭**：扩展不会向开发者服务器上传您的 Cookie、密码、对话正文或源代码；上述各项自动行为均可在扩展弹窗与扩展设置页随时独立关闭。
  >
  > 本扩展是 AC 题库（https://ac.yslsy.top）的官方配套工具，采用 Manifest V3 薄原语架构，支持 AtCoder、Codeforces、Codeforces Gyms、牛客竞赛与洛谷五大公开编程竞赛平台：
  >
  > - **站内完整浏览原题**：仅对由 `https://ac.yslsy.top` 发起的目标 OJ 子框架（`sub_frame`）放行防嵌入响应头并补齐跨域隔离头，不修改您直接访问各 OJ 原站的行为。
  > - **DeepSeek 网页对话代理**：题库 AI 对话默认使用 DeepSeek 网页版。发送消息后，扩展使用浏览器中已有的 `chat.deepseek.com` 登录态与 Cookie，代理由题库发起的网页对话请求（PoW 挑战、创建会话、流式回复与停止生成），无需 API Key。扩展不读取或保存对话正文，会话记录只保存在题库本机浏览器中；扩展不向官网注入界面，不修改直接访问官网时的响应头。
  > - **一键填码与站内提交**：读取题目页 IDE 代码并填入原站编辑器（兼容 Monaco / Ace / CodeMirror / textarea），支持一键提交与评测结果回写。
  > - **人机验证状态外显**：遇到 Cloudflare Turnstile 等验证时外显「待完成 / 已通过」状态，由用户在可见内嵌页面手动完成，绝不自动绕过验证码。
  > - **隐私与安全**：提交时浏览器将代码发送给所选评测平台，扩展不向开发者服务器上传代码或登录凭据。扩展代码全部内置于商店包。Edge 版通过 Microsoft Edge 加载项商店安装与更新；当商店更新尚未到达时，题库另提供与商店包完全相同的手动下载安装包。

---

## Store Listing（English）

- **Extension Name**: AC Archive · Origin Embed & Submit Bridge
- **Short Description**: Embeds official OJ pages on ac.yslsy.top with default-on session cookie sync, one-click submit, and DeepSeek web proxy. By installing, you consent to reading site cookies for cross-site access.
- **Category**: Developer Tools
- **Privacy Policy URL**: `https://ac.yslsy.top/privacy/extension`
- **Website URL**: `https://ac.yslsy.top/guide`
- **Description**:
  > **Informed Consent Notice (Installation = Agreement to Automatic Cross-Site Access)**
  > By installing this extension, you acknowledge and consent to the following **default-enabled** behaviors:
  > 1. **Automatic Cookie Reading**: The extension automatically reads cookies and login state on this device for **AtCoder** (`atcoder.jp`), **Codeforces / CF Gym** (`codeforces.com`), **NowCoder** (`nowcoder.com`, `ac.nowcoder.com`, `www.nowcoder.com`), **Luogu** (`luogu.com.cn`, `www.luogu.com.cn`), and **DeepSeek** (`chat.deepseek.com`).
  > 2. **Default-On Cross-Site Cookie Compatibility**: Upon installation and startup, relevant OJ session cookies are updated to `SameSite=None; Secure` so you stay signed in inside embedded frames on `https://ac.yslsy.top` and can perform cross-site submissions. Relaxed cross-site cookies may also affect requests initiated by other websites; turning this off stops future sync without reverting attributes that were already modified.
  > 3. **Default-On DeepSeek Cookie & Silent Background Tab Sync**: DeepSeek web chat requests automatically attach your `chat.deepseek.com` cookies and synced login state (`userToken` and device id from `localStorage`). When no cached login state is found locally (including on install/startup, chat request, or 401 refresh) and no official tab is open, the extension silently opens and immediately closes a temporary inactive background tab to `https://chat.deepseek.com/` to read your local login state. When the site opens its AI chat panel, it first retries this silent sync up to 3 times within a single 10-second budget (probing `https://chat.deepseek.com/robots.txt` first, then falling back to the site home page) and closes each temporary tab immediately. Only if that silent sync fails or exceeds 10 seconds does the site show a prompt, at most once per local calendar day, inviting you to open `https://chat.deepseek.com/` and sign in manually; after you have visited the site that day, no further prompt appears.
  > 4. **Local-Only & Reversible Controls**: All cookie and credential handling stays strictly inside your browser and is never uploaded to the developer's servers. Every automatic behavior can be toggled off at any time in the extension popup or options page.
  >
  > Official companion extension for AC Archive (https://ac.yslsy.top), built on a Manifest V3 thin-primitive architecture supporting AtCoder, Codeforces, Codeforces Gyms, NowCoder, and Luogu:
  >
  > - **Full Official Problem Embedding**: Removes anti-framing headers and adds cross-origin isolation headers strictly for `sub_frame` requests initiated by `https://ac.yslsy.top`. Direct visits to official OJ sites are untouched.
  > - **DeepSeek Web Chat Proxy**: DeepSeek web is the default AI chat source on AC Archive. The extension proxies allowlisted `https://chat.deepseek.com/api/v0/` requests (PoW challenge, session creation, streamed responses, and stop) initiated by `https://ac.yslsy.top` using your existing DeepSeek cookies and login state—no API key needed. It injects no UI into `chat.deepseek.com`, does not store conversation text, and never alters response headers on direct visits to DeepSeek.
  > - **Editor Auto-Fill & One-Click Submit**: Writes code from AC Archive into embedded OJ editors (Monaco / Ace / CodeMirror / textarea) and tracks verdicts back in your local browser history.
  > - **Visible Human Verification**: CAPTCHAs such as Cloudflare Turnstile are surfaced visibly for manual completion and are never bypassed.

---

## Store Listing（日本語）

- **拡張機能名**: AC 题库 · 原站内嵌与一键提交（AC Archive 連携ブリッジ）
- **短い説明（Short description）**: ac.yslsy.top 問題ページで各 OJ 公式サイトの埋め込み表示・自動入力・ワンクリック提出と DeepSeek Web 連携を実現します。インストールにより対象サイトの Cookie 自動読み取りとクロスサイトアクセスに同意したものとみなされます。
- **カテゴリ（Category）**: 開発者ツール（Developer Tools）
- **プライバシーポリシー URL（Privacy policy URL）**: `https://ac.yslsy.top/privacy/extension`
- **Web サイト URL（Website URL）**: `https://ac.yslsy.top/guide`
- **詳細説明（Description）**：
  > **【インストールによる重要なお知らせ（自動 Cookie 読み取りおよびクロスサイトアクセスの同意事項）】**
  > 本拡張機能をインストールすることにより、以下の**既定で有効**な動作を事前に把握し同意したものとみなされます：
  > 1. **対象サイトの Cookie・ログイン状態の自動読み取り**: **AtCoder**（`atcoder.jp`）、**Codeforces / CF Gym**（`codeforces.com`）、**NowCoder**（`nowcoder.com`、`ac.nowcoder.com`、`www.nowcoder.com`）、**Luogu**（`luogu.com.cn`、`www.luogu.com.cn`）、および **DeepSeek**（`chat.deepseek.com`）のローカル Cookie およびログイン状態を自動的に読み取ります。
  > 2. **既定で有効なクロスサイト Cookie 互換（クロスサイトアクセス）**: インストールおよび起動時、対象 OJ サイトのセッション Cookie を自動的に `SameSite=None; Secure` に更新し、`https://ac.yslsy.top` 内の埋め込みフレームでログイン状態を維持したままクロスサイトアクセス・提出を行えるようにします（他サイトからのクロスサイトリクエストにも影響する場合があります。無効化しても変更済みの Cookie 属性は自動的には元に戻りません）。
  > 3. **既定で有効な DeepSeek Cookie 連携とバックグラウンドサイレントタブ読み取り**: DeepSeek Web チャットの代理送信時、`chat.deepseek.com` の Cookie とログイン状態（`localStorage` 内の `userToken` およびデバイス ID）を自動的に読み取り付与します。ローカルにキャッシュがない場合（インストール・起動時、送信時、401 再認証時）で公式タブが開かれていないときは、バックグラウンドで非アクティブな `https://chat.deepseek.com/` 一時タブを静かに開いてログイン状態を読み取り、直ちに閉じます。サイト内の AI チャットを開くと、10 秒の総予算内で最大 3 回までサイレント同期を再試行し（最初に `https://chat.deepseek.com/robots.txt` を確認し、取得できない場合はサイトのホームページへフォールバック）、各試行後は一時タブを直ちに閉じます。サイレント同期が失敗した場合、または 10 秒を超えた場合に限り、サイトはローカル日付で 1 日 1 回だけ手動ログインを促すプロンプトを表示します。
  > 4. **ローカル処理のみ・いつでも無効化可能**: Cookie・認証情報・ソースコード・会話本文を開発者サーバーへ送信・保存することは一切ありません。上記の各機能は拡張機能のポップアップまたは設定ページからいつでも個別にオフにできます。
  >
  > 本拡張機能は AC 题库（https://ac.yslsy.top）の公式コンパニオンツール（Manifest V3 薄型プリミティブ設計）であり、AtCoder・Codeforces・Codeforces Gyms・NowCoder・Luogu の 5 大公開競技プログラミングプラットフォームに対応しています：
  >
  > - **サイト内での公式問題ページ埋め込み表示**: `https://ac.yslsy.top` が開始した対象 OJ の `sub_frame` リクエストに対してのみ埋め込み制限ヘッダーを解除し、クロスオリジン分離ヘッダーを補完します。公式サイトへの直接アクセス時の動作は変更しません。
  > - **DeepSeek Web チャットプロキシ**: `https://ac.yslsy.top` から送信された許可リスト内の `https://chat.deepseek.com/api/v0/` リクエストのみをブラウザ上の既存セッションと Cookie で中継します。公式サイトへの UI 注入や直接アクセス時のヘッダー改変、会話本文の保存は行いません。
  > - **エディタ自動入力＆ワンクリック提出**: IDE のコードを埋め込み先エディタ（Monaco / Ace / CodeMirror / textarea）へ入力し、ジャッジ結果をローカル履歴へ記録します。
  > - **CAPTCHA の明示表示（自動突破なし）**: Cloudflare Turnstile 等の認証が検出された場合は状態を表示し、ユーザーが手動で完了する設計です（自動回避は一切行いません）。

---

## Notes for Certification（给 Edge 审核团队的英文说明，直接复制粘贴）

```text
Thank you for reviewing AC Archive · Origin Embed & Submit Bridge (v2.8.0).

Changes in 2.8.0
- Fixed false "not synced" status for NowCoder and Luogu when users are signed in: both sites store auth cookies (`t`, `_uid`, `__client_id`) on their parent domains (`.nowcoder.com`, `.luogu.com.cn`), and some session cookies lack the `Secure` flag, so `chrome.cookies.getAll` returned empty without parent-domain and `http://` cookie host permissions. Added the exact cookie host patterns for all 5 supported OJ platforms (`atcoder.jp`, `codeforces.com`, `nowcoder.com` / `ac.nowcoder.com` / `www.nowcoder.com`, `luogu.com.cn` / `www.luogu.com.cn`) while keeping `content_scripts`, DNR rules, and `FETCH` allowlists restricted to HTTPS origins.
- Enhanced silent background DeepSeek auth probing (`readAuthFromBackgroundTab` / `checkDeepSeekAuthStatus`): retries up to 3 times (first probing `/robots.txt`, then falling back to `https://chat.deepseek.com/`), honors a unified 10-second timeout budget, immediately closes temporary tabs on completion/timeout, and reports `attempts` and `timedOut` metadata so the companion site only shows a daily login prompt modal after silent sync fails or exceeds 10 seconds.

Changes in 2.7.0
- Fixed silent DeepSeek background-tab auth sync premature closure when `"tabs"` permission is not present (verified target origin `https://chat.deepseek.com` via content script / `executeScript` before arming the completion grace timer, and cleared the timer when a loading state occurs).
- Changed the primary background probe URL from the heavy root SPA (`/`) to lightweight same-origin `https://chat.deepseek.com/robots.txt` (~180 ms load, zero JS/redirects, shares identical `localStorage`), falling back once to `/` only if the origin did not commit, and woke active background probes immediately when `content-deepseek.js` pushes auth.
- Added controlled `GET_AUTH_STATUS` primitive (declared in `HELLO.caps` as `'AUTH_STATUS'`) returning only non-sensitive per-platform cookie sync booleans (`AtCoder`, `Codeforces`, `CF Gym`, `NowCoder`, `Luogu` — checking actual auth cookies rather than guest session cookies) and optional redacted DeepSeek auth verification status (no raw token/deviceId exposed) so the companion site can show login sync status badges and direct users to sign in when needed.

Changes in 2.6.0
- Enabled all core companion behaviors by default upon install, with full user disclosure (Chinese, English, and Japanese) on the Store Listing, Options page, and public Privacy Policy (https://ac.yslsy.top/privacy/extension):
  1. `cookieCompat` defaults to `true` (all 5 OJ platforms enabled by default), so session cookie SameSite=None; Secure compatibility runs automatically on install/startup and cookie updates.
  2. `deepseekCookieSync` defaults to `true`, reading and attaching `chat.deepseek.com` cookies for proxied DeepSeek web chat requests and cookie-based auth fallback.
  3. `deepseekBgTab` defaults to `true`, allowing automatic silent background-tab auth reading (`active: false`, closed immediately upon reading or error/timeout) on install/startup as well as during `DEEPSEEK_API`, 401 refresh, and manual Sync.
- Added two dedicated toggles (`#deepseekCookieSync` and `#deepseekBgTab`) in options.html (both checked by default) and updated popup.html/options.html status copy so users can turn off OJ cookie compatibility, DeepSeek cookie reading, or DeepSeek silent background-tab opening independently at any time.
- Disabling any toggle is respected immediately (`chrome.declarativeNetRequest` session rules cleared when `deepseekCookieSync` is disabled; background tab never opened when `deepseekBgTab` is disabled; cookie sync halted when `cookieCompat` is disabled).

Changes in 2.5.0
- Added automatic background-tab login sync for DeepSeek web chat when no cached `userToken` is stored locally and no `chat.deepseek.com` tab is currently open (and on manual Sync / 401 refresh): the extension opens a single inactive temporary tab (`active: false`) to `https://chat.deepseek.com/`, reads `userToken` and `deepseek-device-id:chat` from `localStorage`, and immediately closes the temporary tab. Concurrent calls share one probe and failed probes observe a cooldown (bypassed only by explicit user Sync clicks). No new permissions were added.

Changes in 2.4.0
- Added a DeepSeek proxy status card to the extension popup and options page, showing sync state only (never exposing the raw token) with manual sync and cache-clear buttons.
- Hardened DeepSeek auth and cookie handling: restricted cookie fallback to explicit auth cookie names (avoiding non-auth cookies like aws-waf-token), scoped cookie headers to the target URL without mid-entry truncation, added one-time 401 refresh retry from open DeepSeek tabs, cleared cached auth when signing out on chat.deepseek.com, and added immediate request acknowledgment/keepalive (`DEEPSEEK_ACK`) for long-running replies.

Changes in 2.3.0
- DeepSeek web chat is now the default AI chat source on the companion site. After the user sends a message, the extension background proxies allowlisted requests (GET/POST only, paths under https://chat.deepseek.com/api/v0/) initiated by https://ac.yslsy.top, so the site can use DeepSeek’s web chat (proof-of-work challenge, session creation, streamed responses and stop) without an API key. The proof-of-work solver runs inside the webpage (bundled WASM), not as remotely hosted code.
- Proxied requests use the user’s existing official login state (userToken and device id read from chat.deepseek.com’s localStorage by a content script) and browser cookies (credentials: include); the extension does not accept arbitrary Authorization or Cookie headers from the page.
- The extension caches the synced DeepSeek login state in chrome.storage.local only to proxy these requests and clears it on 401. It does not inject UI into the DeepSeek site, does not read or store conversation text, and does not modify response headers on direct DeepSeek visits. Added host permission: https://chat.deepseek.com/*.

Existing protections
- The Store Listing (in Chinese, English, and Japanese) and public Privacy Policy prominently disclose that installing the extension constitutes informed consent to automatically read cookies for the 5 supported OJ domains and `chat.deepseek.com`, update OJ session cookies to `SameSite=None; Secure` for cross-site embedded access from `https://ac.yslsy.top`, and silently open & immediately close a temporary background tab to `https://chat.deepseek.com/` to read local login state.
- A dedicated content script matches only https://chat.deepseek.com/*. It reads only the site’s userToken and device id from localStorage and sends them to the extension background for proxying chat requests initiated by the companion site; it injects no UI, reads no conversation text and does not modify response headers on direct visits. The background proxies only https://chat.deepseek.com/api/v0/ paths with GET/POST and browser credentials (when enabled), never accepts Cookie/Authorization headers from the page, and does not store message content.
- All automated behaviors (OJ cookie compat, per-platform toggles, DeepSeek cookie reading, and DeepSeek silent background-tab opening) can be disabled at any time by the user inside the extension popup and options page.
- Settings writes are accepted only from the extension's own popup/options pages, never from webpage messages.

Companion website (ac.yslsy.top) — install and update entry
The site always shows the Microsoft Edge Add-ons listing link and, next to it, a manual download of the exact same store-built package (public/downloads/ac-bridge-extension.zip, generated by the same packing script that builds the package uploaded here). If the connected extension version is older than the current release, the site lists the release notes and points to those two entries. The extension package itself contains no update_url, no custom updater, no remote executable code, no development documentation and no installation prompts; the store package has no localhost permissions.

Policy 1.2.4 — Extension updates
The Edge edition is distributed and updated through Partner Center and Microsoft Edge Add-ons. The website only compares the connected extension version with the current release and links to the official listing, plus a manual download of the identical store package for users whose browser has not yet received the store update. No update mechanism outside the store is implemented in the extension.

1. Architecture & MV3 Compliance (No Remotely Hosted Code):
- All executable JavaScript is bundled inside this extension package. There is NO eval(), NO new Function(), and NO remotely hosted code execution.
- The extension implements a minimal, fixed set of allowlisted primitives (FETCH to allowlisted OJ domains only, DeepSeek web chat proxy limited to https://chat.deepseek.com/api/v0/ GET/POST, built-in editor filling, DOM state snapshot reporting, SameSite cookie sync, and sub_frame header rules) exclusively for requests originating from https://ac.yslsy.top.
- All OJ HTML parsing and UI rendering happen strictly inside the https://ac.yslsy.top webpage itself as regular web code; the extension only transfers plain text/JSON data.

2. Permission Justifications:
- declarativeNetRequest: Strips X-Frame-Options/CSP and sets COEP/CORP strictly for sub_frame requests initiated by https://ac.yslsy.top to the 5 supported OJ domains so official problem pages can be embedded inside ac.yslsy.top (which enables cross-origin isolation for its WebAssembly compiler). Direct visits to OJ sites are completely unaffected. Also sets Origin/Referer on extension-originated API requests (including chat.deepseek.com) to the corresponding official origin; direct visits to those sites are unaffected and their response headers are never modified.
- cookies: Enabled by default (disclosed prominently in Store Listing and Options) to set SameSite=None; Secure on selected OJ session cookies so users remain signed in within embedded frames, and to attach/check `chat.deepseek.com` cookies for proxied DeepSeek web chat requests. Users can disable OJ cookie sync or DeepSeek cookie reading anytime in popup/options. Disabling stops future sync without reversing cookie attributes already changed. Cookies are never sent to the developer's server.
- scripting: Runs a fixed, bundled editor-filling function in the embedded OJ frame only when triggered by the user clicking "填码进原站" or "一键提交". Human verification (e.g. Cloudflare Turnstile / reCAPTCHA) is NEVER bypassed; unverified forms are never auto-submitted.
- storage: Saves preferences (defaults all on: `cookieCompat`, `deepseekCookieSync`, `deepseekBgTab`, platforms, reminder flag, custom domains) and cached DeepSeek login state (userToken and device id used solely to proxy chat.deepseek.com requests) in chrome.storage.local. chrome.storage.session keeps a prompt flag. Conversation text is not stored by the extension.
- optional_host_permissions (https://*/*): Grants zero extra permissions at install time. Used only if the user manually adds a new OJ domain in Options and approves the native browser permission prompt.

3. How to Test:
- Install the extension (on install, cookie compatibility and DeepSeek background sync start enabled by default) and visit https://ac.yslsy.top/problems/nowcoder/nc141882pa (or https://ac.yslsy.top/problems/atcoder/abc001_1).
- Scroll below the "题目信息" card to the "原站完整网页与站内提交" panel. Look for "扩展已连接 v2.8.0" and the "同步登录态" button (enabled immediately by default), plus the "各平台登录态同步" status strip showing all 5 platforms and login links when unauthenticated. You can also check https://ac.yslsy.top/settings#origin without signing in.
- Open the extension popup or options page (`options.html`): verify OJ cookie compatibility, DeepSeek cookie reading, and DeepSeek silent background-tab sync are all enabled by default and can each be turned off individually. Turning off OJ cookie compatibility updates the problem panel button to "登录兼容设置".
- Sign in at https://chat.deepseek.com in the same browser (even if you later close that tab), then open the AI panel on the companion site (DeepSeek is the default source; the extension status shows connected v2.8.0 and the top strip reports synced status automatically). Send a question; the extension uses the cached or silently-read login state from a temporary background tab (`/robots.txt` or `/`) that closes immediately, then proxies the PoW challenge, session creation and streamed reply to DeepSeek. Without a DeepSeek login, the panel reports that login is required with a link to `https://chat.deepseek.com/`.
- Visit https://ac.yslsy.top/privacy/extension for the trilingual (Chinese/English/Japanese) public privacy policy and informed-consent notice.
```
