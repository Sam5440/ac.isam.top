# AC 题库 · 原站内嵌与一键提交扩展（MV3）

用于在 `https://ac.yslsy.top`（及本地开发服务）的题目页底部直接内嵌原站完整网页，并支持全部公开 OJ 平台的登录态同步、自动填码与一键提交。

## 安装与更新

- **Edge 商店**：在 [Microsoft Edge 加载项商店](https://microsoftedge.microsoft.com/addons/detail/gibokamnbbipmoahpncpmigaamljlakk) 安装和更新，后续更新由浏览器通过商店完成。
- **手动下载包**：题库题目页「原站完整网页与站内提交」面板标题行与设置页「编程 → 原站内嵌与一键提交」始终提供「手动下载扩展包」入口（`public/downloads/ac-bridge-extension.zip`），与商店包为同一份构建。解压后在 `chrome://extensions`（Edge 为 `edge://extensions`）打开「开发者模式」，点「加载已解压的扩展程序」选择解压目录；更新时重新下载解压并在扩展页点「重新加载」。

安装后刷新题目页即可看到扩展连接状态和已安装的版本号；已连接版本低于站点最新版时，页面会显示版本对比与待更新变更。`npm run ext:pack` 的开发产物仅供本地测试，不随网站发布。提交到 Partner Center 时使用 `npm run ext:pack:store` 的产物，该命令同时将商店包同步到网站手动下载入口，详见 [上架资料](EDGE_STORE_LISTING.md)。

## DeepSeek 原生分屏（v2.2.0）

在题库 AI 对话中选择「DeepSeek」并开启分屏。扩展通过 `chrome.tabs.create({ url, splitWithTabId })` 在同一窗口内打开一个与题库并排的 DeepSeek 标签页，不使用 iframe 或弹窗，也不会在分屏失败时自动打开普通标签页。此功能不新增权限。若题库提示扩展未安装或缺少分屏功能，请安装或更新扩展后刷新页面。浏览器还须同时支持原生分屏和对应的扩展接口。

在 DeepSeek 输入问题，核对题库选中的上下文（可能包括题面、代码、样例和报错）与目标对话：

- 点击输入框旁的「附加并发送」即确认本次上传与发送，无需再次确认。
- 点击 DeepSeek 自带的发送按钮或按 Enter，则需在输入框旁确认「附加并发送」。

仅在你确认后，扩展才会自动把所选上下文作为 TXT 交给 DeepSeek 网页上传并发送消息，无需手动上传。附件可能先于消息上传；无法确认上传完成时停止自动发送，结果不明时不自动重发。

## 权限说明

- `declarativeNetRequest`：仅对由 `ac.yslsy.top`（与本地开发服务）发起的 `sub_frame` 请求移除阻止嵌入的响应头，**不修改你直接访问各 OJ 原站时的任何响应头**。
- `cookies` 登录兼容默认关闭，开启后会放宽所选平台相关 Cookie 的跨站限制，也可能影响其他网站的请求。关闭停止后续同步，不自动还原既有改动。
- `storage` 首次使用内嵌操作可唤起扩展弹窗，只有在扩展内确认才能开启。临时跳过记在 `storage.session`，长期偏好记在 `storage.local`。题目页「登录兼容设置」可再次唤起弹窗。
- `scripting`：仅在点击「填码进原站」或页面级提交时向内嵌的 OJ 子帧写入编辑器代码。
- `content_scripts`：仅匹配 `https://chat.deepseek.com/*` 的独立脚本只在题库当前关联的分屏标签页中启用附件功能。扩展不代理 DeepSeek 请求、不修改其响应头，也不读取登录凭据或同步 Cookie。`storage.session` 仅临时保存关联标识，不保存附件或对话正文。确认发送后，题库可在本机按题目保存对话路径作为书签，不同步 DeepSeek 账号历史。
