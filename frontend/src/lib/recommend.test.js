import { describe, expect, test } from "vitest";
import { blend, pickSeeds, reasonFor, tasteProfile } from "./recommend";

const t = (id, artist = "A") => ({ videoId: id, title: id, artist });

describe("taste profile", () => {
  test("likes outweigh plays, and recent plays outweigh old ones", () => {
    const profile = tasteProfile({
      liked: [t("liked", "X")],
      recent: [t("new", "Y"), t("mid", "Y"), t("old", "Z")],
      playlists: [],
    });
    expect(profile.songs.map((s) => s.track.videoId)).toEqual(["liked", "new", "mid", "old"]);
    expect(profile.artists.get("y")).toBeGreaterThan(profile.artists.get("z"));
  });
});

describe("seeds", () => {
  const profile = tasteProfile({ liked: [], recent: "abcdefghijk".split("").map((id) => t(id)), playlists: [] });

  test("are stable within a day and rotate across days", () => {
    expect(pickSeeds(profile, 100)).toEqual(pickSeeds(profile, 100));
    expect(pickSeeds(profile, 100)).not.toEqual(pickSeeds(profile, 101));
    expect(pickSeeds(profile, 100)).toHaveLength(3);
  });

  test("only come from the top of your taste", () => {
    const top = new Set(profile.songs.slice(0, 9).map((s) => s.track.videoId));
    for (let day = 0; day < 20; day++) pickSeeds(profile, day).forEach((s) => expect(top.has(s.videoId)).toBe(true));
  });
});

describe("blend", () => {
  const library = { liked: [t("liked", "Fav")], recent: [t("played", "Fav")], playlists: [] };
  const profile = tasteProfile(library);
  const seeds = [t("liked", "Fav")];

  test("skips songs you already know and the seeds", () => {
    const picks = blend({ seeds, radios: [[t("liked"), t("played"), t("fresh")]], library, profile });
    expect(picks.map((p) => p.videoId)).toEqual(["fresh"]);
  });

  test("songs in several radios and by artists you love rank higher", () => {
    const radios = [
      [t("only-once", "Other"), t("shared", "Other2")],
      [t("x", "Other3"), t("shared", "Other2")],
      [t("loved-artist", "Fav")],
    ];
    const picks = blend({ seeds, radios, library, profile }).map((p) => p.videoId);
    expect(picks.indexOf("shared")).toBeLessThan(picks.indexOf("only-once"));
    expect(picks.indexOf("loved-artist")).toBeLessThan(picks.indexOf("x"));
  });

  test("mixes artists: no back-to-back repeats, at most three each", () => {
    const radio = [...Array(6)].map((_, i) => t(`b${i}`, "Big")).concat([t("s1", "Small"), t("s2", "Small2")]);
    const picks = blend({ seeds, radios: [radio], library, profile });
    const artists = picks.map((p) => p.artist);
    expect(artists.filter((a) => a === "Big")).toHaveLength(3);
    artists.slice(1).forEach((a, i) => {
      if (a === artists[i]) expect(artists.slice(i).every((x) => x === a)).toBe(true);
    });
  });

  test("is deterministic", () => {
    const radios = [[t("p"), t("q", "B"), t("r", "C")]];
    expect(blend({ seeds, radios, library, profile })).toEqual(blend({ seeds, radios, library, profile }));
  });
});

test("reason lists the seed artists", () => {
  expect(reasonFor([t("a", "Ed Sheeran, X"), t("b", "Brandy"), t("c", "Ed Sheeran")])).toBe(
    "Because you listen to Ed Sheeran and Brandy"
  );
});
