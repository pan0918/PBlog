import { z } from 'zod';
import type { AiMessage, AiRequest } from './deepseek';

// The editor imports applySuggestion from here, so this module must not
// import anything server-only.

export const MAX_PROOFREAD_LENGTH = 20_000;
const MAX_CHUNK_LENGTH = 2_500;
const MAX_ORIGINAL_LENGTH = 80;

const KINDS = ['错别字', '语病', '标点', '用词'] as const;
export type ProofreadKind = typeof KINDS[number] | '其他';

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

const PROOFREAD_PROMPT = `你是一位细心的中文校对。找出下面这段 Markdown 里确定的错误：错别字、多字漏字、明显的语病、标点误用（比如中文句子里用了英文逗号句号、引号括号不成对）、同一个专有名词前后写法不一致。

规则：
- 只报确定的错误，拿不准的不要报。不要润色，不要改写风格和语气，不要因为"可以写得更好"而修改。
- 不要动 Markdown 语法、代码、公式、链接、英文术语的大小写习惯。
- original 必须和原文一字不差，取能唯一定位错误的一小段（5～30 个字）；replacement 是把这一小段改对之后的样子。
- reason 用 10 个字以内说明，type 只能是：错别字、语病、标点、用词。

只输出一个 JSON 对象：{"issues": [{"original": "...", "replacement": "...", "reason": "...", "type": "..."}]}。没有错误就输出 {"issues": []}。`;

/** [start, end) offsets of fenced code blocks and $$ math blocks. */
function skippedRanges(content: string): Array<[number, number]> {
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

function isProse(paragraph: string) {
  const text = paragraph.trim();
  if (!text) return false;
  // Lines that are only images, HTML or table rules have nothing to proofread.
  return !/^(!\[[^\]]*]\([^)]*\)\s*)+$/.test(text) && !/^<[^>]+>$/.test(text) && !/^[|\-:\s]+$/.test(text);
}

/** Splits an over-long paragraph at sentence ends. */
function splitLong(paragraph: string): string[] {
  const pieces: string[] = [];
  let rest = paragraph;
  while (rest.length > MAX_CHUNK_LENGTH) {
    const window = rest.slice(0, MAX_CHUNK_LENGTH);
    const cut = Math.max(window.lastIndexOf('。'), window.lastIndexOf('\n'));
    const at = cut > MAX_CHUNK_LENGTH / 2 ? cut + 1 : MAX_CHUNK_LENGTH;
    pieces.push(rest.slice(0, at));
    rest = rest.slice(at);
  }
  if (rest.trim()) pieces.push(rest);
  return pieces;
}

/** Prose paragraphs grouped into chunks; code and display math are left out. */
export function splitForProofreading(content: string): { chunks: string[]; truncated: boolean } {
  const ranges = skippedRanges(content);
  let prose = '';
  let cursor = 0;
  for (const [start, end] of ranges) {
    prose += `${content.slice(cursor, start)}\n\n`;
    cursor = end;
  }
  prose += content.slice(cursor);

  const paragraphs = prose.split(/\n\s*\n/).filter(isProse).flatMap(splitLong);
  const chunks: string[] = [];
  let current = '';
  let total = 0;
  let truncated = false;
  for (const paragraph of paragraphs) {
    if (total + paragraph.length > MAX_PROOFREAD_LENGTH) {
      truncated = true;
      break;
    }
    total += paragraph.length;
    if (current && current.length + paragraph.length + 2 > MAX_CHUNK_LENGTH) {
      chunks.push(current);
      current = '';
    }
    current = current ? `${current}\n\n${paragraph}` : paragraph;
  }
  if (current) chunks.push(current);
  return { chunks, truncated };
}

export function buildProofreadMessages(chunk: string): AiMessage[] {
  return [
    { role: 'system', content: PROOFREAD_PROMPT },
    { role: 'user', content: chunk },
  ];
}

const issuesSchema = z.object({
  issues: z.array(z.object({
    original: z.string(),
    replacement: z.string(),
    reason: z.string().optional(),
    type: z.string().optional(),
  }).passthrough()),
});

/** Keeps only issues whose original text really is in the chunk. */
export function parseIssues(raw: string, chunk: string): Omit<ProofreadSuggestion, 'id'>[] {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return [];
  }
  const parsed = issuesSchema.safeParse(json);
  if (!parsed.success) return [];
  return parsed.data.issues
    .filter((issue) => issue.original
      && issue.original.length <= MAX_ORIGINAL_LENGTH
      && issue.original !== issue.replacement
      && issue.replacement.length <= issue.original.length + 40
      && !issue.original.includes('`')
      && chunk.includes(issue.original))
    .map((issue) => ({
      original: issue.original,
      replacement: issue.replacement,
      reason: (issue.reason ?? '').trim().slice(0, 20),
      kind: (KINDS as readonly string[]).includes(issue.type ?? '') ? issue.type as ProofreadKind : '其他',
    }));
}

type Complete = (request: AiRequest) => Promise<string>;

export async function proofread(content: string, complete: Complete): Promise<ProofreadResult> {
  const { chunks, truncated } = splitForProofreading(content);
  const results = await Promise.all(chunks.map(async (chunk) => {
    try {
      const raw = await complete({
        feature: 'admin-proofread',
        messages: buildProofreadMessages(chunk),
        maxTokens: 1_200,
        temperature: 0,
        json: true,
      });
      return parseIssues(raw, chunk);
    } catch (error) {
      console.error('Proofreading a chunk failed', error);
      return null;
    }
  }));

  const seen = new Set<string>();
  const suggestions: ProofreadSuggestion[] = [];
  for (const issue of results.flatMap((result) => result ?? [])) {
    const key = `${issue.original}\u0000${issue.replacement}`;
    if (seen.has(key)) continue;
    seen.add(key);
    suggestions.push({ id: `s${suggestions.length}`, ...issue });
  }
  return { suggestions, truncated, failedChunks: results.filter((result) => result === null).length };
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
