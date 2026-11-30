import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

const { axisTicks, chartStart, countByMonth, formatRelative, initialOf, lastTwelveMonths } = await import("../lib/admin/dashboard.ts");

async function adminSources(dir = "app/admin") {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await adminSources(full));
    else if (full.endsWith(".tsx")) files.push(full);
  }
  return files;
}

test("the publish chart covers the last twelve months in Beijing time", () => {
  // 01:00 on 1 December in Beijing is still November in UTC.
  const now = new Date("2026-11-30T17:00:00Z");
  const months = lastTwelveMonths(now);
  assert.equal(months.length, 12);
  assert.equal(months[0].key, "2026-01");
  assert.equal(months.at(-1).key, "2026-12");
  assert.equal(months.at(-1).label, "12月");
  assert.equal(months.at(-1).fullLabel, "2026年12月");
  assert.equal(chartStart(now).toISOString(), "2025-12-31T16:00:00.000Z");

  const counted = countByMonth([
    "2026-11-30T16:30:00Z", // 00:30 on 1 Dec in Beijing
    "2026-11-30T15:00:00Z", // 23:00 on 30 Nov
    "2025-12-15T00:00:00Z", // before the window
    null,
    "not a date",
  ], now);
  assert.deepEqual(counted.filter((month) => month.count).map((month) => [month.key, month.count]), [["2026-11", 1], ["2026-12", 1]]);
});

test("chart axes use a few whole-number ticks", () => {
  assert.deepEqual(axisTicks(0), [0, 1]);
  assert.deepEqual(axisTicks(3), [0, 1, 2, 3]);
  assert.deepEqual(axisTicks(7), [0, 2, 4, 6, 8]);
  assert.deepEqual(axisTicks(10), [0, 5, 10]);
  assert.deepEqual(axisTicks(40), [0, 10, 20, 30, 40]);
  for (const max of [1, 5, 9, 13, 26, 99]) {
    const ticks = axisTicks(max);
    assert.ok(ticks.length <= 5, `${max}: ${ticks}`);
    assert.ok(ticks.at(-1) >= max, `${max}: ${ticks}`);
  }
});

test("dashboard times read naturally", () => {
  const now = new Date("2026-11-30T12:00:00Z");
  assert.equal(formatRelative("2026-11-30T11:59:40Z", now), "刚刚");
  assert.equal(formatRelative("2026-11-30T11:15:00Z", now), "45 分钟前");
  assert.equal(formatRelative("2026-11-30T07:00:00Z", now), "5 小时前");
  assert.equal(formatRelative("2026-11-27T12:00:00Z", now), "3 天前");
  assert.equal(formatRelative("2026-10-01T04:00:00Z", now), "2026.10.01");
  assert.equal(formatRelative(null, now), "");
  assert.equal(initialOf(" xiaoming"), "X");
  assert.equal(initialOf("路过的猫"), "路");
  assert.equal(initialOf(""), "?");
});

test("the admin shell is light: no UI library, no blur, no hidden animations", async () => {
  const [css, layout, pkg] = await Promise.all([
    readFile("app/admin/admin.css", "utf8"),
    readFile("app/admin/layout.tsx", "utf8"),
    readFile("package.json", "utf8"),
  ]);
  const deps = Object.keys({ ...JSON.parse(pkg).dependencies });
  assert.ok(!deps.some((name) => name.startsWith("@radix-ui") || name === "recharts" || name === "cmdk"), deps.join(","));

  assert.doesNotMatch(css, /backdrop-filter/);
  // The blog's animated backdrop stops while the admin is open.
  assert.match(css, /body:has\(\.admin-root\) \.effect-layer \{\s*display: none;/);
  // Dark mode follows the blog's own toggle rather than the OS setting.
  assert.match(css, /html\.dark \{[\s\S]*?--admin-bg:/);
  assert.doesNotMatch(css, /prefers-color-scheme/);
  // The dark input colour must not wipe the select chevron, which is a background image.
  assert.match(css, /html\.dark \.admin-input \{\s*background-color:/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);

  // The command palette only exists while open, and leaves Ctrl/Cmd + K to the editor.
  assert.match(layout, /<CommandMenu open=\{commandOpen\}/);
  assert.match(layout, /closest\('\.vditor'\)/);
  assert.match(layout, /localStorage\.setItem\(COLLAPSED_KEY/);
  for (const name of ["仪表盘", "文章管理", "评论管理", "用户管理", "相册管理", "歌曲管理"]) assert.match(layout, new RegExp(name));
});

test("admin pages use theme tokens and the shared toast", async () => {
  const offenders = [];
  for (const file of await adminSources()) {
    const source = await readFile(file, "utf8");
    if (/#[0-9a-fA-F]{3,8}\b/.test(source)) offenders.push(`${file}: hex colour`);
    if (/toast\.type === 'success' \?/.test(source) && !file.endsWith("ToastMessage.tsx")) offenders.push(`${file}: inline toast`);
    if (/<div className="icon">/.test(source)) offenders.push(`${file}: emoji icon`);
  }
  assert.deepEqual(offenders, []);
});

test("the dashboard chart has a table twin and the editor follows the theme", async () => {
  const [dashboard, vditor] = await Promise.all([
    readFile("app/admin/page.tsx", "utf8"),
    readFile("app/admin/components/VditorEditor.tsx", "utf8"),
  ]);
  assert.match(dashboard, /<details className="admin-chart-data">/);
  assert.match(dashboard, /aria-hidden="true"/);
  assert.match(dashboard, /db\.batch\(/);
  assert.match(vditor, /editorRef\.current\.setTheme\(theme\.editor, theme\.content, theme\.code\)/);
  assert.match(vditor, /theme: theme\.editor/);
});
