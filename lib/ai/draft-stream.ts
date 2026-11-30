import type { ChatStreamEvent } from './deepseek';
import { DRAFT_FAILED_MARKER } from './drafting';

/**
 * The draft as a plain-text stream for the editor. If DeepSeek fails part-way,
 * the text so far is followed by DRAFT_FAILED_MARKER, since closing normally
 * would pass a cut-off draft off as finished. `signal` is the admin's request;
 * once it aborts nobody is listening.
 */
export function toDraftTextStream(events: AsyncGenerator<ChatStreamEvent>, signal: AbortSignal) {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await events.next();
        if (!done) {
          if (value.type === 'text') controller.enqueue(encoder.encode(value.text));
          return;
        }
      } catch (err) {
        if (!signal.aborted) {
          console.error('Draft stream failed', err);
          controller.enqueue(encoder.encode(DRAFT_FAILED_MARKER));
        }
      }
      try { controller.close(); } catch {}
    },
    async cancel() {
      await events.return(undefined).catch(() => {});
    },
  });
}
