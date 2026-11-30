import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";

test("view counting accepts nested slugs and encodes every path segment", async () => {
  await access("app/api/posts/view/[...slug]/route.ts");
  const [route, counter] = await Promise.all([
    readFile("app/api/posts/view/[...slug]/route.ts", "utf8"),
    readFile("components/ClientViewCount.tsx", "utf8"),
  ]);

  assert.match(route, /slug:\s*string\[\]/);
  assert.match(route, /slugParts\.join\(['"]\/['"]\)/);
  assert.match(counter, /slug\.split\(['"]\/['"]\)/);
  assert.match(counter, /encodeURIComponent/);
  assert.match(counter, /\/api\/posts\/view\//);
});

test("legacy nested article URLs resolve before the migration is rerun", async () => {
  const [pageRepository, viewRepository] = await Promise.all([
    readFile("lib/posts.ts", "utf8"),
    readFile("lib/db/posts.ts", "utf8"),
  ]);

  assert.ok(pageRepository.includes("const legacySlug = slug.replace(/\\//g, '-');"));
  assert.match(pageRepository, /args:\s*\[legacySlug\]/);
  // The view counter matches both forms in one statement.
  assert.match(viewRepository, /slug IN \(\?, \?\)/);
  assert.ok(viewRepository.includes("slug.replace(/\\//g, '-')"));
});
