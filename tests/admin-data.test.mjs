import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// adminData runs in the browser; give it the two globals it touches.
globalThis.window = globalThis;
const store = new Map();
globalThis.localStorage = {
  getItem: (key) => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => store.set(key, String(value)),
};

const calls = [];
let respond = (url) => ({ ok: true, data: { url, n: calls.length } });
globalThis.fetch = async (input, init) => {
  const url = String(input);
  calls.push({ url, method: init?.method ?? "GET" });
  await new Promise((resolve) => setTimeout(resolve, 5));
  return { json: async () => respond(url) };
};

const data = await import("../app/admin/components/adminData.ts");
const { parseUsersPageSize, USERS_PAGE_SIZES } = await import("../lib/admin/users-page-size.ts");
const restoreFetch = data.watchAdminWrites();
test.after(() => restoreFetch());

const gets = (url) => calls.filter((call) => call.url === url && call.method === "GET").length;

test("overlapping and fresh loads share one request", async () => {
  const [a, b] = await Promise.all([data.loadAdminJson("/api/admin/posts"), data.loadAdminJson("/api/admin/posts")]);
  assert.equal(gets("/api/admin/posts"), 1);
  assert.equal(a, b);
  assert.deepEqual(data.peekAdminData("/api/admin/posts"), a.data);

  // A hover prefetch moments ago means the page needs no request of its own.
  data.prefetchAdminJson("/api/admin/posts");
  await data.loadAdminJson("/api/admin/posts");
  assert.equal(gets("/api/admin/posts"), 1);

  // Older data is still shown, but the next load asks the server again.
  const realNow = Date.now;
  Date.now = () => realNow() + 60_000;
  try {
    await data.loadAdminJson("/api/admin/posts");
  } finally {
    Date.now = realNow;
  }
  assert.equal(gets("/api/admin/posts"), 2);
});

test("failed responses are not kept", async () => {
  respond = () => ({ ok: false, message: "未授权" });
  const payload = await data.loadAdminJson("/api/admin/tags");
  assert.equal(payload.ok, false);
  assert.equal(data.peekAdminData("/api/admin/tags"), undefined);
  respond = (url) => ({ ok: true, data: { url, n: calls.length } });
});

test("any write to the admin API clears what is cached", async () => {
  await data.loadAdminJson("/api/admin/categories");
  assert.ok(data.peekAdminData("/api/admin/categories"));

  // Writes elsewhere and reads leave the cache alone.
  await fetch("/api/comments", { method: "POST" });
  await fetch("/api/admin/categories");
  assert.ok(data.peekAdminData("/api/admin/categories"));

  await fetch("/api/admin/categories/3", { method: "DELETE" });
  assert.equal(data.peekAdminData("/api/admin/categories"), undefined);
  await data.loadAdminJson("/api/admin/categories");
  assert.equal(gets("/api/admin/categories"), 3);
});

test("a list fetched before a write is not cached after it", async () => {
  const before = data.loadAdminJson("/api/admin/friends");
  await fetch("/api/admin/friends/1", { method: "PUT" });
  await before;
  assert.equal(data.peekAdminData("/api/admin/friends"), undefined);
});

test("the users list remembers a page size it offers", () => {
  assert.deepEqual([...USERS_PAGE_SIZES], [10, 20, 50]);
  assert.equal(parseUsersPageSize("50"), 50);
  for (const bad of [null, "", "7", "1000", "abc", undefined]) assert.equal(parseUsersPageSize(bad), 20);

  assert.equal(data.readUsersPageSize(), 20);
  data.saveUsersPageSize(50);
  assert.equal(data.readUsersPageSize(), 50);
  store.set("admin-users-page-size", "999");
  assert.equal(data.readUsersPageSize(), 20);
});

test("the sidebar prefetch asks for exactly what the list pages load", () => {
  assert.equal(data.adminUsersUrl({ page: 1, pageSize: 20 }), "/api/admin/users?page=1&pageSize=20");
  assert.equal(
    data.adminUsersUrl({ page: 2, pageSize: 50, query: "猫", status: "muted" }),
    `/api/admin/users?page=2&pageSize=50&query=${encodeURIComponent("猫")}&status=muted`,
  );
  assert.equal(data.adminUsersUrl({ page: 1, pageSize: 10, query: "", status: "all" }), "/api/admin/users?page=1&pageSize=10");
  assert.equal(data.adminCommentsUrl({ page: 1 }), "/api/admin/comments?page=1");
  assert.equal(data.adminCommentsUrl({ page: 3, status: "spam" }), "/api/admin/comments?page=3&status=spam");
});

test("admin pages are wired to the cache and load quickly", async () => {
  const read = (file) => readFile(file, "utf8");
  const [layout, users, usersRoute, comments, posts, editPost, newPost, splash, loading, vercel] = await Promise.all([
    read("app/admin/layout.tsx"),
    read("app/admin/users/page.tsx"),
    read("app/api/admin/users/route.ts"),
    read("app/admin/comments/page.tsx"),
    read("app/admin/posts/page.tsx"),
    read("app/admin/posts/[id]/edit/page.tsx"),
    read("app/admin/posts/new/page.tsx"),
    read("components/SplashScreen.tsx"),
    read("app/admin/loading.tsx"),
    read("vercel.json"),
  ]);

  assert.match(layout, /useEffect\(\(\) => watchAdminWrites\(\), \[\]\)/);
  assert.match(layout, /onMouseEnter=\{\(\) => prefetchListData\(item\.href\)\}/);

  assert.match(users, /pageSizeOptions=\{USERS_PAGE_SIZES\}/);
  assert.match(users, /saveUsersPageSize\(size\)/);
  assert.match(users, /adminUsersUrl\(\{ page, pageSize, query, status \}\)/);
  assert.match(usersRoute, /pageSize: parseUsersPageSize\(searchParams\.get\('pageSize'\)\)/);
  assert.match(comments, /adminCommentsUrl\(\{ page, query, status \}\)/);

  // Editors take data a hover already fetched.
  assert.match(posts, /onMouseEnter=\{\(\) => prefetchPostEditor\(post\.id\)\}/);
  for (const editor of [editPost, newPost]) {
    assert.match(editor, /loadAdminJson<PostEditorCategory\[\]>\('\/api\/admin\/categories'\)/);
    assert.doesNotMatch(editor, /fetch\('\/api\/admin/);
  }

  assert.match(splash, /window\.location\.pathname\.startsWith\('\/admin'\)\) return;/);
  assert.match(loading, /className="admin-skeleton"/);
  assert.deepEqual(JSON.parse(vercel).regions, ["hnd1"]);
});

test("list pages keep the page being read when their data refreshes", async () => {
  for (const name of ["albums", "categories", "friends", "messages", "moments", "posts", "projects", "songs", "tags"]) {
    const source = await readFile(`app/admin/${name}/page.tsx`, "utf8");
    assert.match(source, /peekAdminData/, name);
    assert.match(source, /const currentPage = Math\.min\(page, /, name);
    assert.match(source, /<Pagination page=\{currentPage\}/, name);
    assert.doesNotMatch(source, /\|\| \[\]\); setPage\(1\)/, name);
  }
});
