import { parseFragment, serialize } from 'parse5';

/**
 * 对照模式图片去重（纯模块，node 可测）。
 *
 * 对照模式下 EN 段与 ZH 段各自经 renderRich 渲染，翻译保留原图时同一张图
 * 会在中英两侧各渲染一次。这里用 parse5 解析 html 收集 / 剔除 <img src>：
 *  - extractImgSrcs：收集全部 img src（parse5 解析属性时天然完成实体解码，
 *    `&amp;` 与字面 `&` 归一为同一字符串）；
 *  - imgDedup：删除 src ∈ seenSrcs 的 img，并对同一 html 内的重复 src
 *    只保留首次出现；其余内容（含 referrerpolicy 等属性）原样保留。
 */

function imgSrcOf(node) {
  const attr = (node.attrs ?? []).find((a) => a.name.toLowerCase() === 'src');
  return attr?.value || null;
}

function collectImgSrcs(parent, into) {
  for (const child of parent.childNodes ?? []) {
    if (child.tagName?.toLowerCase() === 'img') {
      const src = imgSrcOf(child);
      if (src) into.add(src);
    }
    collectImgSrcs(child, into);
  }
}

/** 收集 html 中全部 <img> 的 src（去重为 Set）。非字符串 / 空串 → 空 Set。 */
export function extractImgSrcs(html) {
  const srcs = new Set();
  if (typeof html !== 'string' || !html) return srcs;
  collectImgSrcs(parseFragment(html), srcs);
  return srcs;
}

function dropSeenImgs(parent, seenSrcs, localSeen) {
  for (let i = 0; i < (parent.childNodes?.length ?? 0);) {
    const child = parent.childNodes[i];
    if (child.tagName?.toLowerCase() === 'img') {
      const src = imgSrcOf(child);
      if (src && (seenSrcs.has(src) || localSeen.has(src))) {
        parent.childNodes.splice(i, 1);
        continue;
      }
      if (src) localSeen.add(src);
    } else {
      dropSeenImgs(child, seenSrcs, localSeen);
    }
    i += 1;
  }
}

/**
 * 删除 html 中 src 已出现在 seenSrcs 的 <img>，并按遍历顺序对 html 内部
 * 重复的 src 只保留第一张。非字符串 / 空串 → ''。
 */
export function imgDedup(html, seenSrcs) {
  if (typeof html !== 'string' || !html) return '';
  const fragment = parseFragment(html);
  dropSeenImgs(fragment, seenSrcs instanceof Set ? seenSrcs : new Set(seenSrcs ?? []), new Set());
  return serialize(fragment);
}

/* ---------------- 通用视觉元素去重（img src + 内联 svg 指纹） ---------------- */

function svgFingerprint(node) {
  return `svg:${serialize(node).replace(/\s+/g, ' ').trim()}`;
}

function collectVisualKeys(parent, into) {
  for (const child of parent.childNodes ?? []) {
    const tag = child.tagName?.toLowerCase();
    if (tag === 'img') {
      const src = imgSrcOf(child);
      if (src) into.add(src);
      continue;
    }
    if (tag === 'svg') {
      into.add(svgFingerprint(child));
      continue;
    }
    collectVisualKeys(child, into);
  }
}

/** 收集 html 中全部 `<img>` src 与 `<svg>` 指纹，供对照模式中英视觉去重。 */
export function extractVisualKeys(html) {
  const keys = new Set();
  if (typeof html !== 'string' || !html) return keys;
  collectVisualKeys(parseFragment(html), keys);
  return keys;
}

function dropSeenVisuals(parent, seenKeys, localSeen) {
  for (let i = 0; i < (parent.childNodes?.length ?? 0);) {
    const child = parent.childNodes[i];
    const tag = child.tagName?.toLowerCase();
    if (tag === 'img') {
      const src = imgSrcOf(child);
      if (src && (seenKeys.has(src) || localSeen.has(src))) {
        parent.childNodes.splice(i, 1);
        continue;
      }
      if (src) localSeen.add(src);
    } else if (tag === 'svg') {
      const fp = svgFingerprint(child);
      if (seenKeys.has(fp) || localSeen.has(fp)) {
        parent.childNodes.splice(i, 1);
        continue;
      }
      localSeen.add(fp);
    } else {
      dropSeenVisuals(child, seenKeys, localSeen);
      // <figure class="stmt-svg"> 内的 <svg> 被剔除后若已变空，整块移除避免留空边框
      if (
        tag === 'figure' &&
        (child.attrs ?? []).some((a) => a.name === 'class' && /\bstmt-svg\b/.test(a.value)) &&
        !(child.childNodes ?? []).some((n) => n.tagName || (n.nodeName === '#text' && n.value.trim()))
      ) {
        parent.childNodes.splice(i, 1);
        continue;
      }
    }
    i += 1;
  }
}

/** 删除 html 中已在 seenKeys 出现过的 <img> 与 <svg>（含其空 <figure class="stmt-svg"> 外壳）。 */
export function dedupVisuals(html, seenKeys) {
  if (typeof html !== 'string' || !html) return '';
  const fragment = parseFragment(html);
  dropSeenVisuals(fragment, seenKeys instanceof Set ? seenKeys : new Set(seenKeys ?? []), new Set());
  return serialize(fragment);
}
