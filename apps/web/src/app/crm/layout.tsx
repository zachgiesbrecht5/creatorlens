import "./crm.css";
import { redirect } from "next/navigation";
import { crmUser } from "@/lib/crm";

export const metadata = { title: "Deals | Sponsorprint" };
export const dynamic = "force-dynamic";

// The house team's deal desk. Anyone else who lands here goes home.
export default async function CrmLayout({ children }: { children: React.ReactNode }) {
  const me = await crmUser();
  if (!me) redirect("/");
  return <div className="crm">{children}</div>;
}
