"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon, type IconName } from "@/components/Icon";
import { Logo } from "@/components/Logo";

export type NavItem = { href: string; label: string; icon: IconName };
export type NavGroup = { label?: string; items: NavItem[] };
type Small = { href: string; label: string };

/** The page a link stands for: itself and everything under it, except "/" and "/crm", which have neighbours of their own underneath. */
const isHere = (href: string, path: string) => (href === "/" ? path === "/" || path.startsWith("/c/") : href === "/crm" || href === "/me" ? path === href : path === href || path.startsWith(href + "/"));

function Links({ groups, more }: { groups: NavGroup[]; more: Small[] }) {
  const path = usePathname();
  const inMore = more.some((m) => isHere(m.href, path));
  return (
    <>
      {groups.map((g, i) => (
        <ul key={i} className="nav-group" aria-label={g.label}>
          {g.items.map((it) => <li key={it.href}><Link href={it.href} className="nav-item" aria-current={isHere(it.href, path) ? "page" : undefined}><Icon name={it.icon} />{it.label}</Link></li>)}
        </ul>
      ))}
      {more.length > 0 && (
        <details className="nav-rest" open={inMore || undefined}>
          <summary className="nav-item"><Icon name="more" />More<Icon name="down" size={14} className="nav-caret" /></summary>
          <ul>{more.map((m) => <li key={m.href}><Link href={m.href} className="nav-small" aria-current={isHere(m.href, path) ? "page" : undefined}>{m.label}</Link></li>)}</ul>
        </details>
      )}
    </>
  );
}

/** The menu: a glass panel down the left side on a computer, a sheet behind one button on a phone. `foot` sits at the bottom of both. */
export function SideNav({ groups, more, foot, account }: { groups: NavGroup[]; more: Small[]; foot?: React.ReactNode; account: React.ReactNode }) {
  const [open, setOpen] = useState(false); const path = usePathname(); const button = useRef<HTMLButtonElement>(null);
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); button.current?.focus(); } };
    document.addEventListener("keydown", esc); document.documentElement.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", esc); document.documentElement.style.overflow = ""; };
  }, [open]);
  return (
    <>
      <aside className="side-nav">
        <Link href="/" className="side-brand" aria-label="Sponsorprint, home"><Logo /></Link>
        <nav className="side-panel" aria-label="Main"><div className="side-scroll"><Links groups={groups} more={more} /></div>{foot}</nav>
      </aside>
      <header className="phone-bar">
        <Link href="/" aria-label="Sponsorprint, home"><Logo /></Link>
        <button ref={button} type="button" className="round-btn" aria-expanded={open} aria-controls="phone-menu" aria-label={open ? "Close menu" : "Menu"} onClick={() => setOpen((v) => !v)}><Icon name={open ? "close" : "menu"} /></button>
      </header>
      {open && <div id="phone-menu" className="phone-menu" onClick={(e) => { if ((e.target as HTMLElement).closest("a")) setOpen(false); }}><nav aria-label="Main"><Links groups={groups} more={more} /></nav>{foot}<div className="phone-account">{account}</div></div>}
    </>
  );
}

/** Today's date and how far into the year it is, in the reader's own time zone, so it waits for the browser to say. */
export function TodayPills() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => { setNow(new Date()); const t = setInterval(() => setNow(new Date()), 60_000); return () => clearInterval(t); }, []);
  if (!now) return <div className="top-pills" aria-hidden />;
  const y = now.getFullYear(), start = Date.UTC(y, 0, 1), n = Math.round((Date.UTC(y, now.getMonth(), now.getDate()) - start) / 864e5) + 1, days = Math.round((Date.UTC(y + 1, 0, 1) - start) / 864e5);
  return (
    <div className="top-pills">
      <span className="top-pill"><Icon name="calendar" size={14} />{now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}</span>
      <span className="top-pill">Day {n} of {days}</span>
    </div>
  );
}

/** Who is signed in, and the way out. */
export function Account({ name, avatar, plan, children }: { name: string; avatar: string | null; plan: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null); const path = usePathname();
  useEffect(() => { if (ref.current) ref.current.open = false; }, [path]);
  useEffect(() => {
    const away = (e: MouseEvent) => { if (ref.current?.open && !ref.current.contains(e.target as Node)) ref.current.open = false; };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && ref.current?.open) { ref.current.open = false; ref.current.querySelector("summary")?.focus(); } };
    document.addEventListener("mousedown", away); document.addEventListener("keydown", esc); return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, []);
  return (
    <details ref={ref} className="account">
      <summary aria-label={`Account: ${name}`}>{avatar ? <img src={avatar} alt="" /> : <span className="face-blank" aria-hidden>{name.slice(0, 1).toUpperCase()}</span>}<Icon name="down" size={14} /></summary>
      <div className="account-menu"><p><b>{name}</b><span>{plan}</span></p>{children}</div>
    </details>
  );
}
