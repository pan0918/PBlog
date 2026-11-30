import type { InStatement } from '@libsql/client';
import { db } from '../db';

/**
 * Tables the admin orders by hand. Their sort_order is a position, 1..N,
 * assigned automatically: a new row goes last, a deleted row closes its gap,
 * and the admin moves rows instead of typing numbers. Photos are numbered
 * within their album.
 */
export const SORTABLE_TABLES = ['songs', 'projects', 'friends', 'albums', 'photos', 'categories'] as const;
export type SortableTable = (typeof SORTABLE_TABLES)[number];

const TABLES: Record<SortableTable, { tiebreak: string; softDelete: boolean; scope?: 'album_id' }> = {
  // Rows that shared a number used to fall back on these, which is the order
  // visitors saw; renumbering keeps it.
  songs: { tiebreak: 'created_at DESC', softDelete: true },
  projects: { tiebreak: 'created_at DESC', softDelete: true },
  friends: { tiebreak: 'created_at DESC', softDelete: true },
  albums: { tiebreak: 'created_at DESC', softDelete: true },
  photos: { tiebreak: 'created_at ASC', softDelete: true, scope: 'album_id' },
  categories: { tiebreak: 'name ASC', softDelete: false },
};

/** The ORDER BY every list of the table uses, on the public site and in the admin alike. */
export function sortOrderBy(table: SortableTable, alias = '') {
  const prefix = alias ? `${alias}.` : '';
  const tiebreak = TABLES[table].tiebreak.replace(/^(\w+)/, `${prefix}$1`);
  return `${prefix}sort_order ASC, ${tiebreak}, ${prefix}id ASC`;
}

function liveRows(table: SortableTable) {
  return TABLES[table].softDelete ? 'deleted_at IS NULL' : '1';
}

/** The rows sharing one numbering: a photo's album, otherwise the whole table. */
function scopeOf(table: SortableTable, scopeSql: string) {
  const column = TABLES[table].scope;
  return column ? ` AND ${column} = ${scopeSql}` : '';
}

/** SQL for the number after the last one in use; `?` stands for the album id for photos. */
export function nextSortOrderSql(table: SortableTable) {
  return `(SELECT COALESCE(MAX(sort_order), 0) + 1 FROM ${table} WHERE ${liveRows(table)}${scopeOf(table, '?')})`;
}

/**
 * Numbers the rows 1..N in their current order, touching only rows whose
 * number changes. For photos, `scope` is the album id, or `{ rowId }` for the
 * album a given photo is (or was) in.
 */
export function renumberStatement(table: SortableTable, scope?: string | { rowId: string }): InStatement {
  const column = TABLES[table].scope;
  const byRow = typeof scope === 'object';
  return {
    sql: `UPDATE ${table} SET sort_order = r.n
          FROM (SELECT id, ROW_NUMBER() OVER (ORDER BY ${sortOrderBy(table)}) AS n
                FROM ${table} WHERE ${liveRows(table)}${scopeOf(table, byRow ? `(SELECT ${column} FROM ${table} WHERE id = ?)` : '?')}) AS r
          WHERE ${table}.id = r.id AND ${table}.sort_order <> r.n`,
    args: column ? [byRow ? scope.rowId : scope ?? null] : [],
  };
}

/**
 * Puts one row at a position (1-based, clamped to the list) and numbers the
 * rest around it, in a single statement. Photos move within their own album.
 */
export function moveStatement(table: SortableTable, id: string, position: number): InStatement {
  return {
    sql: `UPDATE ${table} SET sort_order = r.n
          FROM (
            SELECT id, CASE WHEN moving THEN target ELSE rn + (rn >= target) END AS n
            FROM (
              SELECT id, id = ?1 AS moving,
                     ROW_NUMBER() OVER (PARTITION BY id = ?1 ORDER BY ${sortOrderBy(table)}) AS rn,
                     MIN(MAX(?2, 1), COUNT(*) OVER ()) AS target
              FROM ${table}
              WHERE ${liveRows(table)}${scopeOf(table, `(SELECT ${TABLES[table].scope} FROM ${table} WHERE id = ?1)`)}
            )
          ) AS r
          WHERE ${table}.id = r.id AND ${table}.sort_order <> r.n
            AND EXISTS (SELECT 1 FROM ${table} WHERE id = ?1 AND ${liveRows(table)})`,
    args: [id, Math.trunc(position)],
  };
}

/** Moves a row; false when it does not exist (or was deleted). */
export async function moveRow(table: SortableTable, id: string, position: number): Promise<boolean> {
  const [found] = await db.batch([
    { sql: `SELECT 1 FROM ${table} WHERE id = ? AND ${liveRows(table)}`, args: [id] },
    moveStatement(table, id, position),
  ], 'write');
  return found.rows.length > 0;
}

/**
 * Admin lists come here before they are shown. Rows numbered by hand in the
 * past (many 0s, gaps, repeats) are renumbered 1..N once, in the order they
 * already appear in; after that the list is already in sequence and nothing
 * is written.
 */
export async function inSequence<T extends { sort_order: number }>(table: SortableTable, rows: T[], scopeValue?: string): Promise<T[]> {
  if (rows.every((row, index) => Number(row.sort_order) === index + 1)) return rows;
  try {
    await db.execute(renumberStatement(table, scopeValue));
  } catch (error) {
    // The list still shows in the right order; the numbers get fixed next time.
    console.error(`[sort-order] renumbering ${table} failed`, error);
    return rows;
  }
  return rows.map((row, index) => ({ ...row, sort_order: index + 1 }));
}
