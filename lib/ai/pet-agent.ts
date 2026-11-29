import { siteConfig } from '../../siteConfig';
import type { AiMessage, AiRequest, AiTool, AiToolCall, ChatStreamEvent } from './deepseek';
import type { PetAction, PetEvent } from './pet-events';
import type { SiteArticle, SiteSearchResult, SongSummary } from './site-content';
import { findSong } from './site-content';
import { normalizeSitePath, postSlugFromPath, SITE_SECTIONS } from './site-paths';

/** Model calls per visitor message: up to two rounds of tools, then a forced text answer. */
const MAX_ROUNDS = 3;
const MAX_TOOL_CALLS_PER_ROUND = 4;
const CHAT_REPLY_TOKENS = 300;
const EXPLAIN_REPLY_TOKENS = 500;

const PET_TOOLS: AiTool[] = [
  {
    name: 'search_site',
    description: '在博客里搜索主人写的文章、项目和说说。访客想找某个主题的内容、问主人写没写过某件事时使用。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '搜索关键词，多个词用空格分开，例如 "PPO 强化学习"' },
      },
      required: ['query'],
    },
  },
  {
    name: 'read_article',
    description: '读一篇博客文章的正文。访客问"这篇文章"讲了什么、想让你总结或解释文章内容时使用。不传 path 就读访客当前打开的文章。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '文章路径，例如 /posts/dpo。只能用 search_site 返回的链接或当前页面。' },
      },
    },
  },
  {
    name: 'list_songs',
    description: '列出博客曲库里的所有歌。访客问有什么歌、或者想听歌但没说哪首时使用。',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'control_music',
    description: '控制博客的音乐播放器：播放、暂停、下一首、上一首，或者播放曲库里指定的歌。',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', enum: ['play', 'pause', 'next', 'previous', 'play_song'] },
        song: { type: 'string', description: 'command 为 play_song 时必填：歌名，也可以是歌手名' },
      },
      required: ['command'],
    },
  },
  {
    name: 'set_theme',
    description: '把博客切换成深色模式或浅色模式。',
    parameters: {
      type: 'object',
      properties: { mode: { type: 'string', enum: ['dark', 'light'] } },
      required: ['mode'],
    },
  },
  {
    name: 'navigate',
    description: '把访客带到博客里的某个页面。只在访客明确说想去、想看某个页面时使用；只是推荐文章时写链接就好，不要跳转。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: `站内路径：search_site 返回的文章链接，或这些页面之一：${Object.entries(SITE_SECTIONS).map(([path, name]) => `${path}（${name}）`).join('、')}` },
      },
      required: ['path'],
    },
  },
];

const AGENT_RULES = `

你住在「${siteConfig.title}」这个博客里，主人是 ${siteConfig.authorName}。你可以用工具帮访客做事：
- 找主人写过的文章、项目、说说用 search_site。推荐内容时把链接写成 [标题](/posts/xxx) 这样，链接只能来自工具结果，不要编。
- 访客问"这篇文章"或者想让你讲文章内容时，先用 read_article 读，再根据文章回答；文章里没有的就说不知道，不要编。
- 听歌相关用 list_songs 和 control_music，换深色/浅色用 set_theme，访客明确想去某个页面时用 navigate。
- 调用工具前先用半句话告诉访客你要做什么，比如"等我翻翻~"，并且在同一条回复里真的调用工具，不要只说不做。
- 每条访客消息前面括号里是网页自动附上的当前页面、主题和音乐状态，不是访客说的话。
- 讲解文章内容或解释访客划选的文字时，可以说到 200 字，要讲清楚、说人话，但还是煤球的语气；其他时候照旧简短。`;

export function buildPetSystemPrompt() {
  return siteConfig.petConfig.systemPrompt + AGENT_RULES;
}

export interface PetContext {
  path: string;
  title: string;
  theme: 'dark' | 'light' | null;
  music: { title: string; artist: string; playing: boolean } | null;
}

export interface PetQuote {
  text: string;
  context: string;
}

/** The latest visitor message, prefixed with page state the browser sent along. */
export function buildPetUserMessage(message: string, context: PetContext, quote?: PetQuote): string {
  const state = [
    `页面：${context.path}${context.title ? `「${context.title}」` : ''}`,
    context.theme ? `主题：${context.theme === 'dark' ? '深色' : '浅色'}` : '',
    context.music ? `音乐：${context.music.playing ? '正在播放' : '暂停在'}《${context.music.title}》- ${context.music.artist}` : '',
  ].filter(Boolean).join('｜');
  const lines = [`（${state}）`];
  if (quote) {
    lines.push('（访客在这篇文章里划选了一段文字，想让你讲讲）', `选中的文字：「${quote.text}」`);
    if (quote.context && quote.context !== quote.text) lines.push(`所在段落：${quote.context}`);
  }
  lines.push(`访客说：${message}`);
  return lines.join('\n');
}

export interface PetAgentDeps {
  openStream(request: AiRequest): Promise<AsyncGenerator<ChatStreamEvent>>;
  searchSite(query: string): Promise<SiteSearchResult[]>;
  readArticle(path: string): Promise<SiteArticle | null>;
  postExists(path: string): Promise<boolean>;
  listSongs(): Promise<SongSummary[]>;
}

interface ToolOutcome {
  /** What the model reads back as the tool result. */
  result: string;
  action?: PetAction;
  /** The model has to see the result before the visitor gets a useful answer. */
  needsAnswer: boolean;
}

/** Shown while a slower tool runs, so the visitor isn't staring at dots. */
const TOOL_STATUS: Record<string, string> = {
  search_site: '在翻博客…',
  read_article: '在读文章…',
  list_songs: '在翻歌单…',
};

function parseArguments(call: AiToolCall): Record<string, unknown> {
  try {
    const value = JSON.parse(call.arguments || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

async function runTool(call: AiToolCall, context: PetContext, deps: PetAgentDeps): Promise<ToolOutcome> {
  const args = parseArguments(call);
  switch (call.name) {
    case 'search_site': {
      const query = text(args.query);
      if (!query) return { result: '缺少搜索关键词。', needsAnswer: true };
      const results = await deps.searchSite(query);
      return {
        result: results.length ? JSON.stringify(results) : `博客里没有找到和"${query}"相关的内容。`,
        needsAnswer: true,
      };
    }
    case 'read_article': {
      const path = text(args.path) || context.path;
      if (!postSlugFromPath(path)) {
        return { result: '这不是文章页面。可以先用 search_site 找到文章，再用它的链接来读。', needsAnswer: true };
      }
      const article = await deps.readArticle(path);
      if (!article) return { result: '没有找到这篇文章。', needsAnswer: true };
      return {
        result: `标题：${article.title}\n链接：${article.url}\n日期：${article.date ?? '未知'}\n\n${article.text}${article.truncated ? '\n\n（文章太长，后面的部分省略了）' : ''}`,
        needsAnswer: true,
      };
    }
    case 'list_songs': {
      const songs = await deps.listSongs();
      return {
        result: songs.length ? songs.map((song) => `《${song.title}》- ${song.artist}`).join('\n') : '曲库是空的。',
        needsAnswer: true,
      };
    }
    case 'control_music': {
      const command = text(args.command);
      if (command === 'play_song') {
        const wanted = text(args.song);
        const songs = await deps.listSongs();
        const song = wanted ? findSong(songs, wanted) : null;
        if (!song) {
          const library = songs.slice(0, 30).map((item) => `《${item.title}》- ${item.artist}`).join('、');
          return { result: `曲库里没有"${wanted}"。曲库里有：${library || '（空）'}`, needsAnswer: true };
        }
        return {
          result: `已经开始播放《${song.title}》- ${song.artist}。`,
          action: { type: 'music', command: 'play_song', songId: song.id },
          needsAnswer: false,
        };
      }
      if (command === 'play' || command === 'pause' || command === 'next' || command === 'previous') {
        return { result: '好了。', action: { type: 'music', command }, needsAnswer: false };
      }
      return { result: `不支持的指令：${command || '（空）'}`, needsAnswer: true };
    }
    case 'set_theme': {
      const mode = args.mode === 'dark' || args.mode === 'light' ? args.mode : null;
      if (!mode) return { result: 'mode 只能是 dark 或 light。', needsAnswer: true };
      if (context.theme === mode) {
        return { result: `现在已经是${mode === 'dark' ? '深色' : '浅色'}模式了。`, needsAnswer: true };
      }
      return { result: `已经切换成${mode === 'dark' ? '深色' : '浅色'}模式。`, action: { type: 'theme', mode }, needsAnswer: false };
    }
    case 'navigate': {
      const path = normalizeSitePath(text(args.path));
      if (!path || (postSlugFromPath(path) && !(await deps.postExists(path)))) {
        return { result: '这个地址不在博客里或者不存在，不能跳转。只能用 search_site 返回的链接或站内页面。', needsAnswer: true };
      }
      return { result: `已经带访客去 ${path}。`, action: { type: 'navigate', path }, needsAnswer: false };
    }
    default:
      return { result: `没有叫 ${call.name} 的工具。`, needsAnswer: true };
  }
}

export interface PetAgentInput {
  /** Persona and earlier turns; the latest visitor message must be last. */
  messages: AiMessage[];
  context: PetContext;
  explain: boolean;
  signal?: AbortSignal;
}

/**
 * Runs one visitor message through the model, executing tools between rounds.
 * Server-side tools (search, reading, song list) feed their results back to the
 * model; browser actions (theme, music, navigation) are passed to the visitor's
 * page as events.
 */
export async function* runPetAgent(input: PetAgentInput, deps: PetAgentDeps): AsyncGenerator<PetEvent> {
  const messages = [...input.messages];
  let wroteText = false;

  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const finalRound = round === MAX_ROUNDS - 1;
    const stream = await deps.openStream({
      feature: 'pet-chat',
      messages,
      maxTokens: input.explain ? EXPLAIN_REPLY_TOKENS : CHAT_REPLY_TOKENS,
      tools: PET_TOOLS,
      // The tool list stays in every request so DeepSeek's prefix cache still hits.
      toolChoice: finalRound ? 'none' : 'auto',
      signal: input.signal,
    });

    let roundText = '';
    let calls: AiToolCall[] = [];
    for await (const event of stream) {
      if (event.type === 'tool_calls') {
        calls = event.calls;
        continue;
      }
      // Keeps a follow-up answer from running into the "let me look" line.
      if (!roundText && wroteText) yield { type: 'text', text: '\n' };
      roundText += event.text;
      wroteText = true;
      yield { type: 'text', text: event.text };
    }
    if (!calls.length || finalRound) return;

    const withIds = calls.map((call, index) => ({ ...call, id: call.id || `call_${round}_${index}` }));
    messages.push({ role: 'assistant', content: roundText, toolCalls: withIds });
    // Without any text yet, ask the model for at least a one-line reply.
    let needsAnswer = !roundText.trim();
    for (const [index, call] of withIds.entries()) {
      let outcome: ToolOutcome;
      if (index >= MAX_TOOL_CALLS_PER_ROUND) {
        outcome = { result: '这一轮调用的工具太多了，这个没有执行。', needsAnswer: true };
      } else {
        const status = TOOL_STATUS[call.name];
        if (status) yield { type: 'status', text: status };
        outcome = await runTool(call, input.context, deps);
      }
      if (outcome.action) yield { type: 'action', action: outcome.action };
      if (outcome.needsAnswer) needsAnswer = true;
      messages.push({ role: 'tool', toolCallId: call.id, content: outcome.result });
    }
    if (!needsAnswer) return;
  }
}
