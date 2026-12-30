// Does a guessed website belong to the brand? Used only for "<name>.com" guesses, never for links a creator posted.
import { COMMON_WORD_BRANDS, hasVocabulary, isWord } from "@creatorlens/engine";

const norm = (s: string) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const FOR_SALE = /\b(?:domain (?:is )?(?:for sale|name|may be for sale)|buy this domain|this domain|parked|domain names?|hugedomains|godaddy|sedo|afternic|dan\.com)\b/i;
/** The page a shop's bot protection shows instead of the shop. It says nothing about whose site it is. */
const BOT_WALL = /\b(?:403 forbidden|forbidden|just a moment|access denied|attention required|are you a robot|robot or human|verify you are human|pardon our interruption|request blocked|checking your browser|security check)\b/i;

/** A made-up or unusual name ("Adidas", "Squarespace") almost always owns its .com. An ordinary word ("Shark", "Bear", "Factor") often does not. */
const distinctive = (brand: string) => brand.length >= 5 && !COMMON_WORD_BRANDS.has(brand) && (hasVocabulary() ? !isWord(brand) : brand.length >= 7);

/** `host` is what was guessed; `found` is where it landed and what the page calls itself. */
export function siteFits(name: string, host: string, found: { origin: string; title: string | null; description: string | null }): boolean {
  const brand = norm(name.replace(/\s*\(\?\)\s*$/, "")); if (brand.length < 2) return false;
  let landed = host; try { landed = new URL(found.origin).hostname.replace(/^www\./, ""); } catch { /* keep the guess */ }
  const root = norm(landed.split(".")[0]), text = `${found.title || ""} ${found.description || ""}`.trim();
  if (FOR_SALE.test(text) || FOR_SALE.test(landed)) return false;
  const stem = brand.slice(0, Math.max(4, Math.min(brand.length, 8)));
  if (!root.includes(stem) && !stem.includes(root)) return false;                    // redirected to somebody else: bear.com -> a bank
  if (text && !BOT_WALL.test(text) && norm(text).includes(stem)) return true;        // the page says the name
  return distinctive(brand);                                                         // a bot wall, a silent page or "Home": trust only an unusual name. shark.com is a golfer
}
