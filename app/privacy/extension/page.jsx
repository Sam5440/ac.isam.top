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
    zh: '扩展用 chrome.storage.local 在本机保存登录兼容、平台、提醒偏好和自定义域名。chrome.storage.session 临时记录本次浏览器会话是否已显示提醒，以及题库与 DeepSeek 的标签页关联标识，不保存附件或对话正文。',
    en: 'chrome.storage.local keeps login compatibility, platform, reminder and domain preferences on this device. chrome.storage.session holds the prompt flag and temporary DeepSeek tab associations, not attachments or messages.',
  },
  {
    name: 'content_scripts · chat.deepseek.com',
    zh: '仅在题库当前关联的 DeepSeek 分屏标签页中准备和发送 TXT，普通访问不会启用附件功能。此功能不新增权限。扩展不读取 DeepSeek 账号信息、登录凭据或聊天正文，不调用私有接口，不同步 Cookie，不代理请求或修改响应头。',
    en: 'Prepares and sends TXT files only in the split tab linked to AC Archive. This feature requires no new permissions. The extension does not read DeepSeek account details, credentials or chat messages, call private APIs, sync cookies, proxy requests or change response headers.',
  },
  {
    name: 'host_permissions / optional_host_permissions',
    zh: '默认仅申请 ac.yslsy.top 与 5 个公开 OJ 域名（atcoder.jp、codeforces.com、ac.nowcoder.com、www.nowcoder.com、www.luogu.com.cn）；如需添加未来新 OJ 域名，由你在选项页手动输入并通过浏览器原生权限弹窗授权。',
    en: 'Requests only ac.yslsy.top and the five supported OJ domains at install time. Any additional OJ domain is strictly opt-in via chrome.permissions.request.',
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
              从题库开启原生分屏后，DeepSeek 与题库在同一窗口并排显示。输入框就绪后，扩展将你选中的题面、样例、代码和最近运行结果打包成一份 TXT，在输入区显示为待发附件。调整选择后，扩展会重新打包并替换原附件。待发 TXT 仅保存在扩展的隔离内存中，尚未上传。
            </p>
            <p className="text-muted-foreground text-xs">
              Native split view opens DeepSeek beside AC Archive in the same window. When the chat input is ready, the extension packages your selection of the problem statement, samples, code and latest run results into one pending TXT attachment. Changing the selection replaces that file. The pending file stays in the extension’s isolated memory and has not been uploaded.
            </p>
            <p className="text-muted-foreground">
              请核对附件内容和目标对话。点击「附加并发送」即确认本次上传和发送。使用 DeepSeek 原发送按钮或按 Enter 时，需在输入框旁确认。仅在你确认后，扩展才将 TXT 交给 DeepSeek 网页上传并发送消息。
            </p>
            <p className="text-muted-foreground text-xs">
              Check the selected content and destination chat. Clicking “附加并发送” (Attach and send) confirms this upload and send. DeepSeek’s own Send button or Enter prompts for inline confirmation. Only after you confirm does the extension hand the TXT to DeepSeek for upload and send your message.
            </p>
            <p className="text-muted-foreground">
              附件上传和消息发送分别显示状态。即使消息未发出，附件也可能已上传。无法确认上传完成时，扩展停止自动发送。发送结果不明时不会自动重发。处理与保存遵循 DeepSeek 的隐私政策。确认发送后，题库可在本机按题目记录对话路径作为书签，不同步 DeepSeek 聊天正文或账号历史。
            </p>
            <p className="text-muted-foreground text-xs">
              Upload and message delivery have separate status indicators. The file may be uploaded even if the message is not sent. The extension stops if it cannot verify the upload and never retries an uncertain send. DeepSeek’s privacy policy applies. After a confirmed send, AC Archive can bookmark the conversation path locally by problem without syncing chat messages or account history.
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
