# Microsoft Edge Add-ons 商店上架资料清单（v2.5.0）

运行 `npm run ext:pack:store` 生成扩展包、图标和宣传图，另用已连接商店包的浏览器拍摄截图。

- **扩展安装包（上传至 Partner Center → Packages）** `dist/edge-store/ac-bridge-edge-store-v2.5.0.zip`
- **商店图标（300×300 PNG，必填）**：`dist/edge-store/logo-300x300.png`
- **小宣传图（440×280 PNG，推荐）**：`dist/edge-store/promo-440x280.png`
- **功能截图（1280×800 PNG）**：重拍题目页和 `/settings#origin` 的已连接状态，核对版本号，勿复用包含站外更新入口的历史截图。

---

## Store Listing（中文）

- **扩展名称**：AC 题库 · 原站内嵌与一键提交
- **简短说明（Short description）**：在 ac.yslsy.top 题目页内嵌各 OJ 原站完整网页，支持自动填码、一键提交与登录态同步。
- **分类（Category）**：Developer Tools（开发者工具）
- **隐私政策网址（Privacy policy URL）**：`https://ac.yslsy.top/privacy/extension`
- **网站网址（Website URL）**：`https://ac.yslsy.top/guide`
- **详细说明（Description）**：
  > 本扩展是 AC 题库（https://ac.yslsy.top）的官方配套工具，采用 Manifest V3 薄原语架构，支持 AtCoder、Codeforces、Codeforces Gyms、牛客竞赛与洛谷五大公开编程竞赛平台：
  >
  > - **站内完整浏览原题**：仅对由 ac.yslsy.top 发起的目标 OJ 子框架放行防嵌入响应头，不修改你直接访问各 OJ 原站的行为。
  > - **DeepSeek 网页对话代理**：题库 AI 对话默认使用 DeepSeek 网页版。发送消息后，扩展使用浏览器中已有的 chat.deepseek.com 登录态与 Cookie，代理由题库发起的网页对话请求（PoW 挑战、创建会话、流式回复与停止生成），无需 API Key。扩展不读取或保存对话正文，会话记录只保存在题库本机浏览器中。
  > - **登录态同步**：官网内容脚本仅读取该站 localStorage 中的 userToken 与设备标识并同步给扩展后台，用于代理请求时附带官网登录态；当本地无缓存且未打开官网标签页时，发送对话或点击同步会在后台静默打开并立即关闭一次临时非活动标签页读取该站本机登录态；不向官网注入界面，不修改直接访问官网时的响应头。
  > - **一键填码与站内提交**：读取题目页 IDE 代码并填入原站编辑器（兼容 Monaco / Ace / CodeMirror / textarea），支持一键提交与评测结果回写。
  > - **人机验证状态外显**：遇到 Cloudflare Turnstile 等验证时外显「待完成 / 已通过」状态，由用户在可见内嵌页面手动完成，绝不自动绕过验证码。
  > - **Cookie SameSite 兼容**：登录兼容默认关闭。题目页首次使用原站内嵌功能时，经用户真实点击打开扩展确认弹窗；只有在扩展弹窗点击「同意并开启」后，才会调整所选平台的会话 Cookie。拒绝、暂不开启及关闭自动提醒均不会启用此功能。关闭后停止后续同步，但不自动还原既有 Cookie 属性。此设置可能影响其他网站发起的跨站请求。
  > - **隐私与安全**：提交时浏览器将代码发送给所选评测平台，扩展不向开发者服务器上传代码或登录凭据。扩展代码内置于商店包。Edge 版通过 Microsoft Edge 加载项商店安装与更新；当商店更新尚未到达时，题库另提供与商店包完全相同的手动下载安装包。

---

## Store Listing（English）

- **Extension Name**: AC Archive · Origin Embed & Submit Bridge
- **Short Description**: Embeds official OJ pages with allowlisted code submission and opt-in session cookies.
- **Description addendum**: Cookie SameSite compatibility is off by default. A genuine click on an embed control opens the browser-managed extension popup. Only confirming there enables sync; webpage messages cannot change this preference. Declining dismisses it. Cookie changes already made are not reverted when disabled, and relaxed cross-site cookies may affect other websites' requests.
- **DeepSeek web chat proxy**: DeepSeek web is the default source in AC Archive’s AI chat. When you send a message, the extension uses your existing chat.deepseek.com login state and browser cookies to proxy the site-initiated web chat requests (proof-of-work challenge, session creation, streamed responses and stop), with no API key required. The extension does not read or store message content; conversations stay in AC Archive’s local browser storage.
- **Login state sync**: A content script on the official site reads only userToken and the device id from that site’s localStorage and shares them with the extension background so proxied requests carry your official login. When no cached login state is available locally and no official tab is open, sending a message or clicking Sync briefly opens and closes a temporary inactive background tab to chat.deepseek.com to read that localStorage login state. It injects no UI into the site and never modifies response headers on direct visits to DeepSeek.
- **Privacy Policy URL**: `https://ac.yslsy.top/privacy/extension`
- **Website URL**: `https://ac.yslsy.top/guide`

---

## Notes for Certification（给 Edge 审核团队的英文说明，直接复制粘贴）

```text
Thank you for reviewing AC Archive · Origin Embed & Submit Bridge (v2.5.0).

Changes in 2.5.0
- Added automatic background-tab login sync for DeepSeek web chat when no cached `userToken` is stored locally and no `chat.deepseek.com` tab is currently open (and on manual Sync / 401 refresh): the extension opens a single inactive temporary tab (`active: false`) to `https://chat.deepseek.com/`, reads `userToken` and `deepseek-device-id:chat` from `localStorage`, and immediately closes the temporary tab. Concurrent calls share one probe and failed probes observe a cooldown (bypassed only by explicit user Sync clicks). No new permissions were added.

Changes in 2.4.0
- Added a DeepSeek proxy status card to the extension popup and options page, showing sync state only (never exposing the raw token) with manual sync and cache-clear buttons.
- Hardened DeepSeek auth and cookie handling: restricted cookie fallback to explicit auth cookie names (avoiding non-auth cookies like aws-waf-token), scoped cookie headers to the target URL without mid-entry truncation, added one-time 401 refresh retry from open DeepSeek tabs, cleared cached auth when signing out on chat.deepseek.com, and added immediate request acknowledgment/keepalive (`DEEPSEEK_ACK`) for long-running replies.

Changes in 2.3.0
- DeepSeek web chat is now the default AI chat source on the companion site. After the user sends a message, the extension background proxies allowlisted requests (GET/POST only, paths under https://chat.deepseek.com/api/v0/) initiated by https://ac.yslsy.top, so the site can use DeepSeek’s web chat (proof-of-work challenge, session creation, streamed responses and stop) without an API key. The proof-of-work solver runs inside the webpage (bundled WASM), not as remotely hosted code.
- Proxied requests use the user’s existing official login state (userToken and device id read from chat.deepseek.com’s localStorage by a content script) and browser cookies (credentials: include); the extension does not accept arbitrary Authorization or Cookie headers from the page.
- The extension caches the synced DeepSeek login state in chrome.storage.local only to proxy these requests and clears it on 401. It does not inject UI into the DeepSeek site, does not read or store conversation text, and does not modify response headers on direct DeepSeek visits. Added host permission: https://chat.deepseek.com/*.
- Removed the 2.2.0 DeepSeek native split view and TXT attach-and-send flow. Existing bookmarks simply open the original conversation in a new tab.

Changes in 2.1.1
- Editor filling waits for the requested judge frame and checks the current page, problem and available language controls before writing code. It never falls back to an unrelated frame or retries a submit click. No permissions have been added. Submission history is maintained by the companion website in local browser storage.

Existing protections
- A dedicated content script matches only https://chat.deepseek.com/*. It reads only the site’s userToken and device id from localStorage and sends them to the extension background for proxying chat requests initiated by the companion site; it injects no UI, reads no conversation text and does not modify response headers on direct visits. The background proxies only https://chat.deepseek.com/api/v0/ paths with GET/POST and browser credentials, never accepts Cookie/Authorization headers from the page, and does not store message content. Sent context (statements, code, samples, run results) goes directly to DeepSeek under its privacy policy. Conversations are stored only in the companion site’s local browser storage.
- Cookie compatibility is off by default for fresh installs. Existing preferences are preserved. Users can opt in or out in the extension popup or options.
- On first use of an embed control, a bundled content script requests the browser-managed extension popup. The worker checks the top-level ac.yslsy.top sender and active tab. The embed remains available if the user declines. The prompt does not initiate or repeat a submission.
- The popup explains affected sites, possible impact on other cross-site requests, local-only handling, and non-reversal of prior cookie changes. It offers Agree and enable, Not now, and an optional persistent prompt preference. The preference cannot turn on cookie compatibility.
- Settings writes are accepted only from the extension's own popup/options pages, never from webpage messages. A browser-session setting avoids repeated prompts; users can reopen the consent popup using the page's login-compatibility control or toolbar icon.
- The consent popup uses the existing storage permission; consent state is stored in chrome.storage.local/session.

Companion website (ac.yslsy.top) — install and update entry
The site always shows the Microsoft Edge Add-ons listing link and, next to it, a manual download of the exact same store-built package (public/downloads/ac-bridge-extension.zip, generated by the same packing script that builds the package uploaded here). If the connected extension version is older than the current release, the site lists the release notes and points to those two entries. The extension package itself contains no update_url, no custom updater, no remote executable code, no development documentation and no installation prompts; the store package has no localhost permissions.

Policy 1.2.4 — Extension updates
The Edge edition is distributed and updated through Partner Center and Microsoft Edge Add-ons. The website only compares the connected extension version with the current release and links to the official listing, plus a manual download of the identical store package for users whose browser has not yet received the store update. No update mechanism outside the store is implemented in the extension.

1. Architecture & MV3 Compliance (No Remotely Hosted Code):
- All executable JavaScript is bundled inside this extension package. There is NO eval(), NO new Function(), and NO remotely hosted code execution.
- The extension implements a minimal, fixed set of allowlisted primitives (FETCH to allowlisted OJ domains only, DeepSeek web chat proxy limited to https://chat.deepseek.com/api/v0/ GET/POST, built-in editor filling, DOM state snapshot reporting, optional SameSite cookie sync, and sub_frame header rules) exclusively for requests originating from https://ac.yslsy.top.
- All OJ HTML parsing and UI rendering happen strictly inside the https://ac.yslsy.top webpage itself as regular web code; the extension only transfers plain text/JSON data.

2. Permission Justifications:
- declarativeNetRequest: Strips X-Frame-Options/CSP and sets COEP/CORP strictly for sub_frame requests initiated by https://ac.yslsy.top to the 5 supported OJ domains so official problem pages can be embedded inside ac.yslsy.top (which enables cross-origin isolation for its WebAssembly compiler). Direct visits to OJ sites are completely unaffected. Also sets Origin/Referer on extension-originated API requests (including chat.deepseek.com) to the corresponding official origin; direct visits to those sites are unaffected and their response headers are never modified.
- cookies: Disabled by default in all builds. Only when the user explicitly confirms in the extension popup/options page does it set SameSite=None; Secure on selected OJ session cookies so users remain signed in within embedded frames. This can affect other cross-site requests. Disabling stops future sync but does not reverse cookie attributes already changed. Cookies are never sent to any external server.
- scripting: Runs a fixed, bundled editor-filling function in the embedded OJ frame only when triggered by the user clicking "填码进原站" or "一键提交". Human verification (e.g. Cloudflare Turnstile / reCAPTCHA) is NEVER bypassed; unverified forms are never auto-submitted.
- storage: Saves preferences and cached DeepSeek login state (userToken and device id used solely to proxy chat.deepseek.com requests) in chrome.storage.local. chrome.storage.session keeps a prompt flag. Conversation text is not stored by the extension.
- optional_host_permissions (https://*/*): Grants zero extra permissions at install time. Used only if the user manually adds a new OJ domain in Options and approves the native browser permission prompt.

3. How to Test:
- Install the extension and visit https://ac.yslsy.top/problems/nowcoder/nc141882pa (or https://ac.yslsy.top/problems/atcoder/abc001_1).
- Scroll below the "题目信息" card to the "原站完整网页与站内提交" panel. Look for "扩展已连接 v2.5.0". You can also check https://ac.yslsy.top/settings#origin without signing in.
- Sign in at https://chat.deepseek.com in the same browser (even if you later close that tab), then open the AI panel on the companion site (DeepSeek is the default source; the extension status shows connected v2.5.0). With a test account and non-sensitive example data, send a question; if not cached yet, the extension silently reads the local login state via a temporary background tab that closes immediately, then proxies the PoW challenge, session creation and streamed reply to DeepSeek. Clicking Stop aborts the upstream request. Without a DeepSeek login, the panel reports that login is required instead of sending. You can also check, sync, or clear the DeepSeek sync state in the extension popup or options page.
- Click "打开原题网页". On supported browsers the extension popup explains the optional feature. Click "暂不开启" to leave sync off. Reopen via "登录兼容设置". Click "同意并开启" to opt in. The panel updates to "同步登录态". You may turn it off in the extension popup. No judge account or code submission is required.
- Visit https://ac.yslsy.top/privacy/extension for the public privacy policy.
```
