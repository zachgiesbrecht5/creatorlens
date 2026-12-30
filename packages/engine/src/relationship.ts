// The eight kinds of creator-brand relationship Sponsorprint keeps apart, and the words people see for them.
// Kept separate from confidence on purpose: a gift can be certain and still not be a paid deal.

export type Relationship =
  | "confirmed_paid"          // says ad / sponsored / paid partnership, or carries the platform's own label
  | "disclosed_partnership"   // partner or collab wording; whether it was paid is not stated
  | "affiliate"               // discount code or commission link
  | "gifted"                  // gifted product, hosted stay, PR
  | "ambassador"
  | "commercial_production"   // the creator was commissioned to make something
  | "organic_mention"
  | "unverified";             // looks commercial, not disclosed

export const RELATIONSHIPS: Relationship[] = ["confirmed_paid", "disclosed_partnership", "affiliate", "gifted", "ambassador", "commercial_production", "organic_mention", "unverified"];

export const RELATIONSHIP_LABEL: Record<Relationship, string> = {
  confirmed_paid: "Paid",
  disclosed_partnership: "Partnership, pay not stated",
  affiliate: "Affiliate or code",
  gifted: "Gifted or hosted",
  ambassador: "Ambassador",
  commercial_production: "Commissioned work",
  organic_mention: "Mention",
  unverified: "Not verified",
};

/**
 * The relationship behind a row that was stored before this field existed, worked out from its signal
 * type and evidence. Same words, no rescan. Anything the evidence does not settle stays "unverified".
 */
export function relationshipOf(signalType: string | null | undefined, evidence: string | null | undefined, score = 0): Relationship {
  const sig = String(signalType || ""), ev = String(evidence || "");
  if (/platform label|Instagram label|paid-promotion label/i.test(sig)) return "confirmed_paid";
  if (/commission(?:ed|ing) (?:work|this|piece)|for commissioning/i.test(sig + " " + ev)) return "commercial_production";
  if (/ambassador/i.test(sig + " " + ev)) return "ambassador";
  if (/^Paid - explicit$/.test(sig)) return "confirmed_paid";
  if (/^Paid(?: -| disclosure)/.test(sig)) return "confirmed_paid";                                       // the disclosure is certain even when the brand is not
  if (/\bsponsor(?:ed|ing)\b|brought to you by|presented by|paid (?:partnership|promotion)|#ad\b|#sponsored\b/i.test(ev)) return "confirmed_paid";
  if (/gift|hosted|invited|\bpr\b/i.test(sig) || /\b(?:sent|gifted|supplied|provided) (?:by|from|me|us)\b|for sending|courtesy of/i.test(ev)) return "gifted";
  if (/partner|collab/i.test(sig) || /\bpartner(?:ed|ing|ship)?\b|in collaboration with/i.test(ev)) return "disclosed_partnership";
  if (/Sponsorship/i.test(sig) && score >= 5) return "confirmed_paid";
  if (/affiliate|code/i.test(sig) || /\bcode\b|% ?off|affiliate|commission/i.test(ev)) return "affiliate";
  return "unverified";
}
