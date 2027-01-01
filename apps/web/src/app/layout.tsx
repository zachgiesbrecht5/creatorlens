import "./globals.css";
import "./shell.css";
import Link from "next/link";
import type { Metadata } from "next";
import { currentAccess } from "@/lib/supabase";
import { Logo } from "@/components/Logo";
import { SideNav, TodayPills, Account, type NavGroup } from "@/components/Shell";
import { GoalPulse } from "@/components/GoalPulse";
import { creatorContext } from "@/lib/creator-portal";
import { Feedback } from "@/components/Feedback";
import { Beacon } from "@/components/Beacon";
import { Suspense } from "react";

export const metadata: Metadata = {
  title: "Sponsorprint",
  description: "Pull a creator's sponsor print: every brand that has paid them, the post that proves it, and the person to email.",
  icons: { icon: [{ url: "/favicon.ico" }, { url: "/icon.svg", type: "image/svg+xml" }, { url: "/favicon-32.png", sizes: "32x32", type: "image/png" }], apple: "/apple-touch-icon.png" },
  openGraph: { title: "Sponsorprint", description: "Every brand a creator has been paid by. Printed in twenty seconds.", images: ["/icon-512.png"] },
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const { profile, insider } = await currentAccess();
  const { cookies: cookieJar } = await import("next/headers");
  const previewing = !!(await cookieJar()).get("sp_preview_as")?.value;
  const isCreator = previewing || profile?.role === "creator" || (profile ? !!(await creatorContext()) : false);
  const creator = !!profile && isCreator;
  // what goes in the menu, by who is looking
  const groups: NavGroup[] = creator
    ? [{ items: [{ href: "/me", label: "Home", icon: "home" }, { href: "/me/projects", label: "Projects", icon: "projects" }, { href: "/me/watchlist", label: "Your lane", icon: "lane" }, { href: "/me/feed", label: "Feed", icon: "feed" }, { href: "/titles", label: "Titles", icon: "titles" }] }]
    : [
      ...(insider ? [{ label: "Deals", items: [{ href: "/crm", label: "Deals", icon: "deals" as const }, { href: "/crm/leaderboard", label: "Leaderboard", icon: "board" as const }, { href: "/crm/creators", label: "Creators", icon: "creators" as const }, { href: "/crm/plan", label: "Plan", icon: "plan" as const }] }] : []),
      { label: "Find brands", items: [{ href: "/", label: "Print", icon: "print" }, { href: "/brands", label: "Brands", icon: "brands" }, { href: "/creators", label: "My creators", icon: "roster" }, { href: "/watchlist", label: "Watchlist", icon: "watch" }, { href: "/titles", label: "Titles", icon: "titles" }] },
    ];
  const more = creator ? [] : [
    { href: "/pipeline", label: "Pipeline" },
    { href: "/start", label: "Roster and neighborhood" },
    { href: "/batch", label: "Batch prints" },
    { href: "/extension", label: "Chrome extension" },
    { href: "/signals", label: "Signals" },
    { href: "/inbox", label: "Inbox confirmations" },
    { href: "/updates", label: "Creator updates" },
    { href: "/scans", label: "My prints" },
    { href: "/settings", label: "Settings" },
    ...(profile?.plan === "admin" ? [{ href: "/scout", label: "Scout" }, { href: "/transcripts", label: "Transcripts" }, { href: "/salesnav", label: "Sales Nav leads" }, { href: "/queue", label: "Queue and health" }] : []),
  ];
  const signOut = <form action="/auth/signout" method="post"><button>Sign out</button></form>;
  const name = String(profile?.full_name || profile?.email || "You");
  const planText = creator ? "Creator" : profile?.plan === "trial" ? `Free, ${profile.draft_credits} drafts and ${profile.reveal_credits} reveals left` : `${String(profile?.plan || "").replace(/^./, (c) => c.toUpperCase())} plan`;
  const accountLinks = <>{!creator && <><Link href="/settings">Settings</Link><Link href="/pricing">Plans</Link></>}{signOut}</>;
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Instrument+Serif:ital@0;1&family=JetBrains+Mono:wght@400;500;700&display=swap" rel="stylesheet" />
        <meta name="theme-color" content="#d9e4fd" />
      </head>
      <body>
        <script dangerouslySetInnerHTML={{ __html: `(function(){var ph="data:image/svg+xml,"+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="#e9e5f7"/><circle cx="20" cy="16" r="7" fill="#bcb4db"/><path d="M6 38c1-9 7-13 14-13s13 4 14 13z" fill="#bcb4db"/></svg>');function fix(i){if(i&&i.tagName==="IMG"&&!i.dataset.fb){i.dataset.fb="1";i.src=ph;}}document.addEventListener("error",function(e){fix(e.target);},true);function sweep(){var a=document.images;for(var k=0;k<a.length;k++){if(a[k].complete&&a[k].naturalWidth===0&&a[k].getAttribute("src"))fix(a[k]);}}document.addEventListener("DOMContentLoaded",sweep);window.addEventListener("load",sweep);})();` }} />
        <div className="sky" aria-hidden>{PEARLS.map(([x, y, s, dx, dy, t], i) => <i key={i} style={{ ["--x" as string]: x, ["--y" as string]: y, ["--s" as string]: s, ["--dx" as string]: dx, ["--dy" as string]: dy, ["--t" as string]: t }} />)}</div>
        {profile ? (
          <div className="app">
            <SideNav groups={groups} more={more} account={accountLinks} foot={insider && !creator ? <Suspense fallback={null}><GoalPulse /></Suspense> : null} />
            <div className="app-main">
              <div className="top-bar"><TodayPills /><div className="top-right">{profile.plan === "trial" && !creator && <Link href="/pricing" className="top-pill" title="Free plan. See what the others include.">{profile.draft_credits} drafts, {profile.reveal_credits} reveals left</Link>}<Account name={name} avatar={profile.avatar_url || null} plan={planText}>{accountLinks}</Account></div></div>
              <main>{children}</main>
              <Foot />
            </div>
          </div>
        ) : (
          <div className="visit">
            <header className="visit-bar"><Link href="/" aria-label="Sponsorprint, home"><Logo size={30} /></Link><nav><Link href="/pricing" className="visit-link">Pricing</Link><Link href="/login" className="btn-dark">Sign in</Link></nav></header>
            <main>{children}</main>
            <Foot />
          </div>
        )}
        <Feedback signedIn={!!profile} />
        <Beacon />
      </body>
    </html>
  );
}

function Foot() {
  return (
    <footer className="page-foot">
      <span>© {new Date().getFullYear()} Sponsorprint</span>
      <span className="flex flex-wrap items-center gap-4"><span>Public data only · Drafts, never sends</span><span className="inline-flex items-center gap-1.5" title="Sponsorprint uses YouTube API Services"><svg width="14" height="10" viewBox="0 0 28 20" aria-hidden><rect width="28" height="20" rx="5" fill="#c4302b" /><path d="M11 5.5v9l8-4.5z" fill="#fff" /></svg>Powered by YouTube API Services</span><a href="/privacy" className="hover:text-fg">Privacy</a><a href="/terms" className="hover:text-fg">Terms</a></span>
    </footer>
  );
}

// The few pearls adrift in the sky: across, down, size, drift across, drift up, seconds.
const PEARLS = [["63%", "7%", "26px", "-14px", "-16px", "19s"], ["82%", "13%", "15px", "10px", "-22px", "23s"], ["94%", "38%", "34px", "-10px", "-34px", "29s"], ["22%", "4%", "12px", "12px", "-10px", "21s"], ["97%", "74%", "18px", "-8px", "-26px", "26s"], ["17%", "88%", "30px", "16px", "-30px", "31s"]] as const;
