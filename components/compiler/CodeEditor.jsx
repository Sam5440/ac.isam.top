"use client";

/**
 * Monaco 编辑器封装：C++/Python 高亮、诊断标记、补全 / 签名提示 / 悬停文档。
 *
 * Monaco 经 next/dynamic 按需加载（仅编译器面板打开时拉取 ~几百 KB chunk）。
 * editor.worker 走 webpack 的 new Worker(new URL(...)) 打包。
 *
 * 补全分层（参考 VS Code 的体验）：
 *  - 打字即弹静态表（裸名 + 签名 + 文档，0ms，覆盖竞赛常用符号）
 *  - `.`/`->`/`::` 与 `#include <` 用静态表，未知成员按需调用 clang。
 *  - Ctrl+Space：手动触发 clang 补全。
 *  - `(`/`,` 触发 signature help（参数高亮），悬停显示原型文档
 *
 * 补全数据与纯函数在 lib/compiler/completions.js（node/浏览器同源，可单测）。
 */

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  CPP_FUNCTIONS,
  CPP_TYPES,
  CPP_OBJECTS,
  CPP_MEMBERS,
  CPP_HEADERS,
  CPP_KEYWORDS,
  CPP_SNIPPETS,
  PY_FUNCTIONS,
  PY_MEMBER_TABLES,
  PY_TYPE_MEMBERS,
  PY_KEYWORDS,
  PY_SNIPPETS,
  toSuggestion,
  keywordSuggestion,
  lookupSignature,
  splitSignatureParams,
  includeContext,
  cppAccessKind,
  cppReceiverMembers,
  localCompletionContext,
  pyPrefixPath,
} from "../../lib/compiler/completions.js";
import {
  languageCompletions,
  languageHover,
  languageRequest,
  languageSignature,
} from "../../lib/compiler/monaco-language.mjs";
import { lineClipboardPayload } from "../../lib/compiler/line-clipboard.js";
import { EDITOR_THEMES, editorThemeDef } from "../../lib/compiler/themes.js";
import { formatCode } from "../../lib/compiler/format.js";
import { registerEditorSource } from "../../lib/editor-bridge.js";
import { emit } from "../../lib/ide-bus.js";

let monacoPromise = null;

/** IDE 语言 id → Monaco language id（markdown / 纯文本也走同一个编辑器）。 */
const MONACO_LANGUAGES = {
  cpp: "cpp",
  python: "python",
  markdown: "markdown",
  json: "json",
  javascript: "javascript",
  text: "plaintext",
};

function monacoLanguage(lang) {
  return MONACO_LANGUAGES[lang] ?? "cpp";
}

/** 站内编程键盘显示期间压制系统软键盘。
    关键前提：Monaco 0.57 默认走 EditContext，键盘弹出时焦点在 native-edit-context
    div 上——div 没有 inputmode 可压，只给隐藏 textarea 设 inputmode="none" 挡不住
    系统键盘（真机实测）。所以调用方必须先把编辑器切回 textarea 输入路径
    （updateOptions({editContext:false})，view.js 的 _updateEditContext 支持运行时
    重建输入区），焦点落在真 <textarea> 上，inputmode="none" 才被 iOS Safari /
    Android Chrome 遵守。两条路径的 textarea 类名不同（inputarea / ime-text-area），
    另有 iOS 的 iPadShowKeyboard 快捷按钮；输入区可能被重建，MutationObserver 兜住。 */
function watchSoftKeyboardSuppression(editor, suppress) {
  const host = editor?.getDomNode?.();
  if (!host) return () => {};
  const apply = () => {
    for (const ta of host.querySelectorAll(
      "textarea.inputarea, textarea.ime-text-area, textarea.iPadShowKeyboard",
    )) {
      if (suppress) ta.setAttribute("inputmode", "none");
      else ta.removeAttribute("inputmode");
    }
  };
  apply();
  if (!suppress) return () => {};
  const mo = new MutationObserver(apply);
  mo.observe(host, { childList: true, subtree: true });
  return () => mo.disconnect();
}

/**
 * 无选区时整行复制 / 剪切（VS Code 的 emptySelectionClipboard 语义）。
 *
 * 为什么不用 Monaco 自带的能力：那条路径只在内核被识别成 WebKit/Firefox 时才默认
 * 打开，且行为随版本变动（Chrome 上实测时好时坏）；这里在编辑器容器的**捕获阶段**
 * 接管 copy / cut，选区为空就自己写剪贴板，行为与浏览器/平台无关。
 *  - 复制：整行内容 + 行尾换行，光标在哪行就复制哪行（多光标按行去重）
 *  - 剪切：先写剪贴板，再整行删掉（一次编辑，可一步撤销）
 *  - 选区非空 / 焦点在浮层（悬停文档、补全弹层）：一律不接管，交回浏览器与 Monaco
 * 文本与删除区间的计算在 lib/compiler/line-clipboard.js（纯函数，有单测）。
 */
function installLineClipboard(editor, monaco) {
  const dom = editor.getDomNode();
  if (!dom) return null;
  const handle = (isCut) => (e) => {
    const clipboard = e.clipboardData;
    if (!clipboard) return; // 没有剪贴板载体（极旧内核）：交回默认行为
    const model = editor.getModel();
    if (!model || !editor.hasTextFocus?.()) return;
    let payload;
    try {
      // getLinesContent() 是 Monaco ITextModel 的整表接口（getLines() 不存在，
      // 用错会让 copy 事件抛异常 → 默认复制也被带坏）
      payload = lineClipboardPayload(
        model.getLinesContent(),
        editor.getSelections() || [],
      );
    } catch {
      return; // 推断出错就放行默认复制，绝不挡路
    }
    if (!payload) return; // 有真实选区：交回默认复制/剪切
    clipboard.setData("text/plain", payload.text);
    e.preventDefault();
    e.stopPropagation(); // 别让 Monaco 的文本框处理器再覆盖一次剪贴板
    if (!isCut) return;
    // 只读编辑器：复制照旧，但不动内容
    if (editor.getOption?.(monaco.editor.EditorOption.readOnly)) return;
    editor.executeEdits(
      "line-cut",
      payload.ranges.map((range) => ({ range, text: "" })),
    );
    editor.focus();
  };
  const onCopy = handle(false);
  const onCut = handle(true);
  dom.addEventListener("copy", onCopy, true);
  dom.addEventListener("cut", onCut, true);
  return () => {
    dom.removeEventListener("copy", onCopy, true);
    dom.removeEventListener("cut", onCut, true);
  };
}

function loadMonaco() {
  if (typeof window !== "undefined" && !window.__AC_MONACO_CANCEL_GUARD__) {
    window.__AC_MONACO_CANCEL_GUARD__ = true;
    // Monaco 0.58 InlineCompletionsController 的无障碍定时提示在 50ms 内被清除时会
    // 抛出未捕获的 CancellationError('Canceled')，在此精确拦截（兜底未经过 layout.jsx 的场景）
    window.addEventListener("unhandledrejection", (event) => {
      const err = event?.reason;
      if (err instanceof Error && err.name === "Canceled" && err.message === "Canceled") {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    });
  }
  if (!monacoPromise) {
    self.MonacoEnvironment = {
      getWorker() {
        // 相对 node_modules 的路径：webpack 会把 worker 连同依赖打成独立 chunk
        // （monaco 0.57 的 exports 把子路径全部映射进 esm/vs，裸包名进 new URL
        //  解析不到，必须写相对文件路径）。
        return new Worker(
          new URL(
            "../../node_modules/monaco-editor/esm/vs/editor/editor.worker.js",
            import.meta.url,
          ),
          { type: "module" },
        );
      },
    };
    monacoPromise = import("monaco-editor").then(async (monaco) => {
      if (globalThis.scheduler?.yield) await globalThis.scheduler.yield();
      else await new Promise((resolve) => setTimeout(resolve, 0));
      for (const language of monaco.languages.getLanguages()) {
        if (language.id === "cpp" || language.id === "python") language.loader?.().catch(() => {});
      }
      // 全部主题一次性注册（ys-dark 为默认；设置里可切 One Dark / Dracula 等）
      for (const t of EDITOR_THEMES) {
        monaco.editor.defineTheme(t.id, {
          base: t.base,
          inherit: t.inherit,
          rules: t.rules,
          colors: t.colors,
        });
      }
      return monaco;
    });
  }
  return monacoPromise;
}

const modelContexts = new WeakMap();
const localCache = new WeakMap();

function localContext(model, range) {
  const prefix = model.getValueInRange({
    startLineNumber: 1, startColumn: 1,
    endLineNumber: range.startLineNumber, endColumn: range.startColumn,
  });
  const lang = model.getLanguageId();
  const cached = localCache.get(model);
  if (cached?.prefix === prefix && cached.lang === lang) return cached;
  const context = { prefix, lang, ...localCompletionContext(prefix, lang) };
  localCache.set(model, context);
  return context;
}

function withLocalSymbols(kinds, symbols, range, suggestions) {
  const names = new Set(symbols.map((symbol) => symbol.label));
  return [
    ...symbols.map(({ label, kind, detail }) => ({
      label, detail, range, kind: kinds[kind], insertText: label, sortText: `0${label}`,
    })),
    ...suggestions.filter((item) => !names.has(item.label)),
  ];
}

/** 由签名文本组 Monaco SignatureInformation（参数 label 必须是 label 的子串）。 */
function toSignatureInfo(hit, lang) {
  const { namePart, params, endPart } = splitSignatureParams(
    hit.match.signature,
  );
  const label = endPart
    ? namePart + params.map((p) => p.label).join(", ") + endPart
    : hit.match.signature;
  return {
    label,
    parameters: params.map((p) => ({ label: p.label })),
    documentation: hit.match.doc ? { value: hit.match.doc } : undefined,
    _lang: lang,
  };
}

/** clang 补全项（{name, pattern}）以最高优先级并入建议列表。 */
function mergeClangItems(suggestions, items, kinds, range, access) {
  if (!Array.isArray(items) || !items.length) return;
  const existing = new Map(suggestions.map((item) => [item.label, item]));
  for (const item of items) {
    if (!/^[\p{ID_Start}_]\p{ID_Continue}*$/u.test(item.name) || item.name === "Pattern") continue;
    const known = existing.get(item.name);
    if (known) {
      known.sortText = `0${item.name}`;
      continue;
    }
    const callable = item.pattern?.includes("(");
    suggestions.push({
      label: item.name,
      detail: item.pattern ?? "",
      documentation: item.pattern
        ? { value: "```cpp\n" + item.pattern + "\n```" }
        : undefined,
      kind: callable ? (access ? kinds.Method : kinds.Function) : (access ? kinds.Field : kinds.Variable),
      range,
      insertText: item.name,
      sortText: `0${item.name}`,
    });
  }
}

let providersRegistered = false;
// AI 补全 provider 全局只注册一次（editor 实例可随面板开合重建，Monaco provider
// 注册在 languages 上是全局的，重复注册会导致每次触发跑多份请求）
let aiRegistered = false;
const aiBridges = new Set();

function triggerSuggestions(editor, automatic) {
  const controller = editor.getContribution("editor.contrib.suggestController");
  if (controller?.triggerSuggest) controller.triggerSuggest(undefined, automatic);
  else editor.trigger("keyboard", "editor.action.triggerSuggest", null);
}

function memberContextMatches(model, editor, prefix, suffix) {
  if (editor.getModel() !== model || !editor.hasTextFocus()) return false;
  const cursor = editor.getPosition();
  if (!cursor) return false;
  const offset = model.getOffsetAt(cursor);
  if (offset < prefix.length || model.getValueLength() !== offset + suffix.length) return false;
  const value = model.getValue();
  return value.startsWith(prefix) && value.endsWith(suffix) && /^\p{ID_Continue}*$/u.test(value.slice(prefix.length, offset));
}

async function clangSuggestions(model, position, range, local, manual, token) {
  const owner = modelContexts.get(model);
  const context = owner?.getContext();
  if (!context || owner.getService() || (!manual && !context.auto)) return [];
  const { editor } = owner;
  const source = model.getValue();
  const version = model.getVersionId();
  const prefix = local.prefix;
  const suffix = source.slice(model.getOffsetAt(position));
  const { path, std } = context;
  const cached = owner.members;
  if (!manual && cached?.prefix === prefix && cached.suffix === suffix && cached.path === path && cached.std === std) {
    return cached.items;
  }
  const request = { prefix, suffix, path, std, items: [] };
  owner.members = request;
  const valid = () => {
    if (model.isDisposed() || owner.getService() || owner.members !== request || editor.getModel() !== model) return false;
    const latest = owner.getContext();
    if (!latest || latest.path !== path || latest.std !== std) return false;
    if (manual) return !token.isCancellationRequested && model.getVersionId() === version;
    return latest.auto && memberContextMatches(model, editor, prefix, suffix);
  };
  const run = async () => {
    try {
      if (!valid()) return [];
      owner.onStatus(manual ? "clang 补全中…" : "clang 成员补全中…");
      const items = await context.complete({
        source, line: position.lineNumber, col: manual ? position.column : range.startColumn,
      }, valid);
      if (!valid() || !items?.length) return [];
      if (!manual) {
        request.items = items;
        if (editor._contextKeyService?.getContextKeyValue("suggestWidgetVisible")) {
          triggerSuggestions(editor, true);
        }
      }
      return items;
    } catch {
      return [];
    } finally {
      if (owner.members === request) {
        if (!request.items.length) owner.members = null;
        owner.onStatus(null);
      }
    }
  };
  if (manual) return run();
  setTimeout(run, 250);
  return [];
}

function semanticSuggestions(monaco, model, position, range, suggestions, member, manual, token) {
  const owner = modelContexts.get(model);
  const service = owner.getService();
  const version = model.getVersionId();
  const path = owner.getContext()?.path;
  const key = `${version}:${position.lineNumber}:${position.column}`;
  const cached = owner.semantic;
  owner.semantic = null;
  if (!manual && cached?.key === key && cached.service === service && cached.path === path) return cached.result;
  owner.completion?.dispose(true);
  const pending = new monaco.CancellationTokenSource(token);
  owner.completion = pending;
  const valid = () => !pending.token.isCancellationRequested && !model.isDisposed() &&
    owner.getService() === service && owner.getContext()?.path === path &&
    owner.editor.getModel() === model && model.getVersionId() === version;
  const run = async () => {
    try {
      if (!valid()) return null;
      return await languageRequest(owner, model, position, pending.token, "completion",
        (result) => result && languageCompletions(result, monaco.languages, range, suggestions, member),
        () => null);
    } finally {
      pending.dispose();
      if (owner.completion === pending) owner.completion = null;
    }
  };
  const prefix = model.getWordUntilPosition(position).word.toLowerCase();
  const matched = !prefix || suggestions.some((item) => item.label.toLowerCase().startsWith(prefix));
  if (!matched) {
    return new Promise((resolve) => setTimeout(resolve, manual ? 0 : 90))
      .then(run)
      .then((result) => result ?? { suggestions, incomplete: true });
  }
  const refresh = async () => {
    const result = await run();
    if (!result || !valid() || !owner.editor.hasTextFocus()) return;
    const cursor = owner.editor.getPosition();
    if (cursor?.lineNumber !== position.lineNumber || cursor.column !== position.column) return;
    const controller = owner.editor.getContribution("editor.contrib.suggestController");
    if (!controller?.model?.state) return;
    owner.semantic = { service, key, result, path };
    triggerSuggestions(owner.editor, !manual);
  };
  setTimeout(refresh, manual ? 0 : 90);
  return { suggestions, incomplete: true };
}

function staticSignature(lang, text) {
  const hit = lang === "cpp"
    ? lookupSignature(text, [CPP_FUNCTIONS], [CPP_MEMBERS])
    : lookupSignature(text, [PY_FUNCTIONS], [...Object.values(PY_MEMBER_TABLES), PY_TYPE_MEMBERS]);
  if (!hit) return null;
  const info = toSignatureInfo(hit, lang);
  return {
    value: {
      signatures: [info],
      activeSignature: 0,
      activeParameter: Math.min(hit.activeParameter, Math.max(0, info.parameters.length - 1)),
    },
    dispose() {},
  };
}

function staticHover(lang, model, position, word) {
  const path = pyPrefixPath(model.getLineContent(position.lineNumber), word.startColumn);
  const table = lang === "cpp"
    ? [...CPP_FUNCTIONS, ...CPP_TYPES, ...CPP_OBJECTS, ...CPP_MEMBERS]
    : PY_MEMBER_TABLES[path] ?? [...PY_FUNCTIONS, ...PY_TYPE_MEMBERS];
  const item = table.find((entry) => entry.label === word.word);
  if (!item) return null;
  const signature = item.signature ? "```" + lang + "\n" + item.signature + "\n```\n" : "";
  return { contents: [{ value: signature + (item.doc ?? "") }] };
}

function registerProviders(monaco) {
  if (providersRegistered || !monaco) return;
  providersRegistered = true;
  const K = monaco.languages.CompletionItemKind;

  const wordRange = (model, position) => {
    const word = model.getWordUntilPosition(position);
    return {
      startLineNumber: position.lineNumber,
      endLineNumber: position.lineNumber,
      startColumn: word.startColumn,
      endColumn: word.endColumn,
    };
  };
  const lineBefore = (model, position) =>
    model.getLineContent(position.lineNumber).slice(0, position.column - 1);

  /* ---------------- C++ ---------------- */

  monaco.languages.registerCompletionItemProvider("cpp", {
    triggerCharacters: [".", ">", ":", "<", '"'],
    async provideCompletionItems(model, position, context, token) {
      const range = wordRange(model, position);
      const lineText = model.getLineContent(position.lineNumber);
      let suggestions = [];
      const before = lineBefore(model, position);
      const inc = includeContext(before);
      const manual = modelContexts.get(model)?.consumeManualInvoke();

      if (inc) {
        if (localContext(model, range).inLiteral) return { suggestions };
        const close = inc === "<" ? ">" : '"';
        const opening = before.indexOf(inc);
        if (opening >= 0) range.startColumn = opening + 2;
        const needsClose = opening >= 0 && lineText[position.column - 1] !== close;
        return {
          suggestions: CPP_HEADERS.map((h) => ({
            label: h,
            kind: K.Module,
            detail: "头文件",
            range,
            insertText: needsClose ? h + close : h,
            sortText: `0${h}`,
          })),
        };
      }
      // `<<` / 比较号等非 include 场景的 < 不弹窗
      if (
        context.triggerCharacter === "<" ||
        context.triggerCharacter === '"'
      ) {
        return { suggestions: [] };
      }

      // 成员访问分三态：`.`/`->` 出通用成员表；`::`（std:: 等）出全量 std
      // 符号——不带 using namespace std 的写法在作用域里也要能补 sort
      const access = cppAccessKind(lineText, position.column);
      if (context.triggerCharacter && !access) return { suggestions };
      const local = localContext(model, range);
      if (local.inLiteral) return { suggestions };
      let allowAuto = false;
      if (access === "scope") {
        allowAuto = !/\bstd\s*::\s*$/.test(local.prefix);
        for (const f of CPP_FUNCTIONS)
          suggestions.push(
            toSuggestion(monaco, f, K.Function, { sortBoost: "1", range }),
          );
        for (const t of CPP_TYPES)
          suggestions.push(
            toSuggestion(monaco, t, K.Class, { sortBoost: "1", range }),
          );
        for (const o of CPP_OBJECTS)
          suggestions.push(
            toSuggestion(monaco, o, K.Variable, { sortBoost: "1", range }),
          );
        for (const m of CPP_MEMBERS)
          suggestions.push(
            toSuggestion(monaco, m, K.Method, { sortBoost: "2", range }),
          );
      } else if (access) {
        // 类型感知的成员表：`queue<int> q; q.` 只出 queue 真正拥有的成员
        // （push_back 属于 vector，不该出现）。推断走 lib/compiler/completions.js
        // 的轻量正则，推不出类型（迭代器/返回值/成员链）时原样回整表；
        // 精确结果仍由下面的 clang 补全异步修正。
        const members = cppReceiverMembers(local, lineText, position.column);
        allowAuto = members === CPP_MEMBERS;
        for (const m of members)
          suggestions.push(
            toSuggestion(monaco, m, K.Method, { sortBoost: "2", range }),
          );
      } else {
        for (const k of CPP_KEYWORDS)
          suggestions.push(keywordSuggestion(monaco, k, range));
        for (const f of CPP_FUNCTIONS)
          suggestions.push(
            toSuggestion(monaco, f, K.Function, { sortBoost: "1", range }),
          );
        for (const t of CPP_TYPES)
          suggestions.push(
            toSuggestion(monaco, t, K.Class, { sortBoost: "1", range }),
          );
        for (const o of CPP_OBJECTS)
          suggestions.push(
            toSuggestion(monaco, o, K.Variable, { sortBoost: "1", range }),
          );
        for (const s of CPP_SNIPPETS) {
          suggestions.push({
            label: s.label,
            detail: s.detail,
            kind: K.Snippet,
            range,
            insertText: s.body,
            insertTextRules:
              monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
            sortText: `4${s.label}`,
          });
        }
        suggestions = withLocalSymbols(K, local.symbols, range, suggestions);
      }
      if (modelContexts.get(model)?.getService()) {
        return semanticSuggestions(monaco, model, position, range, suggestions, !!access, manual, token);
      }
      if (manual || allowAuto) {
        const items = await clangSuggestions(model, position, range, local, manual, token);
        mergeClangItems(suggestions, items, K, range, access);
      }
      return { suggestions };
    },
  });

  /* ---------------- Python ---------------- */

  monaco.languages.registerCompletionItemProvider("python", {
    triggerCharacters: ["."],
    provideCompletionItems(model, position, context, token) {
      const range = wordRange(model, position);
      const lineText = model.getLineContent(position.lineNumber);
      const path = pyPrefixPath(lineText, range.startColumn);
      const prev = lineText[range.startColumn - 2];
      const owner = modelContexts.get(model);
      const manual = owner?.consumeManualInvoke();
      const local = localContext(model, range);
      if (local.inLiteral) return { suggestions: [] };
      const finish = (suggestions, member) => owner?.getService()
        ? semanticSuggestions(monaco, model, position, range, suggestions, member, manual, token)
        : { suggestions };
      if (prev === "." || path) {
        const table = PY_MEMBER_TABLES[path] ?? PY_TYPE_MEMBERS;
        const members = table.map((item) => toSuggestion(monaco, item, K.Method, {
          sortBoost: table === PY_TYPE_MEMBERS ? "1" : "0", lang: "python", range,
        }));
        return finish(members, true);
      }

      const suggestions = [
        ...PY_KEYWORDS.map((k) => keywordSuggestion(monaco, k, range)),
        ...PY_FUNCTIONS.map((f) =>
          toSuggestion(monaco, f, K.Function, {
            sortBoost: "1",
            lang: "python",
            range,
          }),
        ),
        ...PY_SNIPPETS.map((s) => ({
          label: s.label,
          detail: s.detail,
          kind: K.Snippet,
          range,
          insertText: s.body,
          insertTextRules:
            monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
          sortText: `4${s.label}`,
        })),
      ];
      return finish(withLocalSymbols(K, local.symbols, range, suggestions), false);
    },
  });

  /* ---------------- 格式化（lib/compiler/format.js 主线程纯函数） ----------------
     注册后 Monaco 自带入口即生效：Shift+Alt+F / 右键菜单「格式化文档」/
     editor.action.formatDocument（面板上的「格式化」按钮走同一 action，
     一次编辑一整个 undo 步）。格式化器语义边界见 format.js 文件头。 */
  for (const langId of ["cpp", "python"]) {
    monaco.languages.registerSignatureHelpProvider(langId, {
      signatureHelpTriggerCharacters: ["(", ","],
      provideSignatureHelp(model, position, token) {
        const local = localContext(model, { startLineNumber: position.lineNumber, startColumn: position.column });
        if (local.inLiteral) return null;
        return languageRequest(modelContexts.get(model), model, position, token, "signatureHelp",
          languageSignature, () => staticSignature(langId, local.prefix));
      },
    });
    monaco.languages.registerHoverProvider(langId, {
      provideHover(model, position, token) {
        const word = model.getWordAtPosition(position);
        if (!word || localContext(model, wordRange(model, position)).inLiteral) return null;
        return languageRequest(modelContexts.get(model), model, position, token, "hover",
          languageHover, () => staticHover(langId, model, position, word));
      },
    });
    monaco.languages.registerDocumentFormattingEditProvider(langId, {
      provideDocumentFormattingEdits(model) {
        const before = model.getValue();
        const text = formatCode(langId, before);
        if (text === before) return []; // 无变化：不给 Monaco 塞空编辑（不留 undo 垃圾）
        return [{ range: model.getFullModelRange(), text }];
      },
    });
  }
}

/** AI FIM 内联补全（ghost text）：Tab 接受、Esc 关闭、Alt+\ 手动触发。
    getAi 返回 lib/ai/ai-settings 的实时设置；onStatus 上报补全状态供面板展示。 */
function registerAiProvider(monaco, getAi, onAiStatus) {
  if (!monaco) return () => {};
  const bridge = { getAi, onAiStatus };
  aiBridges.add(bridge);
  if (!aiRegistered) {
    aiRegistered = true;
    import("../../lib/ai/inlineCompletion.js").then(({ registerAiInlineCompletions }) =>
      registerAiInlineCompletions(monaco, () => [...aiBridges].at(-1)?.getAi?.(), (s) => [...aiBridges].at(-1)?.onAiStatus?.(s)),
    );
  }
  return () => {
    aiBridges.delete(bridge);
  };
}

/**
 * @param {object} props
 * @param {string} props.language 'cpp' | 'python'
 * @param {string} props.value
 * @param {(v: string) => void} props.onChange
 * @param {Array<{line:number,col:number,endLine?:number,endCol?:number,severity:string,message:string}>} props.diagnostics
 * @param {() => object|null} props.getCppContext clang 补全上下文（可选）
 * @param {() => object|null} props.getAi AI 补全设置（实时读取，lib/ai/ai-settings）
 * @param {(state: 'idle'|'thinking'|{error:string}) => void} [props.onAiStatus] AI 补全状态上报
 * @param {string} [props.theme] 编辑器主题 id（lib/compiler/themes.js，默认 ys-dark）
 * @param {(editor: object, monaco: object) => void} [props.onReady] 编辑器就绪（CodeKeyboard 借它拿 trigger/executeEdits）
 * @param {() => void} [props.onFocused] 编辑器获得焦点（移动端键盘收起后由此重新展开）
 * @param {boolean} [props.suppressSoftKeyboard] true 时切回 textarea 输入路径并设
 *   inputmode="none" 阻止系统软键盘（移动端用站内编程键盘输入；EditContext 的
 *   焦点元素是 div 压不住系统键盘，见 watchSoftKeyboardSuppression）
 * @param {boolean} [props.wordWrap] true 时自动换行（Markdown 原文面板用；代码默认横向滚动）
 * @param {number} [props.fontSize] 编辑器字号（默认 13；IDE 的 ⌥⌘= / ⌥⌘- 会改它）
 */
export default function CodeEditor({
  provideEditorSource = true,
  problemKey = null,
  language,
  value,
  onChange,
  diagnostics = [],
  languageService = null,
  getCppContext,
  getAi,
  onAiStatus,
  theme,
  onStatus,
  onReady,
  onFocused,
  readOnly = false,
  suppressSoftKeyboard,
  wordWrap = false,
  fontSize = 13,
}) {
  const hostRef = useRef(null);
  const editorRef = useRef(null);
  const monacoRef = useRef(null);
  const initialModelDispRef = useRef(null); // 初始 model 的 onChange 监听(卸载时释放)
  const changingLanguage = useRef(false);
  const suppressionRef = useRef(null); // watchSoftKeyboardSuppression 的清理函数
  const lineClipboardRef = useRef(null); // 整行复制/剪切的 copy-cut 监听清理函数
  const [ready, setReady] = useState(false);
  const stateRef = useRef({
    language,
    onChange,
    languageService,
    getCppContext,
    getAi,
    onAiStatus,
    theme,
    onStatus,
    onReady,
    onFocused,
    readOnly,
    suppressSoftKeyboard,
    wordWrap,
  });
  stateRef.current = {
    value,
    problemKey,
    language,
    onChange,
    languageService,
    getCppContext,
    getAi,
    onAiStatus,
    theme,
    onStatus,
    onReady,
    onFocused,
    readOnly,
    suppressSoftKeyboard,
    wordWrap,
    fontSize,
  };

  /** 按当前 suppressSoftKeyboard 重接系统键盘抑制：切 textarea 输入路径 +
      inputmode="none"（watchSoftKeyboardSuppression 内部含 MutationObserver 兜底）。 */
  function applySuppression() {
    suppressionRef.current?.();
    suppressionRef.current = null;
    const ed = editorRef.current;
    if (!ed) return;
    const suppress = !!stateRef.current.suppressSoftKeyboard;
    try {
      ed.updateOptions({ editContext: !suppress });
    } catch {}
    suppressionRef.current = watchSoftKeyboardSuppression(ed, suppress);
  }

  useEffect(() => {
    let disposed = false;
    let editor = null;
    let initialModel = null;
    let unregisterEditorSource = null;
    let unregisterAiProvider = null;
    loadMonaco().then((monaco) => {
      if (disposed || !hostRef.current) return;
      registerProviders(monaco);
      editor = monaco.editor.create(hostRef.current, {
        value: stateRef.current.value,
        language: monacoLanguage(stateRef.current.language),
        theme: editorThemeDef(stateRef.current.theme).id,
        automaticLayout: true,
        readOnly: stateRef.current.readOnly,
        fontSize: stateRef.current.fontSize ?? 13,
        lineHeight: Math.round((stateRef.current.fontSize ?? 13) * 1.54),
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        tabSize: 4,
        insertSpaces: true,
        // Markdown 原文面板开启自动换行（长题面/长段落不横向滚动）；代码默认关闭
        wordWrap: wordWrap ? "on" : "off",
        // Monaco 0.57 默认 quickSuggestions=offWhenInlineCompletions（实测不弹），
        // 必须 显式开启字母自动补全
        quickSuggestions: { other: "on", comments: false, strings: false },
        wordBasedSuggestions: ["cpp", "python"].includes(stateRef.current.language) ? "off" : "currentDocument",
        // AI ghost text（FIM 内联补全）：显式开启（Monaco standalone 默认 on，这里写明以免版本默认变动）
        inlineSuggest: { enabled: true },
        renderLineHighlight: "line",
        scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10 },
        padding: { top: 10, bottom: 10 },
        // 溢出 widget（补全/悬停/签名提示）必须走绝对定位（Monaco 默认）：
        // fixed 模式下，带 transform/translate 的祖先（CompilerDock 面板的
        // translate-x-0 收开动画）会成为 position:fixed 的包含块，widget 坐标
        // 整体偏移出屏幕——表现为「补全弹了但看不见」（2026-10 实测根因）。
        // 绝对定位相对编辑器盒计算，不受祖先 transform 影响。
        fixedOverflowWidgets: false,
      });
      editorRef.current = editor;
      monacoRef.current = monaco;
      setReady(true);
      const bindContext = () => {
        const model = editor.getModel();
        if (!model) return;
        const owner = {
          editor,
          getService: () => disposed ? null : stateRef.current.languageService,
          getContext: () => stateRef.current.getCppContext?.(),
          onStatus: (status) => { if (!disposed) stateRef.current.onStatus?.(status); },
          consumeManualInvoke() {
            const manual = this.manual === model.getVersionId();
            this.manual = null;
            return manual;
          },
        };
        modelContexts.set(model, owner);
        const cancel = editor.getContribution("editor.contrib.suggestController")?.model?.onDidCancel?.(
          () => owner.completion?.dispose(true),
        );
        model.onWillDispose(() => {
          cancel?.dispose();
          owner.completion?.dispose(true);
        });
        owner.onStatus(null);
      };
      bindContext();
      editor.onDidChangeModel(bindContext);
      // 空选区整行复制/剪切（Ctrl/Cmd+C、Ctrl/Cmd+X）
      lineClipboardRef.current = installLineClipboard(editor, monaco);
      initialModel = editor.getModel();
      const initialDisp = initialModel.onDidChangeContent(() => {
        if (!changingLanguage.current) stateRef.current.onChange?.(initialModel.getValue());
      });
      initialModelDispRef.current = initialDisp;
      // AI 对话与原站提交面板读取当前代码与语言的桥（lib/editor-bridge），销毁时注销
      if (provideEditorSource) {
        unregisterEditorSource = registerEditorSource(
          () => editor.getValue(),
          () => stateRef.current.language,
          () => stateRef.current.problemKey,
        );
        const notifyContext = () => emit("editor-changed");
        editor.onDidChangeModelContent(notifyContext);
        editor.onDidChangeModel(notifyContext);
      }
      // 自动化/测试钩子：E2E 用它做免焦点的代码注入（Monaco 点击聚焦在
      // headless 下不稳定，曾导致 Ctrl+A 选中整页、运行了旧代码）
      if (typeof window !== "undefined") window.__ysMonaco = { editor, monaco };
      // onChange 只挂 model 级(下方语言切换 effect):编辑器级再挂一份会
      // 双触发(编译-17②)
      const triggerSuggest = () => {
        const model = editor.getModel();
        const owner = modelContexts.get(model);
        if (owner) owner.manual = model.getVersionId();
        triggerSuggestions(editor, false);
      };
      editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Space, triggerSuggest);
      editor.addCommand(monaco.KeyMod.WinCtrl | monaco.KeyCode.Space, triggerSuggest);
      // Alt+\：AI 补全手动触发（手动模式下唯一的补全入口，自动模式下即时补一发）
      editor.addCommand(monaco.KeyMod.Alt | monaco.KeyCode.Backslash, () => {
        try {
          editor.trigger("ai-manual", "editor.action.inlineSuggest.trigger", null);
        } catch {}
      });
      // Tab：AI ghost 逐行接受（每按一次接受一行，剩余部分继续以 ghost 显示，
      // 最后一行时整体接受）；suggest 弹层可见时保持「接受候选」；无 ghost 回退常规缩进
      editor.addCommand(monaco.KeyCode.Tab, () => {
        const suggestVisible = (() => {
          try {
            return !!editor._contextKeyService?.getContextKeyValue?.("suggestWidgetVisible");
          } catch {}
          return !!document.querySelector(".suggest-widget.visible"); // 兜底：DOM 状态
        })();
        if (suggestVisible) {
          editor.trigger("tab", "acceptSelectedSuggestion", null);
          return;
        }
        const model = editor.getModel();
        const before = model.getValue();
        editor.trigger("tab", "editor.action.inlineSuggest.acceptNextLine", null);
        if (editor.getModel().getValue() === before) {
          editor.trigger("tab", "tab", null); // 无 ghost → 常规 Tab 缩进
        }
      });
      unregisterAiProvider = registerAiProvider(
        monaco,
        () => stateRef.current.getAi?.(),
        (s) => stateRef.current.onAiStatus?.(s),
      );
      stateRef.current.onReady?.(editor, monaco);
      // 移动端站内编程键盘收起后点击编辑器 → 重新展开键盘。抑制期间顺手
      // 调 virtualKeyboard.hide()（Chrome Android 支持），防个别浏览器在
      // inputmode=none 之外仍短暂弹键盘
      editor.onDidFocusEditorText(() => {
        if (stateRef.current.suppressSoftKeyboard) {
          try {
            navigator.virtualKeyboard?.hide?.();
          } catch {}
        }
        stateRef.current.onFocused?.();
      });
      applySuppression();
    });
    return () => {
      disposed = true;
      unregisterAiProvider?.();
      unregisterEditorSource?.();
      lineClipboardRef.current?.();
      lineClipboardRef.current = null;
      initialModelDispRef.current?.dispose();
      editor?.dispose();
      initialModel?.dispose();
      editorRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useLayoutEffect(() => {
    const monaco = monacoRef.current;
    const editor = editorRef.current;
    const model = editor?.getModel();
    if (!monaco || !model || model.getLanguageId() === monacoLanguage(language)) return;
    const owner = modelContexts.get(model);
    editor.trigger("language", "hideSuggestWidget", null);
    if (owner) {
      owner.completion?.dispose(true);
      owner.semantic = owner.members = owner.manual = null;
      owner.onStatus(null);
    }
    localCache.delete(model);
    changingLanguage.current = true;
    try {
      monaco.editor.setModelLanguage(model, monacoLanguage(language));
      model.setValue(stateRef.current.value);
    } finally {
      changingLanguage.current = false;
    }
    editor.updateOptions({ wordBasedSuggestions: ["cpp", "python"].includes(language) ? "off" : "currentDocument" });
    monaco.editor.setModelMarkers(model, "compiler", []);
  }, [language]);

  // 主题切换（设置弹窗改动 ysc-cp-settings 后经 CompilerDock 传入）
  useEffect(() => {
    const monaco = monacoRef.current;
    if (!monaco || !theme) return;
    monaco.editor.setTheme(editorThemeDef(theme).id);
  }, [theme]);

  // 自动换行开关（Markdown 原文面板开启，代码编辑器默认关闭）
  useEffect(() => {
    const editor = editorRef.current;
    if (editor) editor.updateOptions({ wordWrap: wordWrap ? "on" : "off" });
  }, [wordWrap]);

  useEffect(() => {
    editorRef.current?.updateOptions({ readOnly });
  }, [readOnly]);

  // 字号（IDE 快捷键 ⌥⌘= / ⌥⌘- / ⌥⌘0 调整）：行高跟着缩放，否则大字号会挤在一起
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.updateOptions({ fontSize, lineHeight: Math.round(fontSize * 1.54) });
  }, [fontSize]);

  const renderedVersion = editorRef.current?.getModel()?.getVersionId();
  useLayoutEffect(() => {
    const editor = editorRef.current;
    const model = editor?.getModel();
    if (!model || model.getVersionId() !== renderedVersion) return;
    if (model.getValue() !== value) editor.setValue(value);
  }, [value]);

  useEffect(() => {
    const monaco = monacoRef.current;
    const editor = editorRef.current;
    if (!monaco || !editor) return;
    const model = editor.getModel();
    if (!model) return;
    monaco.editor.setModelMarkers(
      model,
      "compiler",
      diagnostics.map((d) => ({
        startLineNumber: d.line,
        startColumn: Math.max(1, (d.col ?? 0) + 1),
        endLineNumber: d.endLine ?? d.line,
        endColumn: Math.max(2, (d.endCol ?? (d.col ?? 0) + 1) + 1),
        message: d.message,
        severity:
          d.severity === "error"
            ? monaco.MarkerSeverity.Error
            : d.severity === "warning"
              ? monaco.MarkerSeverity.Warning
              : monaco.MarkerSeverity.Info,
        source: d.source ?? (language === "python" ? "python" : "clang"),
      })),
    );
  }, [diagnostics, language, ready]);

  // 站内编程键盘开合/系统键盘手动开关切换时，重接系统软键盘的抑制与恢复
  useEffect(() => {
    applySuppression();
    return () => {
      suppressionRef.current?.();
      suppressionRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suppressSoftKeyboard]);

  return (
    <div
      ref={hostRef}
      className="compiler-editor-host h-full w-full"
      aria-label="代码编辑器"
    />
  );
}
