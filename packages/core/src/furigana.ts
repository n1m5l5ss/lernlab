// Anki furigana syntax ("食[た]べる", "私[わたし]は 学生[がくせい]です") as ruby, and back to plain text.
// Only a CJK base with a kana or ASCII reading counts, so [sound:…], clozes, math and other brackets stay as written.
import { outsideMath } from './math';

const HAN = '\\p{Script=Han}々〆ヶ';
const KANA = '\\p{Script=Hiragana}\\p{Script=Katakana}ー';
// Optional space (Anki's marker for where the base starts), the base (no tag, space or bracket in it), the [reading].
const FURIGANA = new RegExp(`([ \\u3000]?)([${HAN}${KANA}]+)\\[([^\\[\\]<>&:]+)\\]`, 'gu');
const READING = new RegExp(`^[${KANA}・A-Za-z0-9 .'’\\-]+$`, 'u');
const LEADING_KANA = new RegExp(`^([${KANA}]*)(.+)$`, 'u');
const HAS_HAN = new RegExp(`[${HAN}]`, 'u');

/** Splits a valid `base[reading]` into [kana before the kanji, base, reading]; null when it is not furigana. */
function parts(base: string, reading: string): [string, string, string] | null {
  if (!READING.test(reading.trim())) return null;
  const m = LEADING_KANA.exec(base);
  if (!m || !HAS_HAN.test(m[2])) return null;
  return [m[1], m[2], reading.trim()];
}

function convert(text: string, out: (lead: string, base: string, reading: string) => string): string {
  if (!text.includes('[')) return text;
  return text.replace(FURIGANA, (whole: string, _space: string, base: string, reading: string) => {
    const p = parts(base, reading);
    if (!p) return whole;
    return out(p[0], p[1], p[2]);
  });
}

/** Anki-style furigana in safe HTML as `<ruby>base<rt>reading</rt></ruby>`; math is left alone. */
export function furiganaToRuby(html: string): string {
  if (!html.includes('[')) return html;
  return outsideMath(html, (t) => convert(t, (lead, base, rt) => `${lead}<ruby>${base}<rt>${rt}</rt></ruby>`));
}

/** The same text without the readings: what is typed, spoken, searched and matched. */
export function stripFurigana(text: string): string {
  return convert(text, (lead, base) => lead + base);
}
