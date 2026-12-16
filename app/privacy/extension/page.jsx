import Link from 'next/link';
import { ArrowLeft, ShieldCheck } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { LATEST_EXTENSION_VERSION } from '@/lib/origin-bridge.mjs';

export const metadata = {
  title: '隐私政策 · AC 题库原站联动扩展',
  description: 'AC 题库 · 原站内嵌与一键提交浏览器扩展（Microsoft Edge / Chrome）的隐私政策与权限说明。',
};

const PERMISSIONS = [
  {
    name: 'declarativeNetRequest',
    zh: '仅对由 https://ac.yslsy.top 发起的目标 OJ 子框架（sub_frame）移除防嵌入响应头并补齐跨域隔离头；绝不修改你直接访问各 OJ 原站时的响应头。',
    en: 'Removes anti-framing headers and adds cross-origin isolation headers strictly for sub_frame requests initiated by https://ac.yslsy.top; never alters direct visits to OJ sites.',
  },
  {
    name: 'cookies',
    zh: '登录兼容默认关闭。首次点击原站内嵌功能时，扩展可显示确认弹窗。仅当你在扩展弹窗选择「同意并开启」或在选项页主动开启后，扩展才会把所选平台的相关会话 Cookie 设为 SameSite=None; Secure，帮助内嵌页保持登录。跨站限制放宽也可能影响其他网站发起的请求。关闭会停止后续同步，已修改的属性不会自动还原。扩展不会将 Cookie 上传到题库。',
    en: 'Off by default. First use of an embed control may open the extension popup. Only your explicit approval in the popup or options enables SameSite=None; Secure for relevant session cookies on selected judges. This may also affect requests from other sites. Turning it off stops future changes without reverting previous ones. The extension does not upload cookies to AC Archive.',
  },
  {
    name: 'scripting',
    zh: '在你点击「填码进原站」或「一键提交」时，调用扩展包内固定内置的代码填充函数，将你当前编写的代码写入内嵌 OJ 编辑器；绝不执行远程代码，也绝不自动绕过任何验证码。',
    en: 'Runs a fixed, bundled editor-filling function in the embedded OJ frame only when triggered by the user. No remotely hosted code is ever executed, and CAPTCHAs are never bypassed.',
  },
  {
    name: 'storage',
    zh: '扩展用 chrome.storage.local 在本机保存登录兼容、平台、提醒偏好、自定义域名，以及从 chat.deepseek.com 官网同步的 DeepSeek 登录态（userToken 与设备标识，仅用于代理该站请求）。chrome.storage.session 临时记录本次浏览器会话是否已显示提醒。扩展不保存 DeepSeek 对话正文。',
    en: 'chrome.storage.local keeps login compatibility, platform, reminder and domain preferences on this device, plus DeepSeek login state synced from chat.deepseek.com (userToken and device id, used only to proxy requests to that site). chrome.storage.session holds the prompt flag. DeepSeek message content is not stored by the extension.',
  },
  {
    name: 'content_scripts · chat.deepseek.com',
    zh: '仅读取该站 localStorage 中的 userToken 与 deepseek-device-id:chat 并同步给扩展后台，用于题库请求 DeepSeek 网页对话接口时附带你的官网登录态；不向页面注入界面元素，不读取或上传对话正文。当你发起 DeepSeek 对话或点击同步且本机尚无缓存登录态（或登录态已过期）时，扩展会在后台静默打开一个非活动临时标签页访问 https://chat.deepseek.com/ 读取上述本机登录态并立即关闭。扩展后台仅代理由 https://ac.yslsy.top 发起的 https://chat.deepseek.com/api/v0/ 请求（使用浏览器中的官网 Cookie 与登录态），不修改你直接访问 DeepSeek 官网时的响应头。',
    en: 'Reads only userToken and deepseek-device-id:chat from the site’s localStorage and shares them with the extension background so AC Archive requests to DeepSeek’s web API use your existing official login. No UI is injected into the page and message content is not read or uploaded. When no cached login state is present (or on 401 refresh) during a DeepSeek request or manual sync, the extension may silently open a temporary inactive https://chat.deepseek.com/ tab to read that local login state and immediately close it. The background proxies only requests to https://chat.deepseek.com/api/v0/ initiated by https://ac.yslsy.top, using the browser’s DeepSeek cookies and login state, and never modifies response headers on direct visits to the DeepSeek site.',
  },
  {
    name: 'host_permissions / optional_host_permissions',
    zh: '默认仅申请 ac.yslsy.top、5 个公开 OJ 域名（atcoder.jp、codeforces.com、ac.nowcoder.com、www.nowcoder.com、www.luogu.com.cn）与 chat.deepseek.com（仅用于代理 DeepSeek 网页对话请求）；如需添加未来新 OJ 域名，由你在选项页手动输入并通过浏览器原生权限弹窗授权。',
    en: 'Requests only ac.yslsy.top, the five supported OJ domains and chat.deepseek.com (solely to proxy DeepSeek web chat requests) at install time. Any additional OJ domain is strictly opt-in via chrome.permissions.request.',
  },
];

export default function ExtensionPrivacyPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-6 py-10">
      <div className="flex items-center justify-between gap-3">
        <Button asChild variant="ghost" size="sm">
          <Link href="/guide" className="text-muted-foreground">
            <ArrowLeft className="size-4" />
            返回使用教程
          </Link>
        </Button>
        <Badge variant="secondary" className="font-mono">
          Extension v{LATEST_EXTENSION_VERSION}
        </Badge>
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <ShieldCheck className="text-primary size-5" />
            <CardTitle className="text-xl">隐私政策 / Privacy Policy</CardTitle>
          </div>
          <CardDescription>
            AC 题库 · 原站内嵌与一键提交浏览器扩展（AC Bridge Extension） · 最后更新：2026-12-16
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6 text-sm leading-relaxed">
          <section className="space-y-2">
            <h2 className="text-base font-semibold">1. 数据用途 / Data Use</h2>
            <p className="text-muted-foreground">
              扩展不向开发者服务器上传你的浏览历史、登录凭据或源代码。你选择填码时，代码会写入目标平台的编辑器。提交时，浏览器会将代码发送给该平台评测。原站请求可使用你在该平台的登录状态。扩展在浏览器内将响应交给题库页面处理。
            </p>
            <p className="text-muted-foreground text-xs">
              The extension does not upload browsing history, login credentials or source code to the developer’s servers.
              Filling code places it in the selected judge’s editor. Submitting sends it to that judge for evaluation.
              Requests can use your existing session. The AC Archive page processes responses in your browser.
            </p>
            <p className="text-muted-foreground">
              在题库 AI 对话中选择 DeepSeek 时，扩展会在你发送消息后，以你的官网登录态与浏览器 Cookie 代理请求 chat.deepseek.com 的网页对话接口（PoW 挑战、创建会话、流式回复与停止生成）。若本地尚未缓存官网登录态（或需要刷新登录态），扩展会在后台静默打开并立即关闭一次非活动标签页读取该站本机的 userToken 与设备标识。发送内容（可能包括题目上下文、代码、样例和运行结果）会提交给 DeepSeek，处理与保存遵循 DeepSeek 的隐私政策。扩展不保存对话正文，会话记录仅保存在题库本机浏览器中。
            </p>
            <p className="text-muted-foreground text-xs">
              When DeepSeek is selected in AC Archive’s AI chat, the extension proxy forwards your requests to chat.deepseek.com’s web API using your official login state and browser cookies (proof-of-work challenge, session creation, streamed responses and stop). If no cached login state is available locally (or when refreshing on 401), the extension briefly opens and closes a temporary background tab to chat.deepseek.com to read your local userToken and device id. Sent content (possibly including statements, code, samples and run results) is submitted to DeepSeek under its privacy policy. The extension does not store message content; conversations stay in AC Archive’s local browser storage.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-semibold">2. 架构与安全边界 / Architecture &amp; Security</h2>
            <p>Edge 版通过 Microsoft Edge 加载项商店安装和更新。题库页面同时提供与商店包相同的手动下载安装包，供商店更新尚未到达时手动安装。</p>
            <p className="text-muted-foreground text-xs">The Edge edition is installed and updated through Microsoft Edge Add-ons. The companion website also offers a manual download of the identical store package.</p>
            <p className="text-muted-foreground">
              扩展采用 Manifest V3「薄原语」架构，全部可执行代码均打包于扩展安装包内，<strong>不包含任何远程托管代码（Remotely Hosted Code）</strong>，
              不使用 <code className="font-mono">eval</code> 或动态脚本注入。扩展仅响应来自{' '}
              <code className="font-mono">https://ac.yslsy.top</code> 的受控消息，并将网络原语严格限定在已授权的 OJ 白名单域名内。
              遇到 Cloudflare Turnstile / reCAPTCHA / hCaptcha 等人机验证时，仅做状态展示并由用户在可见页面手动完成，绝不尝试自动绕过。
            </p>
            <p className="text-muted-foreground text-xs">
              Built on Manifest V3 thin-primitive design: all executable code is self-contained inside the reviewed package with
              zero remotely hosted code, no eval/new Function, strict site-origin validation (https://ac.yslsy.top), and strict
              OJ domain allowlisting. Human verification challenges are surfaced visibly for manual user completion and are never bypassed.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-base font-semibold">3. 权限用途明细 / Permission Justifications</h2>
            <div className="space-y-2.5">
              {PERMISSIONS.map((item) => (
                <div key={item.name} className="bg-muted/40 rounded-lg border p-3">
                  <div className="font-mono text-xs font-semibold">{item.name}</div>
                  <p className="text-muted-foreground mt-1 text-xs">{item.zh}</p>
                  <p className="text-muted-foreground/80 mt-1 text-[11px]">{item.en}</p>
                </div>
              ))}
            </div>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-semibold">4. 开源审计与联系方式 / Open Source &amp; Contact</h2>
            <p className="text-muted-foreground">
              本扩展全部源代码公开托管于 GitHub 仓库{' '}
              <a
                href="https://github.com/Sam5440/ac.isam.top/tree/main/extensions/ac-bridge"
                target="_blank"
                rel="noreferrer"
                className="text-primary underline underline-offset-4"
              >
                Sam5440/ac.isam.top
              </a>
              ，欢迎随时审阅。如有隐私或安全疑问，请在 GitHub Issues 提交反馈。
            </p>
          </section>
        </CardContent>
      </Card>
    </div>
  );
}
