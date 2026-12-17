import { expect, test } from "vitest";
import { shuffled } from "./TrackList";

test("shuffle plays every song exactly once and leaves the original alone", () => {
  const list = [...Array(50).keys()];
  const out = shuffled(list);
  expect([...out].sort((a, b) => a - b)).toEqual(list);
  expect(list).toEqual([...Array(50).keys()]);
  expect(out).not.toEqual(list); // 1 in 50! chance of a false failure
});
