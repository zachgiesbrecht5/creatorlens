import { useId } from "react";

// Sponsorprint mark: a paw print whose pad is a receipt with a torn edge.
// "Print" twice over: the creator (paw) and the sponsor print (receipt). The
// rose line is the deal line, the same rose as every button you can press.
export function PawMark({ size = 24, tile = "brand", ink = "#fffdfe", className }: { size?: number; tile?: string | null; ink?: string; className?: string }) {
  const id = useId();      // the mark can be on a page twice, and two gradients can't share a name
  return (
    <svg width={size} height={size} viewBox="0 0 120 120" aria-hidden className={className}>
      <defs><linearGradient id={id} x1="0" y1="0" x2="1" y2="1"><stop stopColor="#ef7fae" /><stop offset=".55" stopColor="#c8487f" /><stop offset="1" stopColor="#7d63c9" /></linearGradient></defs>
      {tile && <rect width="120" height="120" rx="34" fill={tile === "brand" ? `url(#${id})` : tile} />}
      <g fill={ink}>
        <ellipse cx="38" cy="40" rx="9" ry="12" transform="rotate(-18 38 40)" />
        <ellipse cx="82" cy="40" rx="9" ry="12" transform="rotate(18 82 40)" />
        <ellipse cx="54" cy="26" rx="8" ry="11" transform="rotate(-6 54 26)" />
        <ellipse cx="66" cy="26" rx="8" ry="11" transform="rotate(6 66 26)" />
        <path d="M40 60 h40 v34 l-4 4 l-4 -4 l-4 4 l-4 -4 l-4 4 l-4 -4 l-4 4 l-4 -4 l-4 4 l-4 -4 z" />
      </g>
      <g stroke="#b7acd8" strokeWidth="3" strokeLinecap="round" fill="none"><path d="M48 70 h24" /><path d="M48 78 h16" /></g>
      <path d="M48 86 h24" stroke="#d64583" strokeWidth="3.6" strokeLinecap="round" fill="none" />
    </svg>
  );
}

export function Logo({ size = 28, wordmark = true }: { size?: number; wordmark?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2">
      <PawMark size={size} className="shrink-0" />
      {wordmark && <span className="text-[17px] font-bold tracking-[-0.035em]">sponsor<span className="accent-word">print</span></span>}
    </span>
  );
}
