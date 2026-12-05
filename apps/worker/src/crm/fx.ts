// The Bank of Canada's daily US dollar rate, kept in the CRM settings so totals can also be shown in Canadian dollars.
// Refreshed twice a day; if the bank can't be reached the last rate stays.
import { type Ctx, saveSettings, log } from "./store";

export async function refreshFx(ctx: Ctx): Promise<void> {
  const have = ctx.settings.usdcad as { rate?: number; at?: string } | undefined;
  if (have?.rate && have.at && Date.now() - new Date(have.at).getTime() < 12 * 3600e3) return;
  try {
    const r = await fetch("https://www.bankofcanada.ca/valet/observations/FXUSDCAD/json?recent=1", { signal: AbortSignal.timeout(8000) });
    if (!r.ok) return;
    const o = ((await r.json()) as any)?.observations?.[0];
    const rate = Number(o?.FXUSDCAD?.v ?? o?.FXUSDCAD);
    if (!(rate > 1 && rate < 2)) return;
    await saveSettings(ctx, { usdcad: { rate, day: String(o.d || ""), at: new Date().toISOString() } });
    log("fx", `1 USD = ${rate} CAD (${o.d})`);
  } catch { /* keep the last one */ }
}
