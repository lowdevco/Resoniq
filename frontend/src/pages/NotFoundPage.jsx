import React from "react";
import usePageMeta from "../components/Hook/usePageMeta";
import { PageError } from "./PageState";

function NotFoundPage() {
  usePageMeta({ title: "Page not found", noindex: true });
  return <PageError title="Page not found" message="That page doesn't exist. Let's get you back to the music." />;
}

export default NotFoundPage;
