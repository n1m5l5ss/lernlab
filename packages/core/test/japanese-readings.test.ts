// Japanese cards: furigana in the sentence and the readings (Reading, SentenceReading) from Anki, CSV and .lernpack.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipSync } from 'fflate';
import { cleanupTempDir } from './test-utils';

const dir = mkdtempSync(join(tmpdir(), 'lernlab-jp-'));
process.env.LERNLAB_DATA = dir;
const { installNodeHost, openRaw } = await import('@lernlab/storage-sqlite');
installNodeHost();
const { importFile, importFromAnki } = await import('../src/importer');
const { exportDeck } = await import('../src/exporter');
const { getDb } = await import('../src/db');
const { introduce, itemsByIds } = await import('../src/learn');
after(() => cleanupTempDir(dir));

const SENTENCE = '私[わたし]は 学生[がくせい]です。';
const note = (over: Record<string, string> = {}, noteId = 501) => ({
  noteId,
  modelName: 'Japanese',
  tags: [],
  cards: [noteId * 10],
  fields: Object.fromEntries(
    Object.entries({
      Expression: '学生',
      Meaning: 'student',
      reading: 'がくせい', // lower case on purpose
      Sentence: SENTENCE,
      SentenceMeaning: 'I am a student.',
      SentenceReading: 'Watashi wa gakusei desu.',
      ...over,
    }).map(([k, value], order) => [k, { value, order }]),
  ),
});
const anki = (notes: ReturnType<typeof note>[]) => ({
  notesInDeck: async () => notes,
  cardDecks: async () => ({}),
  mediaFile: async () => null,
});
const extraOf = (row: Record<string, unknown>) => JSON.parse(String(row.extra)) as Record<string, string>;
const rows = () => getDb().prepare('SELECT * FROM items ORDER BY id').all() as Record<string, string | number>[];

test('live Anki import keeps SentenceReading and a Reading field of any case; the sentence keeps its brackets', async () => {
  const r = await importFromAnki(anki([note()]), 'Japanese Tier 1');
  assert.equal(r.added, 1);
  const [row] = rows();
  assert.deepEqual(extraOf(row), { reading: 'がくせい', exampleReading: 'Watashi wa gakusei desu.' });
  assert.equal(row.sentence_html, SENTENCE); // converted when shown, so stored cards need no migration
  assert.equal(row.sentence, '私は学生です。'); // plain text: typed, spoken and searched without the readings
});

test('importing the same deck again fills in new readings, keeps progress and adds no card', async () => {
  const before = rows()[0];
  getDb().prepare("UPDATE items SET extra = '{}'").run(); // a card imported before readings were kept
  introduce(Number(before.id));
  getDb()
    .prepare('UPDATE srs SET due = ?, card = ? WHERE item_id = ?')
    .run('2030-01-01T00:00:00.000Z', '{"stability":42}', before.id);
  const r = await importFromAnki(anki([note()]), 'Japanese Tier 1');
  assert.equal(r.updated, 1);
  assert.equal(r.added, 0);
  assert.equal(rows().length, 1);
  const srs = getDb().prepare('SELECT * FROM srs WHERE item_id = ?').get(before.id)!;
  assert.equal(srs.card, '{"stability":42}');
  assert.equal(srs.due, '2030-01-01T00:00:00.000Z');
  // Items reach the app with the readings in extra and a plain sentence.
  const item = itemsByIds([Number(before.id)])[Number(before.id)];
  assert.equal(item.extra.exampleReading, 'Watashi wa gakusei desu.');
  assert.equal(item.sentence, '私は学生です。');
});

/** A legacy Anki collection (.apkg) whose note type has the Japanese fields. */
function apkg(): Uint8Array {
  const file = join(dir, `col-${Math.random()}.db`);
  const db = openRaw(file);
  db.exec(`CREATE TABLE col (models TEXT, decks TEXT);
    CREATE TABLE notes (id INTEGER PRIMARY KEY, mid INTEGER, tags TEXT, flds TEXT);
    CREATE TABLE cards (id INTEGER PRIMARY KEY, nid INTEGER, did INTEGER, ord INTEGER);`);
  const names = ['Expression', 'Meaning', 'Reading', 'Sentence', 'SentenceMeaning', 'SentenceReading'];
  db.prepare('INSERT INTO col VALUES (?, ?)').run(
    JSON.stringify({ 7: { id: 7, flds: names.map((name, ord) => ({ name, ord })) } }),
    JSON.stringify({ 5: { id: 5, name: 'Japanese' } }),
  );
  db.prepare('INSERT INTO notes VALUES (601, 7, ?, ?)').run(
    '',
    ['学生', 'student', 'がくせい', SENTENCE, 'I am a student.', 'Watashi wa gakusei desu.'].join('\x1f'),
  );
  db.exec('INSERT INTO cards VALUES (60, 601, 5, 0)');
  db.close();
  return zipSync({ 'collection.anki2': new Uint8Array(readFileSync(file)) });
}

test('.apkg import stores Reading and SentenceReading in extra', () => {
  importFile('jp.apkg', apkg(), { deckName: 'From apkg' });
  const row = rows().find((r) => r.target === '学生' && r.deck_id !== rows()[0].deck_id)!;
  assert.deepEqual(extraOf(row), { reading: 'がくせい', exampleReading: 'Watashi wa gakusei desu.' });
  assert.equal(row.sentence_html, SENTENCE);
});

test('CSV and .lernpack carry both readings and read them back', () => {
  const csv = `front,back,example,reading,example_reading\n学生,student,"${SENTENCE}",がくせい,Watashi wa gakusei desu.\n`;
  const r = importFile('jp.csv', new TextEncoder().encode(csv), { deckName: 'Csv deck' });
  const id = r.deck.id;
  const out = new TextDecoder().decode(exportDeck(id, 'csv').data);
  assert.match(out.split('\n')[0], /,reading,example_reading,id$/);
  assert.match(out.split('\n')[1], /,がくせい,Watashi wa gakusei desu\.,/);
  for (const format of ['csv', 'lernpack'] as const) {
    const exported = exportDeck(id, format);
    const again = importFile(`again.${format === 'csv' ? 'csv' : 'lernpack'}`, exported.data, {
      deckName: `Again ${format}`,
    });
    const row = rows().find((x) => x.deck_id === again.deck.id)!;
    assert.deepEqual(extraOf(row), { reading: 'がくせい', exampleReading: 'Watashi wa gakusei desu.' }, format);
    assert.equal(row.sentence_html, SENTENCE);
  }
});
