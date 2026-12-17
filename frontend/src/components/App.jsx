import React, { Suspense, lazy } from "react";
import { Routes, Route } from "react-router-dom";
import AppLayout from "./AppLayout";
import HomePage from "../pages/HomePage";
import { PageLoading } from "../pages/PageState";

// Home ships in the main bundle; the rest load when first visited.
const ArtistPage = lazy(() => import("../pages/ArtistPage"));
const AlbumPage = lazy(() => import("../pages/AlbumPage"));
const LibraryPage = lazy(() => import("../pages/LibraryPage"));
const PlaylistPage = lazy(() => import("../pages/PlaylistPage"));
const NotFoundPage = lazy(() => import("../pages/NotFoundPage"));

const page = (element) => <Suspense fallback={<PageLoading label="Loading page…" />}>{element}</Suspense>;

// The same pages work solo ("/…") and inside a room ("/room/:roomCode/…").
const pages = (
  <>
    <Route index element={<HomePage />} />
    <Route path="artist/:artistId" element={page(<ArtistPage />)} />
    <Route path="album/:albumId" element={page(<AlbumPage />)} />
    <Route path="library" element={page(<LibraryPage />)} />
    <Route path="playlist/:playlistId" element={page(<PlaylistPage />)} />
    <Route path="*" element={page(<NotFoundPage />)} />
  </>
);

const App = () => (
  <Routes>
    <Route path="/room/:roomCode" element={<AppLayout />}>
      {pages}
    </Route>
    <Route path="/" element={<AppLayout />}>
      {pages}
    </Route>
  </Routes>
);

export default App;
