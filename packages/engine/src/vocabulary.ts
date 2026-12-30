// Loads the English dictionary the second Instagram detector uses to tell a stripped handle ("pergolux_us",
// "vilebrequin") from an ordinary word. Node only: imported by the worker and by tests, never by the web app.

import { createRequire } from "node:module";
import { hasVocabulary, setVocabulary } from "./brand-names";

/** Word frequency bands 10 to 60 of the SCOWL lists: common to moderately rare words, about 80,000 of them. */
const BANDS = /^english(?:\/(?:american|british|canadian|australian))?\/(?:10|20|35|40|50|55|60)$/;

/** Returns the number of words loaded; 0 when the dictionary package is missing, in which case bare handles are not claimed. */
export function loadVocabulary(from: string = import.meta.url): number {
  if (hasVocabulary()) return -1;
  try {
    const lists = createRequire(from)("wordlist-english") as Record<string, string[]>;
    const words: string[] = [];
    for (const k of Object.keys(lists)) if (BANDS.test(k)) for (const w of lists[k]) words.push(w);
    return setVocabulary(words);
  } catch { return 0; }
}
