/** Rows per page the users list offers; the API accepts nothing else. */
export const USERS_PAGE_SIZES = [10, 20, 50] as const;
export const DEFAULT_USERS_PAGE_SIZE = 20;

export function parseUsersPageSize(value: unknown): number {
  const size = Number(value);
  return (USERS_PAGE_SIZES as readonly number[]).includes(size) ? size : DEFAULT_USERS_PAGE_SIZE;
}
