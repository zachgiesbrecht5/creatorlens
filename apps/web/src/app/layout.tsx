import "./globals.css";
import Link from "next/link";
import type { Metadata } from "next";
import { currentAccess } from "@/lib/supabase";
import { Logo } from "@/components/Logo";
import { MoreMenu } from "@/components/MoreMenu";
import { creatorContext } from "@/lib/creator-portal";
import { Feedback } from "@/components/Feedback";
import { Beacon } from "@/components/Beacon";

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
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;700&display=swap" rel="stylesheet" />
        <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Crect width='24' height='24' rx='6' fill='%230b0d12'/%3E%3Cpath d='M6.5 15.5c0-3.6 2.4-6.5 5.5-6.5s5.5 2.9 5.5 6.5' stroke='%23fff' stroke-width='1.7' stroke-linecap='round' fill='none'/%3E%3Cpath d='M9.2 16.5c0-2 1.3-3.6 2.8-3.6s2.8 1.6 2.8 3.6' stroke='%23fff' stroke-width='1.7' stroke-linecap='round' fill='none'/%3E%3Cpath d='M12 17.5v-1.2' stroke='%232f5bff' stroke-width='1.9' stroke-linecap='round'/%3E%3C/svg%3E" />
      </head>
      <body>
        <script dangerouslySetInnerHTML={{ __html: `(function(){var ph="data:image/svg+xml,"+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="#e6e8ec"/><circle cx="20" cy="16" r="7" fill="#b9bec7"/><path d="M6 38c1-9 7-13 14-13s13 4 14 13z" fill="#b9bec7"/></svg>');function fix(i){if(i&&i.tagName==="IMG"&&!i.dataset.fb){i.dataset.fb="1";i.src=ph;}}document.addEventListener("error",function(e){fix(e.target);},true);function sweep(){var a=document.images;for(var k=0;k<a.length;k++){if(a[k].complete&&a[k].naturalWidth===0&&a[k].getAttribute("src"))fix(a[k]);}}document.addEventListener("DOMContentLoaded",sweep);window.addEventListener("load",sweep);})();` }} />
        <header className="sticky top-0 z-20 border-b border-line bg-surface/85 backdrop-blur">
          <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-3">
            <Link href="/" className="flex items-center"><Logo /></Link>
            <nav className="flex items-center gap-1 whitespace-nowrap text-[13px]">
              {profile && isCreator ? (
                <>
                  <NavLink href="/me">Home</NavLink>
                  <NavLink href="/me/projects">Projects</NavLink>
                  <NavLink href="/me/watchlist">Your lane</NavLink>
                  <NavLink href="/me/feed">Feed</NavLink>
                  <NavLink href="/titles">Titles</NavLink>
                  <form action="/auth/signout" method="post" className="ml-2"><button className="rounded-md px-2.5 py-1.5 text-dim hover:bg-surface2 hover:text-fg">Sign out</button></form>
                </>
              ) : profile ? (
                <>
                  {insider && <NavLink href="/crm/today">Deals</NavLink>}
                  <NavLink wide href="/">Print</NavLink>
                  <NavLink href="/brands">Brands</NavLink>
                  <NavLink wide href="/creators">My creators</NavLink>
                  <NavLink wide href="/watchlist">Watchlist</NavLink>
                  <NavLink wide href="/titles">Titles</NavLink>
                  <MoreMenu items={[
                    { href: "/", label: "Print", narrow: true }, { href: "/creators", label: "My creators", narrow: true }, { href: "/watchlist", label: "Watchlist", narrow: true }, { href: "/titles", label: "Titles", narrow: true },
                    { href: "/pipeline", label: "Pipeline" },
                    { href: "/start", label: "Start: roster and neighborhood" },
                    { href: "/batch", label: "Batch prints" },
                    { href: "/extension", label: "Chrome extension" },
                    { href: "/signals", label: "Signals" },
                    { href: "/inbox", label: "Inbox: confirmations to review" },
                    { href: "/updates", label: "Creator updates and weekly pulse" },
                    { href: "/scans", label: "My prints" },
                    { href: "/settings", label: "Settings" },
                    ...(profile.plan === "admin" ? [{ href: "/scout", label: "Scout: channels to rep" }, { href: "/transcripts", label: "Transcripts: every reel" }, { href: "/salesnav", label: "Sales Nav leads" }, { href: "/queue", label: "Queue and health" }] : []),
                  ]}>
                    <form action="/auth/signout" method="post" className="md:hidden"><button className="w-full rounded-md px-2.5 py-2 text-left text-[13.5px] text-dim">Sign out</button></form>
                  </MoreMenu>
                  <Link href="/pricing" className="pill ml-3 max-md:!hidden hover:border-fg" title={profile.plan === "trial" ? "Free plan. Click to see plans." : "Your plan"}>
                    {profile.plan === "trial" ? `free · ${profile.draft_credits} drafts · ${profile.reveal_credits} reveals` : profile.plan}
                  </Link>
                  <form action="/auth/signout" method="post" className="ml-2 max-md:hidden"><button className="rounded-md px-2.5 py-1.5 text-dim hover:bg-surface2 hover:text-fg">Sign out</button></form>
                </>
              ) : (
                <Link href="/login" className="btn-dark !py-1.5">Sign in</Link>
              )}
            </nav>
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-6 py-10">{children}</main>
        <Feedback signedIn={!!profile} />
        <Beacon />
        <footer className="mx-auto flex max-w-6xl items-center justify-between px-6 py-10 font-mono text-[11px] text-dim">
          <span>© {new Date().getFullYear()} Sponsorprint</span>
          <span className="flex flex-wrap items-center gap-4"><span>Public data only · Drafts, never sends</span><span className="inline-flex items-center gap-1.5" title="Sponsorprint uses YouTube API Services"><svg width="14" height="10" viewBox="0 0 28 20" aria-hidden><rect width="28" height="20" rx="5" fill="#c4302b" /><path d="M11 5.5v9l8-4.5z" fill="#fff" /></svg>Powered by YouTube API Services</span><a href="/privacy" className="hover:text-fg">Privacy</a><a href="/terms" className="hover:text-fg">Terms</a></span>
        </footer>
      </body>
    </html>
  );
}

/** `wide` links move into the More menu on a phone, where they don't fit. */
function NavLink({ href, wide, children }: { href: string; wide?: boolean; children: React.ReactNode }) {
  return <Link href={href} className={`${wide ? "max-md:hidden " : ""}rounded-md px-2.5 py-1.5 text-muted transition hover:bg-surface2 hover:text-fg`}>{children}</Link>;
}
