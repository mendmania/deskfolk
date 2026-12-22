import type { Language } from '../contracts/domain.ts';
import { words } from '../domain/words.ts';

const ALBANIAN_MARKERS = words(
  /\b(?:përshëndetje|faleminderit|është|janë|porosia|porosinë|nesër|mëngjes|dorëzim|dorëzimin|kutitë|të gjitha|ju lutem|ju lutemi|mirëdita|tungjatjeta|çmimi|oferta|nuk|dhe|për|një|kemi|duhet|duhen|mund|konfirmoni|nisur)\b/giu,
);
const ENGLISH_MARKERS =
  /\b(?:the|and|would|please|thanks|thank you|hello|hi|could|can|will|we|you|our|for|that|this|are|have|what|let me know)\b/gi;

/** Cheap, deterministic language guess between the two supported languages. */
export function detectLanguage(text: string): Language {
  const sq = (text.match(ALBANIAN_MARKERS) ?? []).length + (text.match(/[ëç]/giu) ?? []).length * 0.5;
  const en = (text.match(ENGLISH_MARKERS) ?? []).length;
  return sq > en ? 'sq' : 'en';
}
