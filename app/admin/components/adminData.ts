"use client";

/**
 * A small in-memory cache for admin GET requests (stale-while-revalidate).
 * A page opened again shows its last data at once and refreshes in the
 * background; hovering a sidebar link starts the request early. Any write to
 * the admin API clears the cache, so a list never outlives an edit.
 */

import { DEFAULT_USERS_PAGE_SIZE, parseUsersPageSize } from '../../../lib/admin/users-page-size';

export interface AdminPayload<T = unknown> {
  ok: boolean;
  data?: T;
  message?: string;
}

const MAX_ENTRIES = 40;
/** Data younger than this is reused without asking the server again. */
const FRESH_MS = 15_000;

const cache = new Map<string, { payload: AdminPayload; at: number }>();
const inflight = new Map<string, Promise<AdminPayload>>();
/** Bumped on every write; responses from before a write are not kept. */
let generation = 0;

function remember(url: string, payload: AdminPayload, startedIn: number) {
  if (!payload.ok || startedIn !== generation) return;
  cache.delete(url);
  cache.set(url, { payload, at: Date.now() });
  if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value as string);
}

/**
 * GETs an admin API. Data fetched in the last few seconds (say, by a hover
 * prefetch) is reused as is, and overlapping requests share one fetch.
 */
export function loadAdminJson<T = unknown>(url: string): Promise<AdminPayload<T>> {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < FRESH_MS) return Promise.resolve(hit.payload as AdminPayload<T>);
  let request = inflight.get(url);
  if (!request) {
    const startedIn = generation;
    request = fetch(url)
      .then((response) => response.json() as Promise<AdminPayload>)
      .then((payload) => {
        remember(url, payload, startedIn);
        return payload;
      })
      .finally(() => {
        if (inflight.get(url) === request) inflight.delete(url);
      });
    inflight.set(url, request);
  }
  return request as Promise<AdminPayload<T>>;
}

/** The last successful data for a URL, if any. */
export function peekAdminData<T>(url: string): T | undefined {
  return cache.get(url)?.payload.data as T | undefined;
}

/** Starts loading a URL ahead of time, unless it is already fresh or on its way. */
export function prefetchAdminJson(url: string) {
  loadAdminJson(url).catch(() => {});
}

/** What the post editor loads first; hovering a link to it starts the requests. */
export function prefetchPostEditor(postId?: string | number) {
  if (postId) prefetchAdminJson(`/api/admin/posts/${postId}`);
  prefetchAdminJson('/api/admin/categories');
  prefetchAdminJson('/api/admin/tags');
}

export function invalidateAdminData() {
  generation += 1;
  cache.clear();
  inflight.clear();
}

/**
 * Clears the cache after any non-GET request to the admin API, wherever it is
 * made. Returns a function that removes the hook.
 */
export function watchAdminWrites(): () => void {
  const original = window.fetch;
  const watched: typeof fetch = async (input, init) => {
    const response = await original(input, init);
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (method !== 'GET' && method !== 'HEAD' && url.includes('/api/admin/')) invalidateAdminData();
    return response;
  };
  window.fetch = watched;
  return () => {
    if (window.fetch === watched) window.fetch = original;
  };
}

/** The users list URL, shared by the page and the sidebar prefetch so they match. */
export function adminUsersUrl(input: { page: number; pageSize: number; query?: string; status?: string }) {
  const params = new URLSearchParams({ page: String(input.page), pageSize: String(input.pageSize) });
  if (input.query) params.set('query', input.query);
  if (input.status && input.status !== 'all') params.set('status', input.status);
  return `/api/admin/users?${params}`;
}

/** The comments list URL, shared by the page and the sidebar prefetch. */
export function adminCommentsUrl(input: { page: number; query?: string; status?: string }) {
  const params = new URLSearchParams({ page: String(input.page) });
  if (input.query) params.set('query', input.query);
  if (input.status && input.status !== 'all') params.set('status', input.status);
  return `/api/admin/comments?${params}`;
}

const USERS_PAGE_SIZE_KEY = 'admin-users-page-size';

export function readUsersPageSize(): number {
  try {
    return parseUsersPageSize(localStorage.getItem(USERS_PAGE_SIZE_KEY));
  } catch {
    return DEFAULT_USERS_PAGE_SIZE;
  }
}

export function saveUsersPageSize(size: number) {
  try { localStorage.setItem(USERS_PAGE_SIZE_KEY, String(size)); } catch {}
}
