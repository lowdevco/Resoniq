import React, { useEffect, useState } from "react";
import { FaRedo, FaWifi, FaCheck } from "react-icons/fa";
import TrackList from "./player/TrackList";
import { useLibrary } from "../lib/library";

const EXPECTED_WAKE_SECONDS = 50;
const MESSAGES = [
  "Warming up the speakers",
  "Tuning the strings",
  "Dusting off the vinyl",
  "Finding the beat",
  "Cueing up the playlist",
];
const STEPS = [
  { label: "Connecting", until: 3 },
  { label: "Starting the server", until: 35 },
  { label: "Loading your music", until: Infinity },
];

function Equalizer() {
  return (
    <div className="flex items-end gap-1.5 h-14" aria-hidden>
      {[0, 1, 2, 3, 4].map((i) => (
        <span
          key={i}
          className="w-2.5 rounded-full bg-brand equalizer-bar"
          style={{ animationDelay: `${i * 0.13}s`, height: `${30 + ((i * 37) % 60)}%` }}
        />
      ))}
    </div>
  );
}

function WhileYouWait({ offline = false }) {
  const { liked, recent } = useLibrary();
  const seen = new Set();
  const tracks = [...liked, ...recent].filter((t) => !seen.has(t.videoId) && seen.add(t.videoId)).slice(0, 10);
  return (
    <section aria-labelledby="wait-heading" className="mt-10">
      <h2 id="wait-heading" className="text-white font-bold text-xl tracking-tight">While you wait</h2>
      {tracks.length ? (
        <>
          <p className="text-sm text-[#a7a7a7] mt-1 mb-4">
            {offline
              ? "Your saved songs are ready in this browser. Reconnect to the internet to stream them."
              : "Your saved songs play right away. They don’t need the server."}
          </p>
          <TrackList tracks={tracks} label="Your songs" />
        </>
      ) : (
        <p className="text-sm text-[#a7a7a7] mt-1">
          Tip: songs you like and play are saved in this browser, so next time you can start listening instantly.
        </p>
      )}
    </section>
  );
}

function ServerWake({ status, elapsed, onRetry }) {
  const [messageIndex, setMessageIndex] = useState(0);
  const browserOffline = typeof navigator !== "undefined" && navigator.onLine === false;

  useEffect(() => {
    if (status === "offline") return undefined;
    const timer = setInterval(() => setMessageIndex((i) => (i + 1) % MESSAGES.length), 4000);
    return () => clearInterval(timer);
  }, [status]);

  if (status === "offline") {
    return (
      <>
        <section aria-labelledby="page-title" className="max-w-xl py-10 flex flex-col items-start gap-4 animate-fade-in">
          <span className="w-14 h-14 rounded-2xl bg-white/[0.06] flex items-center justify-center" aria-hidden>
            <FaWifi className="text-2xl text-[#b3b3b3]" />
          </span>
          <h1 id="page-title" tabIndex={-1} className="text-3xl font-extrabold text-white tracking-tight outline-none">
            {browserOffline ? "You’re offline" : "Can’t reach the music server"}
          </h1>
          <p className="text-[#b3b3b3]">
            {browserOffline
              ? "Check your internet connection to stream music and join listening rooms."
              : "It may still be starting up, or your connection dropped. Your saved songs below still play."}
          </p>
          <button
            type="button"
            onClick={onRetry}
            className="bg-white text-black font-bold py-2.5 px-6 rounded-full text-sm hover:scale-105 transition inline-flex items-center gap-2"
          >
            <FaRedo aria-hidden /> Try again
          </button>
        </section>
        <WhileYouWait offline={browserOffline} />
      </>
    );
  }

  // Ease towards 95%: fast at first, never claims to be finished.
  const progress = 95 * (1 - Math.exp(-elapsed / (EXPECTED_WAKE_SECONDS / 2.2)));
  const stepIndex = STEPS.findIndex((s) => elapsed < s.until);

  return (
    <>
      <section aria-labelledby="page-title" aria-busy="true" className="max-w-xl py-8 animate-fade-in">
        <Equalizer />
        <h1 id="page-title" tabIndex={-1} className="mt-6 text-3xl sm:text-4xl font-extrabold text-white tracking-tight outline-none">
          {status === "checking" ? "Getting things ready" : `${MESSAGES[messageIndex]}…`}
        </h1>
        <p className="text-[#b3b3b3] mt-2">
          Resoniq’s free server naps when nobody’s listening. Waking it usually takes under a minute.
        </p>

        <ol className="mt-6 flex flex-col gap-2.5" aria-label="Progress">
          {STEPS.map((step, i) => {
            const done = i < stepIndex;
            const current = i === stepIndex;
            return (
              <li key={step.label} className={`flex items-center gap-3 text-sm ${done || current ? "text-white" : "text-[#737373]"}`} aria-current={current ? "step" : undefined}>
                <span
                  aria-hidden
                  className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 ${
                    done ? "bg-brand" : current ? "border-2 border-brand border-t-transparent animate-spin" : "border border-white/20"
                  }`}
                >
                  {done && <FaCheck className="text-[9px] text-white" />}
                </span>
                {step.label}
                {done && <span className="sr-only">(done)</span>}
              </li>
            );
          })}
        </ol>

        <div className="mt-6 flex items-center gap-3" aria-hidden>
          <div className="relative flex-1 h-1.5 bg-[#282828] rounded-full overflow-hidden">
            <div className="absolute left-0 h-full rounded-full bg-brand transition-all duration-1000 ease-out" style={{ width: `${progress}%` }} />
          </div>
          <span className="text-[11px] text-[#a7a7a7] font-mono min-w-[32px] text-right tabular-nums">{elapsed}s</span>
        </div>
        <p className="sr-only" role="status">{STEPS[stepIndex]?.label}</p>
      </section>
      <WhileYouWait />
    </>
  );
}

export default ServerWake;
