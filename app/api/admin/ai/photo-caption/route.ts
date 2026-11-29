import { NextRequest } from 'next/server';
import { requireAdmin, success, error, readBody } from '../../../../../lib/admin/api-helpers';
import { aiPhotoCaptionSchema } from '../../../../../lib/admin/validators';
import { completeChat, isAiConfigured } from '../../../../../lib/ai/deepseek';
import { captionPhoto, loadCaptionImage } from '../../../../../lib/ai/photo-caption';
import { getAlbumById } from '../../../../../lib/db/albums';
import { getPhotoById } from '../../../../../lib/db/photos';

export const runtime = 'nodejs';
export const maxDuration = 60;

/** Suggests a title and description for one photo. Nothing is saved here. */
export async function POST(request: NextRequest) {
  const { error: authErr } = await requireAdmin();
  if (authErr) return authErr;
  if (!isAiConfigured()) return error('还没有配置 DEEPSEEK_API_KEY 环境变量', 503);

  const body = await readBody(request);
  if (!body) return error('请求格式无效');
  const parsed = aiPhotoCaptionSchema.safeParse(body);
  if (!parsed.success) return error(parsed.error.issues.map(e => e.message).join('; '));

  const photo = await getPhotoById(parsed.data.photoId);
  if (!photo) return error('照片不存在', 404);
  const album = await getAlbumById(photo.album_id);

  let image: string;
  try {
    // The 640px thumbnail is plenty for a caption and much quicker to fetch than the original.
    image = await loadCaptionImage(photo.thumbnail_url || photo.preview_url || photo.image_url);
  } catch (err) {
    console.error('Caption image download failed', err);
    return error('图片下载失败，没法配文', 502);
  }

  try {
    const caption = await captionPhoto(image, {
      title: album?.title ?? '',
      description: album?.description ?? null,
      location: album?.location ?? null,
    }, completeChat);
    if (!caption) return error('AI 返回的内容格式不对，请再试一次', 502);
    return success(caption);
  } catch (err) {
    console.error('Photo caption failed', err);
    return error('AI 配文失败，请稍后再试', 502);
  }
}
