import { db } from '../db';
import { sortOrderBy } from '../db/sort-order';
import { toPlainDescription } from '../seo';
import { postSlugFromPath } from './site-paths';

// What the cat can look up. Only the owner's own published writing is
// searchable: posts, projects and moments. Comments and guestbook messages are
// left out on purpose.

type DbLike = Pick<typeof db, 'execute'>;

const MAX_TERMS = 4;
const MAX_ROWS_PER_KIND = 20;
const MAX_RESULTS = 6;
const SNIPPET_LENGTH = 80;
/** About 4,000 tokens: enough to answer questions about a long post. */
const MAX_ARTICLE_CHARS = 6_000;

export interface SiteSearchResult {
  kind: '文章' | '项目' | '说说';
  title: string;
  url: string;
  date: string | null;
  snippet: string;
}

export function toSearchTerms(query: string): string[] {
  const words = query.toLowerCase().split(/[\s,，、;；|/]+/).map((word) => word.trim().slice(0, 30));
  const terms = [...new Set(words.filter((word) => word.length >= 2))];
  if (!terms.length && query.trim()) terms.push(query.trim().toLowerCase().slice(0, 30));
  return terms.slice(0, MAX_TERMS);
}

const likePattern = (term: string) => `%${term.replace(/[\\%_]/g, '\\$&')}%`;

/** `(col1 LIKE ? OR col2 LIKE ?) OR (...)` for every term, plus its arguments. */
function matchAny(columns: string[], terms: string[]) {
  const clause = terms
    .map(() => `(${columns.map((column) => `lower(${column}) LIKE ? ESCAPE '\\'`).join(' OR ')})`)
    .join(' OR ');
  const args = terms.flatMap((term) => columns.map(() => likePattern(term)));
  return { clause, args };
}

function countOccurrences(haystack: string, needle: string, cap = 5) {
  let count = 0;
  for (let index = haystack.indexOf(needle); index !== -1 && count < cap; index = haystack.indexOf(needle, index + needle.length)) {
    count += 1;
  }
  return count;
}

function snippetAround(text: string, terms: string[]) {
  const plain = toPlainDescription(text, Number.POSITIVE_INFINITY);
  const lower = plain.toLowerCase();
  const hit = terms.map((term) => lower.indexOf(term)).filter((index) => index >= 0).sort((a, b) => a - b)[0] ?? 0;
  const start = Math.max(0, hit - 20);
  const window = plain.slice(start, start + SNIPPET_LENGTH);
  return `${start > 0 ? '…' : ''}${window}${start + SNIPPET_LENGTH < plain.length ? '…' : ''}`;
}

function score(terms: string[], fields: { title: string; strong?: string; body: string }) {
  const title = fields.title.toLowerCase();
  const strong = (fields.strong ?? '').toLowerCase();
  const body = fields.body.toLowerCase();
  return terms.reduce((total, term) => total
    + (title.includes(term) ? 6 : 0)
    + (strong.includes(term) ? 3 : 0)
    + countOccurrences(body, term), 0);
}

const dateOnly = (value: unknown) => (typeof value === 'string' && value ? value.slice(0, 10) : null);

export async function searchSite(query: string, client: DbLike = db): Promise<SiteSearchResult[]> {
  const terms = toSearchTerms(query);
  if (!terms.length) return [];

  const tagNames = `COALESCE((SELECT group_concat(t.name, ' ') FROM post_tags pt JOIN tags t ON t.id = pt.tag_id WHERE pt.post_id = p.id), '')`;
  const posts = matchAny(['p.title', "COALESCE(p.summary, '')", 'p.content', tagNames], terms);
  const projects = matchAny(['title', "COALESCE(description, '')", "COALESCE(content, '')"], terms);
  const moments = matchAny(['content'], terms);

  const [postRows, projectRows, momentRows] = await Promise.all([
    client.execute({
      sql: `SELECT p.slug, p.title, p.summary, p.content, p.published_at, ${tagNames} AS tag_text
            FROM posts p WHERE p.status = 'published' AND p.deleted_at IS NULL AND (${posts.clause})
            ORDER BY p.published_at DESC LIMIT ${MAX_ROWS_PER_KIND}`,
      args: posts.args,
    }),
    client.execute({
      sql: `SELECT title, description, content, started_at FROM projects
            WHERE status = 'published' AND deleted_at IS NULL AND (${projects.clause})
            ORDER BY ${sortOrderBy('projects')} LIMIT ${MAX_ROWS_PER_KIND}`,
      args: projects.args,
    }),
    client.execute({
      sql: `SELECT content, COALESCE(published_at, created_at) AS at FROM moments
            WHERE status = 'published' AND deleted_at IS NULL AND (${moments.clause})
            ORDER BY at DESC LIMIT ${MAX_ROWS_PER_KIND}`,
      args: moments.args,
    }),
  ]);

  const scored: Array<SiteSearchResult & { score: number }> = [];
  for (const row of postRows.rows as Record<string, unknown>[]) {
    const title = String(row.title ?? '');
    const summary = String(row.summary ?? '');
    const content = String(row.content ?? '');
    scored.push({
      kind: '文章',
      title,
      url: `/posts/${String(row.slug).split('/').map(encodeURIComponent).join('/')}`,
      date: dateOnly(row.published_at),
      snippet: summary || snippetAround(content, terms),
      score: score(terms, { title, strong: `${String(row.tag_text ?? '')} ${summary}`, body: content }) + 2,
    });
  }
  for (const row of projectRows.rows as Record<string, unknown>[]) {
    const title = String(row.title ?? '');
    const description = String(row.description ?? '');
    scored.push({
      kind: '项目',
      title,
      url: '/projects',
      date: dateOnly(row.started_at),
      snippet: description || snippetAround(String(row.content ?? ''), terms),
      score: score(terms, { title, strong: description, body: String(row.content ?? '') }) + 1,
    });
  }
  for (const row of momentRows.rows as Record<string, unknown>[]) {
    const content = String(row.content ?? '');
    scored.push({
      kind: '说说',
      title: toPlainDescription(content, 20),
      url: '/moments',
      date: dateOnly(row.at),
      snippet: snippetAround(content, terms),
      score: score(terms, { title: '', body: content }),
    });
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_RESULTS)
    .map(({ score: _score, ...result }) => result);
}

export interface SiteArticle {
  title: string;
  url: string;
  date: string | null;
  text: string;
  truncated: boolean;
}

const POST_BY_SLUG = `SELECT slug, title, summary, content, published_at FROM posts
  WHERE slug = ? AND status = 'published' AND deleted_at IS NULL`;

async function findPublishedPost(slug: string, client: DbLike) {
  let result = await client.execute({ sql: POST_BY_SLUG, args: [slug] });
  // Older posts were stored with "-" where the URL now has "/".
  if (!result.rows.length && slug.includes('/')) {
    result = await client.execute({ sql: POST_BY_SLUG, args: [slug.replace(/\//g, '-')] });
  }
  return (result.rows[0] as Record<string, unknown> | undefined) ?? null;
}

/** The text of a published post at a /posts/... path, or null. */
export async function readArticle(path: string, client: DbLike = db): Promise<SiteArticle | null> {
  const slug = postSlugFromPath(path);
  if (!slug) return null;
  const row = await findPublishedPost(slug, client);
  if (!row) return null;

  const text = String(row.content ?? '')
    .replace(/!\[[^\]]*]\([^)]*\)/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return {
    title: String(row.title ?? ''),
    url: `/posts/${String(row.slug).split('/').map(encodeURIComponent).join('/')}`,
    date: dateOnly(row.published_at),
    text: text.slice(0, MAX_ARTICLE_CHARS),
    truncated: text.length > MAX_ARTICLE_CHARS,
  };
}

export async function postExists(path: string, client: DbLike = db): Promise<boolean> {
  const slug = postSlugFromPath(path);
  return slug ? Boolean(await findPublishedPost(slug, client)) : false;
}

export interface SongSummary {
  id: string;
  title: string;
  artist: string;
}

export async function listSongs(client: DbLike = db): Promise<SongSummary[]> {
  const result = await client.execute(
    `SELECT id, title, artist FROM songs WHERE deleted_at IS NULL ORDER BY ${sortOrderBy('songs')}`,
  );
  return (result.rows as Record<string, unknown>[]).map((row) => ({
    id: String(row.id),
    title: String(row.title ?? ''),
    artist: String(row.artist ?? ''),
  }));
}

const normalizeName = (value: string) => value.toLowerCase().replace(/[\s《》「」"'“”‘’()（）\-_.·,，!！?？]/g, '');

/** Best match for a song title (or, failing that, an artist) the visitor asked for. */
export function findSong(songs: SongSummary[], wanted: string): SongSummary | null {
  const name = normalizeName(wanted);
  if (!name) return null;
  const byTitle = songs.find((song) => normalizeName(song.title) === name)
    ?? songs.find((song) => {
      const title = normalizeName(song.title);
      return title.includes(name) || (title.length >= 2 && name.includes(title));
    });
  if (byTitle) return byTitle;
  const byArtist = songs.filter((song) => {
    const artist = normalizeName(song.artist);
    return artist && (artist === name || name.includes(artist));
  });
  return byArtist.length ? byArtist[Math.floor(Math.random() * byArtist.length)] : null;
}
