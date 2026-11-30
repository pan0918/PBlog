import { NextRequest } from 'next/server';
import { requireAdmin, success, error, readBody } from '../../../../lib/admin/api-helpers';
import { sortOrderMoveSchema } from '../../../../lib/admin/validators';
import { moveRow, type SortableTable } from '../../../../lib/db/sort-order';
import {
  revalidateAfterAlbum,
  revalidateAfterFriend,
  revalidateAfterPhoto,
  revalidateAfterProject,
  revalidateAfterSong,
} from '../../../../lib/admin/revalidate';

const NOT_FOUND: Record<SortableTable, string> = {
  songs: '歌曲不存在',
  projects: '项目不存在',
  friends: '友链不存在',
  albums: '相册不存在',
  photos: '照片不存在',
  categories: '分类不存在',
};

// Category order only shows in the admin, so there is no public page to refresh.
const REVALIDATE: Partial<Record<SortableTable, () => void>> = {
  songs: revalidateAfterSong,
  projects: revalidateAfterProject,
  friends: revalidateAfterFriend,
  albums: revalidateAfterAlbum,
  photos: revalidateAfterPhoto,
};

/** Moves one row of a hand-ordered list to a position (1-based); the rest are renumbered around it. */
export async function POST(request: NextRequest) {
  const { error: authErr } = await requireAdmin();
  if (authErr) return authErr;
  const body = await readBody(request);
  if (!body) return error('请求格式无效');
  const parsed = sortOrderMoveSchema.safeParse(body);
  if (!parsed.success) return error(parsed.error.issues.map(e => e.message).join('; '));
  const { table, id, position } = parsed.data;
  try {
    if (!(await moveRow(table, id, position))) return error(NOT_FOUND[table], 404);
    REVALIDATE[table]?.();
    return success();
  } catch (err: unknown) {
    return error(err instanceof Error ? err.message : '调整顺序失败', 500);
  }
}
