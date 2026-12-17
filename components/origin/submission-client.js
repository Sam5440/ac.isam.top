import { useEffect, useMemo, useState } from 'react';
import { BRIDGE_TYPES } from '@/lib/origin-bridge.mjs';
import { sendBridgeRequest } from '@/lib/origin-bridge-client';
import { createBridgeFetch, getWebAdapter } from '@/lib/origin-adapters/index.mjs';
import { createSubmissionTracker, submissionScope } from '@/lib/origin-submissions.mjs';
import { recordJudge } from '@/lib/view-history';
import { toast } from '@/lib/toast';

const targets = new Map();
const tracker = createSubmissionTracker({
  onJudge(scope, verdict) {
    const target = targets.get(scope);
    if (target) recordJudge(target.platform, target.problemId, verdict);
  },
  onStorageError() {
    toast.error('浏览器存储不可用，提交记录可能仅在本页保留。');
  },
});

export function sendRequest(type, payload, opts) {
  return sendBridgeRequest(type, payload, opts);
}

export function useSubmissions(platform, problemId, urls, connected, thin) {
  const [rows, setRows] = useState([]);
  const scope = submissionScope(platform, problemId);
  const poll = useMemo(() => {
    if (!connected) return null;
    const adapter = thin && getWebAdapter(platform);
    const fetchOrigin = createBridgeFetch(sendRequest, platform);
    const { contestId, problemIndex, statusUrl } = urls;
    return (submissionId) => {
      const payload = { platform, problemId, contestId, problemIndex, statusUrl, submissionId };
      return adapter ? adapter.pollVerdict(payload, fetchOrigin) : sendRequest(BRIDGE_TYPES.POLL_VERDICT, payload);
    };
  }, [connected, thin, platform, problemId, urls]);

  useEffect(() => {
    targets.set(scope, { platform, problemId });
    const unsubscribe = tracker.subscribe(scope, setRows);
    const sync = (event) => tracker.refreshFromStorage(event.key, event.newValue);
    window.addEventListener('storage', sync);
    if (poll) tracker.resume(scope, poll);
    return () => {
      unsubscribe();
      window.removeEventListener('storage', sync);
    };
  }, [scope, poll, platform, problemId]);

  return {
    rows,
    start: (details) => tracker.start(scope, details),
    finish: (initial, result) => tracker.finish(scope, initial, result, poll),
    refresh: (row) => tracker.track(scope, row, poll, true),
  };
}
