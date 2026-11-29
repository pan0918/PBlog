// The chat protocol between /api/chat and the cat widget. Shared by server and
// browser, so it must not import anything server-only.
import { normalizeSitePath } from './site-paths';

export type PetAction =
  | { type: 'theme'; mode: 'dark' | 'light' }
  | { type: 'music'; command: 'play' | 'pause' | 'next' | 'previous' }
  | { type: 'music'; command: 'play_song'; songId: string }
  | { type: 'navigate'; path: string };

export type PetEvent =
  | { type: 'text'; text: string }
  /** What the cat is busy with while a tool runs, e.g. "在翻博客…". */
  | { type: 'status'; text: string }
  | { type: 'action'; action: PetAction };

/** Reads the newline-delimited JSON events of a chat response. */
export async function* readPetEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<PetEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = done ? '' : lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const event = JSON.parse(line) as PetEvent;
          if (event && typeof event === 'object' && typeof event.type === 'string') yield event;
        } catch {
          // Skip a malformed line rather than dropping the rest of the reply.
        }
      }
      if (done) return;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export type ChatSegment = { type: 'text'; text: string } | { type: 'link'; text: string; href: string };

/**
 * Splits a reply into text and Markdown links. Only links to this blog's own
 * pages become clickable; anything else stays as plain text.
 */
export function splitChatText(text: string): ChatSegment[] {
  const segments: ChatSegment[] = [];
  const pattern = /\[([^\]\n]{1,80})]\(([^)\s]{1,300})\)/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const href = normalizeSitePath(match[2]);
    if (!href) continue;
    if (match.index > last) segments.push({ type: 'text', text: text.slice(last, match.index) });
    segments.push({ type: 'link', text: match[1], href });
    last = match.index + match[0].length;
  }
  if (last < text.length) segments.push({ type: 'text', text: text.slice(last) });
  return segments;
}

/** Fired on window by the text-selection button to hand a quote to the cat. */
export const PET_ASK_EVENT = 'pet:ask';

export interface PetAskDetail {
  quote: string;
  /** The paragraph around the quote, to help the model read it in context. */
  context: string;
}
