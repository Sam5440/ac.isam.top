const completionKinds = [
  'Text', 'Text', 'Method', 'Function', 'Constructor', 'Field', 'Variable', 'Class', 'Interface',
  'Module', 'Property', 'Unit', 'Value', 'Enum', 'Keyword', 'Snippet', 'Color', 'File', 'Reference',
  'Folder', 'EnumMember', 'Constant', 'Struct', 'Event', 'Operator', 'TypeParameter',
];

function monacoRange(range) {
  const { start, end } = range ?? {};
  if (![start?.line, start?.character, end?.line, end?.character].every((value) => Number.isInteger(value) && value >= 0)) return null;
  if (end.line < start.line || (end.line === start.line && end.character < start.character)) return null;
  return {
    startLineNumber: start.line + 1, startColumn: start.character + 1,
    endLineNumber: end.line + 1, endColumn: end.character + 1,
  };
}

function completionRange(edit, fallback) {
  const range = monacoRange(edit);
  if (!range || range.startLineNumber !== fallback.startLineNumber || range.endLineNumber !== fallback.endLineNumber ||
      range.startColumn > fallback.endColumn || range.endColumn < fallback.endColumn) return fallback;
  return range;
}

function documentation(doc) {
  if (typeof doc === 'string') return doc;
  if (typeof doc?.value !== 'string') return undefined;
  return doc.kind === 'markdown' ? { value: doc.value } : doc.value;
}

function additionalEdits(edits) {
  if (!Array.isArray(edits)) return undefined;
  return edits.flatMap((edit) => {
    const range = monacoRange(edit?.range);
    return range && typeof edit.newText === 'string' ? [{ range, text: edit.newText }] : [];
  });
}

export function languageCompletions(result, languages, range, fallback, member) {
  const items = Array.isArray(result) ? result : result?.items;
  if (!Array.isArray(items)) return { suggestions: fallback };
  const defaults = result.itemDefaults;
  const suggestions = [];
  const labels = new Set();
  for (const item of items) {
    if (typeof item?.label !== 'string' || !item.label.trim()) continue;
    const label = item.label.trim();
    if (labels.has(label)) continue;
    const edit = item.textEdit;
    const editRange = edit?.range ?? edit?.insert ?? defaults?.editRange?.insert ?? defaults?.editRange;
    const insertText = edit?.newText ?? item.textEditText ?? item.insertText ?? label;
    if (typeof insertText !== 'string' || !insertText) continue;
    labels.add(label);
    suggestions.push({
      label,
      kind: languages.CompletionItemKind[completionKinds[item.kind] ?? 'Text'],
      detail: item.detail ?? item.labelDetails?.detail,
      documentation: documentation(item.documentation),
      filterText: item.filterText,
      sortText: `0${item.sortText || label}`,
      insertText,
      insertTextRules: (item.insertTextFormat ?? defaults?.insertTextFormat) === 2
        ? languages.CompletionItemInsertTextRule.InsertAsSnippet : undefined,
      range: completionRange(editRange, range),
      ...(item.additionalTextEdits && { additionalTextEdits: additionalEdits(item.additionalTextEdits) }),
    });
  }
  if (!member) {
    for (const local of fallback) {
      if (!labels.has(local.label)) suggestions.push(local);
    }
  }
  return { suggestions, incomplete: result.isIncomplete === true };
}

const activeIndex = (value, length) => Number.isInteger(value) && value >= 0 && value < length ? value : 0;

export function languageSignature(result) {
  if (!Array.isArray(result?.signatures) || !result.signatures.length) return null;
  const signatures = result.signatures.map((signature) => ({
    label: signature.label,
    documentation: documentation(signature.documentation),
    parameters: (signature.parameters ?? []).map((parameter) => ({
      label: parameter.label,
      documentation: documentation(parameter.documentation),
    })),
  }));
  const activeSignature = activeIndex(result.activeSignature, signatures.length);
  const selected = result.signatures[activeSignature];
  const activeParameter = activeIndex(selected.activeParameter ?? result.activeParameter, signatures[activeSignature].parameters.length);
  return { value: { signatures, activeSignature, activeParameter }, dispose() {} };
}

export function languageHover(result) {
  const docs = Array.isArray(result?.contents) ? result.contents : [result?.contents];
  const contents = [];
  for (const doc of docs) {
    const value = typeof doc === 'string' ? doc : doc?.value;
    if (typeof value !== 'string' || !value.trim()) continue;
    if (doc.language || doc.kind === 'plaintext') {
      const code = doc.language?.replace(/[^\w+-]/g, '') ?? '';
      contents.push({ value: `\`\`\`${code}\n${value}\n\`\`\`` });
    } else contents.push({ value });
  }
  return contents.length ? { contents, range: monacoRange(result.range) ?? undefined } : null;
}

export async function languageRequest(owner, model, position, token, method, convert, fallback) {
  const service = owner?.getService();
  if (token.isCancellationRequested) return null;
  if (!service) return fallback();
  const version = model.getVersionId();
  const path = owner.getContext?.()?.path;
  const valid = () => !token.isCancellationRequested && !model.isDisposed() &&
    model.getVersionId() === version && owner.editor.getModel() === model && owner.getService() === service &&
    owner.getContext?.()?.path === path;
  try {
    if (method === 'signatureHelp') await new Promise((resolve) => setTimeout(resolve, 0));
    if (!valid()) return null;
    const response = await service.request(`textDocument/${method}`, model.getValue(), position, token);
    if (!valid()) return null;
    return convert(response) ?? fallback();
  } catch {
    return valid() ? fallback() : null;
  }
}
