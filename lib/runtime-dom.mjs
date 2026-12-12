export function collectRuntimeTargets(roots, selector) {
  const targets = [];
  const seen = new Set();
  for (const root of roots) {
    if (root?.nodeType !== 1) continue;
    if (root.matches?.(selector) && !seen.has(root)) {
      seen.add(root);
      targets.push(root);
    }
    for (const target of root.querySelectorAll?.(selector) ?? []) {
      if (seen.has(target)) continue;
      seen.add(target);
      targets.push(target);
    }
  }
  return targets;
}

export function collectHighlightTargets(roots) {
  const targets = collectRuntimeTargets(roots, 'pre.code-block[data-lang] code');
  const seen = new Set(targets);
  for (const root of roots) {
    if (root?.nodeType !== 1 || root.tagName !== 'CODE' || !root.closest?.('pre.code-block[data-lang]') || seen.has(root)) {
      continue;
    }
    seen.add(root);
    targets.push(root);
  }
  return targets;
}
