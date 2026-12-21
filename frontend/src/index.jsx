import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./components/App";
import ErrorBoundary from "./components/ErrorBoundary";
import "./index.css";

const appDiv = document.getElementById("app");
ReactDOM.createRoot(appDiv).render(
  <ErrorBoundary fullScreen>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </ErrorBoundary>
);

if (
  import.meta.env.PROD &&
  typeof window !== "undefined" &&
  "serviceWorker" in navigator &&
  (window.location.protocol === "https:" || ["localhost", "127.0.0.1"].includes(window.location.hostname))
) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
}
