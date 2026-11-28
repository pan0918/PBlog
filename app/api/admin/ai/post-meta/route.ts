import { NextRequest } from 'next/server';
import { requireAdmin, success, error, readBody } from '../../../../../lib/admin/api-helpers';
import { aiPostMetaSchema } from '../../../../../lib/admin/validators';
import { completeChat, isAiConfigured } from '../../../../../lib/ai/deepseek';
import { generatePostMeta } from '../../../../../lib/ai/post-meta';
import { getAllTags } from '../../../../../lib/db/tags';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  const { error: authErr } = await requireAdmin();
  if (authErr) return authErr;
  if (!isAiConfigured()) return error('还没有配置 DEEPSEEK_API_KEY 环境变量', 503);

  const body = await readBody(request);
  if (!body) return error('请求格式无效');
  const parsed = aiPostMetaSchema.safeParse(body);
  if (!parsed.success) return error(parsed.error.issues.map(e => e.message).join('; '));

  try {
    const existingTags = (await getAllTags()).map((tag) => tag.name);
    const meta = await generatePostMeta({ ...parsed.data, existingTags }, completeChat);
    return success(meta);
  } catch (err) {
    console.error('Post meta generation failed', err);
    return error('AI 生成失败，请稍后再试', 502);
  }
}
