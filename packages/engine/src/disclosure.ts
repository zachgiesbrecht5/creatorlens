// "This is an advertisement", said in other languages and in other letters. Shared by both second-generation detectors.
//
// Creators outside the English-speaking world disclose in their own words, often because their law tells them which word
// to use: "Anzeige" in Germany, "Reklam" in Sweden, "PR" or "提供" in Japan, "광고" in Korea, "Реклама" in Russia.

const words = (t: string, re: RegExp) => (t.toLowerCase().match(re) || []).length;
const FRENCH = /(?<![a-zà-ÿ])(?:le|la|les|des|du|une|est|avec|pour|dans|sur|mon|ma|mes|nous|vous|c['’]est|j['’]ai|merci|cette|ces|très|et|ce|au|aux|qui|que)(?![a-zà-ÿ])/g;
const KANA = /[\u3040-\u30ff]/, HANGUL = /[\uac00-\ud7af]/, CYRILLIC = /[\u0400-\u04ff]/, HAN = /[\u4e00-\u9fff]/;

/** Words that open a post, before a stroke, a colon or the end of the line: "Anzeige // …", "Reklam | …", "Werbung:". */
const OPENERS = "anzeige|werbung|reklame?|reklama|reclame|advertentie|annonse|annons|publicidad|publicidade|pubblicit[àa]|publicit[ée]|publi|mainos|hirdet[ée]s|iklan|wsp[óo][łl]praca(?:\\s+reklamowa)?|spolupr[áa]ce|i[şs]\\s?birli[ğg]i|kaupallinen\\s+yhteisty[öo]|betalt\\s+(?:samarbete|samarbeid|samarbejde)|materia[łl]\\s+reklamowy|gesponsert|patrocinado|sponsorizzato|sponsoris[ée]";
const AFTER = "(?=[|/:•·*–—.)\\]】-]|\\n|$)";
const PLAIN: { re: RegExp; when?: (t: string) => boolean }[] = [
  { re: new RegExp(`(?:^|\\n)[^\\S\\n]*[#*[(【]?\\s*(?:ad\\s*\\/\\s*)?(?:${OPENERS})\\s*(?:\\/\\s*ad\\s*)?${AFTER}`, "gi") },
  { re: new RegExp(`(?:^|\\n)[^\\S\\n]*[#*[(【]?\\s*pub\\s*${AFTER}`, "gi"), when: (t) => words(t, FRENCH) >= 3 },      // French for an ad, English for a pub
  { re: new RegExp(`(?:^|\\n)[^\\S\\n]*[#*[(【]?\\s*annonce\\s*${AFTER}`, "gi"), when: (t) => words(t, FRENCH) < 3 },   // Danish for an ad, French for an announcement
  { re: /(?:^|\n)[^\S\n]*[#*[(]?\s*adv\s*(?=[|/:•·])/gi },
  { re: /#(?:anzeige|werbung|reklame?|reklama|reclame|advertentie|annonce|annonse|annons|publicidade?|publi|publipost|publicit[ée]|adv|prodottofornito\w*|parceriapaga|colaboraci[óo]npagada|collaborationcommerciale|partenariatr[ée]mun[ée]r[ée]|betaaldesamenwerking|samenwerking|kooperation|betaltsamarbete|betaltsamarbeid|betaltsamarbejde|wsp[óo][łl]pracareklamowa|i[şs]birli[ğg]i)(?![a-z0-9_à-ÿ])/gi },
  { re: /#pub(?![a-z0-9_])/gi, when: (t) => words(t, FRENCH) >= 3 },
  { re: /\bbetalt\s+(?:samarbete|samarbeid|samarbejde)\b/gi },
  { re: /#(?:PR|プロモーション|タイアップ|広告|案件|提供)(?![A-Za-z0-9_])/gi, when: (t) => KANA.test(t) },
  { re: /(?:^|\n)[^\S\n]*[【[［(（]?\s*(?:PR(?=\s*[】\]］)）:：|｜/／]|\s+[^\x00-\x7f]|[\u3040-\u30ff\u4e00-\u9fff]|\s*(?:\n|$))|(?:広告|プロモーション|タイアップ|提供|協賛)(?=\s*[】\]］)）:：|｜/／]|\s*(?:\n|$)))/g, when: (t) => KANA.test(t) },
  { re: /(?:^|\n|#|[[(【])[^\S\n]*(?:유료\s?광고(?:\s?포함)?|광고|협찬|제작\s?지원)(?=[\s\])#:|,./]|$)/g, when: (t) => HANGUL.test(t) && !/내돈내산|광고\s*(?:아님|아니|아닙)/.test(t) },
  { re: /(?:^|\n|#)[^\S\n]*(?:на правах рекламы|реклама)(?![\u0400-\u04ff])/gi, when: (t) => CYRILLIC.test(t) },
  { re: /(?:^|\n|#)[^\S\n]*(?:إعلان|اعلان)(?=\s*[|:：()\-–—]|\s*(?:\n|$))/g },
  { re: /(?:^|\n|#)[^\S\n]*(?:业配|業配|广告|廣告|合作推广|合作推廣)(?=[\s:：|｜#]|$)/g, when: (t) => HAN.test(t) && !KANA.test(t) },
];
/** "Unbezahlte Werbung", "obetald reklam": the label the law asks for when nobody paid. */
const UNPAID = /\b(?:unbezahlte?|unbeauftragte?|unpaid|onbetaald|obetald|ubetalt|non\s+(?:pay|r[ée]mun[ée]r)[ée]e?|no\s+(?:pagad|remunerad)[oa]|n[ãa]o\s+pag[oa]|selbst\s?(?:ge|be)(?:kauft|zahlt)|selbstgekauft|zelf\s?gekocht)\b/i;

/** Where a caption or description says "advertisement" in another language. */
export function foreignAds(text: string): { s: number; e: number; text: string }[] {
  const out: { s: number; e: number; text: string }[] = [];
  for (const { re, when } of PLAIN) {
    if (when && !when(text)) continue;
    for (const m of text.matchAll(re)) {
      const lead = m[0].length - m[0].trimStart().length, s = m.index! + lead, e = m.index! + m[0].trimEnd().length;
      if (UNPAID.test(text.slice(Math.max(0, s - 24), e + 30).split("\n").find((l) => l.includes(m[0].trim())) || "")) continue;
      if (!out.some((o) => Math.abs(o.s - s) < 3)) out.push({ s, e, text: m[0].trim() });
    }
  }
  return out.sort((a, b) => a.s - b.s);
}

/** Who provided it, in Japanese: "提供：Rokid", "PR Northwind様から…". Only names in Latin letters can be filed. */
export function japaneseSponsor(text: string): { name: string; s: number; e: number } | null {
  if (!KANA.test(text)) return null;
  const m = text.match(/(?:^|\n)[^\S\n]*[【[［(（]?\s*(?:提供|PR|協賛|スポンサー)\s*[】\]］)）]?\s*[:：|｜/／]?\s*([A-Za-z0-9][A-Za-z0-9 .&'’+-]{1,38}?)(?=\s*(?:様|さん|さま|社|株式会社|[、。\n（(【|｜]|$|[\u3040-\u30ff\u4e00-\u9fff]))/);
  if (!m) return null;
  const s = m.index! + m[0].lastIndexOf(m[1]); return { name: m[1].trim(), s, e: s + m[1].length };
}

/** Letters dressed up as pictures ("𝗮𝗱", "ａｄ", "ⓐⓓ") back to plain ones. Other symbols stay as they are. */
export const plainLetters = (s: string) => s.replace(/[\u{1D400}-\u{1D7FF}\uFF01-\uFF5E\u24B6-\u24E9]/gu, (c) => c.normalize("NFKC"));

/** Someone to do it with, not someone who pays: #yogapartner, #runningpartner. "Darryring" and "Smoothie King" only end like one. */
const WITH = /^(?:yoga|tennis|golf|pickleball|padel|squash|badminton|chess|poker|ski|surf|swim|run|bike|walk|dance|gym|workout|lab|desk|pen|life|crime|prayer|bible|book|study|sleep|snack|coffee|lunch|dinner|brunch|date|road ?trip|travel|adventure|accountability|language|writing)$/;
export function isActivity(stem: string, isWord: (w: string) => boolean): boolean {
  if (WITH.test(stem)) return true;
  if (!/^[a-z]{3,}ing$/.test(stem) || !isWord(stem)) return false;
  const root = stem.slice(0, -3); return root.length >= 3 && (isWord(root) || isWord(root + "e") || (/(.)\1$/.test(root) && isWord(root.slice(0, -1))));
}
/** "#YourTrustedMobilePartner": a slogan, not a name. */
export const isSlogan = (stem: string) => /^(?:your|ur)(?:trusted|reliable|local|official|favou?rite|best|perfect|ideal|goto|onestop|number|creative|digital|growth|business|travel|fitness|fashion|dream|financial|health|wellness|beauty)[a-z]*$/.test(stem);
