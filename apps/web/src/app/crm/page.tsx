import { Suspense } from "react";
import { redirect } from "next/navigation";
import { crmUser, loadCrm, usdCad } from "@/lib/crm";
import { Board } from "@/components/crm/Board";
import { Unmatched } from "@/components/crm/Unmatched";
import { CrmTop } from "@/components/crm/bits";

// The deals page: what the inbox couldn't place, then every deal under the stage it's in. What needs someone is on Today.
export default async function DealsPage() {
  const me = await crmUser(); if (!me) redirect("/");
  const data = await loadCrm(me);
  return (
    <>
      <CrmTop tab="deals" status={data.status} />
      {me.admin && data.status.mailNote && <div className="crm-note">{data.status.mailNote}</div>}
      {me.admin && data.status.sheetsNote && <div className="crm-note">{data.status.sheetsNote}</div>}
      {me.admin && <Unmatched names={data.status.unmatched} creators={data.creators} />}
      <Suspense><Board deals={data.deals} pending={data.pending} people={data.people} creators={data.creators} me={{ id: me.id, admin: me.admin }} fx={usdCad(me).rate} /></Suspense>
    </>
  );
}
