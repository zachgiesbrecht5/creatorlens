import { NextResponse, type NextRequest } from "next/server";
import { profileFromKey } from "@/lib/api-key";
import { checkOutreach, houseOf } from "@/lib/crm-check";

// GET /api/v1/check?brand=<name>&creator=<handle or roster name>&email=<address>
// Run this before drafting anything new. "stop": don't draft it. "look": read the lines first. "clear": nothing on file.
// Looks at the roster, signed exclusivity, live conversations, the outreach log, scheduled and saved drafts, and bounced addresses.
export async function GET(req: NextRequest) {
  const profile = await profileFromKey(req); if (!profile) return NextResponse.json({ error: "Missing or invalid API key" }, { status: 401 });
  const house = await houseOf(profile.org_id); if (!house) return NextResponse.json({ error: "The outreach check is only set up for the house team" }, { status: 403 });
  const q = req.nextUrl.searchParams; const r = await checkOutreach(house, { brand: String(q.get("brand") || ""), creator: q.get("creator"), email: q.get("email") });
  return "error" in r ? NextResponse.json(r, { status: 400 }) : NextResponse.json(r);
}
