// CSV / TSV / Quizlet-style text import, and the CSV that exports write. Header row optional; columns matched by common names.
import type { NormalizedCard } from '../library';

/** RFC 4180-ish parser: quoted fields, doubled quotes, newlines inside quotes.
 *  `lines`, when given, receives the 1-based line each returned row starts on. */
export function parseDelimited(text: string, delim: string, lines?: number[]): string[][] {
  const rows: string[][] = [];
  const starts: number[] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  let line = 1;
  let start = 1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '\n') line++;
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else q = false;
      } else cell += ch;
    } else if (ch === '"' && cell === '') q = true;
    else if (ch === delim) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      starts.push(start);
      start = ++line;
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
    starts.push(start);
  }
  const keep = rows.map((r) => r.some((c) => c.trim()));
  lines?.push(...starts.filter((_, i) => keep[i]));
  return rows.filter((_, i) => keep[i]);
}

export function detectDelimiter(text: string): string {
  const first = text.split(/\r?\n/).find((l) => l.trim() && !l.startsWith('#')) ?? '';
  if (first.includes('\t')) return '\t';
  const count = (c: string) => first.split(c).length - 1;
  return count(';') > count(',') ? ';' : ',';
}

const COLUMNS: Record<string, string[]> = {
  front: ['front', 'term', 'question', 'word', 'target', 'prompt', 'expression', 'vocab', 'q'],
  back: ['back', 'definition', 'answer', 'meaning', 'translation', 'a', 'english'],
  example: ['example', 'sentence', 'context', 'example sentence'],
  exampleTranslation: [
    'example translation',
    'example_translation',
    'sentence meaning',
    'sentencemeaning',
    'sentence translation',
  ],
  explanation: ['explanation', 'grammar', 'rule', 'why', 'rationale'],
  notes: ['notes', 'note', 'hint', 'extra'],
  mnemonic: ['mnemonic', 'mnemonics', 'memory aid'],
  image: ['image', 'picture', 'img'],
  imageAlt: ['image_alt', 'image alt', 'image description', 'alt text'],
  audio: ['audio', 'sound'],
  video: ['video', 'gif', 'clip'],
  category: ['category', 'group by', 'class', 'gender', 'article', 'group'],
  tags: ['tags', 'tag', 'labels'],
  subdeck: ['deck', 'subdeck', 'chapter', 'section', 'topic'],
  group: ['lesson', 'unit'],
  rank: ['rank', 'frequency', 'order', '#'],
  reading: ['reading', 'pronunciation', 'furigana', 'romanization', 'ipa'],
  exampleReading: ['example_reading', 'example reading', 'sentence_reading', 'sentence reading', 'sentencereading'],
  sourceId: ['id', 'guid'],
  type: ['type', 'card type', 'kind'],
  choices: ['choices', 'options'],
  correct: ['correct', 'correct answer', 'correct answers'],
  steps: ['steps', 'sequence'],
  altAnswers: ['alt_answers', 'alt answers', 'alternatives', 'also accept'],
  variants: ['variants', 'question variants', 'variant questions', 'other questions'],
  corrections: ['corrections', 'misconceptions', 'wrong choice feedback', 'choice feedback'],
  keyPoints: ['key_points', 'key points', 'keypoints'],
  twin: ['twin', 'compare with', 'compare_with'],
  requires: ['requires', 'prerequisites', 'learn first'],
  keyTerms: ['key_terms', 'key terms', 'keyterms'],
  workedSteps: ['worked_steps', 'worked steps', 'solution steps'],
  case: ['case', 'scenario', 'vignette'],
  graph: ['graph', 'plot'],
  tolerance: ['tolerance', 'tol'],
  code: ['code', 'snippet', 'source code'],
  codeLang: ['code_lang', 'code language', 'programming language'],
  occlusion: ['occlusion', 'occlusion box'],
  occlusionGroup: ['occlusion_group', 'occlusion group'],
  occlusionMode: ['occlusion_mode', 'occlusion mode'],
  extra: [],
};

/** Every card field the CSV reader knows, with the column names it accepts (the first is the usual one). */
export const CSV_FIELD_NAMES: Readonly<Record<string, readonly string[]>> = COLUMNS;

export function csvToCards(text: string): {
  cards: NormalizedCard[];
  /** The 1-based line in the file each card starts on. */
  lines: number[];
  columns: Record<string, number>;
  header: boolean;
} {
  const clean = text.replace(/^﻿/, '');
  const delim = detectDelimiter(clean);
  const starts: number[] = [];
  let quoted = false;
  // Comment lines become empty lines, so line numbers still match the file.
  const rows = parseDelimited(
    clean
      .split(/\r?\n/)
      .map((l) => {
        // Not inside a quoted cell: a line of code there may start with # (a Python comment).
        const comment = !quoted && l.startsWith('#');
        if (!comment && (l.match(/"/g)?.length ?? 0) % 2) quoted = !quoted;
        return comment ? '' : l;
      })
      .join('\n'),
    delim,
    starts,
  );
  if (!rows.length) return { cards: [], lines: [], columns: {}, header: false };
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const columns: Record<string, number> = {};
  for (const [key, names] of Object.entries(COLUMNS)) {
    const idx = head.findIndex((h) => names.includes(h));
    if (idx >= 0) columns[key] = idx;
  }
  const header = 'front' in columns || 'back' in columns || Object.keys(columns).length >= 2;
  if (!header) {
    columns.front = 0;
    columns.back = 1;
  }
  if (header && !('front' in columns)) columns.front = [0, 1].find((i) => !Object.values(columns).includes(i)) ?? 0;
  if (header && !('back' in columns))
    columns.back = [1, 0, 2].find((i) => !Object.values(columns).includes(i) && i !== columns.front) ?? 1;
  const body = header ? rows.slice(1) : rows;
  const lines = header ? starts.slice(1) : starts;
  const get = (r: string[], k: string) => (k in columns ? (r[columns[k]] ?? '').trim() : '');
  // A row with a back but no front is kept, so the import report can name it; a row with neither is not a card.
  const all = body.map((r) => {
    const reading = get(r, 'reading');
    const exampleReading = get(r, 'exampleReading');
    return {
      sourceId: get(r, 'sourceId') || undefined,
      front: get(r, 'front'),
      back: get(r, 'back'),
      example: get(r, 'example') || undefined,
      exampleTranslation: get(r, 'exampleTranslation') || undefined,
      explanation: get(r, 'explanation') || undefined,
      notes: get(r, 'notes') || undefined,
      image: get(r, 'image') || undefined,
      imageAlt: get(r, 'imageAlt') || undefined,
      audio: get(r, 'audio') || undefined,
      video: get(r, 'video') || undefined,
      category: get(r, 'category') || undefined,
      tags: get(r, 'tags') ? get(r, 'tags').split(/[\s,;]+/) : [],
      subdeck: get(r, 'subdeck') || undefined,
      group: get(r, 'group') || undefined,
      rank: Number(get(r, 'rank')) || undefined,
      extra:
        reading || exampleReading
          ? { ...(reading && { reading }), ...(exampleReading && { exampleReading }) }
          : undefined,
      type: get(r, 'type') || undefined,
      choices: get(r, 'choices') || undefined,
      correct: get(r, 'correct') || undefined,
      steps: get(r, 'steps') || undefined,
      altAnswers: get(r, 'altAnswers') || undefined,
      variants: get(r, 'variants') || undefined,
      corrections: get(r, 'corrections') || undefined,
      keyPoints: get(r, 'keyPoints') || undefined,
      twin: get(r, 'twin') || undefined,
      requires: get(r, 'requires') || undefined,
      keyTerms: get(r, 'keyTerms') || undefined,
      workedSteps: get(r, 'workedSteps') || undefined,
      mnemonic: get(r, 'mnemonic') || undefined,
      case: get(r, 'case') || undefined,
      graph: get(r, 'graph') || undefined,
      tolerance: get(r, 'tolerance') || undefined,
      code: 'code' in columns ? r[columns.code] || undefined : undefined, // untrimmed: indentation matters
      codeLang: get(r, 'codeLang') || undefined,
      occlusion: get(r, 'occlusion') || undefined,
      occlusionGroup: get(r, 'occlusionGroup') || undefined,
      occlusionMode: get(r, 'occlusionMode') || undefined,
    } as NormalizedCard;
  });
  const keep = all.map((c) => !!(c.front || c.back));
  return { cards: all.filter((_, i) => keep[i]), lines: lines.filter((_, i) => keep[i]), columns, header };
}

/** CSV columns LernLab writes: every card field a spreadsheet can hold, named so `csvToCards` reads them back. */
const CSV_COLUMNS: [string, (c: NormalizedCard) => string | number | undefined][] = [
  ['front', (c) => c.front],
  ['back', (c) => c.back],
  ['alt_answers', (c) => c.altAnswers],
  ['variants', (c) => c.variants],
  ['example', (c) => c.example],
  ['example translation', (c) => c.exampleTranslation],
  ['explanation', (c) => c.explanation],
  ['notes', (c) => c.notes],
  ['mnemonic', (c) => c.mnemonic],
  ['category', (c) => c.category],
  ['tags', (c) => (c.tags ?? []).join(' ')],
  ['type', (c) => c.type],
  ['choices', (c) => c.choices],
  ['correct', (c) => c.correct],
  ['corrections', (c) => c.corrections],
  ['key_points', (c) => c.keyPoints],
  ['twin', (c) => c.twin],
  ['requires', (c) => c.requires],
  ['key_terms', (c) => c.keyTerms],
  ['worked_steps', (c) => c.workedSteps],
  ['case', (c) => c.case],
  ['graph', (c) => c.graph],
  ['steps', (c) => c.steps],
  ['tolerance', (c) => c.tolerance],
  ['code', (c) => c.code],
  ['code_lang', (c) => c.codeLang],
  ['occlusion', (c) => c.occlusion],
  ['occlusion_group', (c) => c.occlusionGroup],
  ['occlusion_mode', (c) => c.occlusionMode],
  ['image', (c) => c.image],
  ['image_alt', (c) => c.imageAlt],
  ['audio', (c) => c.audio],
  ['video', (c) => c.video],
  ['deck', (c) => c.subdeck],
  ['lesson', (c) => c.group],
  ['rank', (c) => c.rank],
  ['reading', (c) => c.extra?.reading],
  ['example_reading', (c) => c.extra?.exampleReading],
  ['id', (c) => c.sourceId],
];

/** Quote a cell when it holds a separator, a quote or a line break, or starts like a # comment line. */
const csvCell = (v: string | number | undefined) => {
  const s = String(v ?? '');
  return /^#|[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Cards as a CSV that `csvToCards` reads back to the same cards. */
export function cardsToCsv(cards: NormalizedCard[]): string {
  const lines = [CSV_COLUMNS.map(([name]) => name).join(',')];
  for (const c of cards) lines.push(CSV_COLUMNS.map(([, get]) => csvCell(get(c))).join(','));
  return `${lines.join('\n')}\n`;
}

/** Quizlet-style paste: custom separators between term/definition and between cards. */
export function pastedToCards(text: string, fieldSep = '\t', cardSep = '\n'): NormalizedCard[] {
  const cards = text
    .split(cardSep === '\n' ? /\r?\n/ : cardSep)
    .map((c) => c.trim())
    .filter(Boolean);
  return cards
    .map((c) => {
      const i = c.indexOf(fieldSep);
      return i < 0
        ? { front: c, back: '' }
        : { front: c.slice(0, i).trim(), back: c.slice(i + fieldSep.length).trim() };
    })
    .filter((c) => c.front);
}
