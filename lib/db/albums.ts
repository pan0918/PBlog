import { db } from '../db';
import { inSequence, nextSortOrderSql, renumberStatement, sortOrderBy } from './sort-order';

export interface AlbumRecord {
  id: string;
  title: string;
  slug: string;
  description: string | null;
  cover_url: string | null;
  location: string | null;
  status: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export async function getPublishedAlbums(): Promise<AlbumRecord[]> {
  const result = await db.execute(`SELECT * FROM albums WHERE status = 'published' AND deleted_at IS NULL ORDER BY ${sortOrderBy('albums')}`);
  return result.rows as unknown as AlbumRecord[];
}

export type AdminAlbum = AlbumRecord & { photo_count: number };

/** 后台相册列表，带每个相册的照片数，一次查询。 */
export async function getAdminAlbumsWithPhotoCount(): Promise<AdminAlbum[]> {
  const result = await db.execute(`
    SELECT a.*, (SELECT COUNT(*) FROM photos p WHERE p.album_id = a.id AND p.deleted_at IS NULL) AS photo_count
    FROM albums a WHERE a.deleted_at IS NULL ORDER BY ${sortOrderBy('albums', 'a')}
  `);
  return inSequence('albums', result.rows.map((row) => ({ ...(row as unknown as AlbumRecord), photo_count: Number(row.photo_count ?? 0) })));
}

export async function getAlbumById(id: string): Promise<AlbumRecord | null> {
  const result = await db.execute({ sql: `SELECT * FROM albums WHERE id = ? AND deleted_at IS NULL`, args: [id] });
  return result.rows.length > 0 ? (result.rows[0] as unknown as AlbumRecord) : null;
}

/** A new album is numbered after the last one. */
export async function createAlbum(input: { title: string; slug: string; description?: string | null; cover_url?: string | null; location?: string | null; status?: string }): Promise<AlbumRecord> {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await db.execute({
    sql: `INSERT INTO albums (id, title, slug, description, cover_url, location, status, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ${nextSortOrderSql('albums')}, ?, ?)`,
    args: [id, input.title, input.slug, input.description || null, input.cover_url || null, input.location || null, input.status || 'published', now, now],
  });
  return getAlbumById(id) as Promise<AlbumRecord>;
}

export async function updateAlbum(id: string, input: Partial<{ title: string; slug: string; description: string | null; cover_url: string | null; location: string | null; status: string }>): Promise<void> {
  const now = new Date().toISOString();
  const fields: string[] = [];
  const args: (string | number | null)[] = [];
  if (input.title !== undefined) { fields.push('title = ?'); args.push(input.title); }
  if (input.slug !== undefined) { fields.push('slug = ?'); args.push(input.slug); }
  if (input.description !== undefined) { fields.push('description = ?'); args.push(input.description); }
  if (input.cover_url !== undefined) { fields.push('cover_url = ?'); args.push(input.cover_url); }
  if (input.location !== undefined) { fields.push('location = ?'); args.push(input.location); }
  if (input.status !== undefined) { fields.push('status = ?'); args.push(input.status); }
  if (fields.length === 0) return;
  fields.push('updated_at = ?'); args.push(now);
  args.push(id);
  await db.execute({ sql: `UPDATE albums SET ${fields.join(', ')} WHERE id = ? AND deleted_at IS NULL`, args });
}

/**
 * Deletes an album together with its photos (so photo counts drop with it)
 * and closes the gap it leaves in the numbering.
 */
export async function softDeleteAlbum(id: string): Promise<void> {
  const now = new Date().toISOString();
  await db.batch([
    { sql: `UPDATE albums SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL`, args: [now, now, id] },
    { sql: `UPDATE photos SET deleted_at = ?, updated_at = ? WHERE album_id = ? AND deleted_at IS NULL`, args: [now, now, id] },
    renumberStatement('albums'),
  ], 'write');
}
