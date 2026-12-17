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

test("Escape closes without saving", () => {
  const onRename = vi.fn();
  render(<ProfileMenu name="Viki" onRename={onRename} />);
  fireEvent.click(screen.getByRole("button", { name: "Your profile: Viki" }));
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(onRename).not.toHaveBeenCalled();
});
