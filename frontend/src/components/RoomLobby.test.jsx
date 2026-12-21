import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, expect, test, vi } from "vitest";
import RoomLobby from "./RoomLobby";

let lastLocation;
function LocationSpy() {
  lastLocation = useLocation();
  return null;
}

function setup() {
  render(
    <MemoryRouter initialEntries={["/"]}>
      <Routes>
        <Route path="*" element={<><RoomLobby /><LocationSpy /></>} />
      </Routes>
    </MemoryRouter>
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

test("joining a room trims leading spaces and does not pass createdHost state", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ code: "ABCDEF" }), { status: 200 }))
  );
  setup();

  const input = screen.getByLabelText("Enter Room Code");
  fireEvent.change(input, { target: { value: "      abcdef" } });
  fireEvent.submit(input.closest("form"));

  await waitFor(() => expect(lastLocation.pathname).toBe("/room/ABCDEF"));
  expect(lastLocation.state).toBeNull();
});

test("creating a room passes createdHost and mode state", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ code: "XYZ123", mode: "open" }), { status: 201 }))
  );
  setup();

  fireEvent.click(screen.getByRole("tab", { name: "Create Room" }));
  fireEvent.click(screen.getByRole("radio", { name: /Open Party/i }));
  fireEvent.click(screen.getByRole("button", { name: "Create Room" }));

  await waitFor(() => expect(lastLocation.pathname).toBe("/room/XYZ123"));
  expect(lastLocation.state).toEqual({ createdHost: true, mode: "open" });
});
