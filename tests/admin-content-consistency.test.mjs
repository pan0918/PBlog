import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("post and tag writes are atomic and take one round trip", async () => {
  const posts = await readFile("lib/db/posts.ts", "utf8");

  assert.match(posts, /createPostWithTags/);
  assert.match(posts, /updatePostWithTags/);
  // A write batch runs as one transaction: everything applies or nothing does.
  assert.equal((posts.match(/db\.batch\([\s\S]*?'write'\)/g) || []).length, 2);
  assert.doesNotMatch(posts, /db\.transaction\(/);
  assert.match(posts, /DELETE FROM post_tags WHERE post_id = \?/);
  assert.match(posts, /INSERT INTO post_tags \(post_id, tag_id\)/);
  // No per-post tag queries in the list.
  assert.doesNotMatch(posts, /for \(const post of posts\)/);
});

test("post updates return the previous slug and revalidate old and new paths", async () => {
  const [posts, route, revalidate] = await Promise.all([
    readFile("lib/db/posts.ts", "utf8"),
    readFile("app/api/admin/posts/[id]/route.ts", "utf8"),
    readFile("lib/admin/revalidate.ts", "utf8"),
  ]);

  assert.match(posts, /previousSlug/);
  assert.match(route, /previousSlug/);
  assert.match(route, /revalidateAfterPost\(\[previousSlug,\s*post\?\.slug\]\)/);
  assert.match(revalidate, /revalidatePath\(['"]\/about['"]\)/);
  assert.match(revalidate, /new Set/);
});

test("category and tag mutations refresh every affected article", async () => {
  const [categoryRoute, tagRoute, posts] = await Promise.all([
    readFile("app/api/admin/categories/[id]/route.ts", "utf8"),
    readFile("app/api/admin/tags/[id]/route.ts", "utf8"),
    readFile("lib/db/posts.ts", "utf8"),
  ]);

  assert.match(posts, /getPostSlugsByCategoryId/);
  assert.match(posts, /getPostSlugsByTagId/);
  assert.match(categoryRoute, /getPostSlugsByCategoryId/);
  assert.match(categoryRoute, /revalidateAfterPost\(affectedSlugs\)/);
  assert.match(tagRoute, /getPostSlugsByTagId/);
  assert.match(tagRoute, /revalidateAfterPost\(affectedSlugs\)/);
});
