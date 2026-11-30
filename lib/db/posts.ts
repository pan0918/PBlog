import type { InStatement } from '@libsql/client';
import { db } from '../db';

export type PostStatus = 'draft' | 'published';

export interface PostRecord {
  id: string;
  title: string;
  slug: string;
  summary: string | null;
  content: string;
  cover_url: string | null;
  category_id: string | null;
  status: PostStatus;
  is_pinned: number;
  view_count: number;
  published_at: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface PostWithMeta extends PostRecord {
  category_name: string | null;
  category_slug: string | null;
  tags: { id: string; name: string; slug: string }[];
}

export interface PostInput {
  title: string;
  slug: string;
  summary?: string | null;
  content: string;
  cover_url?: string | null;
  category_id?: string | null;
  status?: PostStatus;
  is_pinned?: number;
  published_at?: string | null;
}

export type PostUpdateInput = Partial<PostInput>;

/** A post's tags as a JSON array, so a post and its tags come back in one query. */
const TAGS_JSON = `COALESCE((
  SELECT json_group_array(json_object('id', t.id, 'name', t.name, 'slug', t.slug))
  FROM post_tags pt JOIN tags t ON t.id = pt.tag_id
  WHERE pt.post_id = p.id
), '[]') AS tags_json`;

const POST_BY_ID_SQL = `SELECT p.*, c.name as category_name, c.slug as category_slug, ${TAGS_JSON}
  FROM posts p LEFT JOIN categories c ON p.category_id = c.id
  WHERE p.id = ? AND p.deleted_at IS NULL`;

/** A plain object from a result row, with tags_json turned into tags. */
function toPostWithMeta(columns: string[], row: ArrayLike<unknown>): PostWithMeta {
  const record: Record<string, unknown> = {};
  columns.forEach((column, index) => { record[column] = row[index]; });
  let tags: PostWithMeta['tags'] = [];
  try {
    const parsed = JSON.parse(String(record.tags_json ?? '[]'));
    if (Array.isArray(parsed)) tags = parsed;
  } catch {}
  delete record.tags_json;
  return { ...(record as unknown as PostWithMeta), tags };
}

export type AdminPostListItem = Omit<PostWithMeta, 'content'>;

/** 后台：获取所有文章（含草稿）。列表不需要正文，不返回 content。 */
export async function getAdminPosts(): Promise<AdminPostListItem[]> {
  const result = await db.execute(`
    SELECT p.id, p.title, p.slug, p.summary, p.cover_url, p.category_id, p.status, p.is_pinned, p.view_count,
           p.published_at, p.created_at, p.updated_at, p.deleted_at,
           c.name as category_name, c.slug as category_slug, ${TAGS_JSON}
    FROM posts p
    LEFT JOIN categories c ON p.category_id = c.id
    WHERE p.deleted_at IS NULL
    ORDER BY p.updated_at DESC
  `);
  return result.rows.map((row) => toPostWithMeta(result.columns, row));
}

/** 根据 ID 获取文章 */
export async function getPostById(id: string): Promise<PostWithMeta | null> {
  const result = await db.execute({ sql: POST_BY_ID_SQL, args: [id] });
  return result.rows.length > 0 ? toPostWithMeta(result.columns, result.rows[0]) : null;
}

/** 前台：根据 slug 获取已发布文章 */
export async function getPublishedPostBySlug(slug: string): Promise<PostWithMeta | null> {
  let result = await db.execute({
    sql: `SELECT p.*, c.name as category_name, c.slug as category_slug FROM posts p LEFT JOIN categories c ON p.category_id = c.id WHERE p.slug = ? AND p.status = 'published' AND p.deleted_at IS NULL`,
    args: [slug],
  });
  if (result.rows.length === 0 && slug.includes('/')) {
    const legacySlug = slug.replace(/\//g, '-');
    result = await db.execute({
      sql: `SELECT p.*, c.name as category_name, c.slug as category_slug FROM posts p LEFT JOIN categories c ON p.category_id = c.id WHERE p.slug = ? AND p.status = 'published' AND p.deleted_at IS NULL`,
      args: [legacySlug],
    });
  }
  if (result.rows.length === 0) return null;
  const post = result.rows[0] as unknown as PostWithMeta;
  const tagsResult = await db.execute({
    sql: `SELECT t.id, t.name, t.slug FROM tags t JOIN post_tags pt ON pt.tag_id = t.id WHERE pt.post_id = ?`,
    args: [post.id],
  });
  post.tags = tagsResult.rows as unknown as { id: string; name: string; slug: string }[];
  return post;
}

/**
 * Links tags to a post. Runs only while the post exists and isn't deleted, so a
 * write batch for a missing post leaves post_tags alone.
 */
function insertPostTags(postId: string, tagIds: string[]) {
  return {
    sql: `INSERT INTO post_tags (post_id, tag_id)
          SELECT ?, value FROM json_each(?)
          WHERE EXISTS (SELECT 1 FROM posts WHERE id = ? AND deleted_at IS NULL)`,
    args: [postId, JSON.stringify([...new Set(tagIds)]), postId],
  };
}

/**
 * 创建文章及标签，保证原子写入。All statements go to the database in one write
 * batch: a single round trip, applied together or not at all.
 */
export async function createPostWithTags(
  input: PostInput,
  tagIds: string[],
): Promise<PostWithMeta> {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const publishedAt = input.status === 'published' ? (input.published_at || now) : null;
  const results = await db.batch([
    {
      sql: `INSERT INTO posts (id, title, slug, summary, content, cover_url, category_id, status, is_pinned, view_count, published_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
      args: [id, input.title, input.slug, input.summary || null, input.content, input.cover_url || null, input.category_id || null, input.status || 'draft', input.is_pinned || 0, publishedAt, now, now],
    },
    ...(tagIds.length ? [insertPostTags(id, tagIds)] : []),
    { sql: POST_BY_ID_SQL, args: [id] },
  ], 'write');

  const created = results[results.length - 1];
  if (created.rows.length === 0) throw new Error('文章创建后无法读取');
  return toPostWithMeta(created.columns, created.rows[0]);
}

/**
 * 更新文章及标签，保证原子写入。One write batch: read the old slug, update,
 * replace the tags and read the result back, in a single round trip.
 */
export async function updatePostWithTags(
  id: string,
  input: PostUpdateInput,
  tagIds?: string[],
): Promise<{ post: PostWithMeta | null; previousSlug: string | null }> {
  const now = new Date().toISOString();
  const fields: string[] = [];
  const args: (string | number | null)[] = [];

  if (input.title !== undefined) { fields.push('title = ?'); args.push(input.title); }
  if (input.slug !== undefined) { fields.push('slug = ?'); args.push(input.slug); }
  if (input.summary !== undefined) { fields.push('summary = ?'); args.push(input.summary); }
  if (input.content !== undefined) { fields.push('content = ?'); args.push(input.content); }
  if (input.cover_url !== undefined) { fields.push('cover_url = ?'); args.push(input.cover_url); }
  if (input.category_id !== undefined) { fields.push('category_id = ?'); args.push(input.category_id); }
  if (input.status !== undefined) {
    fields.push('status = ?'); args.push(input.status);
    // Publishing for the first time stamps the date; a post published before keeps its date.
    if (input.status === 'published' && !input.published_at) {
      fields.push('published_at = COALESCE(published_at, ?)'); args.push(now);
    }
  }
  if (input.is_pinned !== undefined) { fields.push('is_pinned = ?'); args.push(input.is_pinned); }
  if (input.published_at !== undefined) { fields.push('published_at = ?'); args.push(input.published_at); }

  const statements: InStatement[] = [
    // Read before the update, so a slug change still revalidates the old URL.
    { sql: 'SELECT slug FROM posts WHERE id = ? AND deleted_at IS NULL', args: [id] },
  ];
  if (fields.length > 0) {
    statements.push({
      sql: `UPDATE posts SET ${fields.join(', ')}, updated_at = ? WHERE id = ? AND deleted_at IS NULL`,
      args: [...args, now, id],
    });
  }
  if (tagIds !== undefined) {
    statements.push({
      sql: `DELETE FROM post_tags WHERE post_id = ? AND EXISTS (SELECT 1 FROM posts WHERE id = ? AND deleted_at IS NULL)`,
      args: [id, id],
    });
    if (tagIds.length) statements.push(insertPostTags(id, tagIds));
  }
  statements.push({ sql: POST_BY_ID_SQL, args: [id] });

  const results = await db.batch(statements, 'write');
  const previous = results[0].rows[0] as Record<string, unknown> | undefined;
  if (!previous) return { post: null, previousSlug: null };
  const updated = results[results.length - 1];
  return {
    post: updated.rows.length > 0 ? toPostWithMeta(updated.columns, updated.rows[0]) : null,
    previousSlug: previous.slug as string,
  };
}

/** 软删除文章 */
export async function softDeletePost(id: string): Promise<void> {
  const now = new Date().toISOString();
  await db.execute({ sql: `UPDATE posts SET deleted_at = ?, updated_at = ? WHERE id = ?`, args: [now, now, id] });
}

/** 增加浏览量 */
export async function incrementViewCount(id: string): Promise<void> {
  await db.execute({ sql: `UPDATE posts SET view_count = view_count + 1 WHERE id = ?`, args: [id] });
}

export async function getPostSlugsByCategoryId(categoryId: string): Promise<string[]> {
  const result = await db.execute({
    sql: `SELECT slug FROM posts WHERE category_id = ? AND status = 'published' AND deleted_at IS NULL`,
    args: [categoryId],
  });
  return result.rows.map((row: Record<string, unknown>) => row.slug as string);
}

export async function getPostSlugsByTagId(tagId: string): Promise<string[]> {
  const result = await db.execute({
    sql: `SELECT p.slug
          FROM posts p
          JOIN post_tags pt ON pt.post_id = p.id
          WHERE pt.tag_id = ? AND p.status = 'published' AND p.deleted_at IS NULL`,
    args: [tagId],
  });
  return result.rows.map((row: Record<string, unknown>) => row.slug as string);
}
