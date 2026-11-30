import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createClient } from "@libsql/client";

// lib/db.ts opens TURSO_DATABASE_URL lazily, so point it at a scratch file first.
const dir = await mkdtemp(path.join(tmpdir(), "pblog-sort-"));
const url = `file:${path.join(dir, "db.sqlite")}`;
process.env.TURSO_DATABASE_URL = url;

const raw = createClient({ url });
await raw.executeMultiple(await readFile("lib/schema.sql", "utf8"));

const songs = await import("../lib/db/songs.ts");
const photos = await import("../lib/db/photos.ts");
const albums = await import("../lib/db/albums.ts");
const categories = await import("../lib/db/categories.ts");
const { moveRow, sortOrderBy } = await import("../lib/db/sort-order.ts");
const validators = await import("../lib/admin/validators.ts");

test.after(async () => {
  raw.close();
  await rm(dir, { recursive: true, force: true });
});

const numbers = (rows) => rows.map((row) => Number(row.sort_order));
const titles = (rows) => rows.map((row) => row.title ?? row.name);
async function stored(table, where = "deleted_at IS NULL") {
  const result = await raw.execute(`SELECT title, sort_order FROM ${table} WHERE ${where} ORDER BY ${sortOrderBy(table)}`);
  return result.rows;
}

test("hand-typed numbers are renumbered 1..N without changing what visitors see", async () => {
  // Like the live playlist: newer songs left at 0, older ones numbered 1, 2, … with a repeat.
  const rows = [
    ["新歌 B", 0, "2026-07-15T15:04:00Z"],
    ["新歌 A", 0, "2026-07-15T15:00:00Z"],
    ["老歌 1", 1, "2026-07-06T02:56:00Z"],
    ["老歌 2b", 2, "2026-07-06T02:57:00Z"],
    ["老歌 2a", 2, "2026-07-06T02:56:00Z"],
    ["老歌 5", 5, "2026-07-06T02:56:00Z"],
  ];
  for (const [i, [title, order, at]] of rows.entries()) {
    await raw.execute({
      sql: "INSERT INTO songs (id, title, artist, url, sort_order, created_at, updated_at) VALUES (?, ?, 'x', 'https://x/a.mp3', ?, ?, ?)",
      args: [`s${i}`, title, order, at, `2026-11-${10 + i}T00:00:00Z`],
    });
  }
  const before = titles(await songs.getPublishedSongs());

  const admin = await songs.getAdminSongs();
  assert.deepEqual(titles(admin), before, "the admin lists songs in the playlist's order");
  assert.deepEqual(numbers(admin), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(numbers(await stored("songs")), [1, 2, 3, 4, 5, 6], "the new numbers are saved");
  assert.deepEqual(titles(await songs.getPublishedSongs()), before, "the playlist order is unchanged");

  // Once in sequence, loading the list writes nothing.
  await raw.executeMultiple(`
    CREATE TABLE renumber_log (n INTEGER);
    CREATE TRIGGER log_renumber AFTER UPDATE OF sort_order ON songs BEGIN INSERT INTO renumber_log VALUES (1); END;
  `);
  await songs.getAdminSongs();
  const writes = await raw.execute("SELECT COUNT(*) AS n FROM renumber_log");
  assert.equal(Number(writes.rows[0].n), 0);
  await raw.executeMultiple("DROP TRIGGER log_renumber; DROP TABLE renumber_log;");
});

test("a new song is numbered after the last one, and a delete closes the gap", async () => {
  const created = await songs.createSong({ title: "最新", artist: "x", url: "https://x/b.mp3" });
  assert.equal(created.sort_order, 7);

  await songs.softDeleteSong("s2"); // 老歌 1, number 3
  const after = await songs.getAdminSongs();
  assert.deepEqual(numbers(after), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(titles(after), ["新歌 B", "新歌 A", "老歌 2b", "老歌 2a", "老歌 5", "最新"]);
});

test("moving a song renumbers the rest around it", async () => {
  assert.equal(await moveRow("songs", (await songs.getAdminSongs()).at(-1).id, 1), true);
  assert.deepEqual(titles(await stored("songs")), ["最新", "新歌 B", "新歌 A", "老歌 2b", "老歌 2a", "老歌 5"]);

  await moveRow("songs", "s0", 4); // 新歌 B from 2 to 4
  assert.deepEqual(titles(await stored("songs")), ["最新", "新歌 A", "老歌 2b", "新歌 B", "老歌 2a", "老歌 5"]);

  // Out-of-range positions land at the ends.
  await moveRow("songs", "s1", 99);
  await moveRow("songs", "s5", -3);
  const rows = await stored("songs");
  assert.deepEqual(titles(rows), ["老歌 5", "最新", "老歌 2b", "新歌 B", "老歌 2a", "新歌 A"]);
  assert.deepEqual(numbers(rows), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(titles(await songs.getPublishedSongs()), titles(rows), "the playlist follows");

  // A deleted or unknown song cannot be moved, and nothing changes.
  assert.equal(await moveRow("songs", "s2", 1), false);
  assert.equal(await moveRow("songs", "nope", 1), false);
  assert.deepEqual(titles(await stored("songs")), titles(rows));
});

test("photos are numbered within their album", async () => {
  const now = new Date().toISOString();
  for (const id of ["al1", "al2"]) {
    await raw.execute({ sql: "INSERT INTO albums (id, title, slug, created_at, updated_at) VALUES (?, ?, ?, ?, ?)", args: [id, id, id, now, now] });
  }
  const add = (album, title) => photos.createPhoto({ album_id: album, title, image_url: `https://x/${title}.jpg` });
  const p1 = await add("al1", "一");
  const p2 = await add("al1", "二");
  await add("al1", "三");
  const q1 = await add("al2", "甲");
  assert.deepEqual([p1.sort_order, p2.sort_order, q1.sort_order], [1, 2, 1]);

  await moveRow("photos", p1.id, 3);
  assert.deepEqual(titles(await photos.getPhotosByAlbumId("al1")), ["二", "三", "一"]);
  assert.deepEqual(numbers(await photos.getPhotosByAlbumId("al2")), [1], "the other album is untouched");

  await photos.softDeletePhoto(p2.id);
  const left = await photos.getPhotosByAlbumId("al1");
  assert.deepEqual(titles(left), ["三", "一"]);
  assert.deepEqual(numbers(left), [1, 2]);

  // Deleting an album deletes its photos too, so counts drop with it.
  await albums.softDeleteAlbum("al1");
  const live = await raw.execute("SELECT COUNT(*) AS n FROM photos WHERE album_id = 'al1' AND deleted_at IS NULL");
  assert.equal(Number(live.rows[0].n), 0);
  assert.deepEqual(numbers(await albums.getAdminAlbumsWithPhotoCount()), [1]);
});

test("categories are numbered too, and a delete closes the gap", async () => {
  const a = await categories.createCategory({ name: "学习", slug: "study" });
  const b = await categories.createCategory({ name: "生活", slug: "life" });
  const c = await categories.createCategory({ name: "随笔", slug: "essay" });
  assert.deepEqual([a.sort_order, b.sort_order, c.sort_order], [1, 2, 3]);
  await categories.deleteCategory(a.id);
  assert.deepEqual((await categories.getAllCategories()).map((row) => [row.name, Number(row.sort_order)]), [["生活", 1], ["随笔", 2]]);
});

test("edits never carry a number or a default status", () => {
  // zod 4 fills defaults in inside .partial(); edits must leave untouched fields alone.
  assert.deepEqual(validators.updatePostSchema.parse({ title: "新标题" }), { title: "新标题" });
  assert.deepEqual(validators.updateProjectSchema.parse({}), {});
  assert.deepEqual(validators.updateAlbumSchema.parse({ title: "x" }), { title: "x" });
  assert.deepEqual(validators.updateMomentSchema.parse({ content: "x" }), { content: "x" });
  assert.equal(validators.createPostSchema.parse({ title: "t", slug: "s", content: "c" }).status, "draft");
  assert.equal(validators.createProjectSchema.parse({ title: "t", slug: "s" }).status, "published");

  // A number sent by an old page is dropped rather than saved.
  assert.deepEqual(validators.updateSongSchema.parse({ title: "x", sort_order: 9 }), { title: "x" });
  assert.equal("sort_order" in validators.createPhotoSchema.parse({ image_url: "https://x/a.jpg", sort_order: 3 }), false);

  assert.equal(validators.sortOrderMoveSchema.safeParse({ table: "songs", id: "a", position: 0 }).success, false);
  assert.equal(validators.sortOrderMoveSchema.safeParse({ table: "posts", id: "a", position: 1 }).success, false);
  assert.equal(validators.sortOrderMoveSchema.safeParse({ table: "photos", id: "a", position: 2 }).success, true);
});

test("admin forms no longer ask for a number", async () => {
  const pages = [
    "app/admin/songs/page.tsx", "app/admin/categories/page.tsx", "app/admin/albums/[id]/photos/page.tsx",
    "app/admin/projects/new/page.tsx", "app/admin/projects/[id]/edit/page.tsx",
    "app/admin/friends/new/page.tsx", "app/admin/friends/[id]/edit/page.tsx",
    "app/admin/albums/new/page.tsx", "app/admin/albums/[id]/edit/page.tsx",
  ];
  for (const file of pages) {
    const source = await readFile(file, "utf8");
    assert.doesNotMatch(source, /type="number"|sort_order/, file);
  }
  for (const file of ["songs", "categories", "projects", "friends", "albums"].map((name) => `app/admin/${name}/page.tsx`)) {
    assert.match(await readFile(file, "utf8"), /<OrderControls/, file);
  }
});
