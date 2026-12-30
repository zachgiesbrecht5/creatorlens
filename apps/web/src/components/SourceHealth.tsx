import Link from "next/link";
import { sourceHealth } from "@/lib/source-health";

const TONE = { ok: "bg-ok", slow: "bg-warn", broken: "bg-bad" } as const;

/** Whether each source is really working, and what to do when it isn't. The admin page shows all of it. */
export async function SourceHealth() {
  const { items, broken, openAlerts } = await sourceHealth();
  return (
    <section className={`card mb-6 p-5 ${broken ? "border-bad/40" : ""}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-[15px] font-semibold tracking-tight">{broken ? `${broken} source${broken === 1 ? " needs" : "s need"} fixing` : "Every source is working"}</h2>
        <span className="num text-[11px] text-muted">{openAlerts.toLocaleString("en-US")} open alert{openAlerts === 1 ? "" : "s"}</span>
      </div>
      <ul className="mt-3 divide-y divide-line text-[13px]">
        {items.map((i) => (
          <li key={i.name} className="flex gap-3 py-2">
            <span className={`mt-[7px] h-2 w-2 shrink-0 rounded-full ${TONE[i.state]}`} aria-label={i.state} />
            <span className="w-24 shrink-0 font-medium">{i.name}</span>
            <span className="min-w-0"><span className={i.state === "broken" ? "text-bad" : "text-fg"}>{i.say}</span>{i.todo && <span className="block text-[12px] text-muted">{i.todo}</span>}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** One line for the team's home page, shown only when something is broken. */
export async function SourceWarning({ admin }: { admin: boolean }) {
  const { items } = await sourceHealth(), bad = items.filter((i) => i.state === "broken");
  if (!bad.length) return null;
  const text = <><b>{bad.map((b) => b.name).join(", ")}</b> {bad.length === 1 ? "is" : "are"} not working. {bad[0].say.charAt(0).toUpperCase() + bad[0].say.slice(1)}.</>;
  const cls = "mt-6 flex items-center justify-between gap-3 rounded-lg border border-bad/30 bg-badSoft px-4 py-3 text-[13px]";
  return admin ? <Link href="/queue" className={cls}><span>{text}</span><span className="whitespace-nowrap text-accent">see what to do</span></Link> : <div className={cls}><span>{text}</span></div>;
}
