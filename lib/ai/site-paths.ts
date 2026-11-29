// Shared by the server (navigate tool) and the browser (links in chat replies),
// so it must not import anything server-only.

/** Top-level pages a visitor can be sent to. Posts live under /posts/. */
export const SITE_SECTIONS: Record<string, string> = {
  '/': '首页',
  '/timeline': '归档',
  '/moments': '说说',
  '/projects': '开源项目',
  '/photowall': '照片墙',
  '/music': '音乐',
  '/friends': '友链',
  '/chatter': '留言墙',
  '/about': '关于',
};

const BASE = 'https://site.invalid';

/**
 * Returns the path if it points to a public page of this blog, otherwise null.
 * External links, protocol-relative URLs, /admin and /api are all rejected.
 */
export function normalizeSitePath(raw: string): string | null {
  const value = raw.trim();
  if (!value.startsWith('/') || value.startsWith('//') || /[\\\s]/.test(value)) return null;
  let url: URL;
  try {
    url = new URL(value, BASE);
  } catch {
    return null;
  }
  if (url.origin !== BASE) return null;
  const path = url.pathname.replace(/\/+$/, '') || '/';
  if (path in SITE_SECTIONS || /^\/posts\/[^/]+(\/[^/]+)*$/.test(path)) return path + url.hash;
  return null;
}

/** The post slug for a /posts/... path, or null for any other page. */
export function postSlugFromPath(path: string): string | null {
  const match = /^\/posts\/(.+?)\/?(?:#.*)?$/.exec(path);
  if (!match) return null;
  try {
    return match[1].split('/').map(decodeURIComponent).join('/');
  } catch {
    return null;
  }
}
