import { NextRequest } from 'next/server';
import { requireAdmin, error, readBody } from '../../../../../lib/admin/api-helpers';
import { aiDraftSchema } from '../../../../../lib/admin/validators';
import { isAiConfigured, openChatStream } from '../../../../../lib/ai/deepseek';
import { buildDraftMessages, DRAFT_MAX_TOKENS } from '../../../../../lib/ai/drafting';

export const runtime = 'nodejs';
export const maxDuration = 60;

/** Streams a Markdown draft written from the author's material, as plain text. */
export async function POST(request: NextRequest) {
  const { error: authErr } = await requireAdmin();
  if (authErr) return authErr;
  if (!isAiConfigured()) return error('还没有配置 DEEPSEEK_API_KEY 环境变量', 503);

  const body = await readBody(request);
  if (!body) return error('请求格式无效');
  const parsed = aiDraftSchema.safeParse(body);
  if (!parsed.success) return error(parsed.error.issues.map(e => e.message).join('; '));

  let events;
  try {
    events = await openChatStream({
      feature: 'admin-post-draft',
      messages: buildDraftMessages(parsed.data),
      maxTokens: DRAFT_MAX_TOKENS,
      signal: request.signal,
    });
  } catch (err) {
    console.error('Draft generation failed', err);
    return error('AI 起草失败，请稍后再试', 502);
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await events.next();
        if (!done) {
          if (value.type === 'text') controller.enqueue(encoder.encode(value.text));
          return;
        }
      } catch (err) {
        if (!request.signal.aborted) console.error('Draft stream failed', err);
      }
      try { controller.close(); } catch {}
    },
    async cancel() {
      await events.return(undefined).catch(() => {});
    },
  });
  return new Response(stream, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}
