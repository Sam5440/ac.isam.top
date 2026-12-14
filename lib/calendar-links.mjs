const CONTEST_PATHS = [
  ['atcoder', /^atcoder\.jp\/contests\/([\w-]+)(?:\/|$)/i],
  ['codeforces', /^codeforces\.com\/contests?\/(\d+)(?:\/|$)/i],
  ['cf-gyms', /^codeforces\.com\/gyms?\/(\d+)(?:\/|$)/i],
  ['nowcoder', /^ac\.nowcoder\.com\/acm\/contest\/(\d+)(?:\/|$)/i],
  ['luogu', /^luogu\.com\.cn\/contest\/(\d+)(?:\/|$)/i],
];

export function calendarContestLinks(contests, contestLookup) {
  const lookups = new Map();
  const links = {};
  for (const { href } of contests) {
    const url = URL.parse(href);
    if (!url || !['http:', 'https:'].includes(url.protocol)) continue;
    const path = url.hostname.replace(/^www\./, '') + url.pathname;
    for (const [platform, pattern] of CONTEST_PATHS) {
      const match = pattern.exec(path);
      if (!match) continue;
      if (!lookups.has(platform)) lookups.set(platform, contestLookup(platform));
      const contest = lookups.get(platform)(match[1]);
      if (contest) links[href] = `/contests/${platform}/${encodeURIComponent(contest.id)}`;
      break;
    }
  }
  return links;
}
