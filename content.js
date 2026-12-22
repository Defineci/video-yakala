(() => {
  const seen = new Set();
  const send = (msg) => { try { chrome.runtime.sendMessage(msg).catch(() => {}); } catch { /* extension was reloaded */ } };
  const absolute = (u) => { try { return u ? new URL(u, document.baseURI).href : ''; } catch { return ''; } };
  let thumb = '';

  function scan() {
    for (const el of document.querySelectorAll('video, audio, video source, audio source')) {
      const url = el.currentSrc || el.src;
      if (!url || !/^https?:/.test(url) || seen.has(url)) continue;
      seen.add(url);
      send({ type: 'dom-media', url, mime: el.type || '', element: true });
    }
    // a preview picture for the popup: the player's poster first, then the page's share image
    const poster = [...document.querySelectorAll('video[poster]')].map((v) => absolute(v.getAttribute('poster'))).find(Boolean);
    const meta = absolute(document.querySelector('meta[property="og:image"], meta[name="twitter:image"]')?.content || '');
    const best = poster || meta;
    if (best && /^https?:/.test(best) && best !== thumb) {
      thumb = best;
      send({ type: 'thumb', url: best, poster: !!poster });
    }
  }

  document.addEventListener('loadedmetadata', scan, true);
  document.addEventListener('play', scan, true);
  window.addEventListener('load', scan);
  // when a DRM-protected player starts, the popup explains why nothing can be saved
  document.addEventListener('encrypted', () => send({ type: 'drm' }), true);
})();
