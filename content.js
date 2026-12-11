(() => {
  const seen = new Set();
  const send = (msg) => { try { chrome.runtime.sendMessage(msg).catch(() => {}); } catch { /* eklenti yenilendi */ } };

  function scan() {
    for (const el of document.querySelectorAll('video, audio, video source, audio source')) {
      const url = el.currentSrc || el.src;
      if (!url || !/^https?:/.test(url) || seen.has(url)) continue;
      seen.add(url);
      send({ type: 'dom-media', url, mime: el.type || '', element: true });
    }
  }

  document.addEventListener('loadedmetadata', scan, true);
  document.addEventListener('play', scan, true);
  window.addEventListener('load', scan);
  // DRM korumalı oynatma başladığında popup'ta bilgi gösterilir
  document.addEventListener('encrypted', () => send({ type: 'drm' }), true);
})();
