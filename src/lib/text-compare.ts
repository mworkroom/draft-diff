import type { Comparison, Mark } from './compare';

export interface CopyFormat { fontFamily: string; fontSizePt: number; lineSpacing: number; firstLineIndentCm: number; paragraphAfterPt: number }
export type CopyLanguage = 'english' | 'korean';
export interface TextPart { text: string; changed: boolean }
export const DEFAULT_COPY_FORMAT: CopyFormat = { fontFamily: 'Times New Roman', fontSizePt: 12, lineSpacing: 1.5, firstLineIndentCm: 1.27, paragraphAfterPt: 12 };
export const FORMAT_STORAGE_KEY = 'draftdiff.text-format.v1';
const KOREAN_COPY_FORMAT: CopyFormat = { ...DEFAULT_COPY_FORMAT, fontFamily: 'Malgun Gothic', fontSizePt: 10, lineSpacing: 1.15 };
const FORMAT_STORAGE_KEYS: Record<CopyLanguage, string> = {
  english: 'draftdiff.text-format.english.v2',
  korean: 'draftdiff.text-format.korean.v2',
};
const LEGACY_FORMAT_STORAGE_KEYS: Record<CopyLanguage, string> = {
  english: FORMAT_STORAGE_KEY,
  korean: 'draftdiff.text-format.korean.v1',
};

export function validCopyFormat(value: unknown): value is CopyFormat {
  if (!value || typeof value !== 'object') return false;
  const format = value as CopyFormat;
  return typeof format.fontFamily === 'string' && /^[\p{L}\p{N} _-]{1,80}$/u.test(format.fontFamily)
    && Number.isFinite(format.fontSizePt) && format.fontSizePt >= 8 && format.fontSizePt <= 72
    && Number.isFinite(format.lineSpacing) && format.lineSpacing >= 1 && format.lineSpacing <= 3
    && Number.isFinite(format.firstLineIndentCm) && format.firstLineIndentCm >= 0 && format.firstLineIndentCm <= 10
    && Number.isFinite(format.paragraphAfterPt) && format.paragraphAfterPt >= 0 && format.paragraphAfterPt <= 72;
}

function readCopyFormat(key: string, defaults: CopyFormat): CopyFormat | undefined {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    // Add new fields without resetting previously saved copy preferences.
    if (value && typeof value === 'object') {
      const migrated = { firstLineIndentCm: defaults.firstLineIndentCm, paragraphAfterPt: defaults.paragraphAfterPt, ...value };
      if (validCopyFormat(migrated)) return migrated;
    }
  } catch { /* Storage can be unavailable; copying still works with defaults. */ }
}

function normalizeFontFamily(fontFamily: string): string {
  const compact = fontFamily.normalize('NFC').toLowerCase().replace(/\s+/g, '');
  return compact === '맑은고딕' ? 'malgungothic' : compact;
}

export function loadCopyFormat(language: CopyLanguage = 'english'): CopyFormat {
  const defaults = language === 'korean' ? KOREAN_COPY_FORMAT : DEFAULT_COPY_FORMAT;
  const saved = readCopyFormat(FORMAT_STORAGE_KEYS[language], defaults);
  if (saved) return saved;

  const legacy = readCopyFormat(LEGACY_FORMAT_STORAGE_KEYS[language], defaults);
  if (!legacy) return { ...defaults };

  // The original setting was shared across languages. Repair an earlier preset
  // that inherited the other language's stock typography.
  const otherDefaults = language === 'korean' ? DEFAULT_COPY_FORMAT : KOREAN_COPY_FORMAT;
  if (normalizeFontFamily(legacy.fontFamily) === normalizeFontFamily(otherDefaults.fontFamily)
      && legacy.fontSizePt === otherDefaults.fontSizePt && legacy.lineSpacing === otherDefaults.lineSpacing) {
    return { ...defaults, firstLineIndentCm: legacy.firstLineIndentCm, paragraphAfterPt: legacy.paragraphAfterPt };
  }
  return legacy;
}

export function saveCopyFormat(language: CopyLanguage, format: CopyFormat): void {
  if (!validCopyFormat(format)) return;
  try { localStorage.setItem(FORMAT_STORAGE_KEYS[language], JSON.stringify(format)); } catch { /* Optional preference storage. */ }
}

const letter = /\p{L}/u;
const hangul = /\p{Script=Hangul}/u;

function countLanguageLetters(text: string) {
  let letters = 0;
  let koreanLetters = 0;
  for (const character of text.normalize('NFC')) {
    if (!letter.test(character)) continue;
    letters++;
    if (hangul.test(character)) koreanLetters++;
  }
  return { letters, koreanLetters };
}

export function detectCopyLanguage(before: string, after: string): CopyLanguage {
  const revised = countLanguageLetters(after);
  let sample = revised;
  // A short edit or heading may have less evidence than the original text.
  if (revised.letters < 12) {
    const original = countLanguageLetters(before);
    if (original.letters > revised.letters) sample = original;
  }
  // Allow English names in Korean prose and isolated Korean names in English prose.
  return sample.koreanLetters > 0 && sample.koreanLetters >= sample.letters * 0.35 ? 'korean' : 'english';
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const words = new Intl.Segmenter(undefined, { granularity: 'word' });
const isLetter = (text: string) => /[\p{L}\p{N}]/u.test(text);

export function countText(text: string) {
  let characterCount = 0;
  let wordCount = 0;
  for (const _ of graphemes.segment(text)) characterCount++;
  for (const segment of words.segment(text)) {
    if (segment.isWordLike) wordCount++;
  }
  return { characterCount, wordCount };
}

/** Zero-width deletions use a surviving character, without adding text. */
export function afterTextMarks(text: string, comparison: Comparison): Mark[] {
  const marks = [...comparison.after];
  const letters = Array.from(graphemes.segment(text)).filter(part => isLetter(part.segment));
  const contentEnd = text.trimEnd().length;
  for (const change of comparison.changes) {
    if (!change.before || change.after) continue;
    const position = change.afterStart;
    // A trailing whitespace deletion has no visible text to mark in After.
    if (position >= contentEnd && change.preview.trim() === '') continue;
    let low = 0, high = letters.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (letters[middle].index < position) low = middle + 1;
      else high = middle;
    }
    const target = letters[low]?.index === position ? letters[low] : letters[low - 1] ?? letters[low];
    if (target) marks.push({ start: target.index, end: target.index + target.segment.length, change: change.id });
  }
  return marks.sort((a, b) => a.start - b.start || a.end - b.end);
}

/** Merge intersecting ranges once; preview and clipboard share these slices. */
export function textParts(text: string, marks: Mark[]): TextPart[] {
  const ranges: { start: number; end: number }[] = [];
  for (const mark of [...marks].sort((a, b) => a.start - b.start)) {
    const start = Math.max(0, mark.start), end = Math.min(text.length, mark.end);
    if (end <= start) continue;
    const last = ranges.at(-1);
    if (last && start <= last.end) last.end = Math.max(last.end, end);
    else ranges.push({ start, end });
  }
  const parts: TextPart[] = [];
  let offset = 0;
  for (const range of ranges) {
    if (offset < range.start) parts.push({ text: text.slice(offset, range.start), changed: false });
    parts.push({ text: text.slice(range.start, range.end), changed: true });
    offset = range.end;
  }
  if (offset < text.length) parts.push({ text: text.slice(offset), changed: false });
  return parts;
}

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export function highlightedHtml(parts: TextPart[], format: CopyFormat, language: CopyLanguage = 'english'): string {
  if (!validCopyFormat(format)) throw new Error('Choose a font name, size 8–72 pt, line spacing 1–3, first-line indent 0–10 cm, and paragraph spacing 0–72 pt.');
  const lang = language === 'korean' ? 'ko-KR' : 'en-US';
  const fontFamily = escapeHtml(format.fontFamily);
  const wordFont = language === 'korean' ? `mso-fareast-font-family:'${fontFamily}'` : 'mso-ansi-language:EN-US';
  const font = `font-family:'${fontFamily}';font-size:${format.fontSizePt}pt;${wordFont}`;
  const lineHeight = Number((format.lineSpacing * 100).toFixed(10));
  const content = parts.map(part => {
    // Preserve spaces and tabs as their original code points. Word's HTML
    // importer understands mso-spacerun and mso-tab-count; no NBSP substitution.
    const escaped = escapeHtml(part.text).replace(/ +/g, value => `<span style="mso-spacerun:yes">${value}</span>`)
      .replace(/\t/g, '<span style="mso-tab-count:1">\t</span>').replace(/\r\n|\r|\n/g, '<br>');
    return part.changed ? `<span style="color:#ff0000">${escaped}</span>` : escaped;
  }).join('');
  // Word collapses spaces in a normal paragraph, even with white-space and
  // mso-spacerun. A PRE context preserves actual U+0020 characters; the inner
  // paragraph supplies Word's font and proportional line-spacing properties.
  return `<html lang="${lang}"><head><meta charset="utf-8"></head><body lang="${lang}"><!--StartFragment--><pre lang="${lang}" style="margin:0;white-space:pre-wrap"><p lang="${lang}" style="margin:0 0 ${format.paragraphAfterPt}pt;${font};line-height:${lineHeight}%;text-indent:${format.firstLineIndentCm}cm;mso-line-height-rule:auto;white-space:pre-wrap"><span lang="${lang}" style="${font}">${content}</span></p></pre><!--EndFragment--></body></html>`;
}

export async function copyHighlightedText(text: string, parts: TextPart[], format: CopyFormat, language: CopyLanguage = 'english'): Promise<void> {
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    throw new Error('Formatted copying is unavailable. Open DraftDiff in Chrome using HTTPS or localhost.');
  }
  await navigator.clipboard.write([new ClipboardItem({
    'text/html': new Blob([highlightedHtml(parts, format, language)], { type: 'text/html' }),
    'text/plain': new Blob([text], { type: 'text/plain' }),
  })]);
}
