#!/usr/bin/env node
/**
 * 生成扩展图标、校验全平台与三端版本对齐，并打包：
 * - 默认模式（`npm run ext:pack`）：
 *   打包本地开发版至 `dist/dev/ac-bridge-extension.zip`
 * - 商店上架模式（`npm run ext:pack:store` / `--store`）：
 *   生成符合 Microsoft Edge Add-ons 商店审核规范的生产包至
 *   `dist/edge-store/ac-bridge-edge-store-v<version>.zip`（同时生成 `logo-300x300.png`、`promo-440x280.png`）：
 *   1) 移除 localhost / 127.0.0.1 权限与规则；
 *   2) 将 `src/config.js` 的 `STORE_BUILD` 置为 `true`（与开发版一致，默认开启 OJ Cookie 兼容、DeepSeek Cookie 读取及后台静默同步）；
 *   3) 运行 MV3 商店合规扫描（禁 eval / new Function / 远程 script / localhost 残留）；
 *   4) 把同一份商店包同步到网站手动下载入口 `public/downloads/ac-bridge-extension.zip`，
 *      使网页上的「手动下载扩展包」始终与 `LATEST_EXTENSION_VERSION` 一致。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

import { LATEST_EXTENSION_VERSION } from '../lib/origin-bridge.mjs';
import { WEB_ADAPTERS } from '../lib/origin-adapters/index.mjs';
import { collectAllOriginDomains, findMissingOriginPlatforms } from '../lib/origin-platforms.mjs';
import { PLATFORMS } from '../lib/platforms.js';
import { EXTENSION_VERSION } from '../extensions/ac-bridge/src/config.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const EXT_DIR = path.join(ROOT, 'extensions', 'ac-bridge');
const ICON_DIR = path.join(EXT_DIR, 'icons');
const OUT_ZIP = path.join(ROOT, 'dist', 'dev', 'ac-bridge-extension.zip');
const STORE_OUT_DIR = path.join(ROOT, 'dist', 'edge-store');

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const name = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([name, data])), 0);
  return Buffer.concat([len, name, data, crc]);
}

function encodeRgbaPng(width, height, rgba) {
  const raw = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function makeIconPng(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const r = size * 0.22;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const dx = Math.max(0, r - x, x - (size - 1 - r));
      const dy = Math.max(0, r - y, y - (size - 1 - r));
      const dist = Math.hypot(dx, dy);
      if (dist > r + 0.5) {
        rgba[idx + 3] = 0;
        continue;
      }
      const t = (x + y) / (2 * size);
      let cr = Math.round(37 + t * 24);
      let cg = Math.round(99 + t * 50);
      let cb = Math.round(235 + t * 15);
      const nx = x / size;
      const ny = y / size;

      const seg1 =
        Math.abs(ny - 0.55 - (nx - 0.34) * 1.05) < 0.07 && nx >= 0.24 && nx <= 0.46 && ny >= 0.45 && ny <= 0.72;
      const seg2 =
        Math.abs(ny - 0.67 + (nx - 0.44) * 1.15) < 0.07 && nx >= 0.41 && nx <= 0.78 && ny >= 0.28 && ny <= 0.72;
      if (seg1 || seg2) {
        cr = 255;
        cg = 255;
        cb = 255;
      }
      rgba[idx] = cr;
      rgba[idx + 1] = cg;
      rgba[idx + 2] = cb;
      rgba[idx + 3] = 255;
    }
  }
  return encodeRgbaPng(size, size, rgba);
}

/** 生成 440x280 Edge Add-ons 小宣传图（深蓝渐变卡片 + 居中 AC 对勾徽标与装饰栅格）。 */
function makePromoTilePng(width = 440, height = 280) {
  const rgba = Buffer.alloc(width * height * 4);
  const cx = width / 2;
  const cy = height / 2;
  const badgeSize = 116;
  const bx0 = cx - badgeSize / 2;
  const by0 = cy - badgeSize / 2;
  const br = badgeSize * 0.22;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const tx = x / width;
      const ty = y / height;
      // 深色科技蓝背景渐变
      let cr = Math.round(15 + tx * 22 + ty * 12);
      let cg = Math.round(23 + tx * 34 + ty * 18);
      let cb = Math.round(42 + tx * 58 + ty * 34);

      // 柔和网格点阵
      if (x % 24 === 0 || y % 24 === 0) {
        cr = Math.min(255, cr + 7);
        cg = Math.min(255, cg + 9);
        cb = Math.min(255, cb + 14);
      }

      // 居中徽标圆角矩形
      const lx = x - bx0;
      const ly = y - by0;
      if (lx >= 0 && lx < badgeSize && ly >= 0 && ly < badgeSize) {
        const dx = Math.max(0, br - lx, lx - (badgeSize - 1 - br));
        const dy = Math.max(0, br - ly, ly - (badgeSize - 1 - br));
        if (Math.hypot(dx, dy) <= br + 0.5) {
          const bt = (lx + ly) / (2 * badgeSize);
          cr = Math.round(37 + bt * 24);
          cg = Math.round(99 + bt * 50);
          cb = Math.round(235 + bt * 15);
          const nx = lx / badgeSize;
          const ny = ly / badgeSize;
          const seg1 =
            Math.abs(ny - 0.55 - (nx - 0.34) * 1.05) < 0.07 && nx >= 0.24 && nx <= 0.46 && ny >= 0.45 && ny <= 0.72;
          const seg2 =
            Math.abs(ny - 0.67 + (nx - 0.44) * 1.15) < 0.07 && nx >= 0.41 && nx <= 0.78 && ny >= 0.28 && ny <= 0.72;
          if (seg1 || seg2) {
            cr = 255;
            cg = 255;
            cb = 255;
          }
        }
      }

      rgba[idx] = cr;
      rgba[idx + 1] = cg;
      rgba[idx + 2] = cb;
      rgba[idx + 3] = 255;
    }
  }
  return encodeRgbaPng(width, height, rgba);
}

function ensureIcons() {
  fs.mkdirSync(ICON_DIR, { recursive: true });
  for (const size of [16, 48, 128]) {
    const file = path.join(ICON_DIR, `icon${size}.png`);
    if (!fs.existsSync(file) || process.argv.includes('--icons')) {
      fs.writeFileSync(file, makeIconPng(size));
      console.log('Generated icon:', path.relative(ROOT, file));
    }
  }
}

function validateParity() {
  const missing = findMissingOriginPlatforms();
  if (missing.length) {
    throw new Error(`lib/origin-platforms.mjs 缺少以下平台注册：${missing.join(', ')}`);
  }
  const missingWebAdapters = PLATFORMS.map((p) => p.id).filter((id) => !WEB_ADAPTERS[id]);
  if (missingWebAdapters.length) {
    throw new Error(`lib/origin-adapters/index.mjs 缺少网页端适配器：${missingWebAdapters.join(', ')}`);
  }

  const manifest = JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'manifest.json'), 'utf8'));
  if (manifest.version !== EXTENSION_VERSION || manifest.version !== LATEST_EXTENSION_VERSION) {
    throw new Error(
      `扩展版本不一致：manifest.json=${manifest.version}, config.js=${EXTENSION_VERSION}, lib/origin-bridge.mjs=${LATEST_EXTENSION_VERSION}`,
    );
  }
  const rules = JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'rules', 'frame-headers.json'), 'utf8'));
  const { domains, hostPatterns, cookieHostPatterns } = collectAllOriginDomains();

  const missingHosts = hostPatterns.filter((p) => !(manifest.host_permissions || []).includes(p));
  if (missingHosts.length) {
    throw new Error(`manifest.json host_permissions 缺少：${missingHosts.join(', ')}`);
  }
  const missingCookieHosts = (cookieHostPatterns || []).filter((p) => !(manifest.host_permissions || []).includes(p));
  if (missingCookieHosts.length) {
    throw new Error(`manifest.json host_permissions 缺少 Cookie 宿主权限：${missingCookieHosts.join(', ')}`);
  }
  const ruleDomains = rules[0]?.condition?.requestDomains || [];
  const missingRuleDomains = domains.filter((d) => !ruleDomains.includes(d));
  if (missingRuleDomains.length) {
    throw new Error(`rules/frame-headers.json requestDomains 缺少：${missingRuleDomains.join(', ')}`);
  }
}

function copyDirFiltered(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name === '_metadata' || entry.name === '.DS_Store' || /\.md$/i.test(entry.name)) continue;
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDirFiltered(s, d);
    else fs.copyFileSync(s, d);
  }
}

/** 扫描暂存目录确保完全符合 Edge Add-ons MV3 审核要求（无远程代码、无 eval、无 localhost 权限）。 */
export function auditStoreDirectory(dir) {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  if (manifest.manifest_version !== 3) throw new Error('商店包必须使用 manifest_version: 3');
  if (Object.hasOwn(manifest, 'update_url')) throw new Error('Edge 商店包不得自行指定 update_url');

  const manifestRaw = JSON.stringify(manifest);
  if (/localhost|127\.0\.0\.1/i.test(manifestRaw)) {
    throw new Error('商店包 manifest.json 不能包含 localhost / 127.0.0.1');
  }
  const rulesRaw = fs.readFileSync(path.join(dir, 'rules', 'frame-headers.json'), 'utf8');
  if (/localhost|127\.0\.0\.1/i.test(rulesRaw)) {
    throw new Error('商店包 rules/frame-headers.json 不能包含 localhost / 127.0.0.1');
  }
  const cfgRaw = fs.readFileSync(path.join(dir, 'src', 'config.js'), 'utf8');
  if (!/export const STORE_BUILD = true;/.test(cfgRaw)) {
    throw new Error('商店包 src/config.js 的 STORE_BUILD 必须为 true');
  }
  if (
    !/cookieCompat:\s*true/.test(cfgRaw) ||
    !/deepseekCookieSync:\s*true/.test(cfgRaw) ||
    !/deepseekBgTab:\s*true/.test(cfgRaw)
  ) {
    throw new Error('商店包默认配置必须开启 Cookie 兼容、DeepSeek Cookie 读取与后台静默同步');
  }

  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, entry.name);
      if (entry.isDirectory()) {
        walk(p);
      } else if (/\.(?:md|zip|crx)$/i.test(entry.name)) {
        throw new Error(`商店包不得包含开发文档或安装包 (${path.relative(dir, p)})`);
      } else if (/\.(?:js|mjs|html)$/i.test(entry.name)) {
        const text = fs.readFileSync(p, 'utf8');
        if (/ac-bridge[^\s"'`/]*\.(?:zip|crx)\b|(?:edge|chrome):\/\/extensions\b/i.test(text)) {
          throw new Error(`商店包不得提供站外安装入口 (${path.relative(dir, p)})`);
        }
        if (/\beval\s*\(|new\s+Function\s*\(|document\.write\s*\(/i.test(text)) {
          throw new Error(`商店包检测到禁止的动态代码执行 (${path.relative(dir, p)})`);
        }
        if (/<script\b[^>]*\bsrc\s*=\s*["']https?:\/\//i.test(text)) {
          throw new Error(`商店包检测到禁止的远程脚本引用 (${path.relative(dir, p)})`);
        }
      }
    }
  };
  walk(dir);
}

function packDevZip() {
  fs.mkdirSync(path.dirname(OUT_ZIP), { recursive: true });
  if (fs.existsSync(OUT_ZIP)) fs.unlinkSync(OUT_ZIP);
  execFileSync(
    'zip',
    ['-rq', OUT_ZIP, '.', '-x', '*.DS_Store', '_metadata/*', '_metadata/**', 'EDGE_STORE_LISTING.md'],
    { cwd: EXT_DIR },
  );
  const size = fs.statSync(OUT_ZIP).size;
  console.log(`Packed ${path.relative(ROOT, OUT_ZIP)} (${(size / 1024).toFixed(1)} KB)`);
}

function packStoreBundle() {
  const stageDir = path.join(STORE_OUT_DIR, 'unpacked');
  fs.rmSync(stageDir, { recursive: true, force: true });
  fs.mkdirSync(STORE_OUT_DIR, { recursive: true });
  copyDirFiltered(EXT_DIR, stageDir);

  // 1. 清理 manifest.json 中的本地开发地址
  const manifestPath = path.join(stageDir, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const dropLocal = (arr) => (Array.isArray(arr) ? arr.filter((x) => !/localhost|127\.0\.0\.1/i.test(x)) : arr);
  manifest.host_permissions = dropLocal(manifest.host_permissions);
  manifest.content_scripts = (manifest.content_scripts || []).map((cs) => ({
    ...cs,
    matches: dropLocal(cs.matches),
  }));
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  // 2. 清理 rules/frame-headers.json 中的本地开发域名
  const rulesPath = path.join(stageDir, 'rules', 'frame-headers.json');
  const rules = JSON.parse(fs.readFileSync(rulesPath, 'utf8'));
  for (const r of rules) {
    if (r?.condition?.initiatorDomains) {
      r.condition.initiatorDomains = dropLocal(r.condition.initiatorDomains);
    }
  }
  fs.writeFileSync(rulesPath, `${JSON.stringify(rules, null, 2)}\n`);

  // 3. 切换 src/config.js 为商店模式（STORE_BUILD = true，默认开启全站 Cookie 兼容与 DeepSeek 后台同步）
  const configPath = path.join(stageDir, 'src', 'config.js');
  const cfgSrc = fs.readFileSync(configPath, 'utf8');
  const patchedCfg = cfgSrc.replace(/export const STORE_BUILD = false;/, 'export const STORE_BUILD = true;');
  fs.writeFileSync(configPath, patchedCfg);

  // 4. 运行合规审计
  auditStoreDirectory(stageDir);

  // 5. 生成商店包 ZIP 与 Edge Partner Center 所需图标/宣传图
  const verZip = path.join(STORE_OUT_DIR, `ac-bridge-edge-store-v${manifest.version}.zip`);
  const latestZip = path.join(STORE_OUT_DIR, 'ac-bridge-edge-store.zip');
  for (const z of [verZip, latestZip]) {
    if (fs.existsSync(z)) fs.unlinkSync(z);
  }
  execFileSync('zip', ['-rq', verZip, '.', '-x', '*.DS_Store'], { cwd: stageDir });
  fs.copyFileSync(verZip, latestZip);

  // 6. 网站「手动下载扩展包」入口：与商店包同一份产物，避免版本与合规性不一致
  const publicDownloads = path.join(ROOT, 'public', 'downloads');
  fs.mkdirSync(publicDownloads, { recursive: true });
  const manualZip = path.join(publicDownloads, 'ac-bridge-extension.zip');
  fs.copyFileSync(verZip, manualZip);
  console.log(`Published manual download: ${path.relative(ROOT, manualZip)}`);

  const logo300 = path.join(STORE_OUT_DIR, 'logo-300x300.png');
  const promo440 = path.join(STORE_OUT_DIR, 'promo-440x280.png');
  fs.writeFileSync(logo300, makeIconPng(300));
  fs.writeFileSync(promo440, makePromoTilePng(440, 280));

  const size = fs.statSync(verZip).size;
  console.log(`Packed Edge Store package: ${path.relative(ROOT, verZip)} (${(size / 1024).toFixed(1)} KB)`);
  console.log(`Generated store assets: ${path.relative(ROOT, logo300)}, ${path.relative(ROOT, promo440)}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  ensureIcons();
  validateParity();
  if (process.argv.includes('--store')) {
    packStoreBundle();
  } else {
    packDevZip();
  }
}
