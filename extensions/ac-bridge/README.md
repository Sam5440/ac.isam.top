# AC 题库 · 原站内嵌与一键提交扩展（MV3）

用于在 `https://ac.yslsy.top`（及本地开发服务）的题目页底部直接内嵌原站完整网页，并支持全部公开 OJ 平台的登录态同步、自动填码与一键提交。

## 安装与更新

Edge 版仅通过 Microsoft Edge 加载项商店安装和更新。上架后搜索「AC 题库 · 原站内嵌与一键提交」，核对发布者为「AC 题库」。安装后刷新题目页即可看到扩展连接状态和已安装的版本号。

`npm run ext:pack` 的开发产物仅供本地测试，不随网站发布。提交到 Partner Center 时使用 `npm run ext:pack:store` 的产物，详见 [上架资料](EDGE_STORE_LISTING.md)。

## 权限说明

- `declarativeNetRequest`：仅对由 `ac.yslsy.top`（与本地开发服务）发起的 `sub_frame` 请求移除阻止嵌入的响应头，**不修改你直接访问各 OJ 原站时的任何响应头**。
- `cookies`：可选将已授权 OJ 域名的会话 Cookie 设为 `SameSite=None; Secure`，确保内嵌页保持登录态（可在扩展弹窗或选项页随时按平台开关）。
- `scripting`：仅在点击「填码进原站」或页面级提交时向内嵌的 OJ 子帧写入编辑器代码。
