import { test } from 'node:test';
import assert from 'node:assert/strict';
import { furiganaToRuby, stripFurigana } from './furigana';
import { sanitizeHtml } from './cards';
import { stripHtml, splitBold } from './text';

const r = (base: string, rt: string) => `<ruby>${base}<rt>${rt}</rt></ruby>`;

test('Anki furigana becomes ruby; the space before a base is consumed', () => {
  assert.equal(
    furiganaToRuby('私[わたし]は 学生[がくせい]です。'),
    `${r('私', 'わたし')}は${r('学生', 'がくせい')}です。`,
  );
  assert.equal(
    furiganaToRuby('毎日 日本語[にほんご]を 勉強[べんきょう]します。'),
    `毎日${r('日本語', 'にほんご')}を${r('勉強', 'べんきょう')}します。`,
  );
});

test('okurigana and a leading kana stay outside the ruby', () => {
  assert.equal(furiganaToRuby('お金[かね]'), `お${r('金', 'かね')}`);
  assert.equal(furiganaToRuby('食べ物[たべもの]'), r('食べ物', 'たべもの'));
  assert.equal(furiganaToRuby(' 食[た]べる'), `${r('食', 'た')}べる`);
});

test('adjacent bases and katakana or romaji readings', () => {
  assert.equal(furiganaToRuby('漢[かん]字[じ]'), `${r('漢', 'かん')}${r('字', 'じ')}`);
  assert.equal(furiganaToRuby('日本[ニホン] 語[go]'), `${r('日本', 'ニホン')}${r('語', 'go')}`);
});

test('text that is not furigana is left alone', () => {
  for (const s of [
    'plain text',
    '漢字',
    '[sound:a.mp3]',
    '食べる[sound:taberu.mp3]',
    '漢字[]',
    'ひらがな[かな]',
    'abc[def]',
    '{{c1::x}}',
    '\\(漢[a]\\)',
    'Hallo[1] Welt',
    '漢[a:b]',
  ])
    assert.equal(furiganaToRuby(s), s, s);
});

test('works with gap markup and inside math is untouched', () => {
  assert.equal(furiganaToRuby('<b>学生[がくせい]</b>です'), `<b>${r('学生', 'がくせい')}</b>です`);
  assert.equal(furiganaToRuby('\\(漢[かん]\\) 字[じ]'), `\\(漢[かん]\\)${r('字', 'じ')}`);
});

test('stripFurigana keeps only the base text', () => {
  assert.equal(stripFurigana('私[わたし]は 学生[がくせい]です。'), '私は学生です。');
  assert.equal(stripFurigana('[sound:a.mp3] 食[た]べる'), '[sound:a.mp3]食べる');
  assert.equal(stripFurigana('no brackets'), 'no brackets');
});

test('plain text and gap logic never see the readings', () => {
  assert.equal(stripHtml('私[わたし]は 学生[がくせい]です。'), '私は学生です。');
  assert.equal(stripHtml(`<ruby>学<rt>がく</rt></ruby>生`), '学生');
  const parts = splitBold('私[わたし]は <b>学生[がくせい]</b>です。');
  assert.deepEqual(parts, { before: '私は', bold: '学生', after: 'です。' });
});

test('the sanitiser keeps ruby, rt and rp without attributes, and nothing dangerous', () => {
  assert.equal(
    sanitizeHtml(
      '<ruby class="x" onclick="alert(1)">字<rp>(</rp><rt style="a">じ</rt><rp>)</rp></ruby><script>alert(1)</script>',
    ),
    '<ruby>字<rp>(</rp><rt>じ</rt><rp>)</rp></ruby>',
  );
  assert.equal(sanitizeHtml('<rt onerror=x>a</rt><img src=x>'), '<rt>a</rt>');
});
