"use client";

/** Keep the current hash route while moving keyboard focus past navigation. */
export default function SkipToContent() {
  return <a className="skip-link" href="#primary-content" onClick={(event) => {
    const target = document.getElementById("primary-content");
    if (!target) return;
    event.preventDefault();
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "start" });
  }}>跳到主要内容</a>;
}
