"use client";

import { useEffect, useRef } from "react";

export default function useChapterMotion() {
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    const elements = root.current?.querySelectorAll<HTMLElement>("[data-reveal]");
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (!elements || !("IntersectionObserver" in window)) return;
    // Re-arm only after a full exit, so small scrolls within a chapter never restart it.
    const observer = new IntersectionObserver(entries => {
      if (preference.matches) return;
      for (const entry of entries) {
        const needsRoom = ["heading", "privacy", "architecture", "evidence"].includes(entry.target.getAttribute("data-reveal") || "");
        if (!entry.isIntersecting) entry.target.removeAttribute("data-entered");
        else if (entry.intersectionRatio >= (needsRoom ? 0.35 : 0.12)) entry.target.setAttribute("data-entered", "true");
      }
    }, { threshold: [0, 0.12, 0.35] });
    const configure = () => {
      observer.disconnect();
      elements.forEach(element => {
        element.removeAttribute("data-entered");
        if (preference.matches) element.removeAttribute("data-prepared");
        else { element.setAttribute("data-prepared", "true"); observer.observe(element); }
      });
    };
    configure();
    preference.addEventListener("change", configure);
    return () => {
      observer.disconnect();
      preference.removeEventListener("change", configure);
      elements.forEach(element => { element.removeAttribute("data-prepared"); element.removeAttribute("data-entered"); });
    };
  }, []);
  return root;
}
