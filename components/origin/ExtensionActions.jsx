'use client';

import { Download, ExternalLink } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  EDGE_STORE_URL,
  EXTENSION_DOWNLOAD_URL,
  LATEST_EXTENSION_VERSION,
} from '@/lib/origin-bridge.mjs';

/**
 * 扩展安装与更新入口：商店安装/更新与手动下载扩展包始终并排显示，
 * 不依赖扩展是否已连接、已安装版本是否为最新。
 */
export default function ExtensionActions({ size = 'sm', className = '', variant = 'outline' }) {
  return (
    <div data-ext-actions="true" className={`flex flex-wrap items-center gap-1.5 ${className}`}>
      <Button asChild size={size} variant={variant}>
        <a href={EDGE_STORE_URL} target="_blank" rel="noreferrer" data-ext-store-link="true">
          <ExternalLink className="size-3.5" />
          Edge 商店安装 / 更新
        </a>
      </Button>
      <Button asChild size={size} variant={variant}>
        <a
          href={EXTENSION_DOWNLOAD_URL}
          download={`ac-bridge-extension-v${LATEST_EXTENSION_VERSION}.zip`}
          data-ext-download-link="true"
        >
          <Download className="size-3.5" />
          手动下载扩展包 v{LATEST_EXTENSION_VERSION}
        </a>
      </Button>
    </div>
  );
}
