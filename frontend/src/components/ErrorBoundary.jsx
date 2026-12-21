import React from "react";

function isChunkLoadError(error) {
  const message = String(error?.message || error || "");
  return (
    error?.name === "ChunkLoadError" ||
    /Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk \d+ failed/i.test(message)
  );
}

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error) {
    if (typeof console !== "undefined") console.error("UI error:", error);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const chunkError = isChunkLoadError(error);
    const fullScreen = this.props.fullScreen;
    return (
      <div
        role="alert"
        className={`flex flex-col items-center justify-center text-center gap-4 px-6 ${
          fullScreen ? "min-h-screen bg-[#050505] text-white" : "py-16"
        }`}
      >
        <h1 id="page-title" tabIndex={-1} className="text-2xl sm:text-3xl font-bold text-white outline-none">
          {chunkError ? "A new version of Resoniq is ready" : "Something went wrong"}
        </h1>
        <p className="text-sm text-[#b3b3b3] max-w-md">
          {chunkError
            ? "Reload to fetch the latest update and keep listening."
            : "This page ran into an unexpected error. Try reloading or going back home."}
        </p>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="bg-white text-black font-bold rounded-full px-6 py-2.5 text-sm hover:scale-105 transition"
          >
            Reload
          </button>
          {!fullScreen && (
            <button
              type="button"
              onClick={() => this.setState({ error: null })}
              className="border border-white/20 text-white font-bold rounded-full px-6 py-2.5 text-sm hover:border-white/50 transition"
            >
              Try again
            </button>
          )}
        </div>
      </div>
    );
  }
}

export default ErrorBoundary;
