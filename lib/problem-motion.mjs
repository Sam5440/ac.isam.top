export function problemRoute(pathname) {
  if (/^\/problems\/[^/]+\/[^/]+\/?$/.test(pathname)) return 'public';
  return /^\/contests\/(private|sim)\/[^/]+\/problems\/[^/]+\/?$/.exec(pathname)?.[1] ?? null;
}

export function problemMotion(previous, current) {
  if (!previous || previous.pathname === current.pathname) return null;
  if (!problemRoute(current.pathname)) {
    const list = /^\/(?:contests(?:\/[^/]+(?:\/[^/]+)?)?|problems|history|simulator)?\/?$/.test(current.pathname);
    return list && problemRoute(previous.pathname) ? 'return' : null;
  }
  if (!current.group || current.group !== previous.group ||
      !(previous.position >= 0 && current.position >= 0) || previous.position === current.position) return 'enter';
  return current.position > previous.position ? 'next' : 'previous';
}
