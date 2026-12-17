// "Made for you": a small, deterministic recommender built on the local library.
// Same library + same day → same picks (no Math.random), and it rotates daily.
//
// 1. Taste: liked songs weigh most, recent plays fade with age; artists add up.
// 2. Seeds: a few top songs, rotating daily through the top of the taste list.
// 3. Candidates: YouTube Music's radio for each seed. Earlier in a radio = closer
//    match, songs found in several radios add up, artists you love get a boost.
// 4. Variety: never the same artist twice in a row, at most a few per artist.

const DAY_MS = 24 * 60 * 60 * 1000;
const LIKE_WEIGHT = 3;
const RECENT_WEIGHT = 2;
const RECENT_DECAY = 0.9;
const SEED_POOL = 9;
const SEED_COUNT = 3;
const POSITION_DECAY = 0.15;
const ARTIST_BOOST = 0.6;
const EXCLUDE_RECENT = 30;
const PER_ARTIST = 3;
export const RECOMMENDATION_LIMIT = 24;

export function dayNumber(now = Date.now()) {
  return Math.floor(now / DAY_MS);
}

export function primaryArtist(track) {
  return (track?.artist || "").split(",")[0].trim().toLowerCase();
}

const byScore = (a, b) => b.score - a.score || (a.track.videoId < b.track.videoId ? -1 : 1);

export function tasteProfile(library) {
  const songs = new Map();
  const add = (track, weight) => {
    if (!track?.videoId) return;
    const entry = songs.get(track.videoId) || { track, score: 0 };
    entry.score += weight;
    songs.set(track.videoId, entry);
  };
  library.liked.forEach((t, i) => add(t, LIKE_WEIGHT + 1 / (1 + i)));
  library.recent.forEach((t, i) => add(t, RECENT_WEIGHT * RECENT_DECAY ** i));

  const artists = new Map();
  for (const { track, score } of songs.values()) {
    const artist = primaryArtist(track);
    if (artist) artists.set(artist, (artists.get(artist) || 0) + score);
  }
  return { songs: [...songs.values()].sort(byScore), artists };
}

export function pickSeeds(profile, day = dayNumber()) {
  const pool = profile.songs.slice(0, SEED_POOL);
  if (pool.length <= SEED_COUNT) return pool.map((s) => s.track);
  const start = day % pool.length;
  return Array.from({ length: SEED_COUNT }, (_, k) => pool[(start + k) % pool.length].track);
}

/** radios[i] is the list of songs YouTube Music suggests after seeds[i]. */
export function blend({ seeds, radios, library, profile, limit = RECOMMENDATION_LIMIT }) {
  const exclude = new Set([
    ...seeds.map((t) => t.videoId),
    ...library.liked.map((t) => t.videoId),
    ...library.recent.slice(0, EXCLUDE_RECENT).map((t) => t.videoId),
  ]);
  const topArtist = Math.max(1, ...profile.artists.values());

  const candidates = new Map();
  radios.forEach((list) =>
    (list || []).forEach((track, position) => {
      if (!track?.videoId || exclude.has(track.videoId)) return;
      const entry = candidates.get(track.videoId) || { track, score: 0 };
      entry.score += 1 / (1 + position * POSITION_DECAY);
      candidates.set(track.videoId, entry);
    })
  );
  for (const entry of candidates.values()) {
    entry.score += (ARTIST_BOOST * (profile.artists.get(primaryArtist(entry.track)) || 0)) / topArtist;
  }

  const ranked = [...candidates.values()].sort(byScore);
  const picked = [];
  const perArtist = new Map();
  const allowed = (entry) => (perArtist.get(primaryArtist(entry.track)) || 0) < PER_ARTIST;
  while (picked.length < limit && ranked.length) {
    const previous = primaryArtist(picked[picked.length - 1]);
    let index = ranked.findIndex((e) => allowed(e) && primaryArtist(e.track) !== previous);
    if (index === -1) index = ranked.findIndex(allowed);
    if (index === -1) break;
    const [entry] = ranked.splice(index, 1);
    const artist = primaryArtist(entry.track);
    perArtist.set(artist, (perArtist.get(artist) || 0) + 1);
    picked.push(entry.track);
  }
  return picked;
}

/** "Because you like Ed Sheeran and Brandy" */
export function reasonFor(seeds) {
  const names = [...new Set(seeds.map((t) => (t.artist || "").split(",")[0].trim()).filter(Boolean))];
  if (names.length === 0) return "";
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `Because you listen to ${list}`;
}
