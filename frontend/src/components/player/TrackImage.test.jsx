import React from "react";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import TrackImage from "./TrackImage";

afterEach(cleanup);

// React gives every SVG mask a unique id; ignore those when comparing the art itself.
const art = (html) => html.replace(/_r_\w+_/g, "");

test("missing artwork becomes generated art, the same for the same song", () => {
  const a = render(<TrackImage seed="Song A" className="w-10" />).container.innerHTML;
  cleanup();
  const again = render(<TrackImage seed="Song A" className="w-10" />).container.innerHTML;
  cleanup();
  const other = render(<TrackImage seed="Song B" className="w-10" />).container.innerHTML;
  expect(a).toContain("<svg");
  expect(art(a)).toBe(art(again));
  expect(art(a)).not.toBe(art(other));
});

test("a broken image URL falls back to generated art", () => {
  const { container } = render(<TrackImage src="http://broken" seed="X" />);
  fireEvent.error(container.querySelector("img"));
  expect(container.querySelector("img")).toBeNull();
  expect(container.querySelector("svg")).not.toBeNull();
});

test("images lazy-load and fade in once loaded", () => {
  const { container } = render(<TrackImage src="http://ok" seed="X" />);
  const img = container.querySelector("img");
  expect(img.getAttribute("loading")).toBe("lazy");
  expect(img.className).toContain("opacity-0");
  fireEvent.load(img);
  expect(container.querySelector("img").className).toContain("opacity-100");
});

test("cover fallback SVGs slice to cover wide banners without pillarboxing", () => {
  const { container } = render(<TrackImage seed="Artist" className="w-full h-full object-cover object-top" />);
  expect(container.querySelector("svg").getAttribute("preserveAspectRatio")).toBe("xMidYMin slice");
});
