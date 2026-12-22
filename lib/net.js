import { fail } from './util.js';

// Requests made by the extension get the Referer/Origin of the page the video belongs to.
// Many sites answer 403 without them.
let delegate = null;
let nextId = Math.floor(Math.random() * 1e8) + 1;
let chain = Promise.resolve();

// The background document cannot add rules itself; it hands the job to the service worker.
export const delegateHeaders = (fn) => { delegate = fn; };

export function applyHeaders(url, headers = {}, tabId) {
  chain = chain.then(() => (delegate ? delegate(url, headers) : addRule(url, headers, tabId))).catch((e) => console.warn('header rule', e));
  return chain;
}

async function addRule(url, headers, tabId) {
  const host = new URL(url).hostname;
  const set = [];
  if (headers.referer) set.push({ header: 'referer', operation: 'set', value: headers.referer });
  if (headers.origin) set.push({ header: 'origin', operation: 'set', value: headers.origin });
  if (!set.length) return;

  tabId ??= (await chrome.tabs?.getCurrent?.())?.id ?? -1;
  const rules = await chrome.declarativeNetRequest.getSessionRules();
  const same = rules.filter((r) => r.condition.tabIds?.[0] === tabId && r.condition.requestDomains?.[0] === host);
  const wanted = JSON.stringify(set.map((h) => [h.header, h.value]));
  if (same.some((r) => JSON.stringify(r.action.requestHeaders.map((h) => [h.header, h.value])) === wanted)) return;
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: same.map((r) => r.id),
    addRules: [{
      id: nextId++,
      priority: 1,
      action: { type: 'modifyHeaders', requestHeaders: set },
      condition: { requestDomains: [host], tabIds: [tabId], initiatorDomains: [chrome.runtime.id], resourceTypes: ['xmlhttprequest', 'media'] }
    }]
  });
}

// range: [first, last] (a slice) or from: n (everything after byte n, used to resume a download).
export async function request(url, { headers, range, from, signal, tries = 4 } = {}) {
  await applyHeaders(url, headers);
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, {
        credentials: 'include',
        signal,
        headers: range ? { Range: `bytes=${range[0]}-${range[1]}` } : from ? { Range: `bytes=${from}-` } : undefined
      });
      if (!res.ok) throw Object.assign(fail('err_http', { status: res.status }), { status: res.status });
      if (range && res.status !== 206) {
        const all = await res.arrayBuffer();
        return new Response(all.slice(range[0], range[1] + 1));
      }
      return res;
    } catch (e) {
      if (signal?.aborted) throw e;
      last = e;
      if (e.status === 404 || e.status === 410) break;
      await new Promise((r) => setTimeout(r, 700 * (i + 1)));
    }
  }
  throw last;
}

export const getText = async (url, opts) => {
  const res = await request(url, opts);
  return { text: await res.text(), url: res.url || url };
};

export async function getBytes(url, opts = {}) {
  // retry also when the connection drops while the body is being read
  let last;
  for (let i = 0; i < 3; i++) {
    try { return new Uint8Array(await (await request(url, opts)).arrayBuffer()); }
    catch (e) { if (opts.signal?.aborted) throw e; last = e; }
  }
  throw last;
}
