import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function petStyles() {
  const css = await readFile("app/globals.css", "utf8");
  const start = css.indexOf("/* ---- 煤球, the pet cat");
  assert.ok(start >= 0, "pet cat section exists in globals.css");
  return css.slice(start);
}

test("the cat only animates transform and opacity", async () => {
  const styles = await petStyles();
  const keyframes = [...styles.matchAll(/@keyframes (pet-[\w-]+) \{([\s\S]*?)\n\}/g)];
  assert.ok(keyframes.length >= 8);
  for (const [, name, body] of keyframes) {
    const properties = [...body.matchAll(/([a-z-]+)\s*:/g)].map((match) => match[1]);
    assert.ok(properties.length > 0, name);
    for (const property of properties) assert.ok(["transform", "opacity"].includes(property), `${name} animates ${property}`);
  }
  const transitions = [...styles.matchAll(/transition:\s*([a-z-]+)/g)].map((match) => match[1]);
  for (const property of transitions) assert.ok(["transform", "opacity"].includes(property), `transition on ${property}`);
});

test("cat motion stops under reduced motion and in repeated avatars", async () => {
  const [styles, cat, widget] = await Promise.all([
    petStyles(),
    readFile("components/PetCat.tsx", "utf8"),
    readFile("components/CyberCat.tsx", "utf8"),
  ]);
  assert.match(styles, /\.pet-cat--still \*,\s*html\.effects-static \.pet-cat \* \{ animation: none !important; \}/);
  // Sleeping Zs only animate while the cat is asleep.
  assert.match(styles, /\.pet-cat\[data-mood="sleep"\] \.pet-zzz text \{ animation:/);
  assert.doesNotMatch(styles, /^\.pet-zzz text \{[^}]*animation/m);
  // Pointer tracking is skipped on touch screens and under reduced motion.
  assert.match(cat, /matchMedia\('\(pointer: fine\)'\)/);
  assert.match(cat, /classList\.contains\('effects-static'\)/);
  assert.match(cat, /requestAnimationFrame\(look\)/);
  // Message avatars are frozen; only the perched cat and the header avatar move.
  assert.match(widget, /<PetCat mood="idle" face still/);
  assert.doesNotMatch(widget, /style jsx|animate-tail|animate-blink/);
});

test("the cat sits above the music player and a drag does not open the chat", async () => {
  const widget = await readFile("components/CyberCat.tsx", "utf8");
  assert.match(widget, /const playerVisible = pathname !== '\/' && Boolean\(music\.currentSong\)/);
  assert.match(widget, /playerVisible \? 'bottom-\[114px\] right-9' : 'bottom-4 right-4'/);
  assert.match(widget, /onDragStart=\{\(\) => \{ draggedRef\.current = true;/);
  assert.match(widget, /if \(draggedRef\.current\) return;/);
  // The chat panel skips backdrop blur, which repaints whatever scrolls behind it.
  const panel = widget.slice(widget.indexOf('key="panel"'), widget.indexOf("{/* Header */}"));
  assert.doesNotMatch(panel, /backdrop-blur/);
});
