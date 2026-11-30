// Safe rendering of card text (decks are shared files: only a few formatting tags survive) and media.
// Math (\( … \) and \[ … \]) is typeset with KaTeX after sanitising (math-render.ts).
import { useMemo } from 'react';
import { imageAltOf } from '@lernlab/core/cards';
import type { Item } from '@lernlab/core/types';
import { renderCardHtml } from './math-render';
import { OccludedImage } from './occlusion';
import { BlockedMedia, mediaSrc } from './remote-media-view';
import { GraphFor } from './graph-view';

export function Rich({ html, className, lang }: { html: string; className?: string; lang?: string }) {
  const __html = useMemo(() => renderCardHtml(html), [html]);
  return <span className={className} lang={lang} dangerouslySetInnerHTML={{ __html }} />;
}

/** A word's reading or a sentence's romaji (extra.reading, extra.exampleReading): small, muted, plain text. */
export function Reading({ item, field }: { item: Item; field: 'reading' | 'exampleReading' }) {
  const text = item.extra?.[field];
  if (!text) return null;
  // Kana is read as the deck's language; Latin letters (romaji) as its Latin spelling.
  const lang = item.lang ? (/^[ -\u024f]+$/.test(text) ? `${item.lang}-Latn` : item.lang) : undefined;
  return (
    <span className={`reading muted small ${field}`} lang={lang}>
      {text}
    </span>
  );
}

/** Both readings on their own lines, for the answer side and the card preview. */
export function Readings({ item }: { item: Item }) {
  if (!item.extra?.reading && !item.extra?.exampleReading) return null;
  return (
    <div className="readings">
      <Reading item={item} field="reading" />
      <Reading item={item} field="exampleReading" />
    </div>
  );
}

export function Media({ item, size = 'md' }: { item: Item; size?: 'sm' | 'md' | 'lg' }) {
  // A card's graph (core/graph.ts) belongs to its front like an image, so it shows wherever the image would.
  const graph = item.extra?.graph ? <GraphFor item={item} small={size === 'sm'} /> : null;
  if (!item.image && !item.video) return graph;
  // An occlusion card's picture is always shown with its boxes masked.
  if (item.kind === 'occlusion') return <OccludedImage item={item} />;
  const max = size === 'lg' ? 320 : size === 'md' ? 220 : 120;
  const url = mediaSrc((item.video ?? item.image)!);
  if (!url)
    return (
      <>
        {graph}
        <BlockedMedia kind={item.video ? 'video' : 'image'} />
      </>
    );
  return (
    <>
      {graph}
      <MediaFile item={item} url={url} max={max} />
    </>
  );
}

function MediaFile({ item, url, max }: { item: Item; url: string; max: number }) {
  return (
    <div className="media" style={{ maxHeight: max }}>
      {item.video ? (
        // Controls let people pause the looping video (WCAG 2.2.2).
        <video src={url} autoPlay muted loop playsInline controls style={{ maxHeight: max }} />
      ) : (
        // The card's image description, or alt="" (decorative) when it has none.
        <img src={url} alt={imageAltOf(item)} style={{ maxHeight: max }} />
      )}
    </div>
  );
}
