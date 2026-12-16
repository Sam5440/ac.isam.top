# AC 题库 · 原站内嵌与一键提交扩展（MV3）

用于在 `https://ac.yslsy.top`（及本地开发服务）的题目页底部直接内嵌原站完整网页，并支持全部公开 OJ 平台的登录态同步、自动填码与一键提交。

## 安装与更新

- **Edge 商店**：在 [Microsoft Edge 加载项商店](https://microsoftedge.microsoft.com/addons/detail/gibokamnbbipmoahpncpmigaamljlakk) 安装和更新，后续更新由浏览器通过商店完成。
- **手动下载包**：题库题目页「原站完整网页与站内提交」面板标题行与设置页「编程 → 原站内嵌与一键提交」始终提供「手动下载扩展包」入口（`public/downloads/ac-bridge-extension.zip`），与商店包为同一份构建。解压后在 `chrome://extensions`（Edge 为 `edge://extensions`）打开「开发者模式」，点「加载已解压的扩展程序」选择解压目录；更新时重新下载解压并在扩展页点「重新加载」。

安装后刷新题目页即可看到扩展连接状态和已安装的版本号；已连接版本低于站点最新版时，页面会显示版本对比与待更新变更。`npm run ext:pack` 的开发产物仅供本地测试，不随网站发布。提交到 Partner Center 时使用 `npm run ext:pack:store` 的产物，该命令同时将商店包同步到网站手动下载入口，详见 [上架资料](EDGE_STORE_LISTING.md)。

## 权限说明

- `declarativeNetRequest`：仅对由 `ac.yslsy.top`（与本地开发服务）发起的 `sub_frame` 请求移除阻止嵌入的响应头，**不修改你直接访问各 OJ 原站时的任何响应头**。
- `cookies` 登录兼容默认关闭，开启后会放宽所选平台相关 Cookie 的跨站限制，也可能影响其他网站的请求。关闭停止后续同步，不自动还原既有改动。
- `storage` 首次使用内嵌操作可唤起扩展弹窗，只有在扩展内确认才能开启。临时跳过记在 `storage.session`，长期偏好记在 `storage.local`。题目页「登录兼容设置」可再次唤起弹窗。
- `scripting`：仅在点击「填码进原站」或页面级提交时向内嵌的 OJ 子帧写入编辑器代码。
- `content_scripts`：另有一个仅匹配 `https://chat.deepseek.com/*` 的独立脚本。它仅在题库主动关联的窗口中工作，不增加 OJ 的请求或 Cookie 白名单，不修改 DeepSeek 响应头。用户发送时按需请求 TXT，确认题目和当前对话后才交给网页上传；无法确认上传完成则停止自动发送。附件可能先于消息上传。仅把已发送对话的路径回传为本地书签，扩展在 `storage.session` 临时保存窗口关联，不保存正文。
