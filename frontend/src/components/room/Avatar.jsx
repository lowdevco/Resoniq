import React from "react";
import { Avatar as Blobbie } from "@blobbies/react";

// Blobbies are seeded by the name, so a name always gets the same avatar.
function Avatar({ name, size = 28, animate = false }) {
  return <Blobbie name={name || "?"} size={size} rounded animate={animate} aria-hidden className="shrink-0" />;
}

export default Avatar;
