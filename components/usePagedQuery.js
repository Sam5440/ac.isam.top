'use client';

import { useCallback, useEffect, useState } from 'react';

const RESET_EVENT = 'ac-paged-query-reset';

export function resetCurrentList(href, navigation) {
  if (href !== window.location.pathname) return;
  const reset = new CustomEvent(RESET_EVENT, { cancelable: true });
  if (window.dispatchEvent(reset)) return;
  navigation.preventDefault();
  if (window.location.search || window.location.hash) window.history.pushState(null, '', href);
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function writeLocation(key, push) {
  const search = key ? `?${key}` : '';
  if (window.location.search === search) return;
  const href = `${window.location.pathname}${search}${window.location.hash}`;
  if (push) window.history.pushState(null, '', href);
  else window.history.replaceState(null, '', href);
}

async function fetchPage(url, signal) {
  const response = await fetch(url, { signal });
  if (!response.ok) return { error: `HTTP ${response.status}` };
  const data = await response.json();
  if (!Array.isArray(data?.items) || ![data.page, data.pages, data.total].every(Number.isInteger)
    || data.page < 1 || data.page > data.pages || data.total < 0) {
    throw new SyntaxError();
  }
  return { data };
}

export default function usePagedQuery({ endpoint, initialData, initialQuery, normalize, serialize }) {
  const [state, setState] = useState(() => ({ query: normalize(initialQuery), key: '' }));
  const [searchText, setSearchText] = useState(state.query.q);

  const select = useCallback((input, action) => {
    const query = normalize(input);
    const key = serialize(query);
    setState((previous) => {
      if (previous.key === key && action !== 'retry') return previous;
      return { query, key, action };
    });
  }, [normalize, serialize]);

  useEffect(() => {
    const pathname = window.location.pathname;
    const restore = () => {
      if (window.location.pathname !== pathname) return;
      const query = normalize(new URLSearchParams(window.location.search));
      writeLocation(serialize(query), false);
      setSearchText(query.q);
      select(query, 'restore');
    };
    const reset = (event) => {
      if (window.location.pathname !== pathname) return;
      event.preventDefault();
      setSearchText('');
      select({}, 'restore');
    };
    restore();
    window.addEventListener(RESET_EVENT, reset);
    window.addEventListener('popstate', restore);
    return () => {
      window.removeEventListener(RESET_EVENT, reset);
      window.removeEventListener('popstate', restore);
    };
  }, [normalize, select, serialize]);

  useEffect(() => {
    const { action, key, query } = state;
    if (!action) return;
    if (action === 'canonicalize' || !key) {
      writeLocation(key, action === 'push');
      return;
    }

    const pathname = window.location.pathname;
    const controller = new AbortController();
    const load = async () => {
      if (window.location.pathname !== pathname) return;
      writeLocation(key, action === 'push');
      let response;
      try {
        response = await fetchPage(`${endpoint}?${key}`, controller.signal);
      } catch (error) {
        response = { error: error instanceof SyntaxError ? '返回数据格式异常' : '请检查网络连接' };
      }
      if (controller.signal.aborted || window.location.pathname !== pathname) return;
      const resolved = { query, key, ...response };
      if (response.data && response.data.page !== query.page) {
        resolved.query = { ...query, page: response.data.page };
        resolved.key = serialize(resolved.query);
        resolved.action = 'canonicalize';
      }
      setState((previous) => previous === state ? resolved : previous);
    };
    const debounce = action === 'type' && query.q;
    const timer = debounce ? window.setTimeout(load, 180) : null;
    if (!debounce) load();
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [endpoint, serialize, state]);

  const result = state.data ?? (state.key ? null : initialData);
  return {
    query: state.query,
    queryKey: state.key,
    searchText,
    result,
    error: state.error,
    loading: !result && !state.error,
    updateQuery: (changes) => select({ ...state.query, page: 1, ...changes }, 'push'),
    search(value) {
      setSearchText(value);
      select({ ...state.query, q: value, page: 1 }, 'type');
    },
    retry: () => select(state.query, 'retry'),
  };
}
