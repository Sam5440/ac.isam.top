# Microsoft Edge Add-ons 商店上架资料清单（v2.2.0）

运行 `npm run ext:pack:store` 生成扩展包、图标和宣传图，另用已连接商店包的浏览器拍摄截图。

- **扩展安装包（上传至 Partner Center → Packages）** `dist/edge-store/ac-bridge-edge-store-v2.2.0.zip`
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
  > - **DeepSeek 原生分屏**：在同一窗口内并排查看题库和 DeepSeek 标签页，需浏览器支持原生分屏及其扩展接口。不会弹出新窗口，也不会自动改开普通标签页。若缺少扩展或分屏功能，题库会提示安装或更新。
  > - **确认后附加 TXT**：仅在当前关联的 DeepSeek 分屏标签页中，核对题目、代码和目标对话后，点击行内「附加并发送」即可自动上传题目上下文 TXT 并发送消息。使用原发送按钮或按 Enter 时，需先在行内确认。附件可能先于消息上传，结果不明时不自动重发。题库可在本机保存对话路径作为书签，不同步聊天正文。
  > - **一键填码与站内提交**：读取题目页 IDE 代码并填入原站编辑器（兼容 Monaco / Ace / CodeMirror / textarea），支持一键提交与评测结果回写。
  > - **人机验证状态外显**：遇到 Cloudflare Turnstile 等验证时外显「待完成 / 已通过」状态，由用户在可见内嵌页面手动完成，绝不自动绕过验证码。
  > - **Cookie SameSite 兼容**：登录兼容默认关闭。题目页首次使用原站内嵌功能时，经用户真实点击打开扩展确认弹窗；只有在扩展弹窗点击「同意并开启」后，才会调整所选平台的会话 Cookie。拒绝、暂不开启及关闭自动提醒均不会启用此功能。关闭后停止后续同步，但不自动还原既有 Cookie 属性。此设置可能影响其他网站发起的跨站请求。
  > - **隐私与安全**：提交时浏览器将代码发送给所选评测平台，扩展不向开发者服务器上传代码或登录凭据。扩展代码内置于商店包。Edge 版通过 Microsoft Edge 加载项商店安装与更新；当商店更新尚未到达时，题库另提供与商店包完全相同的手动下载安装包。

---

## Store Listing（English）

- **Extension Name**: AC Archive · Origin Embed & Submit Bridge
- **Short Description**: Embeds official OJ pages with allowlisted code submission and opt-in session cookies.
- **Description addendum**: Cookie SameSite compatibility is off by default. A genuine click on an embed control opens the browser-managed extension popup. Only confirming there enables sync; webpage messages cannot change this preference. Declining dismisses it. Cookie changes already made are not reverted when disabled, and relaxed cross-site cookies may affect other websites' requests.
- **DeepSeek split view**: On browsers that support native split view and its extension API, open DeepSeek beside AC Archive in the same window. Only in the linked tab, choose “附加并发送” (Attach and send) to confirm the upload of selected context, possibly including code, as a TXT file and send your message. Send or Enter prompts for inline confirmation. Upload may precede delivery. Uncertain results are not retried. AC Archive can bookmark the conversation path locally without syncing chat history.
- **Privacy Policy URL**: `https://ac.yslsy.top/privacy/extension`
- **Website URL**: `https://ac.yslsy.top/guide`

---

## Notes for Certification（给 Edge 审核团队的英文说明，直接复制粘贴）

```text
Thank you for reviewing AC Archive · Origin Embed & Submit Bridge (v2.2.0).

Changes in 2.2.0
- DeepSeek now opens in a native split tab beside AC Archive in the same browser window via chrome.tabs.create({ url, splitWithTabId }). This replaces the popup and iframe. It requires browser support for native split view and its extension API. There is no fallback to an ordinary tab or a separate window. No permissions were added.
- While the tab is linked, one click on “附加并发送” (Attach and send) confirms automatic upload of the selected context TXT and sending the message. The native Send button or Enter asks for the same confirmation inline. The extension does not pass the file to DeepSeek before consent, stops if upload cannot be verified and never retries an uncertain send.

Changes in 2.1.1
- Editor filling waits for the requested judge frame and checks the current page, problem and available language controls before writing code. It never falls back to an unrelated frame or retries a submit click. No permissions have been added. Submission history is maintained by the companion website in local browser storage.

Existing protections
- A dedicated content script matches only https://chat.deepseek.com/* and remains inactive on unlinked visits. The selected context may include code. Upload may precede message delivery. After a confirmed send, AC Archive may bookmark the conversation path locally. No DeepSeek cookies, tokens or message history are copied. DeepSeek requests are not proxied and response headers are not modified.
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
- The extension implements a minimal, fixed set of allowlisted primitives (FETCH to allowlisted OJ domains only, built-in editor filling, DOM state snapshot reporting, optional SameSite cookie sync, and sub_frame header rules) exclusively for requests originating from https://ac.yslsy.top.
- All OJ HTML parsing and UI rendering happen strictly inside the https://ac.yslsy.top webpage itself as regular web code; the extension only transfers plain text/JSON data.

2. Permission Justifications:
- declarativeNetRequest: Strips X-Frame-Options/CSP and sets COEP/CORP strictly for sub_frame requests initiated by https://ac.yslsy.top to the 5 supported OJ domains so official problem pages can be embedded inside ac.yslsy.top (which enables cross-origin isolation for its WebAssembly compiler). Direct visits to OJ sites are completely unaffected.
- cookies: Disabled by default in all builds. Only when the user explicitly confirms in the extension popup/options page does it set SameSite=None; Secure on selected OJ session cookies so users remain signed in within embedded frames. This can affect other cross-site requests. Disabling stops future sync but does not reverse cookie attributes already changed. Cookies are never sent to any external server.
- scripting: Runs a fixed, bundled editor-filling function in the embedded OJ frame only when triggered by the user clicking "填码进原站" or "一键提交". Human verification (e.g. Cloudflare Turnstile / reCAPTCHA) is NEVER bypassed; unverified forms are never auto-submitted.
- storage: Saves preferences in chrome.storage.local. chrome.storage.session keeps a prompt flag and temporary DeepSeek tab associations, not attachments or chat messages.
- optional_host_permissions (https://*/*): Grants zero extra permissions at install time. Used only if the user manually adds a new OJ domain in Options and approves the native browser permission prompt.

3. How to Test:
- Install the extension and visit https://ac.yslsy.top/problems/nowcoder/nc141882pa (or https://ac.yslsy.top/problems/atcoder/abc001_1).
- Scroll below the "题目信息" card to the "原站完整网页与站内提交" panel. Look for "扩展已连接 v2.2.0". You can also check https://ac.yslsy.top/settings#origin without signing in.
- On a browser supporting the split view extension API, select DeepSeek in the AI panel and open split view. Verify that DeepSeek appears beside AC Archive in the same window. With a test account and non-sensitive example data, type a question and press Enter. Decline the inline confirmation to verify no attachment is uploaded. To test sending, click “附加并发送” once and verify the TXT uploads and the message is sent without a second prompt.
- Click "打开原题网页". On supported browsers the extension popup explains the optional feature. Click "暂不开启" to leave sync off. Reopen via "登录兼容设置". Click "同意并开启" to opt in. The panel updates to "同步登录态". You may turn it off in the extension popup. No judge account or code submission is required.
- Visit https://ac.yslsy.top/privacy/extension for the public privacy policy.
```
