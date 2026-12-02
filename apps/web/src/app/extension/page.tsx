import { redirect } from "next/navigation";
import { currentAccess } from "@/lib/supabase";
import { feedUrl, scoutFeedUrl } from "@/lib/ext";
import { ExtConnect } from "@/components/ExtConnect";

export const dynamic = "force-dynamic";
export const metadata = { title: "Chrome extension | Sponsorprint" };

export default async function ExtensionPage() {
  const { profile: me, insider } = await currentAccess();
  if (!me) redirect("/login?next=/extension");
  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-6 px-5 py-10">
      <div className="flex flex-col gap-2">
        <span className="font-mono text-[11px] uppercase tracking-widest text-muted">Chrome extension</span>
        <h1 className="text-[28px] font-semibold tracking-tight">Pull the print without leaving YouTube or Instagram.</h1>
        <p className="text-[14px] text-muted">A Sponsorprint button sits on every YouTube channel and video, and on every Instagram profile. It tells you when a print already exists, and one click pulls it. Nothing is scanned until you click.</p>
      </div>
      <ExtConnect feedUrl={me.api_key ? feedUrl(me.id, me.api_key) : null} scout={insider} scoutFeedUrl={insider && me.api_key ? scoutFeedUrl(me.id, me.api_key) : null} />
    </main>
  );
}
