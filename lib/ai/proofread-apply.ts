// The editor's proofreading drawer imports this, so keep it free of zod, the
// prompts and anything server-only; the rest lives in ./proofread.

export type ProofreadKind = '错别字' | '语病' | '标点' | '用词' | '其他';

export interface ProofreadSuggestion {
  id: string;
  original: string;
  replacement: string;
  reason: string;
  kind: ProofreadKind;
}

export interface ProofreadResult {
  suggestions: ProofreadSuggestion[];
  /** The article was longer than MAX_PROOFREAD_LENGTH and only the start was checked. */
  truncated: boolean;
  /** Chunks DeepSeek failed to answer; their text went unchecked. */
  failedChunks: number;
}

/** [start, end) offsets of fenced code blocks and $$ math blocks. */
export function skippedRanges(content: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  let offset = 0;
  let open: { fence: string; start: number } | null = null;
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    const end = offset + line.length + 1;
    if (open) {
      if (trimmed.startsWith(open.fence)) {
        ranges.push([open.start, end]);
        open = null;
      }
    } else {
      const fence = /^(```|~~~|\$\$)/.exec(trimmed)?.[1];
      // A one-line $$...$$ block opens and closes on the same line.
      if (fence === '$$' && trimmed.length > 2 && trimmed.endsWith('$$')) ranges.push([offset, end]);
      else if (fence) open = { fence, start: offset };
    }
    offset = end;
  }
  if (open) ranges.push([open.start, content.length]);
  return ranges;
}

/**
 * Replaces the first occurrence of `original` outside code and math blocks.
 * Returns null when the text is no longer there (the author edited it).
 */
export function applySuggestion(content: string, original: string, replacement: string): string | null {
  const ranges = skippedRanges(content);
  for (let index = content.indexOf(original); index !== -1; index = content.indexOf(original, index + 1)) {
    if (ranges.some(([start, end]) => index >= start && index < end)) continue;
    return content.slice(0, index) + replacement + content.slice(index + original.length);
  }
  return null;
}
