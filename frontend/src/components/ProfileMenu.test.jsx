import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import ProfileMenu from "./ProfileMenu";

afterEach(cleanup);

test("opens, renames and closes", () => {
  const onRename = vi.fn();
  render(<ProfileMenu name="Viki" onRename={onRename} />);

  fireEvent.click(screen.getByRole("button", { name: "Your profile: Viki" }));
  const input = screen.getByLabelText("Display name");
  expect(input.value).toBe("Viki");
  expect(screen.getByRole("button", { name: "Save" }).disabled).toBe(true);

  fireEvent.change(input, { target: { value: "Sam" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(onRename).toHaveBeenCalledWith("Sam");
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("Escape closes without saving and prevents default before earlier bubble listeners", () => {
  const onRename = vi.fn();
  const underlying = vi.fn();
  document.addEventListener("keydown", underlying);
  try {
    render(<ProfileMenu name="Viki" onRename={onRename} />);
    fireEvent.click(screen.getByRole("button", { name: "Your profile: Viki" }));
    const event = new KeyboardEvent("keydown", { key: "Escape", cancelable: true, bubbles: true });
    fireEvent(document, event);
    expect(event.defaultPrevented).toBe(true);
    expect(underlying).toHaveBeenCalledTimes(1);
    expect(underlying.mock.calls[0][0].defaultPrevented).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onRename).not.toHaveBeenCalled();
  } finally {
    document.removeEventListener("keydown", underlying);
  }
});
