"use client";

import { useEffect, useRef } from "react";

// Each figure replays on re-entry, including figures below the fold on phones.
// Static HTML and screen-reader text retain the final values.
export default function useCountUp(value: number, decimals = 0) {
  const container = useRef<HTMLDivElement>(null);
  const number = useRef<HTMLSpanElement>(null);
  const bar = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const element = container.current;
    const label = number.current;
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (!element || !label || !("IntersectionObserver" in window)) return;
    let frame = 0;
    let started = false;
    const paint = (progress: number) => {
      label.textContent = (value * progress).toFixed(decimals);
      if (bar.current) bar.current.style.transform = `scaleX(${value * progress / 100})`;
    };
    // A figure taller than the viewport can never reach a fixed 0.45 ratio, so
    // the count would stay at 0 forever - it did, on phones and short windows.
    // Gate on what this element can actually reach in this viewport instead.
    const gate = () => {
      const height = element.getBoundingClientRect().height;
      return Math.min(0.45, Math.max(0.05, (window.innerHeight * 0.9) / Math.max(height, 1)));
    };
    let entryGate = gate();
    const observer = new IntersectionObserver((entries) => {
      if (preference.matches) return;
      const entry = entries[entries.length - 1];
      if (!entry.isIntersecting) {
        // Hold the real value off-screen. Zeroing here left every figure at 0
        // in full-page screenshots, print/PDF and zoomed-out views.
        cancelAnimationFrame(frame);
        started = false;
        paint(1);
        return;
      }
      if (started || entry.intersectionRatio < entryGate) return;
      started = true;
      paint(0);
      let start: number | undefined;
      const tick = (now: number) => {
        start ??= now;
        const progress = Math.min((now - start) / 1900, 1);
        paint(1 - Math.pow(1 - progress, 3));
        if (progress < 1) frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    }, { threshold: [0, entryGate] });
    const configure = () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      started = false;
      entryGate = gate();
      // Start from the real value; the count-down to 0 happens only when a
      // figure is actually about to animate into view.
      paint(1);
      if (!preference.matches) observer.observe(element);
    };
    configure();
    preference.addEventListener("change", configure);
    // Rotating a phone or resizing changes what ratio is reachable.
    window.addEventListener("resize", configure);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      preference.removeEventListener("change", configure);
      window.removeEventListener("resize", configure);
    };
  }, [value, decimals]);

  return { container, number, bar };
}

