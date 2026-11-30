import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createClient } from "@libsql/client";

// lib/db.ts opens TURSO_DATABASE_URL lazily, so point it at a scratch file first.
const dir = await mkdtemp(path.join(tmpdir(), "pblog-posts-"));
const url = `file:${path.join(dir, "db.sqlite")}`;
process.env.TURSO_DATABASE_URL = url;

const setup = createClient({ url });
await setup.executeMultiple(await readFile("lib/schema.sql", "utf8"));
const now = new Date().toISOString();
for (const [id, name] of [["t1", "强化学习"], ["t2", "笔记"], ["t3", "随笔"]]) {
  await setup.execute({ sql: "INSERT INTO tags (id, name, slug, created_at, updated_at) VALUES (?, ?, ?, ?, ?)", args: [id, name, id, now, now] });
}
await setup.execute({ sql: "INSERT INTO categories (id, name, slug, created_at, updated_at) VALUES ('c1', '学习', 'study', ?, ?)", args: [now, now] });

const { createPostWithTags, updatePostWithTags, getAdminPosts, getPostById, incrementViewCount } = await import("../lib/db/posts.ts");

test.after(async () => {
  setup.close();
  await rm(dir, { recursive: true, force: true });
});

const tagIds = (post) => post.tags.map((tag) => tag.id).sort();

test("creating a post stores it with its tags in one go", async () => {
  const post = await createPostWithTags(
    { title: "DPO", slug: "dpo", content: "正文", category_id: "c1", status: "draft" },
    ["t1", "t2", "t1"],
  );
  assert.equal(post.title, "DPO");
  assert.equal(post.content, "正文");
  assert.equal(post.category_name, "学习");
  assert.equal(post.published_at, null);
  assert.deepEqual(tagIds(post), ["t1", "t2"]);
  assert.equal(typeof post.tags_json, "undefined");

  const plain = await createPostWithTags({ title: "无标签", slug: "no-tags", content: "x", status: "published" }, []);
  assert.deepEqual(plain.tags, []);
  assert.ok(plain.published_at);
});

test("updating a post replaces fields and tags and reports the old slug", async () => {
  const created = await createPostWithTags({ title: "PPO", slug: "ppo", content: "a", status: "draft" }, ["t1"]);

  const { post, previousSlug } = await updatePostWithTags(created.id, { title: "PPO 笔记", slug: "ppo-notes", status: "published" }, ["t2", "t3"]);
  assert.equal(previousSlug, "ppo");
  assert.equal(post.slug, "ppo-notes");
  assert.equal(post.title, "PPO 笔记");
  assert.deepEqual(tagIds(post), ["t2", "t3"]);
  const firstPublished = post.published_at;
  assert.ok(firstPublished);

  // Publishing again keeps the original date; tags left out stay as they were.
  await new Promise((resolve) => setTimeout(resolve, 5));
  const again = await updatePostWithTags(created.id, { status: "published", content: "b" });
  assert.equal(again.post.published_at, firstPublished);
  assert.equal(again.post.content, "b");
  assert.deepEqual(tagIds(again.post), ["t2", "t3"]);

  // An empty tag list clears the tags.
  const cleared = await updatePostWithTags(created.id, {}, []);
  assert.deepEqual(cleared.post.tags, []);
});

test("a failing update changes nothing", async () => {
  const a = await createPostWithTags({ title: "A", slug: "slug-a", content: "a" }, ["t1"]);
  await createPostWithTags({ title: "B", slug: "slug-b", content: "b" }, []);

  await assert.rejects(updatePostWithTags(a.id, { title: "A2", slug: "slug-b" }, ["t3"]), /UNIQUE/);
  const unchanged = await getPostById(a.id);
  assert.equal(unchanged.title, "A");
  assert.deepEqual(tagIds(unchanged), ["t1"]);
});

test("updating a missing or deleted post writes nothing", async () => {
  assert.deepEqual(await updatePostWithTags("no-such-id", { title: "x" }, ["t1"]), { post: null, previousSlug: null });
  const orphans = await setup.execute("SELECT COUNT(*) AS n FROM post_tags WHERE post_id = 'no-such-id'");
  assert.equal(Number(orphans.rows[0].n), 0);

  const doomed = await createPostWithTags({ title: "删", slug: "doomed", content: "x" }, ["t1"]);
  await setup.execute({ sql: "UPDATE posts SET deleted_at = ? WHERE id = ?", args: [now, doomed.id] });
  assert.deepEqual(await updatePostWithTags(doomed.id, { title: "y" }, ["t2"]), { post: null, previousSlug: null });
  const kept = await setup.execute({ sql: "SELECT tag_id FROM post_tags WHERE post_id = ?", args: [doomed.id] });
  assert.deepEqual(kept.rows.map((row) => row.tag_id), ["t1"]);
});

test("the admin list carries tags but not the article text", async () => {
  const posts = await getAdminPosts();
  assert.ok(posts.length >= 4);
  for (const post of posts) {
    assert.equal("content" in post, false);
    assert.ok(Array.isArray(post.tags));
  }
  const dpo = posts.find((post) => post.slug === "dpo");
  assert.deepEqual(tagIds(dpo), ["t1", "t2"]);
  assert.equal(posts.some((post) => post.slug === "doomed"), false);
});

test("a view is counted in one statement, for published posts only", async () => {
  await createPostWithTags({ title: "嵌套", slug: "notes-rl", content: "x", status: "published" }, []);
  await createPostWithTags({ title: "草稿", slug: "draft-only", content: "x", status: "draft" }, []);

  assert.equal(await incrementViewCount("notes-rl"), 1);
  assert.equal(await incrementViewCount("notes-rl"), 2);
  // An old link with "/" finds the post saved with "-".
  assert.equal(await incrementViewCount("notes/rl"), 3);
  assert.equal(await incrementViewCount("draft-only"), null);
  assert.equal(await incrementViewCount("no-such-post"), null);
  const draft = await setup.execute("SELECT view_count FROM posts WHERE slug = 'draft-only'");
  assert.equal(Number(draft.rows[0].view_count), 0);
});
