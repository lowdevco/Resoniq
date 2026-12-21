import React from "react";
import { Link } from "react-router-dom";
import useBasePath from "../components/Hook/useBasePath";
import { useServer } from "../components/Hook/useServerWake";

export function PageLoading({ label }) {
  const server = useServer();
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <p className="sr-only" role="status">{label}</p>
      {server.status !== "ready" && (
        <p className="flex items-center gap-2.5 text-sm text-[#b3b3b3]">
          <span className="w-2 h-2 rounded-full bg-brand animate-ping" aria-hidden />
          Waking up the server. This can take up to a minute after a quiet spell.
        </p>
      )}
      <div className="animate-pulse flex flex-col gap-6">
        <div className="flex gap-6 items-end">
          <div className="w-40 h-40 sm:w-56 sm:h-56 bg-white/5 rounded-xl" />
          <div className="flex-1 flex flex-col gap-3">
            <div className="h-4 w-24 bg-white/5 rounded" />
            <div className="h-10 w-2/3 bg-white/5 rounded" />
          </div>
        </div>
        {[...Array(6)].map((_, i) => (
          <div key={i} className="h-12 bg-white/5 rounded-lg" />
        ))}
      </div>
    </div>
  );
}

export function PageError({ title, message, onRetry }) {
  const base = useBasePath();
  return (
    <div className="py-16 text-center flex flex-col items-center gap-4">
      <h1 id="page-title" tabIndex={-1} className="text-white text-3xl font-bold outline-none">{title}</h1>
      <p className="text-[#b3b3b3]">{message}</p>
      <div className="flex flex-wrap items-center justify-center gap-3">
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="bg-brand hover:bg-brand-hover text-white font-bold rounded-full px-6 py-2.5 hover:scale-105 transition"
          >
            Try again
          </button>
        )}
        <Link to={base || "/"} className="bg-white text-black font-bold rounded-full px-6 py-2.5 hover:scale-105 transition">
          Back to home
        </Link>
      </div>
    </div>
  );
}
