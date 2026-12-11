const kids = (el, name) => el ? [...el.children].filter((c) => c.localName === name) : [];
const kid = (el, name) => kids(el, name)[0] || null;

function isoSeconds(s) {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?)?$/.exec(s || '');
  return m ? (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0) : 0;
}

function fill(tpl, vars) {
  return tpl.replace(/\$(RepresentationID|Number|Bandwidth|Time)?(?:%0(\d+)d)?\$/g, (_, name, width) =>
    name ? String(vars[name]).padStart(+width || 0, '0') : '$');
}

export function parseMpd(text, url) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  const mpd = doc.documentElement;
  if (mpd?.localName !== 'MPD') throw new Error('Geçerli bir DASH dosyası değil');
  const live = mpd.getAttribute('type') === 'dynamic';
  const total = isoSeconds(mpd.getAttribute('mediaPresentationDuration'));
  const drm = doc.getElementsByTagNameNS('*', 'ContentProtection').length > 0;
  const baseOf = (el, base) => {
    const b = kid(el, 'BaseURL');
    return b ? new URL(b.textContent.trim(), base).href : base;
  };

  const periods = kids(mpd, 'Period');
  const durationOf = (p) => isoSeconds(p.getAttribute('duration')) || total;
  const period = periods.reduce((best, p) => (!best || durationOf(p) > durationOf(best) ? p : best), null);
  if (!period) throw new Error('DASH dosyasında içerik yok');
  const duration = durationOf(period);
  const video = [], audio = [];

  for (const set of kids(period, 'AdaptationSet')) {
    for (const rep of kids(set, 'Representation')) {
      const get = (n) => rep.getAttribute(n) || set.getAttribute(n) || '';
      const mime = get('mimeType'), codecs = get('codecs');
      const kind = set.getAttribute('contentType') || mime.split('/')[0] || (rep.getAttribute('height') ? 'video' : 'audio');
      if (kind !== 'video' && kind !== 'audio') continue;
      const base = baseOf(rep, baseOf(set, baseOf(period, baseOf(mpd, url))));
      const levels = [period, set, rep];
      const item = {
        id: rep.getAttribute('id') || '',
        bandwidth: +get('bandwidth') || 0,
        width: +get('width') || 0,
        height: +get('height') || 0,
        lang: set.getAttribute('lang') || '',
        webm: /webm/.test(mime),
        codecs,
        segments: segmentsFor(levels, base, rep, duration)
      };
      (kind === 'video' ? video : audio).push(item);
    }
  }
  video.sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth);
  audio.sort((a, b) => b.bandwidth - a.bandwidth);
  return { live, drm, duration, video, audio, periods: periods.length };
}

// SegmentTemplate/List bilgisi Period > AdaptationSet > Representation boyunca miras alınır.
function segmentsFor(levels, base, rep, duration) {
  const merged = (tag) => {
    const els = levels.map((l) => kid(l, tag)).filter(Boolean);
    if (!els.length) return null;
    return {
      attr: (n) => [...els].reverse().find((e) => e.hasAttribute(n))?.getAttribute(n) ?? null,
      child: (n) => [...els].reverse().map((e) => kid(e, n)).find(Boolean) || null,
      children: (n) => [...els].reverse().map((e) => kids(e, n)).find((a) => a.length) || []
    };
  };
  const abs = (u) => new URL(u, base).href;
  const rangeOf = (s) => s ? s.split('-').map(Number) : null;

  const tpl = merged('SegmentTemplate');
  if (tpl && tpl.attr('media')) {
    const vars = { RepresentationID: rep.getAttribute('id'), Bandwidth: rep.getAttribute('bandwidth') };
    const out = [];
    const init = tpl.attr('initialization');
    if (init) out.push({ url: abs(fill(init, vars)) });
    const media = tpl.attr('media');
    let number = +(tpl.attr('startNumber') ?? 1);
    const scale = +(tpl.attr('timescale') ?? 1);
    const timeline = tpl.child('SegmentTimeline');
    if (timeline) {
      const entries = kids(timeline, 'S');
      let time = 0;
      entries.forEach((s, i) => {
        if (s.hasAttribute('t')) time = +s.getAttribute('t');
        const d = +s.getAttribute('d');
        let repeat = +(s.getAttribute('r') || 0);
        if (repeat < 0) {
          const next = entries[i + 1]?.getAttribute('t');
          const end = next ? +next : +(tpl.attr('presentationTimeOffset') || 0) + duration * scale;
          repeat = Math.ceil((end - time) / d) - 1;
        }
        for (let k = 0; k <= repeat; k++) {
          out.push({ url: abs(fill(media, { ...vars, Number: number++, Time: time })) });
          time += d;
        }
      });
    } else {
      const d = +tpl.attr('duration');
      const count = d ? Math.ceil(duration * scale / d - 0.001) : 0;
      for (let k = 0; k < count; k++) {
        out.push({ url: abs(fill(media, { ...vars, Number: number++, Time: k * d })) });
      }
    }
    return out;
  }

  const list = merged('SegmentList');
  if (list) {
    const out = [];
    const init = list.child('Initialization');
    if (init) out.push({ url: abs(init.getAttribute('sourceURL') || ''), range: rangeOf(init.getAttribute('range')) });
    for (const s of list.children('SegmentURL')) {
      out.push({ url: abs(s.getAttribute('media') || ''), range: rangeOf(s.getAttribute('mediaRange')) });
    }
    return out;
  }

  return [{ url: base, whole: true }]; // tek dosya
}
