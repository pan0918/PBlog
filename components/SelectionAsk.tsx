"use client";
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { siteConfig } from '../siteConfig';
import { PET_ASK_EVENT, type PetAskDetail } from '../lib/ai/pet-events';

const MIN_QUOTE_LENGTH = 2;
const MAX_QUOTE_LENGTH = 300;
const MAX_CONTEXT_LENGTH = 800;
const BLOCK_SELECTOR = 'p, li, blockquote, td, th, pre, h1, h2, h3, h4, h5, h6, figcaption';

interface Anchor {
  quote: string;
  context: string;
  top: number;
  left: number;
}

/** The selected text inside the container, with the paragraph around it. */
function readSelection(container: HTMLElement, touch: boolean): Anchor | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  if (!container.contains(range.commonAncestorContainer)) return null;

  const quote = selection.toString().replace(/\s+/g, ' ').trim();
  if (quote.length < MIN_QUOTE_LENGTH || quote.length > MAX_QUOTE_LENGTH) return null;

  const node = range.commonAncestorContainer;
  const element = node instanceof Element ? node : node.parentElement;
  const block = element?.closest(BLOCK_SELECTOR);
  const context = (block && container.contains(block) ? block.textContent ?? '' : quote)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_CONTEXT_LENGTH);

  const rect = range.getBoundingClientRect();
  // Phones show their own copy menu above the selection and drag handles just
  // below it, so leave room for the handles there.
  const top = touch ? rect.bottom + 28 : rect.top - 44;
  const left = Math.min(Math.max(rect.left + rect.width / 2, 64), window.innerWidth - 64);
  return { quote, context, top: Math.max(8, Math.min(top, window.innerHeight - 52)), left };
}

/** Shows a "问煤球" button next to text selected in the article. */
export default function SelectionAsk({ containerId }: { containerId: string }) {
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const touchRef = useRef(false);

  useEffect(() => {
    const container = document.getElementById(containerId);
    if (!container) return;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const update = () => {
      if (timer) clearTimeout(timer);
      // Wait until the visitor stops dragging the selection handles.
      timer = setTimeout(() => setAnchor(readSelection(container, touchRef.current)), 250);
    };
    const onPointerDown = (event: PointerEvent) => { touchRef.current = event.pointerType !== 'mouse'; };
    // The button is positioned for the current viewport; hide it while the page
    // moves and put it back once scrolling stops.
    const hide = () => {
      setAnchor(null);
      update();
    };

    document.addEventListener('selectionchange', update);
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('scroll', hide, { passive: true });
    window.addEventListener('resize', hide);
    return () => {
      if (timer) clearTimeout(timer);
      document.removeEventListener('selectionchange', update);
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('scroll', hide);
      window.removeEventListener('resize', hide);
    };
  }, [containerId]);

  if (!anchor) return null;

  const ask = () => {
    window.dispatchEvent(new CustomEvent<PetAskDetail>(PET_ASK_EVENT, {
      detail: { quote: anchor.quote, context: anchor.context },
    }));
    window.getSelection()?.removeAllRanges();
    setAnchor(null);
  };

  // Rendered into <body>: the article card's backdrop blur would otherwise make
  // `position: fixed` relative to the card instead of the viewport.
  return createPortal(
    <button
      type="button"
      // Keep the selection alive until the click lands.
      onPointerDown={(event) => event.preventDefault()}
      onClick={ask}
      style={{ top: anchor.top, left: anchor.left }}
      className="fixed z-[58] -translate-x-1/2 flex items-center whitespace-nowrap gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold text-white bg-indigo-500 shadow-lg shadow-indigo-500/30 hover:bg-indigo-600 active:scale-95 transition-colors"
    >
      <span aria-hidden="true">🐾</span>
      问{siteConfig.petConfig.name}
    </button>,
    document.body,
  );
}
