# AC 题库 · 原站内嵌与一键提交扩展（MV3）

用于在 `https://ac.yslsy.top`（及本地开发服务）的题目页底部直接内嵌原站完整网页，并支持全部公开 OJ 平台的登录态同步、自动填码与一键提交。

## 安装与更新

- **Edge 商店**：在 [Microsoft Edge 加载项商店](https://microsoftedge.microsoft.com/addons/detail/gibokamnbbipmoahpncpmigaamljlakk) 安装和更新，后续更新由浏览器通过商店完成。
- **手动下载包**：题库题目页「原站完整网页与站内提交」面板标题行与设置页「编程 → 原站内嵌与一键提交」始终提供「手动下载扩展包」入口（`public/downloads/ac-bridge-extension.zip`），与商店包为同一份构建。解压后在 `chrome://extensions`（Edge 为 `edge://extensions`）打开「开发者模式」，点「加载已解压的扩展程序」选择解压目录；更新时重新下载解压并在扩展页点「重新加载」。

安装后刷新题目页即可看到扩展连接状态和已安装的版本号；已连接版本低于站点最新版时，页面会显示版本对比与待更新变更。`npm run ext:pack` 的开发产物仅供本地测试，不随网站发布。提交到 Partner Center 时使用 `npm run ext:pack:store` 的产物，该命令同时将商店包同步到网站手动下载入口，详见 [上架资料](EDGE_STORE_LISTING.md)。

## DeepSeek 网页对话代理与全平台状态检测（v2.8.0）

题库 AI 对话默认使用 DeepSeek 网页版，也可在设置或浮窗顶部切回站内 AI。选择 DeepSeek 时，题库页面通过本扩展的受控消息通道（`DEEPSEEK_API` / `DEEPSEEK_ABORT` / `DEEPSEEK_ACK` / `DEEPSEEK_CHUNK` / `GET_AUTH_STATUS`）向 `https://chat.deepseek.com` 的网页对话接口发送请求：服务端要求 PoW 挑战（求解器 WASM 在题库页面内运行）、创建会话、流式回复与停止生成均由扩展后台代为转发。

- 扩展后台只代理由 `https://ac.yslsy.top`（本地开发服务）发起的 `https://chat.deepseek.com/api/v0/` 路径，方法限定 `GET` / `POST`，不转发页面自定义的 Cookie/Authorization 头。
- `https://chat.deepseek.com/*` 上的内容脚本只读取该站 `localStorage` 的 `userToken` 与 `deepseek-device-id:chat`，同步给扩展后台缓存（在官网退出登录时同步清除缓存）。**DeepSeek Cookie 读取与后台静默读取均默认开启**（可在扩展详细设置随时单独关闭）：当安装/启动浏览器、打开 AI 面板检测登录态、本地无缓存或遇到 401 且未打开官网标签页时，扩展会在后台静默创建非活动临时标签页优先加载同源轻量资源 `https://chat.deepseek.com/robots.txt`，未成功时自动回退官网首页 `https://chat.deepseek.com/` 最多重试 3 次（总超时 10 秒），读取上述登录态后立即关闭（冷启动单次探测后进入短冷却防抖，打开 AI 对话与手动点击重新同步不受冷却限制）；请求时还会通过 `chrome.cookies` 获取官网 Cookie 并要求 `credentials: 'include'`。
- 扩展提供 `GET_AUTH_STATUS` 原语（声明于 `AUTH_STATUS` 能力），仅向站内返回脱敏后的各 OJ 平台登录 Cookie 同步状态（基于真实登录 Cookie 判断，不误判访客 Cookie）及 DeepSeek 登录校验结果，不暴露任何原始 Token。
- 扩展弹窗与设置页支持查看 DeepSeek 登录态同步状态、独立开关 DeepSeek Cookie 读取与后台静默读取、手动在后台或已打开官网标签页同步登录态，以及一键清除登录缓存（弹窗与设置页只显示状态摘要，不暴露原始 Token）。
- 扩展不注入界面元素，不读取或保存对话正文；页面侧会话存储仍在本机浏览器（`ac-deepseek-conv-v1`），不随设置导出。旧版的 DeepSeek 原生分屏与 TXT 附加发送已移除，历史书签仅作为在新标签打开原会话的链接。
- 若题库提示扩展未安装或版本过旧，请按题目页提示更新到 v2.8.0 及以上并刷新页面。该功能在 `host_permissions` 中包含 `https://chat.deepseek.com/*`，并补全五平台父域及非 Secure Cookie 宿主权限（如 `nowcoder.com`、`luogu.com.cn`）以准确同步登录态。

## 权限与安装知情说明

安装本扩展即表示你知情并同意扩展默认读取五大 OJ 站点与 `chat.deepseek.com` 的本机 Cookie 及登录态以实现跨站点访问，以下开关均默认开启且可在扩展弹窗/选项页随时关闭：

- `declarativeNetRequest`：仅对由 `ac.yslsy.top`（与本地开发服务）发起的 `sub_frame` 请求移除阻止嵌入的响应头，**不修改你直接访问各 OJ 原站时的任何响应头**。
- `cookies`：OJ 登录兼容（`cookieCompat`）与 DeepSeek Cookie 读取（`deepseekCookieSync`）均默认开启。开启后会放宽所选 OJ 平台相关会话 Cookie 的跨站限制（`SameSite=None; Secure`），也可能影响其他网站的跨站请求，并在代理 DeepSeek 请求时读取附带官网 Cookie。关闭停止后续同步，不自动还原既有改动。
- `storage`：在 `storage.local` 保存默认开启的各项同步开关、平台选择、自定义域名、提醒偏好及缓存的 DeepSeek 登录态；临时弹窗标记记在 `storage.session`。扩展弹窗与题目页「登录兼容设置」可用于关闭或重新开启同步。
- `scripting`：仅在点击「填码进原站」或页面级提交时向内嵌的 OJ 子帧写入编辑器代码。
- `content_scripts`：匹配题库与 `https://chat.deepseek.com/*`。官网脚本只同步登录态（userToken 与设备标识）给后台；题库脚本负责在页面与后台之间转发桥消息。扩展不修改直接访问 DeepSeek 官网时的响应头。
