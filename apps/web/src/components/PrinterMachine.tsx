"use client";
import { useEffect, useState } from "react";

// The thermal receipt printer, reusable. `lcd` is what the display reads;
// pass `lines` instead to have it typed out like a typewriter and cycled.
export function PrinterMachine({ lcd, lines, printing, onFeed, className }: { lcd?: string; lines?: string[]; printing?: boolean; onFeed?: () => void; className?: string }) {
  const typed = useTypewriter(lines);
  const text = lines ? typed : lcd || "";
  return (
    <svg className={`rc-machine ${className || ""}`} viewBox="0 0 440 120" xmlns="http://www.w3.org/2000/svg" role="img" aria-label={onFeed ? "Receipt printer. Press FEED to print again." : "Receipt printer"}>
      <defs>
        <linearGradient id="rcBody" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ffffff" /><stop offset=".5" stopColor="#f3eefb" /><stop offset="1" stopColor="#d3c8ec" /></linearGradient>
        <linearGradient id="rcLid" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ffffff" /><stop offset="1" stopColor="#e4dbf5" /></linearGradient>
        <linearGradient id="rcSlot" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#6d6297" /><stop offset="1" stopColor="#b9adda" /></linearGradient>
        <linearGradient id="rcGlow" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#ffb3cf" /><stop offset="1" stopColor="#cdbcff" /></linearGradient>
        <radialGradient id="rcKnob" cx=".36" cy=".3" r=".8"><stop offset="0" stopColor="#ffd5e4" /><stop offset=".45" stopColor="#ea6b9f" /><stop offset="1" stopColor="#b92d6c" /></radialGradient>
      </defs>
      <ellipse cx="220" cy="113" rx="196" ry="6" fill="rgba(91,79,150,.22)" />
      <rect x="8" y="30" width="424" height="82" rx="20" fill="url(#rcBody)" stroke="#fff" />
      <rect x="26" y="8" width="388" height="40" rx="16" fill="url(#rcLid)" stroke="#fff" />
      <path d="M44 15h352" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" opacity=".9" />
      <text x="220" y="36" textAnchor="middle" fontFamily="var(--font-sans), Inter, sans-serif" fontSize="10.5" fontWeight="600" letterSpacing="-.2" fill="#8d83b5">sponsorprint</text>
      <rect x="26" y="60" width="300" height="32" rx="11" fill="#302c52" />
      <rect x="26" y="60" width="300" height="13" rx="11" fill="#fff" opacity=".06" />
      <text x="40" y="80.5" fontFamily="var(--font-mono), monospace" fontSize="12" fill="url(#rcGlow)" letterSpacing="1">{text}{lines && <tspan className="rc-cursor">▌</tspan>}</text>
      <g className={onFeed ? "rc-feedbtn" : ""} onClick={onFeed} role={onFeed ? "button" : undefined} tabIndex={onFeed ? 0 : undefined} onKeyDown={(e) => { if (onFeed && (e.key === "Enter" || e.key === " ")) onFeed(); }}>
        {onFeed && <title>Print again, with sound</title>}
        <circle cx="376" cy="76" r="15" fill="url(#rcKnob)" />
        <path d="M376 70v11m-4.500-4.500 4.500 4.500 4.500-4.500" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" pointerEvents="none" />
      </g>
      <circle className={printing ? "rc-led rc-led-busy" : "rc-led rc-led-idle"} cx="410" cy="76" r="4" />
      <rect x="24" y="100" width="392" height="8" rx="4" fill="url(#rcSlot)" />
    </svg>
  );
}

function useTypewriter(lines?: string[]) {
  const [out, setOut] = useState("");
  useEffect(() => {
    if (!lines?.length) return;
    let li = 0, ci = 0, dir = 1, t: any;
    const tick = () => {
      const line = lines[li % lines.length];
      if (dir === 1) {
        ci++; setOut(line.slice(0, ci));
        if (ci >= line.length) { dir = -1; t = setTimeout(tick, 1400); return; }
        t = setTimeout(tick, 38 + Math.random() * 40);
      } else {
        ci = Math.max(0, ci - 2); setOut(line.slice(0, ci));
        if (ci === 0) { dir = 1; li++; t = setTimeout(tick, 250); return; }
        t = setTimeout(tick, 18);
      }
    };
    t = setTimeout(tick, 200);
    return () => clearTimeout(t);
  }, [lines?.join("|")]);
  return out;
}
