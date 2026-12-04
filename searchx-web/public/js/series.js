// Hstream series (2.8): episodes of one series grouped, the ones already opened ticked, and the next
// episode one tap away. Hstream names its episodes "Series Name - 2" (address …/hentai/series-name-2).

export function seriesName(it) {
  const by = String(it?.by?.[0] || '').trim();
  if (by) return by;
  return String(it?.title || '').replace(/\s*-\s*\d+\s*$/, '').trim();
}

export function episodeNumber(it) {
  const t = /-\s*(\d{1,3})\s*$/.exec(String(it?.title || ''));
  if (t) return Number(t[1]);
  const slug = /-(\d{1,3})$/.exec(String(it?.id || '').split(':').pop() || '');
  return slug ? Number(slug[1]) : null;
}

export function sameSeries(it, name) {
  return seriesName(it).toLowerCase() === String(name || '').trim().toLowerCase();
}

/** Episodes of one series, first episode first. */
export function sortEpisodes(list) {
  return list.slice().sort((a, b) => (episodeNumber(a) ?? 999) - (episodeNumber(b) ?? 999));
}

/** Results → one entry per series (in the order the series first appear), episodes in order. */
export function groupSeries(items) {
  const map = new Map();
  for (const it of items) {
    const name = seriesName(it);
    if (!name) continue;
    const k = name.toLowerCase();
    if (!map.has(k)) map.set(k, { name, episodes: [] });
    const g = map.get(k);
    if (!g.episodes.some(e => e.id === it.id)) g.episodes.push(it);
  }
  return [...map.values()].map(g => ({ ...g, episodes: sortEpisodes(g.episodes), cover: sortEpisodes(g.episodes)[0] }));
}

/** The episode after `current` in the list (null at the last one). */
export function nextEpisode(episodes, current) {
  const n = episodeNumber(current);
  if (n == null) return null;
  return sortEpisodes(episodes.filter(e => sameSeries(e, seriesName(current)))).find(e => (episodeNumber(e) ?? -1) > n) || null;
}

/**
 * Where to start again: the episode after the last one opened, or the first one.
 * `seen` is a Set of the ids already opened.
 */
export function resumeEpisode(episodes, seen) {
  const list = sortEpisodes(episodes);
  let last = -1;
  list.forEach((e, i) => { if (seen.has(e.id)) last = i; });
  return list[last + 1] || null;
}
