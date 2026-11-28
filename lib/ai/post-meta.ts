import { z } from 'zod';
import type { AiMessage, AiRequest } from './deepseek';

// Enough for the model to grasp a long post while keeping one call well under a cent.
const MAX_CONTENT_CHARS = 12_000;
const MAX_TAGS = 5;

/** Summary length the owner asked for, in characters as counted by countSummaryLength. */
export const SUMMARY_LENGTH = { min: 15, max: 35 };

// Openers and stock phrases that make a summary read as machine-written. A
// summary containing one is sent back for a rewrite.
const OPENERS = ['本文', '本篇', '这篇文章', '笔者'];
const STOCK_WORDS = ['深入', '全面', '详细介绍', '探讨', '剖析', '揭示', '旨在', '助力', '赋能', '干货', '一文', '带你', '值得一读'];
const CLICHES = [...OPENERS, ...STOCK_WORDS];

const SUMMARY_PROMPT = `你在帮一位博主给自己博客里的文章写摘要。摘要显示在文章列表里，也是搜索结果下面那一行描述。

要求：
- 用作者本人的口吻，像作者随手给这篇文章写的一句介绍：平实、具体，直接说文章讲了什么、做了什么或得出了什么，用正文里真实出现的名词。
- 一句话，${SUMMARY_LENGTH.min}～${SUMMARY_LENGTH.max} 个字（英文单词算一个字，标点不算）。
- 不要用${OPENERS.map((word) => `"${word}"`).join('')}开头，不要写读者能收获什么，不要评价文章好不好。
- 不要用这些词：${STOCK_WORDS.join('、')}。
- 不要排比，不要"不仅……还……""从……到……"这类句式，不要感叹号、引号和 Markdown。
- 只输出摘要本身。

作者以前自己写的摘要（参考语气）：
- 论文阅读笔记：将记忆转化成智能体可以学习使用的结构化动作空间
- RLHF 场景下 PPO 的概念梳理笔记

反例：本文深入探讨了 DPO 算法的原理，全面解析其推导过程，帮助读者快速掌握偏好对齐的核心技术。
正例：DPO 把奖励模型并进策略里，省掉了单独训练奖励模型和跑 PPO 这两步。`;

const TAGS_PROMPT = `根据文章的标题和正文给出 3～5 个标签，每个不超过 12 个字。优先从"已有标签"里选意思相符的，名称要与已有标签完全一致；确实没有合适的再起新标签。

只输出一个 JSON 对象，格式为：{"tags": ["...", "..."]}`;

function formatArticle(title: string, content: string) {
  // Image links are long and tell the model nothing about the topic.
  const text = content.replace(/!\[[^\]]*]\([^)]*\)/g, '').slice(0, MAX_CONTENT_CHARS);
  return `标题：${title || '（未填写）'}\n\n正文：\n${text}`;
}

export function buildSummaryMessages(title: string, content: string): AiMessage[] {
  return [
    { role: 'system', content: SUMMARY_PROMPT },
    { role: 'user', content: formatArticle(title, content) },
  ];
}

export function buildTagMessages(title: string, content: string, existingTags: string[]): AiMessage[] {
  return [
    { role: 'system', content: TAGS_PROMPT },
    {
      role: 'user',
      content: `已有标签：${existingTags.length ? existingTags.join('、') : '（暂无）'}\n\n${formatArticle(title, content)}`,
    },
  ];
}

/** Strips the wrapping the model sometimes adds despite the prompt. */
export function cleanSummary(raw: string): string {
  return raw
    .trim()
    .replace(/^(摘要|Summary)\s*[:：]\s*/i, '')
    .replace(/^["“'「]+|["”'」]+$/g, '')
    .replace(/\s*\n+\s*/g, '')
    .slice(0, 500);
}

/**
 * Length the way Chinese editors count words: each Chinese character is one,
 * each English word or number is one, punctuation and spaces are not counted.
 */
export function countSummaryLength(summary: string): number {
  return summary.match(/[\u3400-\u4dbf\u4e00-\u9fff]|[A-Za-z0-9]+(?:[.+#'-][A-Za-z0-9]+)*/g)?.length ?? 0;
}

/** What to tell the model when a summary misses the brief, or null if it is fine. */
export function findSummaryProblem(summary: string): string | null {
  const problems: string[] = [];
  const length = countSummaryLength(summary);
  if (length > SUMMARY_LENGTH.max) problems.push(`这段有 ${length} 个字，太长了`);
  else if (length < SUMMARY_LENGTH.min) problems.push(`这段只有 ${length} 个字，太短了`);
  const cliches = CLICHES.filter((word) => summary.includes(word));
  if (cliches.length) problems.push(`用了"${cliches.join('""')}"，读起来像套话`);
  if (!problems.length) return null;
  return `${problems.join('；')}。请重写成 ${SUMMARY_LENGTH.min}～${SUMMARY_LENGTH.max} 个字（英文单词算一个字），用平实的说法，只输出摘要。`;
}

const tagsSchema = z.object({ tags: z.array(z.unknown()) });

/** Parses the model's JSON tag list, or returns null if it is unusable. */
export function parseTags(raw: string): string[] | null {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = tagsSchema.safeParse(json);
  if (!parsed.success) return null;
  return [...new Set(
    parsed.data.tags
      .filter((tag): tag is string => typeof tag === 'string')
      .map((tag) => tag.trim().replace(/^#/, ''))
      .filter((tag) => tag && tag.length <= 20),
  )].slice(0, MAX_TAGS);
}

type Complete = (request: AiRequest) => Promise<string>;

export interface PostMeta {
  summary: string;
  summaryLength: number;
  tags: string[];
}

async function writeSummary(title: string, content: string, complete: Complete) {
  const messages = buildSummaryMessages(title, content);
  let summary = '';
  // One rewrite at most: the second attempt is returned even if it still misses.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const reply = await complete({ feature: 'admin-post-summary', messages, maxTokens: 100 });
    summary = cleanSummary(reply);
    const problem = findSummaryProblem(summary);
    if (!problem) break;
    messages.push({ role: 'assistant', content: reply }, { role: 'user', content: problem });
  }
  if (!summary) throw new Error('DeepSeek returned an empty summary');
  return summary;
}

async function suggestTags(title: string, content: string, existingTags: string[], complete: Complete) {
  try {
    const reply = await complete({
      feature: 'admin-post-tags',
      messages: buildTagMessages(title, content, existingTags),
      maxTokens: 100,
      json: true,
    });
    return parseTags(reply) ?? [];
  } catch (error) {
    // Tags are a bonus; the summary is still worth returning without them.
    console.error('Tag suggestion failed', error);
    return [];
  }
}

export async function generatePostMeta(
  input: { title: string; content: string; existingTags: string[] },
  complete: Complete,
): Promise<PostMeta> {
  const [summary, tags] = await Promise.all([
    writeSummary(input.title, input.content, complete),
    suggestTags(input.title, input.content, input.existingTags, complete),
  ]);
  return { summary, summaryLength: countSummaryLength(summary), tags };
}
