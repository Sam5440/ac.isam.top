import Link from 'next/link';
import { ArrowLeft, Info, ShieldCheck } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { LATEST_EXTENSION_VERSION } from '@/lib/origin-bridge.mjs';

export const metadata = {
  title: '隐私政策与知情声明 · AC 题库原站联动扩展',
  description: 'AC 题库 · 原站内嵌与一键提交浏览器扩展（Microsoft Edge / Chrome）的中英日三语隐私政策、安装即知情声明与权限说明。',
};

const CONSENT_NOTICES = [
  {
    lang: '中文 · 安装即知情声明',
    body: '安装「AC 题库 · 原站内嵌与一键提交」扩展即表示您知情并同意：扩展默认开启读取 AtCoder（atcoder.jp）、Codeforces / CF Gym（codeforces.com）、牛客竞赛（nowcoder.com、ac.nowcoder.com、www.nowcoder.com）、洛谷（luogu.com.cn、www.luogu.com.cn）与 DeepSeek（chat.deepseek.com）的本机 Cookie 及登录态；默认放宽所选 OJ 会话 Cookie 的跨站属性（SameSite=None; Secure）以便在 ac.yslsy.top 进行跨站内嵌访问与提交（也可能影响其他网站发起的跨站请求）；并在需要读取或刷新 DeepSeek 登录态时（含安装/启动或未缓存时），默认在后台静默打开并立即关闭一次非活动临时 chat.deepseek.com 标签页。全部处理仅在本机浏览器完成，不向开发者服务器上传任何凭据，且每项自动行为均可随时在扩展弹窗与扩展设置页关闭。',
  },
  {
    lang: 'English · Informed Consent Notice',
    body: 'By installing "AC Archive · Origin Embed & Submit Bridge", you acknowledge and consent that all automation features are enabled by default: reading local cookies and login state for AtCoder (atcoder.jp), Codeforces / CF Gym (codeforces.com), NowCoder (nowcoder.com, ac.nowcoder.com, www.nowcoder.com), Luogu (luogu.com.cn, www.luogu.com.cn), and DeepSeek (chat.deepseek.com); setting selected OJ session cookies to SameSite=None; Secure for cross-site embedded access on ac.yslsy.top (which may also affect cross-site requests from other websites); and silently opening and immediately closing a temporary inactive chat.deepseek.com background tab to read localStorage login state when not cached (including on install/startup, request, or 401 refresh). All data stays local in your browser and can be toggled off anytime in the extension popup or options page.',
  },
  {
    lang: '日本語 · インストールによる同意事項',
    body: '本拡張機能をインストールすることにより、以下の既定で有効な動作に同意したものとみなされます：AtCoder（atcoder.jp）、Codeforces / CF Gym（codeforces.com）、NowCoder（nowcoder.com、ac.nowcoder.com、www.nowcoder.com）、Luogu（luogu.com.cn、www.luogu.com.cn）、および DeepSeek（chat.deepseek.com）のローカル Cookie・ログイン状態の自動読み取り、ac.yslsy.top でのクロスサイト埋め込みアクセスのための OJ セッション Cookie（SameSite=None; Secure）の自動調整（他サイトからのクロスサイトリクエストにも影響する場合があります）、ならびに未キャッシュ時（インストール・起動時や 401 更新時を含む）にバックグラウンドで非アクティブな chat.deepseek.com 一時タブを静かに開いて直ちに閉じるログイン状態取得。すべての処理はローカルで完結し、拡張機能のポップアップおよび設定ページからいつでも個別に無効化できます。',
  },
];

const PERMISSIONS = [
  {
    name: 'declarativeNetRequest',
    zh: '仅对由 https://ac.yslsy.top 发起的目标 OJ 子框架（sub_frame）移除防嵌入响应头并补齐跨域隔离头，并对扩展后台代发的白名单 API 请求（含 https://chat.deepseek.com/api/v0/）补齐 Origin/Referer；绝不修改你直接访问各 OJ 原站或 DeepSeek 官网时的响应头。',
    en: 'Removes anti-framing headers and adds cross-origin isolation headers strictly for sub_frame requests initiated by https://ac.yslsy.top, and sets Origin/Referer for extension-initiated allowlisted API calls (including chat.deepseek.com/api/v0/); never alters direct visits to OJ sites or DeepSeek.',
    ja: 'https://ac.yslsy.top が開始した対象 OJ の sub_frame リクエストに対してのみ埋め込み制限ヘッダーを解除してクロスオリジン分離ヘッダーを補完し、拡張機能経由の許可済み API 通信（chat.deepseek.com/api/v0/ を含む）に Origin/Referer を付与します。公式サイトへの直接アクセス時のレスポンスヘッダーは一切変更しません。',
  },
  {
    name: 'cookies',
    zh: '默认开启（安装即知情）。扩展会自动读取五个 OJ 平台及 chat.deepseek.com 的相关 Cookie：将所选 OJ 平台的会话 Cookie 设为 SameSite=None; Secure 以保持内嵌页登录态与跨站提交，并在请求 DeepSeek 网页接口时读取并附带官网 Cookie。放宽跨站限制也可能影响其他网站发起的请求。可随时在扩展弹窗或设置页关闭后续同步，已修改的属性不会自动还原。扩展绝不向开发者服务器上传 Cookie。',
    en: 'Enabled by default (disclosed upon install). Automatically reads cookies from the five OJ domains and chat.deepseek.com: updates selected OJ session cookies to SameSite=None; Secure for cross-site embedded login, and reads/attaches chat.deepseek.com cookies for proxied web chat calls. Relaxed cross-site cookies may also affect requests from other websites. Turning it off in popup/options stops future sync without reverting previously modified attributes. Cookies are never uploaded to developer servers.',
    ja: '既定で有効（インストール時に告知）。5 つの OJ サイトと chat.deepseek.com の Cookie を自動的に読み取ります：選択された OJ セッション Cookie を SameSite=None; Secure に更新して埋め込みページでのログイン状態を維持し、DeepSeek Web チャット代理通信に公式 Cookie を付与します。クロスサイト制限の緩和は他サイトのリクエストにも影響する場合があります。ポップアップ／設定からいつでも停止できます（変更済み属性は自動復元されません）。Cookie が開発者サーバーへ送信されることはありません。',
  },
  {
    name: 'scripting',
    zh: '在你点击「填码进原站」或「一键提交」时，调用扩展包内固定内置的代码填充函数，将你当前编写的代码写入内嵌 OJ 编辑器；或在读取 DeepSeek 官网标签页登录态时读取本机 localStorage。绝不执行远程代码，也绝不自动绕过任何验证码。',
    en: 'Runs a fixed, bundled editor-filling function in the embedded OJ frame only when triggered by the user, or reads DeepSeek localStorage auth from an official tab. No remotely hosted code is ever executed, and CAPTCHAs are never bypassed.',
    ja: 'ユーザーが「填码进原站」または「一键提交」をクリックした際に拡張内の固定コードを埋め込みエディタへ実行するか、DeepSeek タブの localStorage からログイン状態を読み取るためだけに使用されます。リモートコードの実行や CAPTCHA の自動回避は一切行いません。',
  },
  {
    name: 'storage',
    zh: '扩展用 chrome.storage.local 在本机保存默认开启的各同步开关（OJ Cookie 兼容、DeepSeek Cookie 读取、DeepSeek 后台静默标签页读取）、平台选择、提醒偏好、自定义域名，以及从 chat.deepseek.com 同步的 DeepSeek 登录态（userToken 与设备标识，仅用于代理该站请求）。chrome.storage.session 临时记录本次浏览器会话的提醒状态。扩展不保存 DeepSeek 对话正文。',
    en: 'chrome.storage.local keeps your preferences (default-on toggles for OJ cookie compatibility, DeepSeek cookie reading, and DeepSeek background tab sync, plus platforms, reminder and custom domains) and cached DeepSeek login state (userToken and device id, used only to proxy requests to chat.deepseek.com). chrome.storage.session holds the prompt flag. DeepSeek message content is not stored by the extension.',
    ja: 'chrome.storage.local には各種スイッチ設定（既定で有効な OJ Cookie 互換・DeepSeek Cookie 読み取り・バックグラウンドタブ取得、プラットフォーム、リマインダー、独自ドメイン）および DeepSeek のログイン状態（userToken とデバイス ID、プロキシ通信専用）を保存します。chrome.storage.session はセッション内の通知状態を保持します。会話本文は保存しません。',
  },
  {
    name: 'content_scripts · chat.deepseek.com',
    zh: '仅读取该站 localStorage 中的 userToken 与 deepseek-device-id:chat 并同步给扩展后台，用于题库请求 DeepSeek 网页对话接口时附带你的官网登录态；不向页面注入界面元素，不读取或上传对话正文。此行为（含后台静默打开临时标签页）默认开启，安装、启动、发起对话或遇 401 且本机无缓存登录态时，扩展会在后台静默打开一个非活动临时标签页访问 https://chat.deepseek.com/ 读取上述登录态并立即关闭，可在扩展选项页随时关闭。扩展后台仅代理由 https://ac.yslsy.top 发起的 https://chat.deepseek.com/api/v0/ 请求，不修改直接访问 DeepSeek 官网时的响应头。',
    en: 'Reads only userToken and deepseek-device-id:chat from the site’s localStorage and shares them with the extension background so AC Archive requests to DeepSeek’s web API use your official login. No UI is injected into the page and message content is not read or uploaded. Default-on silent background-tab sync (which can be disabled in Options) briefly opens and immediately closes an inactive https://chat.deepseek.com/ tab on install/startup, request, or 401 refresh when no cached login state exists locally. The background proxies only https://chat.deepseek.com/api/v0/ requests initiated by https://ac.yslsy.top and never alters response headers on direct DeepSeek visits.',
    ja: 'chat.deepseek.com の localStorage から userToken と deepseek-device-id:chat のみを読み取り、拡張機能のバックグラウンドへ連携します（UI 注入や会話本文の取得・送信は一切行いません）。設定（既定でオン、設定ページで無効化可能）が有効かつローカルキャッシュがない場合（インストール・起動時、送信時、401 再取得時を含む）、非アクティブな一時タブ https://chat.deepseek.com/ をバックグラウンドで静かに開いてログイン状態を取得し直ちに閉じます。直接アクセス時のレスポンスヘッダーは変更しません。',
  },
  {
    name: 'host_permissions / optional_host_permissions',
    zh: '默认仅申请 ac.yslsy.top、5 个公开 OJ 平台及其父域与非 Secure Cookie 读写所需的宿主权限（atcoder.jp、codeforces.com、nowcoder.com / ac.nowcoder.com / www.nowcoder.com、luogu.com.cn / www.luogu.com.cn）与 chat.deepseek.com（仅用于同步登录态并代理 DeepSeek 网页对话请求）；内容脚本与 FETCH 仍严格限定于 HTTPS 原站页面；如需添加未来新 OJ 域名，由你在选项页手动输入并通过浏览器原生权限弹窗授权。',
    en: 'Requests only ac.yslsy.top, the five supported OJ domains (including parent-domain and http cookie access for reading/relaxing NowCoder, Luogu, Codeforces, and AtCoder cookies), and chat.deepseek.com (solely to sync auth and proxy DeepSeek web chat requests) at install time; content scripts and FETCH remain restricted to HTTPS origins. Any additional OJ domain is strictly opt-in via chrome.permissions.request.',
    ja: 'インストール時に要求するホスト権限は ac.yslsy.top、5 つの対応 OJ ドメイン（親ドメインおよび非 Secure Cookie の読み取り・調整に必要な範囲を含む）、および chat.deepseek.com（DeepSeek 連携専用）のみに限定されます（コンテンツスクリプトと FETCH は HTTPS ページに限定）。追加の OJ ドメインは設定ページでユーザーが明示的に承認した場合のみ付与されます。',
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
            <CardTitle className="text-xl">隐私政策与知情声明 / Privacy Policy / プライバシーポリシー</CardTitle>
          </div>
          <CardDescription>
            AC 题库 · 原站内嵌与一键提交浏览器扩展（AC Bridge Extension） · 最后更新：2026-12-17
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6 text-sm leading-relaxed">
          <section className="space-y-3 rounded-lg border border-amber-500/35 bg-amber-500/10 p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-amber-900 dark:text-amber-200">
              <Info className="size-4 shrink-0" />
              <span>安装即知情声明 / Informed Consent Notice / インストールによる同意事項</span>
            </div>
            <div className="space-y-2.5">
              {CONSENT_NOTICES.map((item) => (
                <div key={item.lang} className="space-y-1">
                  <div className="text-xs font-semibold text-amber-950 dark:text-amber-100">{item.lang}</div>
                  <p className="text-xs leading-relaxed text-amber-900/90 dark:text-amber-200/90">{item.body}</p>
                </div>
              ))}
            </div>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-semibold">1. 数据用途 / Data Use / データの利用目的</h2>
            <p className="text-muted-foreground">
              扩展不向开发者服务器上传你的浏览历史、Cookie、登录凭据或源代码。你选择填码时，代码会写入目标平台的编辑器；提交时，浏览器会将代码发送给该平台评测。安装扩展后默认自动读取相关 OJ 与 DeepSeek 站点 Cookie 及登录态以保持跨站点访问可用，全部开关均可在扩展弹窗与设置页随时关闭。
            </p>
            <p className="text-muted-foreground text-xs">
              The extension never uploads browsing history, cookies, login credentials, or source code to developer servers. Filling code writes directly to the selected judge’s editor; submitting sends code to that judge. By default upon install, the extension automatically reads supported OJ and DeepSeek cookies/login state to enable seamless cross-site access, and every behavior can be switched off in the popup or options page.
            </p>
            <p className="text-muted-foreground text-xs">
              本拡張機能は閲覧履歴・Cookie・認証情報・ソースコードを開発者サーバーへ一切送信しません。インストール時の既定設定により対象 OJ と DeepSeek の Cookie・ログイン状態を自動読み取りし、クロスサイト埋め込みおよび代理通信を実現します（拡張機能のポップアップや設定からいつでも停止可能です）。
            </p>
            <p className="text-muted-foreground">
              在题库 AI 对话中使用 DeepSeek 时，扩展会在你发送消息后，以你的官网登录态与浏览器 Cookie 代理请求 chat.deepseek.com 的网页对话接口（PoW 挑战、创建会话、流式回复与停止生成）。发送内容（可能包括题目上下文、代码、样例和运行结果）会提交给 DeepSeek，处理与保存遵循 DeepSeek 的隐私政策。扩展不保存对话正文，会话记录仅保存在题库本机浏览器中。
            </p>
            <p className="text-muted-foreground text-xs">
              When using DeepSeek in AC Archive’s AI chat, the extension proxies your requests to chat.deepseek.com’s web API using your official login state and browser cookies. Sent content (statements, code, samples, run results) is submitted to DeepSeek under its privacy policy. The extension does not store message content; conversations stay in AC Archive’s local browser storage.
            </p>
            <p className="text-muted-foreground text-xs">
              DeepSeek Web チャット利用時、送信内容（問題文・コード・テスト結果等）は DeepSeek のプライバシーポリシーに従って chat.deepseek.com へ直接送信されます。拡張機能は会話本文を保存せず、チャット履歴は ac.yslsy.top 側のブラウザローカルにのみ保持されます。
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-semibold">2. 架构与安全边界 / Architecture &amp; Security / アーキテクチャと安全性</h2>
            <p>Edge 版通过 Microsoft Edge 加载项商店安装和更新。题库页面同时提供与商店包相同的手动下载安装包，供商店更新尚未到达时手动安装。</p>
            <p className="text-muted-foreground text-xs">
              The Edge edition is installed and updated through Microsoft Edge Add-ons. The companion website also offers a manual download of the identical store package. / Edge 版は Microsoft Edge アドオンストアを通じて配布・更新され、公式サイトでは同一ビルドの手動インストール用パッケージも提供しています。
            </p>
            <p className="text-muted-foreground">
              扩展采用 Manifest V3「薄原语」架构，全部可执行代码均打包于扩展安装包内，<strong>不包含任何远程托管代码（Remotely Hosted Code）</strong>，
              不使用 <code className="font-mono">eval</code> 或动态脚本注入。扩展仅响应来自{' '}
              <code className="font-mono">https://ac.yslsy.top</code> 的受控消息，并将网络原语严格限定在已授权的白名单域名内。
              遇到 Cloudflare Turnstile / reCAPTCHA / hCaptcha 等人机验证时，仅做状态展示并由用户在可见页面手动完成，绝不尝试自动绕过。
            </p>
            <p className="text-muted-foreground text-xs">
              Built on Manifest V3 thin-primitive design: all executable code is bundled in the package with zero remotely hosted code, no eval/new Function, strict site-origin validation (https://ac.yslsy.top), and strict domain allowlisting. Human verification challenges are surfaced visibly for manual user completion and are never bypassed.
            </p>
            <p className="text-muted-foreground text-xs">
              Manifest V3 薄型プリミティブ設計を採用しており、リモートホストコードや eval / new Function は一切使用しません。Cloudflare Turnstile 等の CAPTCHA が発生した場合も自動突破は行わず、画面上に表示してユーザーご自身で操作していただきます。
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-base font-semibold">3. 权限用途明细 / Permission Justifications / 権限の説明</h2>
            <div className="space-y-2.5">
              {PERMISSIONS.map((item) => (
                <div key={item.name} className="bg-muted/40 rounded-lg border p-3">
                  <div className="font-mono text-xs font-semibold">{item.name}</div>
                  <p className="text-muted-foreground mt-1 text-xs">{item.zh}</p>
                  <p className="text-muted-foreground/85 mt-1 text-[11px]">{item.en}</p>
                  <p className="text-muted-foreground/75 mt-1 text-[11px]">{item.ja}</p>
                </div>
              ))}
            </div>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-semibold">4. 开源审计与联系方式 / Open Source &amp; Contact / ソースコードと連絡先</h2>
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
              ，欢迎随时审阅。如有隐私或安全疑问，请在 GitHub Issues 提交反馈。 / All source code is publicly auditable on GitHub; please open a GitHub Issue for privacy or security inquiries. / 拡張機能のソースコードは GitHub 上で全面公開されており、どなたでも監査可能です。ご質問等は GitHub Issues までお寄せください。
            </p>
          </section>
        </CardContent>
      </Card>
    </div>
  );
}
