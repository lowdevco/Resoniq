import React, { useEffect, useRef, useState } from "react";
import Avatar from "./room/Avatar";
import { MAX_NAME_LENGTH } from "../lib/identity";

function ProfileMenu({ name, onRename }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(name);
  const rootRef = useRef(null);
  const buttonRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    setValue(name);
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    const onPointer = (e) => {
      if (!rootRef.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open, name]);

  const save = (e) => {
    e.preventDefault();
    onRename(value);
    setOpen(false);
    buttonRef.current?.focus();
  };

  const preview = value.trim() || name;

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls="profile-menu"
        aria-label={`Your profile: ${name}`}
        className="flex items-center gap-2.5 rounded-full p-1 sm:pr-4 bg-[#1a1a1a] hover:bg-[#222222] border border-white/[0.05] transition"
      >
        <Avatar name={name} size={32} animate="blink" />
        <span className="hidden sm:block text-sm font-bold text-white max-w-[120px] truncate">{name}</span>
      </button>

      {open && (
        <div
          id="profile-menu"
          role="dialog"
          aria-label="Your profile"
          className="absolute right-0 top-full mt-2 w-72 bg-[#121212] border border-white/[0.08] rounded-2xl shadow-2xl p-5 z-50 animate-fade-in"
        >
          <div className="flex flex-col items-center gap-2 pb-4 border-b border-white/[0.06]">
            <Avatar name={preview} size={88} animate="all" />
            <p className="text-white font-bold text-lg truncate max-w-full">{preview}</p>
          </div>
          <form onSubmit={save} className="flex flex-col gap-2 pt-4">
            <label htmlFor="profile-name" className="text-[11px] uppercase tracking-wider text-[#b3b3b3] font-bold">
              Display name
            </label>
            <input
              id="profile-name"
              autoFocus
              autoComplete="off"
              value={value}
              maxLength={MAX_NAME_LENGTH}
              onChange={(e) => setValue(e.target.value)}
              className="bg-[#1a1a1a] border border-white/[0.05] focus:border-brand/50 rounded-lg px-3 py-2 text-sm text-white"
            />
            <button
              type="submit"
              disabled={!value.trim() || value.trim() === name}
              className="bg-brand hover:bg-brand-hover disabled:opacity-40 text-white text-sm font-bold py-2 rounded-lg transition"
            >
              Save
            </button>
          </form>
        </div>
      )}
    </div>
  );
}

export default ProfileMenu;
