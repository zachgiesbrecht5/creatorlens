import { NextResponse, type NextRequest } from "next/server";
import { crmUser } from "@/lib/crm";
import { checkOutreach } from "@/lib/crm-check";

// POST { brand, creator?, email? } -> { level: "stop" | "look" | "clear", lines }. Reads only.
export async function POST(req: NextRequest) {
  const me = await crmUser(); if (!me) return NextResponse.json({ error: "Not for this account" }, { status: 403 });
  const b = await req.json().catch(() => ({}));
  const r = await checkOutreach({ orgId: me.orgId, ownerId: me.ownerId, settings: me.settings }, { brand: String(b.brand || ""), creator: b.creator ? String(b.creator) : null, email: b.email ? String(b.email) : null });
  return "error" in r ? NextResponse.json(r, { status: 400 }) : NextResponse.json(r);
}
