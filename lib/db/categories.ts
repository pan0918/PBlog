import { db } from '../db';
import { inSequence, nextSortOrderSql, renumberStatement, sortOrderBy } from './sort-order';

export interface CategoryRecord {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export async function getAllCategories(): Promise<CategoryRecord[]> {
  const result = await db.execute(`SELECT * FROM categories ORDER BY ${sortOrderBy('categories')}`);
  return inSequence('categories', result.rows as unknown as CategoryRecord[]);
}

export async function getCategoryById(id: string): Promise<CategoryRecord | null> {
  const result = await db.execute({ sql: `SELECT * FROM categories WHERE id = ?`, args: [id] });
  return result.rows.length > 0 ? (result.rows[0] as unknown as CategoryRecord) : null;
}

/** A new category is numbered after the last one. */
export async function createCategory(input: { name: string; slug: string; description?: string | null }): Promise<CategoryRecord> {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await db.execute({
    sql: `INSERT INTO categories (id, name, slug, description, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ${nextSortOrderSql('categories')}, ?, ?)`,
    args: [id, input.name, input.slug, input.description || null, now, now],
  });
  return getCategoryById(id) as Promise<CategoryRecord>;
}

export async function updateCategory(id: string, input: Partial<{ name: string; slug: string; description: string | null }>): Promise<void> {
  const now = new Date().toISOString();
  const fields: string[] = [];
  const args: (string | number | null)[] = [];
  if (input.name !== undefined) { fields.push('name = ?'); args.push(input.name); }
  if (input.slug !== undefined) { fields.push('slug = ?'); args.push(input.slug); }
  if (input.description !== undefined) { fields.push('description = ?'); args.push(input.description); }
  if (fields.length === 0) return;
  fields.push('updated_at = ?'); args.push(now);
  args.push(id);
  await db.execute({ sql: `UPDATE categories SET ${fields.join(', ')} WHERE id = ?`, args });
}

/** Deletes a category and closes the gap it leaves in the numbering. */
export async function deleteCategory(id: string): Promise<void> {
  await db.batch([
    { sql: `DELETE FROM categories WHERE id = ?`, args: [id] },
    renumberStatement('categories'),
  ], 'write');
}
