"use client";

import { useEffect, useId, useState } from "react";
import DoorAtmosphere from "./DoorAtmosphere";

const completeImage = "/images/boundary-space.webp?v=arrow-2";
const cleanImage = "/images/boundary-clean.webp";
// The path is a reveal mask for the existing artwork, not a substitute drawing.
const trajectory = "M450 872 L1100 746 Q1109 744 1109 734 L1109 679";

export default function BoundaryScene() {
  const id = useId();
  const [state, setState] = useState<"loading" | "ready" | "static">("loading");
  useEffect(() => {
    let active = true;
    const preload = (src: string) => new Promise<void>((resolve, reject) => {
      const picture = new window.Image();
      picture.onload = () => resolve();
      picture.onerror = reject;
      picture.src = src;
    });
    Promise.all([completeImage, cleanImage].map(preload)).then(
      () => { if (active) setState("ready"); },
      () => { if (active) setState("static"); },
    );
    return () => { active = false; };
  }, []);

  return <div className="boundary-scene" data-state={state} aria-hidden="true">
    <svg className="boundary-scene-art" viewBox="0 0 1672 941" width="1672" height="941" focusable="false">
      <defs>
        <mask id={`${id}-erase`} maskUnits="userSpaceOnUse" x="0" y="0" width="1672" height="941">
          <path d={trajectory} fill="none" stroke="white" strokeWidth="64" />
          <rect x="1074" y="625" width="70" height="210" fill="white" />
        </mask>
        <mask id={`${id}-reveal`} maskUnits="userSpaceOnUse" x="0" y="0" width="1672" height="941">
          <path className="trajectory-draw" d={trajectory} pathLength="100" fill="none" stroke="white" strokeWidth="64" />
          <rect className="trajectory-tip" x="1074" y="625" width="70" height="210" fill="white" />
        </mask>
      </defs>
      <image href={completeImage} width="1672" height="941" />
      {state !== "static" && <>
        <image className="trajectory-erase" href={cleanImage} width="1672" height="941" mask={`url(#${id}-erase)`} />
        <image href={completeImage} width="1672" height="941" mask={`url(#${id}-reveal)`} />
      </>}
    </svg>
    {state === "ready" && <DoorAtmosphere />}
  </div>;
}
