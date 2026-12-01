'use client';

/**
 * 题面展示器：支持普通题面与 PDF 原生题面。
 *
 * PDF 原件一律不入库（仓库只存 AI 整理或提取文本），iframe 直接加载原站地址；
 * 原站受 Cloudflare 保护，未在当前浏览器通过质询时内嵌可能空白。
 * 已通过多模态 AI 整理为 CF 格式的 PDF 题面默认先展示整理后的正文与 SVG 配图，
 * 顶部保留「以 PDF 题面为准，AI 识别与翻译不一定准确」的醒目警示与一键展开原 PDF 入口。
 */

import { useState } from 'react';
import { AlertTriangle, ExternalLink, Eye, EyeOff, FileText, Sparkles } from 'lucide-react';

import StatementBody from '@/components/StatementBody';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

export default function ProblemStatementViewer({
  platform,
  code,
  segments,
  title,
  titleZh,
  zhModel,
  hasPdf,
  hasText,
  pdfUrl,
  pdfFormatted = false,
  pdfFormatModel = null,
  offlineOnly = false,
}) {
  const [showPdfPreview, setShowPdfPreview] = useState(!(pdfFormatted && hasText));

  return (
    <div className="space-y-5">
      {hasPdf ? (
        <div
          role="alert"
          data-pdf-disclaimer
          className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-amber-950 dark:text-amber-100"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 flex-1 items-start gap-2.5">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <div className="space-y-1 text-xs leading-5">
                <p className="font-medium">
                  {pdfFormatted
                    ? '本题原始题面为 PDF，下方文字、公式、样例及 SVG 配图均由 AI 识别整理与翻译，识别与翻译不一定准确，请务必以原题 PDF 题面为准。'
                    : '本题原始题面为 PDF，当前展示文本由程序自动提取并经 AI 翻译，公式、样例与插图可能不完整，请务必以原题 PDF 题面为准。'}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 border-amber-500/40 bg-background/70 px-2.5 text-xs hover:bg-background"
                onClick={() => setShowPdfPreview((v) => !v)}
              >
                {showPdfPreview ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                {showPdfPreview ? '收起 PDF 原件' : '查看 PDF 原件'}
              </Button>
              <Button
                asChild
                variant="outline"
                size="sm"
                className="h-7 border-amber-500/40 bg-background/70 px-2.5 text-xs hover:bg-background"
              >
                <a href={pdfUrl} target="_blank" rel="noreferrer">
                  新窗口打开 PDF
                  <ExternalLink className="size-3.5" />
                </a>
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {hasPdf && showPdfPreview ? (
        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-sm font-medium">
              <FileText className="size-4" />
              PDF 原件（远端内嵌）
            </h3>
            <a
              href={pdfUrl}
              target="_blank"
              rel="noreferrer"
              className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-xs"
            >
              新窗口打开 PDF
              <ExternalLink className="size-3" />
            </a>
          </div>
          <iframe
            src={pdfUrl}
            title="PDF 题面"
            loading="lazy"
            referrerPolicy="no-referrer"
            className="border-border bg-background h-[78vh] w-full rounded-lg border"
          />
          <p className="text-muted-foreground text-[11px] leading-5">
            内嵌空白通常是原站 Cloudflare 质询拦截（它对本域外嵌有 SAMEORIGIN 限制）：
            先在浏览器打开一次
            <a
              href={pdfUrl}
              target="_blank"
              rel="noreferrer"
              className="text-primary mx-1 underline-offset-4 hover:underline"
            >
              原题 PDF
            </a>
            通过质询后刷新本页即可；下方的整理/提取文本不依赖原站，可直接阅读。
          </p>
        </section>
      ) : null}

      <section className="space-y-3">
        {hasPdf ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-sm font-medium">
              <FileText className="size-4" />
              {pdfFormatted ? '题面正文（AI 整理为标准格式）' : '提取文本'}
            </h3>
            {pdfFormatted ? (
              <Badge variant="secondary" className="text-[11px] font-normal">
                <Sparkles className="size-3" />
                AI 整理{pdfFormatModel ? ` · ${pdfFormatModel}` : ''}
              </Badge>
            ) : null}
          </div>
        ) : null}
        {hasText ? (
          <StatementBody
            code={code}
            platform={platform}
            segments={segments}
            title={title}
            titleZh={titleZh}
            zhModel={zhModel}
            offlineOnly={offlineOnly}
          />
        ) : (
          <div className="text-muted-foreground rounded-lg border border-dashed p-4 text-sm">
            该 PDF 未能提取出文字，请查看上方内嵌 PDF 或点「原题」前往原站。
          </div>
        )}
      </section>
    </div>
  );
}
