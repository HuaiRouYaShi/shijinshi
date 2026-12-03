import { useId, type CSSProperties } from "react";

// Five physical planes echo the entrance architecture and the five risk locations.
export default function RiskArchitecture() {
  const id = useId();
  return <div className="risk-architecture" data-reveal="architecture" aria-hidden="true">
    <svg viewBox="0 0 480 430" fill="none" focusable="false">
      <defs>
        <linearGradient id={`${id}-face`} x1="84" y1="222" x2="357" y2="377" gradientUnits="userSpaceOnUse">
          <stop stopColor="#454034" /><stop offset=".35" stopColor="#191b16" /><stop offset="1" stopColor="#080b09" />
        </linearGradient>
        <linearGradient id={`${id}-edge`} x1="30" y1="310" x2="446" y2="399" gradientUnits="userSpaceOnUse">
          <stop stopColor="#4f432a" /><stop offset=".53" stopColor="#dfbf7c" /><stop offset=".7" stopColor="#776039" /><stop offset="1" stopColor="#322c20" />
        </linearGradient>
      </defs>
      <path className="architecture-guides" d="M30 133V333M254 217V420M444 101V306" stroke="#645337" strokeOpacity=".35" />
      {[0, 1, 2, 3, 4].map(index => <g className="architecture-plane" key={index} style={{ "--plane-rise": `${-index * 43}px`, "--plane-delay": `${index * 55}ms` } as CSSProperties}>
        <path d="M30 310L220 202L444 284L254 398Z" fill={`url(#${id}-face)`} stroke="#75613e" strokeWidth=".8" />
        <path d="M30 310L254 398L444 284V291L254 405L30 317Z" fill={`url(#${id}-edge)`} />
        <path d="M66 309L220 221L407 286L254 377Z" stroke="#a88747" strokeOpacity=".17" />
        <path className="architecture-seam" d="M30 310L254 398L444 284" pathLength="100" stroke="#edd199" strokeWidth="1.3" />
      </g>)}
    </svg>
  </div>;
}
