# Microsoft Edge Add-ons 商店上架资料清单（v2.1.1）

运行 `npm run ext:pack:store` 生成扩展包、图标和宣传图，另用已连接商店包的浏览器拍摄截图。

- **扩展安装包（上传至 Partner Center → Packages）** `dist/edge-store/ac-bridge-edge-store-v2.1.1.zip`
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
  > - **DeepSeek 附件**：仅在题库关联的 DeepSeek 窗口，发送时可确认附加题目上下文 TXT。请先确认题目、代码和当前对话。附件可能先于消息上传至 DeepSeek。题库可在本机保存对话路径作为书签，不同步聊天正文。
  > - **一键填码与站内提交**：读取题目页 IDE 代码并填入原站编辑器（兼容 Monaco / Ace / CodeMirror / textarea），支持一键提交与评测结果回写。
  > - **人机验证状态外显**：遇到 Cloudflare Turnstile 等验证时外显「待完成 / 已通过」状态，由用户在可见内嵌页面手动完成，绝不自动绕过验证码。
  > - **Cookie SameSite 兼容**：登录兼容默认关闭。题目页首次使用原站内嵌功能时，经用户真实点击打开扩展确认弹窗；只有在扩展弹窗点击「同意并开启」后，才会调整所选平台的会话 Cookie。拒绝、暂不开启及关闭自动提醒均不会启用此功能。关闭后停止后续同步，但不自动还原既有 Cookie 属性。此设置可能影响其他网站发起的跨站请求。
  > - **隐私与安全**：提交时浏览器将代码发送给所选评测平台，扩展不向开发者服务器上传代码或登录凭据。扩展代码内置于商店包，Edge 版仅通过 Microsoft Edge 加载项商店更新。

---

## Store Listing（English）

- **Extension Name**: AC Archive · Origin Embed & Submit Bridge
- **Short Description**: Embeds official OJ pages with allowlisted code submission and opt-in session cookies.
- **Description addendum**: Cookie SameSite compatibility is off by default. A genuine click on an embed control opens the browser-managed extension popup. Only confirming there enables sync; webpage messages cannot change this preference. Declining dismisses it. Cookie changes already made are not reverted when disabled, and relaxed cross-site cookies may affect other websites' requests.
- **Privacy Policy URL**: `https://ac.yslsy.top/privacy/extension`
- **Website URL**: `https://ac.yslsy.top/guide`

---

## Notes for Certification（给 Edge 审核团队的英文说明，直接复制粘贴）

```text
Thank you for reviewing AC Archive · Origin Embed & Submit Bridge (v2.1.1).

Changes in 2.1.1
- Editor filling waits for the requested judge frame and checks the current page, problem and available language controls before writing code. It never falls back to an unrelated frame or retries a submit click. No permissions have been added. Submission history is maintained by the companion website in local browser storage.

Changes in 2.1.0
- A dedicated content script matches only https://chat.deepseek.com/* and remains inactive on unlinked visits. On a real Send action in an AC-linked popup or frame, it requests a TXT containing selected context (possibly including code) and requires explicit confirmation before handing the attachment to the site. Upload may precede message delivery. If upload cannot be confirmed, automatic sending stops. The conversation path may be saved as a local bookmark on AC Archive. No DeepSeek cookies, tokens or message history are copied, and no DeepSeek request proxy or header overrides are added. chrome.storage.session stores temporary window identifiers only.

Existing protections
- Cookie compatibility is off by default for fresh installs. Existing preferences are preserved. Users can opt in or out in the extension popup or options.
- On first use of an embed control, a bundled content script requests the browser-managed extension popup. The worker checks the top-level ac.yslsy.top sender and active tab. The embed remains available if the user declines. The prompt does not initiate or repeat a submission.
- The popup explains affected sites, possible impact on other cross-site requests, local-only handling, and non-reversal of prior cookie changes. It offers Agree and enable, Not now, and an optional persistent prompt preference. The preference cannot turn on cookie compatibility.
- Settings writes are accepted only from the extension's own popup/options pages, never from webpage messages. A browser-session setting avoids repeated prompts; users can reopen the consent popup using the page's login-compatibility control or toolbar icon.
- The consent popup uses the existing storage permission; consent state is stored in chrome.storage.local/session.

Policy 1.2.4 — Extension updates
The Edge edition is distributed and updated exclusively through Partner Center and Microsoft Edge Add-ons. We removed the companion site's public ZIP, version comparisons, download prompts and manual installation instructions. The site displays only the connected version. The package excludes development documentation and has no update_url, custom updater or remote executable code.

1. Architecture & MV3 Compliance (No Remotely Hosted Code):
- All executable JavaScript is bundled inside this extension package. There is NO eval(), NO new Function(), and NO remotely hosted code execution.
- The extension implements a minimal, fixed set of allowlisted primitives (FETCH to allowlisted OJ domains only, built-in editor filling, DOM state snapshot reporting, optional SameSite cookie sync, and sub_frame header rules) exclusively for requests originating from https://ac.yslsy.top.
- All OJ HTML parsing and UI rendering happen strictly inside the https://ac.yslsy.top webpage itself as regular web code; the extension only transfers plain text/JSON data.

2. Permission Justifications:
- declarativeNetRequest: Strips X-Frame-Options/CSP and sets COEP/CORP strictly for sub_frame requests initiated by https://ac.yslsy.top to the 5 supported OJ domains so official problem pages can be embedded inside ac.yslsy.top (which enables cross-origin isolation for its WebAssembly compiler). Direct visits to OJ sites are completely unaffected.
- cookies: Disabled by default in all builds. Only when the user explicitly confirms in the extension popup/options page does it set SameSite=None; Secure on selected OJ session cookies so users remain signed in within embedded frames. This can affect other cross-site requests. Disabling stops future sync but does not reverse cookie attributes already changed. Cookies are never sent to any external server.
- scripting: Runs a fixed, bundled editor-filling function in the embedded OJ frame only when triggered by the user clicking "填码进原站" or "一键提交". Human verification (e.g. Cloudflare Turnstile / reCAPTCHA) is NEVER bypassed; unverified forms are never auto-submitted.
- storage: Saves local user preferences in chrome.storage.local.
- optional_host_permissions (https://*/*): Grants zero extra permissions at install time. Used only if the user manually adds a new OJ domain in Options and approves the native browser permission prompt.

3. How to Test:
- Install the extension and visit https://ac.yslsy.top/problems/nowcoder/nc141882pa (or https://ac.yslsy.top/problems/atcoder/abc001_1).
- Scroll below the "题目信息" card to the "原站完整网页与站内提交" panel. Look for "扩展已连接 v2.1.1". You can also check https://ac.yslsy.top/settings#origin without signing in.
- From the AI panel, select DeepSeek and open a linked popup. With a test account, enter a question and press Send. Cancel the file confirmation to verify no attachment is uploaded.
- Click "打开原题网页". On supported browsers the extension popup explains the optional feature. Click "暂不开启" to leave sync off. Reopen via "登录兼容设置". Click "同意并开启" to opt in. The panel updates to "同步登录态". You may turn it off in the extension popup. No judge account or code submission is required.
- Visit https://ac.yslsy.top/privacy/extension for the public privacy policy.
```
