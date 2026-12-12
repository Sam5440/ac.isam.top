# AC 题库 · 原站内嵌与一键提交扩展（MV3）

用于在 `https://ac.yslsy.top`（及本地开发服务）的题目页底部直接内嵌原站完整网页，并支持全部公开 OJ 平台的登录态同步、自动填码与一键提交。

## 本地手动安装（Chrome / Edge / Arc / Brave）

1. 在地址栏打开 `chrome://extensions`（Edge 为 `edge://extensions`）。
2. 开启右上角的 **开发者模式**。
3. 点击 **加载已解压的扩展程序**，选择本目录（`extensions/ac-bridge`）。
4. 刷新 `https://ac.yslsy.top` 的任意题目页，即可在题目下方看到完整原站网页与一键提交按钮。

## 权限说明

- `declarativeNetRequest`：仅对由 `ac.yslsy.top`（与本地开发服务）发起的 `sub_frame` 请求移除阻止嵌入的响应头，**不修改你直接访问各 OJ 原站时的任何响应头**。
- `cookies`：可选将已授权 OJ 域名的会话 Cookie 设为 `SameSite=None; Secure`，确保内嵌页保持登录态（可在扩展弹窗或选项页随时按平台开关）。
- `scripting`：仅在点击「填码进原站」或页面级提交时向内嵌的 OJ 子帧写入编辑器代码。
