#!/usr/bin/env node
/**
 * 生成扩展图标、校验全平台对齐并打包 `extensions/ac-bridge/` 至 `public/downloads/ac-bridge-extension.zip`。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

import { LATEST_EXTENSION_VERSION } from '../lib/origin-bridge.mjs';
import { collectAllOriginDomains, findMissingOriginPlatforms } from '../lib/origin-platforms.mjs';
import { EXTENSION_VERSION } from '../extensions/ac-bridge/src/config.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const EXT_DIR = path.join(ROOT, 'extensions', 'ac-bridge');
const ICON_DIR = path.join(EXT_DIR, 'icons');
const OUT_ZIP = path.join(ROOT, 'public', 'downloads', 'ac-bridge-extension.zip');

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
      // 靛蓝到亮蓝渐变，兼容亮暗浏览器工具栏
      let cr = Math.round(37 + t * 24);
      let cg = Math.round(99 + t * 50);
      let cb = Math.round(235 + t * 15);
      const nx = x / size;
      const ny = y / size;

      // 中央白色「✓」对勾徽标（象征 AC 通过）
      const seg1 = Math.abs((ny - 0.55) - (nx - 0.34) * 1.05) < 0.07 && nx >= 0.24 && nx <= 0.46 && ny >= 0.45 && ny <= 0.72;
      const seg2 = Math.abs((ny - 0.67) + (nx - 0.44) * 1.15) < 0.07 && nx >= 0.41 && nx <= 0.78 && ny >= 0.28 && ny <= 0.72;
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

  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * size * 4, (y + 1) * size * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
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
  const manifest = JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'manifest.json'), 'utf8'));
  if (manifest.version !== EXTENSION_VERSION || manifest.version !== LATEST_EXTENSION_VERSION) {
    throw new Error(
      `扩展版本不一致：manifest.json=${manifest.version}, config.js=${EXTENSION_VERSION}, lib/origin-bridge.mjs=${LATEST_EXTENSION_VERSION}`,
    );
  }
  const rules = JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'rules', 'frame-headers.json'), 'utf8'));
  const { domains, hostPatterns } = collectAllOriginDomains();

  const missingHosts = hostPatterns.filter((p) => !(manifest.host_permissions || []).includes(p));
  if (missingHosts.length) {
    throw new Error(`manifest.json host_permissions 缺少：${missingHosts.join(', ')}`);
  }
  const ruleDomains = rules[0]?.condition?.requestDomains || [];
  const missingRuleDomains = domains.filter((d) => !ruleDomains.includes(d));
  if (missingRuleDomains.length) {
    throw new Error(`rules/frame-headers.json requestDomains 缺少：${missingRuleDomains.join(', ')}`);
  }
}

function packZip() {
  fs.mkdirSync(path.dirname(OUT_ZIP), { recursive: true });
  if (fs.existsSync(OUT_ZIP)) fs.unlinkSync(OUT_ZIP);
  execFileSync('zip', ['-rq', OUT_ZIP, '.', '-x', '*.DS_Store', '_metadata/*', '_metadata/**'], { cwd: EXT_DIR });
  const size = fs.statSync(OUT_ZIP).size;
  console.log(`Packed ${path.relative(ROOT, OUT_ZIP)} (${(size / 1024).toFixed(1)} KB)`);
}

ensureIcons();
validateParity();
packZip();
