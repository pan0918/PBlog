import { NextRequest } from 'next/server';
import { requireAdmin, success, error, readBody } from '../../../../lib/admin/api-helpers';
import { createAlbumSchema } from '../../../../lib/admin/validators';
import { getAdminAlbumsWithPhotoCount, createAlbum } from '../../../../lib/db/albums';
import { revalidateAfterAlbum } from '../../../../lib/admin/revalidate';

export async function GET() {
  const { error: authErr } = await requireAdmin();
  if (authErr) return authErr;
  return success(await getAdminAlbumsWithPhotoCount());
}

export async function POST(request: NextRequest) {
  const { error: authErr } = await requireAdmin();
  if (authErr) return authErr;
  const body = await readBody(request);
  if (!body) return error('请求格式无效');
  const parsed = createAlbumSchema.safeParse(body);
  if (!parsed.success) return error(parsed.error.issues.map(e => e.message).join('; '));
  try {
    const album = await createAlbum(parsed.data);
    revalidateAfterAlbum();
    return success(album);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '创建失败';
    return error(msg.includes('UNIQUE') ? 'slug 已存在' : msg);
  }
}
