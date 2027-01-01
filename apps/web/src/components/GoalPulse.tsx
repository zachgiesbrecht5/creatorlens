import Link from "next/link";
import { localDate } from "@creatorlens/engine";
import { goalPulse } from "@/lib/goal-pulse";
import { money, moneyShort } from "@/lib/crm-format";

/** How the year is going, at the foot of the menu: one number, one bar, and the days left. Never holds up or breaks a page. */
export async function GoalPulse() {
  const g = await goalPulse().catch(() => null);
  if (!g || !g.target) return null;
  const today = localDate(new Date(), g.tz), left = Math.round((Date.UTC(g.year + 1, 0, 1) - Date.parse(today + "T00:00:00Z")) / 864e5);
  if (left < 1 || left > 366) return null;      // only while the plan's year is running
  const share = Math.min(1, g.booked / g.target);
  return (
    <Link href="/crm/plan" className="goal-pulse">
      <span className="gp-l">{g.year} goal</span>
      <b>{Math.round(share * 100)}%</b>
      <span className="bar" role="img" aria-label={`${money(g.booked)} of ${money(g.target)}`}><i style={{ width: `${share ? Math.max(4, share * 100) : 0}%` }} /></span>
      <span className="gp-s">{moneyShort(g.booked)} of {moneyShort(g.target).replace(".0", "")}<br />{left} {left === 1 ? "day" : "days"} left</span>
    </Link>
  );
}
