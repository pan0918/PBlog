import { after, NextRequest, NextResponse } from 'next/server';
import { siteConfig } from '../../../siteConfig';
import { getMonthlyAiUsage } from '../../../lib/ai/budget';
import { isAiConfigured, openChatStream, type AiMessage } from '../../../lib/ai/deepseek';
import { buildPetSystemPrompt, buildPetUserMessage, runPetAgent, type PetContext, type PetQuote } from '../../../lib/ai/pet-agent';
import type { PetEvent } from '../../../lib/ai/pet-events';
import { listSongs, postExists, readArticle, searchSite } from '../../../lib/ai/site-content';
import { getClientIp } from '../../../lib/public-auth/request';
import { consumePublicRateLimit, createPublicRateKey } from '../../../lib/public-auth/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const MAX_MESSAGE_LENGTH = 300;
const MAX_HISTORY = 8;
const MAX_HISTORY_ITEM_LENGTH = 500;
const MAX_QUOTE_LENGTH = 300;
const MAX_QUOTE_CONTEXT_LENGTH = 800;
const DEFAULT_EXPLAIN_QUESTION = '这段是什么意思？';

// Per visitor IP, stored in the database so the limit holds across serverless instances.
const CHAT_RATE_WINDOWS = [
  { limit: 6, windowMs: 60 * 1000 },
  { limit: 30, windowMs: 60 * 60 * 1000 },
  { limit: 80, windowMs: 24 * 60 * 60 * 1000 },
];

const RESTING_REPLY = `${siteConfig.petConfig.name}今天说了太多话，要去睡觉啦，下次再陪你聊喵~`;

function reply(text: string, status = 200, headers?: HeadersInit) {
  return NextResponse.json({ reply: text }, { status, headers });
}

// Reject obvious cross-site use; stay lenient when no Origin/Referer is present
// (same-origin fetches without an Origin header, server-to-server, curl, etc.).
function isSameOrigin(request: NextRequest): boolean {
  const candidate = request.headers.get('origin') || request.headers.get('referer');
  if (!candidate) return true;
  try {
    return new URL(candidate).host.toLowerCase() === request.nextUrl.host.toLowerCase();
  } catch {
    return true;
  }
}

function sanitizeHistory(history: unknown): AiMessage[] {
  if (!Array.isArray(history)) return [];
  return history
    .filter((m): m is { role?: unknown; content: string } =>
      !!m && typeof m === 'object' && typeof (m as { content?: unknown }).content === 'string')
    .slice(-MAX_HISTORY)
    .map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: m.content.slice(0, MAX_HISTORY_ITEM_LENGTH),
    }));
}

const shortText = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

/** Page state the widget sends along. It is only shown to the model, never trusted for access. */
function sanitizeContext(value: unknown): PetContext {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const music = (raw.music && typeof raw.music === 'object' ? raw.music : null) as Record<string, unknown> | null;
  const path = shortText(raw.path, 300);
  return {
    path: path.startsWith('/') ? path : '/',
    title: shortText(raw.title, 120),
    theme: raw.theme === 'dark' || raw.theme === 'light' ? raw.theme : null,
    music: music && shortText(music.title, 100)
      ? { title: shortText(music.title, 100), artist: shortText(music.artist, 100), playing: music.playing === true }
      : null,
  };
}

function sanitizeQuote(value: unknown): PetQuote | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as Record<string, unknown>;
  const text = shortText(raw.text, MAX_QUOTE_LENGTH);
  return text ? { text, context: shortText(raw.context, MAX_QUOTE_CONTEXT_LENGTH) } : undefined;
}

/**
 * Streams the agent's events as newline-delimited JSON. `settled` resolves once
 * the agent has finished (and so recorded its usage), including when the
 * visitor disconnects.
 */
function toEventStream(first: IteratorResult<PetEvent>, events: AsyncGenerator<PetEvent>, upstream: AbortController) {
  let markSettled!: () => void;
  const settled = new Promise<void>((resolve) => { markSettled = resolve; });
  const encoder = new TextEncoder();
  let pending: IteratorResult<PetEvent> | null = first;

  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = pending ?? await events.next();
        pending = null;
        if (!done) {
          controller.enqueue(encoder.encode(`${JSON.stringify(value)}\n`));
          return;
        }
      } catch (error) {
        if (!upstream.signal.aborted) console.error('Chat stream failed', error);
      }
      // Ending normally keeps whatever the visitor already received.
      try { controller.close(); } catch {}
      markSettled();
    },
    async cancel() {
      upstream.abort();
      await events.return(undefined).catch(() => {});
      markSettled();
    },
  });
  return { body, settled };
}

export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) return reply('喵？这个请求不太对劲...', 403);

  let body: { message?: unknown; history?: unknown; context?: unknown; quote?: unknown };
  try {
    body = await request.json();
  } catch {
    return reply('喵？没听清你说什么...', 400);
  }

  const quote = sanitizeQuote(body.quote);
  const message = (typeof body.message === 'string' ? body.message.trim() : '') || (quote ? DEFAULT_EXPLAIN_QUESTION : '');
  if (!message) return reply('说点什么呀喵~', 400);
  if (message.length > MAX_MESSAGE_LENGTH) return reply('太长了喵，说短一点~', 400);

  if (!isAiConfigured()) return reply(RESTING_REPLY);

  const startedAt = performance.now();
  try {
    const rateKey = await createPublicRateKey('pet-chat', '', getClientIp(request));
    // Both checks cross to the database, so run them side by side.
    const [rateCheck, usage] = await Promise.all([
      consumePublicRateLimit('pet-chat', rateKey, CHAT_RATE_WINDOWS),
      getMonthlyAiUsage(),
    ]);
    if (!rateCheck.allowed) {
      return reply('说太快啦，让煤球喘口气喵~', 429, { 'Retry-After': String(rateCheck.retryAfterSeconds) });
    }
    if (usage.exhausted) return reply(RESTING_REPLY);
  } catch (error) {
    console.error('Chat pre-checks failed', error);
    return reply('网络出问题了喵~ 等会儿再试试', 503);
  }

  const context = sanitizeContext(body.context);
  // The fixed persona and tool list come first so DeepSeek's prefix cache can
  // reuse them across visitors; page state rides on the latest message only.
  const messages: AiMessage[] = [
    { role: 'system', content: buildPetSystemPrompt() },
    ...sanitizeHistory(body.history),
    { role: 'user', content: buildPetUserMessage(message, context, quote) },
  ];

  const checkedAt = performance.now();
  const upstream = new AbortController();
  const events = runPetAgent(
    { messages, context, explain: Boolean(quote), signal: AbortSignal.any([request.signal, upstream.signal]) },
    {
      openStream: openChatStream,
      searchSite: (query) => searchSite(query),
      readArticle: (path) => readArticle(path),
      postExists: (path) => postExists(path),
      listSongs: () => listSongs(),
    },
  );

  let first: IteratorResult<PetEvent>;
  try {
    // Waiting for the first event lets a failed DeepSeek call still fall back to a plain reply.
    first = await events.next();
  } catch (error) {
    console.error('Chat request failed', error);
    return reply('网络出问题了喵~ 等会儿再试试', 503);
  }

  const { body: stream, settled } = toEventStream(first, events, upstream);
  // Keeps the function alive until usage is recorded, even if the visitor leaves mid-reply.
  after(settled);
  return new Response(stream, {
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store',
      // Where the wait before the first word goes: database checks vs. reaching DeepSeek.
      'Server-Timing': `checks;dur=${Math.round(checkedAt - startedAt)}, ai;dur=${Math.round(performance.now() - checkedAt)}`,
    },
  });
}
