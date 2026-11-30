import type { AiMessage } from './deepseek';

// Shared by the admin route and the editor (to read the title line), so it
// must not import anything server-only.

export const MAX_MATERIAL_LENGTH = 20_000;
export const MAX_INSTRUCTION_LENGTH = 300;
/** Roughly 4,000 Chinese characters; keeps a draft well inside one function run. */
export const DRAFT_MAX_TOKENS = 3_000;
/**
 * Ends the plain-text draft stream when generation failed part-way, so the
 * editor can tell a cut-off draft from a finished one. Model text never has NUL.
 */
export const DRAFT_FAILED_MARKER = '\u0000';

const DRAFT_PROMPT = `你在帮一位博主把自己的素材整理成一篇博客文章初稿。博客主要写 LLM、Agent、强化学习、工程开发、论文阅读笔记，也有生活随笔。

要求：
- 只用素材里有的信息。不要编造数据、引用、实验结果、个人经历或结论。文章需要但素材里没有的内容，用「【待补充：要补什么】」标出来，让作者自己填。
- 用作者第一人称的口吻，平实、具体，像作者自己写的笔记。
- 不要用"本文""笔者""总而言之""综上所述""值得一提的是""让我们""深入探讨""全面解析""赋能""一文读懂"这类套话；不要每段结尾都总结，不要排比，不要堆感叹号。
- 用 Markdown：用二级、三级标题分节（不要用一级标题），需要时用列表、表格、代码块、公式（行内 $...$，独立 $$...$$）。素材里的代码、公式、链接和图片原样保留。
- 长度跟着素材走，素材少就写短，不要注水。
- 第一行写「标题：……」（15 个字以内，平实，不要标题党），空一行后写正文。`;

export function buildDraftMessages(input: { material: string; instruction?: string; title?: string }): AiMessage[] {
  const lines: string[] = [];
  if (input.title?.trim()) lines.push(`作者已经想好的标题：${input.title.trim()}（第一行照抄这个标题）`);
  if (input.instruction?.trim()) lines.push(`作者的要求：${input.instruction.trim()}`);
  lines.push('', '素材：', input.material.slice(0, MAX_MATERIAL_LENGTH));
  return [
    { role: 'system', content: DRAFT_PROMPT },
    { role: 'user', content: lines.join('\n').trim() },
  ];
}

/** Splits the "标题：…" line the model writes first from the article body. */
export function splitDraft(raw: string): { title: string; body: string } {
  const match = /^\s*(?:#\s*)?标题\s*[:：]\s*(.+?)\s*(?:\n|$)/.exec(raw);
  if (!match) return { title: '', body: raw.trim() };
  return {
    title: match[1].replace(/^["“「《]+|["”」》]+$/g, '').trim(),
    body: raw.slice(match[0].length).trim(),
  };
}
