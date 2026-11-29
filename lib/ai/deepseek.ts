import { siteConfig } from '../../siteConfig';
import { recordAiUsage } from '../db/ai-usage';
import { estimateCostUsd, roughTokenCount, type TokenUsage } from './pricing';

const DEEPSEEK_CHAT_URL = 'https://api.deepseek.com/chat/completions';
const REQUEST_TIMEOUT_MS = 30_000;

export interface AiToolCall {
  id: string;
  name: string;
  /** JSON text written by the model; it may be invalid, so validate before use. */
  arguments: string;
}

/** A user message can mix text with images (deepseek-flash reads JPEG, PNG, GIF and WebP). */
export type AiContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string; detail?: 'low' | 'high' | 'auto' } };

export type AiMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string | AiContentPart[] }
  | { role: 'assistant'; content: string; toolCalls?: AiToolCall[] }
  | { role: 'tool'; toolCallId: string; content: string };

export interface AiTool {
  name: string;
  /** Tells the model when and how to call the tool. */
  description: string;
  /** JSON Schema of the arguments. */
  parameters: Record<string, unknown>;
}

export interface AiRequest {
  /** Recorded with the usage so the dashboard can tell features apart. */
  feature: string;
  messages: AiMessage[];
  maxTokens: number;
  temperature?: number;
  /** Ask for a JSON object. The prompt itself must also ask for JSON. */
  json?: boolean;
  tools?: AiTool[];
  /** 'none' makes the model answer in text even though tools are listed. */
  toolChoice?: 'auto' | 'none';
  signal?: AbortSignal;
}

export type ChatStreamEvent =
  | { type: 'text'; text: string }
  /** Sent once, after the text, when the model decided to call tools. */
  | { type: 'tool_calls'; calls: AiToolCall[] };

/** DeepSeek bills at most this many tokens for one image. */
const MAX_IMAGE_TOKENS = 1024;

/** Prompt size used to estimate usage when DeepSeek reports none. */
function roughPromptTokens(messages: AiMessage[]) {
  let text = '';
  let images = 0;
  for (const message of messages) {
    if (typeof message.content === 'string') {
      text += message.content;
      continue;
    }
    for (const part of message.content) {
      if (part.type === 'text') text += part.text;
      else images += 1;
    }
  }
  return roughTokenCount(text) + images * MAX_IMAGE_TOKENS;
}

/** The key is missing or DeepSeek could not answer; callers fall back to non-AI behaviour. */
export class AiUnavailableError extends Error {}

export function isAiConfigured() {
  return Boolean(process.env.DEEPSEEK_API_KEY);
}

interface DeepSeekUsage {
  prompt_tokens?: number;
  prompt_cache_hit_tokens?: number;
  prompt_cache_miss_tokens?: number;
  completion_tokens?: number;
}

export function toTokenUsage(usage: DeepSeekUsage): TokenUsage {
  const cacheHitTokens = usage.prompt_cache_hit_tokens ?? 0;
  return {
    cacheHitTokens,
    cacheMissTokens: usage.prompt_cache_miss_tokens ?? Math.max(0, (usage.prompt_tokens ?? 0) - cacheHitTokens),
    completionTokens: usage.completion_tokens ?? 0,
  };
}

async function recordUsage(feature: string, usage: TokenUsage, at: Date) {
  const model = siteConfig.aiConfig.model;
  try {
    await recordAiUsage({ feature, model, usage, costUsd: estimateCostUsd(usage, model, at), at });
  } catch (error) {
    // A failed log write must not break the reply the visitor already paid for.
    console.error('Failed to record AI usage', error);
  }
}

function toApiMessage(message: AiMessage) {
  if (message.role === 'tool') {
    return { role: 'tool', tool_call_id: message.toolCallId, content: message.content };
  }
  if (message.role === 'assistant' && message.toolCalls?.length) {
    return {
      role: 'assistant',
      content: message.content || null,
      tool_calls: message.toolCalls.map((call) => ({
        id: call.id,
        type: 'function',
        function: { name: call.name, arguments: call.arguments },
      })),
    };
  }
  return { role: message.role, content: message.content };
}

async function postToDeepSeek(request: AiRequest, stream: boolean) {
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) throw new AiUnavailableError('DEEPSEEK_API_KEY is not set');

  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const response = await fetch(DEEPSEEK_CHAT_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    signal: request.signal ? AbortSignal.any([request.signal, timeout]) : timeout,
    body: JSON.stringify({
      model: siteConfig.aiConfig.model,
      messages: request.messages.map(toApiMessage),
      max_tokens: request.maxTokens,
      temperature: request.temperature,
      // deepseek-flash thinks by default, which is slower and bills reasoning tokens.
      thinking: { type: 'disabled' },
      ...(request.json ? { response_format: { type: 'json_object' } } : {}),
      ...(request.tools?.length ? {
        tools: request.tools.map((tool) => ({ type: 'function', function: tool })),
        tool_choice: request.toolChoice ?? 'auto',
      } : {}),
      ...(stream ? { stream: true, stream_options: { include_usage: true } } : {}),
    }),
  });
  if (!response.ok) {
    throw new AiUnavailableError(`DeepSeek responded with HTTP ${response.status}`);
  }
  return response;
}

/** Single-shot completion. Returns the reply text. */
export async function completeChat(request: AiRequest): Promise<string> {
  const startedAt = new Date();
  const response = await postToDeepSeek(request, false);
  const data = await response.json() as {
    choices?: Array<{ message?: { content?: unknown } }>;
    usage?: DeepSeekUsage;
  };
  if (data.usage) await recordUsage(request.feature, toTokenUsage(data.usage), startedAt);

  const content = data.choices?.[0]?.message?.content;
  // JSON mode can return only whitespace even with finish_reason "stop".
  if (typeof content !== 'string' || !content.trim()) {
    throw new AiUnavailableError('DeepSeek returned an empty reply');
  }
  return content;
}

/** Yields the `data:` payloads of a server-sent event stream, stopping at `[DONE]`. */
export async function* readSseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        // Lines starting with ":" are keep-alive comments.
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') return;
        if (data) yield data;
      }
    }
  } finally {
    // Closes the upstream connection when the consumer stops early.
    await reader.cancel().catch(() => {});
  }
}

interface StreamChunk {
  choices?: Array<{
    delta?: {
      content?: unknown;
      tool_calls?: Array<{ index?: number; id?: string; function?: { name?: string; arguments?: string } }>;
    };
  }>;
  usage?: DeepSeekUsage;
}

/**
 * Starts a streamed completion. Resolves once DeepSeek accepts the request
 * (so callers can still fall back before sending anything), then yields text
 * deltas and, at the end, any tool calls. Usage is recorded when the stream
 * ends or is cancelled.
 */
export async function openChatStream(request: AiRequest): Promise<AsyncGenerator<ChatStreamEvent>> {
  const startedAt = new Date();
  const response = await postToDeepSeek(request, true);
  const body = response.body;
  if (!body) throw new AiUnavailableError('DeepSeek returned no stream');

  return (async function* () {
    let usage: TokenUsage | null = null;
    // Tool calls arrive in pieces: the first carries the id and name, later
    // ones append to the arguments of the call with the same index.
    const calls = new Map<number, AiToolCall>();
    try {
      for await (const data of readSseData(body)) {
        let chunk: StreamChunk;
        try {
          chunk = JSON.parse(data);
        } catch {
          continue;
        }
        if (chunk.usage) usage = toTokenUsage(chunk.usage);
        const delta = chunk.choices?.[0]?.delta;
        if (typeof delta?.content === 'string' && delta.content) yield { type: 'text', text: delta.content };
        for (const part of delta?.tool_calls ?? []) {
          const index = part.index ?? 0;
          const call = calls.get(index) ?? { id: '', name: '', arguments: '' };
          if (part.id) call.id = part.id;
          if (part.function?.name) call.name += part.function.name;
          if (part.function?.arguments) call.arguments += part.function.arguments;
          calls.set(index, call);
        }
      }
      const finished = [...calls.entries()].sort(([a], [b]) => a - b).map(([, call]) => call).filter((call) => call.name);
      if (finished.length) yield { type: 'tool_calls', calls: finished };
    } finally {
      // A stream cut short (the visitor closed the chat) never reports usage.
      // DeepSeek may keep generating after the disconnect, so assume the full
      // output budget was used to keep the monthly estimate on the high side.
      await recordUsage(request.feature, usage ?? {
        cacheHitTokens: 0,
        cacheMissTokens: roughPromptTokens(request.messages),
        completionTokens: request.maxTokens,
      }, startedAt);
    }
  })();
}
