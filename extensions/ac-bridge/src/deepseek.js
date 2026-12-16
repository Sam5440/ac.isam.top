import { isAllowedSiteUrl } from './config.js';

const ORIGIN = 'https://chat.deepseek.com';
const PREFIX = 'ac-deepseek:';
const UUID = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
const sessionPattern = new RegExp(`^${UUID}$`, 'i');
const chatPath = new RegExp(`^/a/chat/s/${UUID}$`, 'i');
const states = new Set(['login', 'composer', 'attaching', 'manual', 'sent', 'linked', 'closed']);
const deny = { ok: false };
const incompatible = { ok: false, state: 'incompatible' };
const conflict = { ok: false, state: 'conflict' };
const pending = new Map();

export function supportsDeepSeekSplit() {
  return typeof chrome.tabs.create === 'function' && Number.isInteger(chrome.tabs.SPLIT_VIEW_ID_NONE);
}

function inSplit(tab) {
  return Number.isInteger(tab?.splitViewId) && tab.splitViewId >= 0;
}

async function stillPaired({ ownerTab, childTab, splitViewId }) {
  const [owner, child] = await Promise.all([chrome.tabs.get(ownerTab), chrome.tabs.get(childTab)]);
  return inSplit(owner) && owner.windowId === child.windowId && owner.splitViewId === splitViewId && child.splitViewId === splitViewId;
}

function notify(binding, fields) {
  return chrome.tabs.sendMessage(binding.ownerTab, {
    channel: 'ac-deepseek-site', session: binding.session, mode: 'split', ...fields,
  }, { documentId: binding.ownerDoc });
}

async function detach(binding) {
  if (binding.childDoc) {
    await chrome.tabs.sendMessage(binding.childTab, { channel: 'ac-deepseek-close' },
      { documentId: binding.childDoc }).catch(() => {});
  }
}

function serialize(ownerTab, operation) {
  const previous = pending.get(ownerTab) || Promise.resolve();
  const task = previous.catch(() => {}).then(operation);
  pending.set(ownerTab, task);
  return task.finally(() => {
    if (pending.get(ownerTab) === task) pending.delete(ownerTab);
  });
}

async function pairs() {
  const entries = await chrome.storage.session.get(null);
  return Object.entries(entries).filter(([key]) => key.startsWith(PREFIX)).map(([, item]) => item);
}

export async function removeDeepSeekTab(tabId) {
  for (const item of await pairs()) {
    if (item.childTab !== tabId && item.ownerTab !== tabId) continue;
    await serialize(item.ownerTab, async () => {
      const key = PREFIX + item.ownerTab;
      const binding = (await chrome.storage.session.get(key))[key];
      if (!binding || binding.splitViewId !== item.splitViewId) return;
      await chrome.storage.session.remove(key);
      if (binding.session) await notify(binding, { type: 'status', state: 'closed' }).catch(() => {});
      await detach(binding);
    });
  }
}

function unlinked({ ownerTab, childTab, splitViewId }) {
  return { ownerTab, childTab, splitViewId };
}

async function fromSite({ type, session, path }, sender) {
  const ownerTab = sender.tab.id;
  const key = PREFIX + ownerTab;
  const previous = (await chrome.storage.session.get(key))[key];
  if (type === 'close') {
    if (previous?.session !== session || previous.ownerDoc !== sender.documentId) return deny;
    await chrome.storage.session.set({ [key]: unlinked(previous) });
    await detach(previous);
    return { ok: true };
  }
  if (type !== 'open' || !sender.tab.active || typeof path !== 'string' || !(path === '/' || chatPath.test(path))) return deny;
  if (!supportsDeepSeekSplit()) return incompatible;
  const owner = await chrome.tabs.get(ownerTab);
  let pair;
  const reuse = inSplit(owner);
  if (reuse) {
    if (!previous || !await stillPaired(previous)) return conflict;
    pair = unlinked(previous);
  } else {
    const child = await chrome.tabs.create({ windowId: owner.windowId, splitWithTabId: ownerTab, active: false, url: 'about:blank' });
    const { splitViewId } = await chrome.tabs.get(ownerTab);
    pair = { ownerTab, childTab: child.id, splitViewId };
    if (!await stillPaired(pair)) {
      await chrome.tabs.remove(child.id);
      return incompatible;
    }
  }
  if (previous) await detach(previous);
  await chrome.storage.session.set({ [key]: { ...pair, ownerDoc: sender.documentId, session } });
  const url = `${ORIGIN}${path}#ac-bridge=${session}`;
  if (reuse) {
    const result = await chrome.tabs.sendMessage(pair.childTab, { channel: 'ac-deepseek-reopen', url }, { frameId: 0 }).catch(() => null);
    if (!result?.ok) {
      await chrome.storage.session.set({ [key]: pair });
      return conflict;
    }
  } else {
    await chrome.tabs.update(pair.childTab, { url });
  }
  return { ok: true };
}

export async function handleDeepSeek(msg, sender) {
  const { session, type, state, path } = msg;
  const tabId = sender.tab?.id;
  const doc = sender.documentId;
  if (!doc || tabId == null || sender.frameId !== 0 || typeof session !== 'string' || !sessionPattern.test(session)) return deny;
  if (isAllowedSiteUrl(sender.url)) return serialize(tabId, () => fromSite(msg, sender));
  if (sender.origin !== ORIGIN || new URL(sender.url).origin !== ORIGIN) return deny;
  const pair = (await pairs()).find((item) => item.childTab === tabId && item.session === session);
  if (!pair) return deny;
  return serialize(pair.ownerTab, async () => {
    const key = PREFIX + pair.ownerTab;
    const binding = (await chrome.storage.session.get(key))[key];
    if (binding?.session !== session || binding.childTab !== tabId || !await stillPaired(binding)) return deny;
    if (type === 'status' && state === 'ready') {
      if (binding.childDoc) return deny;
      const result = await notify(binding, { type, state });
      if (!result?.ok) return deny;
      await chrome.storage.session.set({ [key]: { ...binding, childDoc: doc } });
      return { ok: true };
    }
    if (binding.childDoc !== doc) return deny;
    if (type === 'status') {
      if (!states.has(state) || (state === 'linked' && !chatPath.test(path))) return deny;
      if (state === 'closed' || state === 'manual') await chrome.storage.session.set({ [key]: unlinked(binding) });
    } else if (type !== 'request' && type !== 'verify') return deny;
    return notify(binding, { type, state, path: state === 'linked' ? path : undefined });
  });
}
