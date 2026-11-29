import { NextRequest } from 'next/server';
import { requireAdmin, success, error, readBody } from '../../../../../lib/admin/api-helpers';
import { aiProofreadSchema } from '../../../../../lib/admin/validators';
import { completeChat, isAiConfigured } from '../../../../../lib/ai/deepseek';
import { proofread } from '../../../../../lib/ai/proofread';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  const { error: authErr } = await requireAdmin();
  if (authErr) return authErr;
  if (!isAiConfigured()) return error('还没有配置 DEEPSEEK_API_KEY 环境变量', 503);

  const body = await readBody(request);
  if (!body) return error('请求格式无效');
  const parsed = aiProofreadSchema.safeParse(body);
  if (!parsed.success) return error(parsed.error.issues.map(e => e.message).join('; '));

  const result = await proofread(parsed.data.content, completeChat);
  if (result.failedChunks > 0 && result.suggestions.length === 0) {
    return error('AI 校对失败，请稍后再试', 502);
  }
  return success(result);
}
