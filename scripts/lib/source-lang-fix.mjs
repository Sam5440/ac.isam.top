import {
  detectSourceLanguage,
  NO_TRANSLATION_MODEL,
  OFFICIAL_SOURCE_MODEL,
} from '../../lib/zh-source.mjs';

/**
 * 翻译队列的前置标注（纯逻辑，注入 save/log，方便单测）。
 *
 * 把「原文已经是中文」与「没有可翻译正文（纯图片/纯公式）」的题，在送 LLM 之前
 * 就写成稳定状态：
 *
 *  - 官方中文 → language='zh'、statementZhMd=statementMd、translateModel='官方原文'，
 *    删掉 translatedAt（与存量 110 道 cf-gyms / 牛客中文题字段一致）；
 *  - 语言中立 → 只写 translateModel='无需翻译'，statementZhMd 保持空（队列过滤会跳过）。
 *
 * 返回 { official, neutral, marked }，marked 为被改写的题（日志/统计用）。
 *
 * @param {Array<object>} problems 题面记录
 * @param {{ save: (problem: object) => void, log?: (msg: string) => void }} io
 */
export function applySourceLanguage(problems, { save, log } = {}) {
  const marked = [];
  let official = 0;
  let neutral = 0;
  for (const p of problems) {
    if (!p?.statementMd || p.statementZhMd) continue;
    if (p.translateModel === NO_TRANSLATION_MODEL) continue;
    const { kind } = detectSourceLanguage(p.statementMd, { language: p.language });
    if (kind === 'other') continue;
    const next = { ...p };
    delete next.translatedAt;
    if (kind === 'zh') {
      Object.assign(next, {
        language: 'zh',
        statementZhMd: p.statementMd,
        translateModel: OFFICIAL_SOURCE_MODEL,
      });
      official += 1;
    } else {
      next.translateModel = NO_TRANSLATION_MODEL;
      neutral += 1;
    }
    save?.(next);
    marked.push({ platform: p.platform, id: p.id, kind });
  }
  if (marked.length) {
    log?.(
      `原文判定：官方中文 ${official} 题（跳过翻译）、语言中立 ${neutral} 题（纯图片/公式，无需翻译）`,
    );
  }
  return { official, neutral, marked };
}
