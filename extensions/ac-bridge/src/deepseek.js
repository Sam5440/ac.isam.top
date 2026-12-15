import { isAllowedSiteUrl } from './config.js';

const ORIGIN = 'https://chat.deepseek.com';
const PREFIX = 'ac-deepseek:';
const UUID = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
const sessionPattern = new RegExp(`^${UUID}$`, 'i');
const chatPath = new RegExp(`^/a/chat/s/${UUID}$`, 'i');
const states = new Set(['ready', 'attaching', 'manual', 'sent', 'linked', 'error']);

async function detach(key, binding) {
  await chrome.storage.session.remove(key);
  if (binding.childDoc) {
    await chrome.tabs.sendMessage(binding.childTab, { channel: 'ac-deepseek-close' },
      { documentId: binding.childDoc }).catch(() => {});
  }
}

export async function removeDeepSeekTab(tabId) {
  const entries = await chrome.storage.session.get(null);
  await Promise.all(Object.entries(entries)
    .filter(([key, item]) => key.startsWith(PREFIX) && (item.childTab === tabId || item.ownerTab === tabId))
    .map(([key, item]) => detach(key, item)));
}

export async function handleDeepSeek(msg, sender) {
  const { session, type, state, path } = msg;
  const tabId = sender.tab?.id;
  const doc = sender.documentId;
  const deny = { ok: false };
  if (!doc || tabId == null || typeof session !== 'string' || !sessionPattern.test(session)) return deny;
  const key = PREFIX + session;
  let binding = (await chrome.storage.session.get(key))[key];
  if (sender.frameId === 0 && isAllowedSiteUrl(sender.url)) {
    if (binding && (binding.ownerTab !== tabId || (binding.ownerDoc && binding.ownerDoc !== doc))) return deny;
    if (type === 'close') {
      if (binding) await detach(key, binding);
      return { ok: true };
    }
    if (type !== 'open' || !sender.tab.active || !(path === '/' || chatPath.test(path))) return deny;
    if (binding) await detach(key, binding);
    const popup = await chrome.windows.create({ type: 'popup', url: 'about:blank', width: 640, height: 780 });
    const childTab = popup.tabs?.[0]?.id;
    if (childTab == null) return deny;
    await chrome.storage.session.set({ [key]: { ownerTab: tabId, ownerDoc: doc, childTab, mode: 'popup' } });
    await chrome.tabs.update(childTab, { url: `${ORIGIN}${path}#ac-bridge=${session}` });
    return { ok: true };
  }

  if (sender.origin !== ORIGIN || new URL(sender.url).origin !== ORIGIN) return deny;
  const mode = sender.frameId === 0 ? 'popup' : 'iframe';
  if (type === 'status' && state === 'ready') {
    if (mode === 'iframe' && !binding && isAllowedSiteUrl(sender.tab.url)) {
      binding = { ownerTab: tabId, childTab: tabId, mode };
    }
    if (!binding || binding.mode !== mode || binding.childTab !== tabId || binding.childDoc) return deny;
    const result = await chrome.tabs.sendMessage(binding.ownerTab, {
      channel: 'ac-deepseek-site', session, mode, state, type,
    }, binding.ownerDoc ? { documentId: binding.ownerDoc } : { frameId: 0 });
    if (!result?.ok) return deny;
    await chrome.storage.session.set({ [key]: { ...binding, childDoc: doc } });
    return { ok: true };
  }
  if (!binding || binding.mode !== mode || binding.childTab !== tabId || binding.childDoc !== doc) return deny;
  if (type === 'status') {
    if (!states.has(state) || (state === 'linked' && !chatPath.test(path))) return deny;
  } else if (type !== 'request' && type !== 'verify') return deny;
  return chrome.tabs.sendMessage(binding.ownerTab, {
    channel: 'ac-deepseek-site', session, mode, type, state,
    path: state === 'linked' ? path : undefined,
    message: typeof msg.message === 'string' ? msg.message.slice(0, 160) : undefined,
  }, binding.ownerDoc ? { documentId: binding.ownerDoc } : { frameId: 0 });
}
