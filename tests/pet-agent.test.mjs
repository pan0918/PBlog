import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createClient } from "@libsql/client";

// The streaming client records usage through the default database client.
process.env.TURSO_DATABASE_URL = "file::memory:";

const { normalizeSitePath, postSlugFromPath } = await import("../lib/ai/site-paths.ts");
const { readPetEvents, splitChatText } = await import("../lib/ai/pet-events.ts");
const { openChatStream } = await import("../lib/ai/deepseek.ts");
const { findSong, listSongs, postExists, readArticle, searchSite, toSearchTerms } = await import("../lib/ai/site-content.ts");
const { buildPetSystemPrompt, buildPetUserMessage, runPetAgent } = await import("../lib/ai/pet-agent.ts");

function bytes(chunks) {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(typeof chunk === "string" ? encoder.encode(chunk) : chunk);
      controller.close();
    },
  });
}

async function collect(iterable) {
  const items = [];
  for await (const item of iterable) items.push(item);
  return items;
}

test("only this blog's public pages count as site paths", () => {
  assert.equal(normalizeSitePath("/posts/dpo"), "/posts/dpo");
  assert.equal(normalizeSitePath("/posts/Research-RL_WestLake/"), "/posts/Research-RL_WestLake");
  assert.equal(normalizeSitePath("/music"), "/music");
  assert.equal(normalizeSitePath("/about#contact"), "/about#contact");
  assert.equal(normalizeSitePath("/"), "/");
  for (const bad of ["https://evil.example/", "//evil.example/x", "/admin", "/admin/posts", "/api/chat", "javascript:alert(1)", "posts/dpo", "/\\evil.example", "/posts", "/unknown"]) {
    assert.equal(normalizeSitePath(bad), null, bad);
  }
  assert.equal(postSlugFromPath("/posts/%E4%B8%AD%E6%96%87"), "中文");
  assert.equal(postSlugFromPath("/posts/a/b"), "a/b");
  assert.equal(postSlugFromPath("/music"), null);
});

test("only internal Markdown links in replies become clickable", () => {
  assert.deepEqual(splitChatText("看看 [DPO 笔记](/posts/dpo) 吧，或者 [坏链接](https://evil.example) 和 [后台](/admin)。"), [
    { type: "text", text: "看看 " },
    { type: "link", text: "DPO 笔记", href: "/posts/dpo" },
    { type: "text", text: " 吧，或者 [坏链接](https://evil.example) 和 [后台](/admin)。" },
  ]);
  assert.deepEqual(splitChatText("没有链接喵~"), [{ type: "text", text: "没有链接喵~" }]);
});

test("chat events are read line by line across chunk boundaries", async () => {
  const encoded = new TextEncoder().encode('{"type":"text","text":"煤球"}\n');
  const events = await collect(readPetEvents(bytes([
    encoded.slice(0, 20),
    encoded.slice(20),
    'not json\n{"type":"action","action":{"type":"theme","mode":"dark"}}\n',
    '{"type":"text","text":"喵"}',
  ])));
  assert.deepEqual(events, [
    { type: "text", text: "煤球" },
    { type: "action", action: { type: "theme", mode: "dark" } },
    { type: "text", text: "喵" },
  ]);
});

test("streamed tool calls are reassembled and tool history is sent in DeepSeek's format", async () => {
  const chunks = [
    { choices: [{ delta: { content: "等我翻翻~" } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, id: "call_a", type: "function", function: { name: "search_site", arguments: "" } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '{"query":' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"PPO"}' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 1, id: "call_b", function: { name: "set_theme", arguments: '{"mode":"dark"}' } }] } }] },
    { choices: [], usage: { prompt_cache_hit_tokens: 10, prompt_cache_miss_tokens: 5, completion_tokens: 20 } },
  ];
  const sse = chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("") + "data: [DONE]\n\n";

  const originalFetch = globalThis.fetch;
  process.env.DEEPSEEK_API_KEY = "test-key";
  let sent;
  globalThis.fetch = async (_url, init) => {
    sent = JSON.parse(init.body);
    return new Response(bytes([sse]));
  };
  try {
    const stream = await openChatStream({
      feature: "test-tools",
      maxTokens: 100,
      toolChoice: "none",
      tools: [{ name: "search_site", description: "搜索", parameters: { type: "object", properties: {} } }],
      messages: [
        { role: "user", content: "找文章" },
        { role: "assistant", content: "", toolCalls: [{ id: "call_0", name: "search_site", arguments: '{"query":"x"}' }] },
        { role: "tool", toolCallId: "call_0", content: "[]" },
      ],
    });
    assert.deepEqual(await collect(stream), [
      { type: "text", text: "等我翻翻~" },
      { type: "tool_calls", calls: [
        { id: "call_a", name: "search_site", arguments: '{"query":"PPO"}' },
        { id: "call_b", name: "set_theme", arguments: '{"mode":"dark"}' },
      ] },
    ]);
  } finally {
    globalThis.fetch = originalFetch;
    delete process.env.DEEPSEEK_API_KEY;
  }

  assert.deepEqual(sent.tools, [{ type: "function", function: { name: "search_site", description: "搜索", parameters: { type: "object", properties: {} } } }]);
  assert.equal(sent.tool_choice, "none");
  assert.deepEqual(sent.messages[1], {
    role: "assistant",
    content: null,
    tool_calls: [{ id: "call_0", type: "function", function: { name: "search_site", arguments: '{"query":"x"}' } }],
  });
  assert.deepEqual(sent.messages[2], { role: "tool", tool_call_id: "call_0", content: "[]" });
});

async function seededDatabase() {
  const client = createClient({ url: "file::memory:" });
  await client.executeMultiple(await readFile("lib/schema.sql", "utf8"));
  const now = "2026-11-01T00:00:00.000Z";
  const run = (sql, args) => client.execute({ sql, args });
  await run(`INSERT INTO tags (id, name, slug, created_at, updated_at) VALUES ('t1', '强化学习', 'rl', ?, ?)`, [now, now]);
  const post = (id, slug, title, summary, content, status = "published", deleted = null) => run(
    `INSERT INTO posts (id, title, slug, summary, content, status, published_at, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, title, slug, summary, content, status, now, now, now, deleted],
  );
  await post("p1", "dpo", "DPO 笔记", "DPO 把奖励模型并进策略里。", "# DPO\n\n![图](https://img/a.png)\n\n直接偏好优化，和 PPO 对比。100% 好用");
  await post("p2", "rlhfppo", "RLHF 场景下的 PPO", null, "PPO 需要四个模型。PPO PPO");
  await post("p3", "draft", "PPO 草稿", null, "PPO 没写完", "draft");
  await post("p4", "gone", "PPO 删掉的", null, "PPO", "published", now);
  await post("p5", "Research-RL", "强化学习入门", null, "西湖大学的课程笔记");
  await run(`INSERT INTO post_tags (post_id, tag_id) VALUES ('p5', 't1')`);
  await run(`INSERT INTO projects (id, title, slug, description, content, status, created_at, updated_at) VALUES ('j1', 'NapMem', 'napmem', '用 PPO 训练记忆', NULL, 'published', ?, ?)`, [now, now]);
  await run(`INSERT INTO moments (id, content, status, published_at, created_at, updated_at) VALUES ('m1', '今天又在调 PPO 的超参数', 'published', ?, ?, ?)`, [now, now, now]);
  await run(`INSERT INTO public_users (id, username, email, password_hash, created_at, updated_at) VALUES ('u1', 'visitor', 'v@example.com', 'x', ?, ?)`, [now, now]);
  await run(`INSERT INTO post_comments (id, post_id, public_user_id, content, created_at, updated_at) VALUES ('c1', 'p1', 'u1', '评论里的 PPO 秘密', ?, ?)`, [now, now]);
  await run(`INSERT INTO messages (id, author, content, status, created_at, updated_at) VALUES ('g1', '访客', '留言里的 PPO 秘密', 'approved', ?, ?)`, [now, now]);
  for (const [id, title, artist, order] of [["s1", "Simon", "丁世光", 0], ["s2", "如果当时", "许嵩", 1], ["s3", "瘦子", "丁世光", 2]]) {
    await run(`INSERT INTO songs (id, title, artist, url, sort_order, created_at, updated_at) VALUES (?, ?, ?, 'https://x/a.mp3', ?, ?, ?)`, [id, title, artist, order, now, now]);
  }
  return client;
}

test("site search covers published posts, projects and moments, never comments or messages", async () => {
  const client = await seededDatabase();

  assert.deepEqual(toSearchTerms("PPO  强化学习，DPO"), ["ppo", "强化学习", "dpo"]);
  assert.deepEqual(toSearchTerms("猫"), ["猫"]);

  const results = await searchSite("PPO", client);
  const titles = results.map((result) => result.title);
  assert.equal(results[0].title, "RLHF 场景下的 PPO");
  assert.ok(titles.includes("DPO 笔记"));
  assert.ok(results.some((result) => result.kind === "项目" && result.url === "/projects"));
  assert.ok(results.some((result) => result.kind === "说说" && result.url === "/moments"));
  assert.ok(!titles.some((title) => /草稿|删掉/.test(title)));
  assert.ok(!JSON.stringify(results).includes("秘密"));

  const byTag = await searchSite("强化学习", client);
  assert.equal(byTag[0].url, "/posts/Research-RL");

  // LIKE wildcards in the query are matched literally.
  assert.deepEqual((await searchSite("%", client)).map((result) => result.title), ["DPO 笔记"]);
  assert.deepEqual(await searchSite("完全不存在的词", client), []);

  const source = await readFile("lib/ai/site-content.ts", "utf8");
  assert.doesNotMatch(source, /FROM (post_comments|messages)\b/);
  client.close();
});

test("articles, post existence and songs come from published data only", async () => {
  const client = await seededDatabase();

  const article = await readArticle("/posts/dpo", client);
  assert.equal(article.title, "DPO 笔记");
  assert.equal(article.url, "/posts/dpo");
  assert.doesNotMatch(article.text, /img\/a\.png/);
  assert.equal(await readArticle("/posts/draft", client), null);
  assert.equal(await readArticle("/music", client), null);

  assert.equal(await postExists("/posts/dpo", client), true);
  assert.equal(await postExists("/posts/gone", client), false);

  const songs = await listSongs(client);
  assert.deepEqual(songs.map((song) => song.title), ["Simon", "如果当时", "瘦子"]);
  assert.equal(findSong(songs, "《如果当时》").id, "s2");
  assert.equal(findSong(songs, "simon").id, "s1");
  assert.equal(findSong(songs, "放一首瘦子").id, "s3");
  assert.equal(findSong(songs, "丁世光").artist, "丁世光");
  assert.equal(findSong(songs, "晴天"), null);
  client.close();
});

/** A fake model that plays back one scripted reply per round. */
function scriptedModel(rounds) {
  const requests = [];
  return {
    requests,
    async openStream(request) {
      requests.push({ ...request, messages: [...request.messages] });
      const round = rounds[requests.length - 1] ?? { text: "（多余的一轮）" };
      return (async function* () {
        for (const piece of [round.text ?? ""].flat()) if (piece) yield { type: "text", text: piece };
        if (round.calls) yield { type: "tool_calls", calls: round.calls };
      })();
    },
  };
}

const call = (name, args, id = `id_${name}`) => ({ id, name, arguments: JSON.stringify(args) });

function agentDeps(model, overrides = {}) {
  return {
    openStream: model.openStream,
    searchSite: async () => [{ kind: "文章", title: "DPO 笔记", url: "/posts/dpo", date: "2026-11-01", snippet: "DPO" }],
    readArticle: async (path) => (path === "/posts/dpo" ? { title: "DPO 笔记", url: "/posts/dpo", date: null, text: "正文", truncated: false } : null),
    postExists: async (path) => path === "/posts/dpo",
    listSongs: async () => [{ id: "s1", title: "Simon", artist: "丁世光" }],
    ...overrides,
  };
}

const context = { path: "/posts/dpo", title: "DPO 笔记", theme: "light", music: null };
const baseMessages = [{ role: "system", content: "persona" }, { role: "user", content: "hi" }];
const run = (model, input = {}, overrides) => collect(runPetAgent({ messages: baseMessages, context, explain: false, ...input }, agentDeps(model, overrides)));

test("a plain answer takes one model call with the tools offered", async () => {
  const model = scriptedModel([{ text: ["喵~", "你好"] }]);
  assert.deepEqual(await run(model), [{ type: "text", text: "喵~" }, { type: "text", text: "你好" }]);
  assert.equal(model.requests.length, 1);
  assert.equal(model.requests[0].feature, "pet-chat");
  assert.equal(model.requests[0].toolChoice, "auto");
  assert.deepEqual(model.requests[0].tools.map((tool) => tool.name), ["search_site", "read_article", "list_songs", "control_music", "set_theme", "navigate"]);
});

test("server tools feed their results back before the cat answers", async () => {
  const model = scriptedModel([
    { text: "等我翻翻~", calls: [call("search_site", { query: "DPO" })] },
    { text: "找到啦：[DPO 笔记](/posts/dpo)" },
  ]);
  const events = await run(model);
  assert.deepEqual(events, [
    { type: "text", text: "等我翻翻~" },
    { type: "status", text: "在翻博客…" },
    { type: "text", text: "\n" },
    { type: "text", text: "找到啦：[DPO 笔记](/posts/dpo)" },
  ]);
  const second = model.requests[1].messages;
  assert.deepEqual(second.at(-2), { role: "assistant", content: "等我翻翻~", toolCalls: [call("search_site", { query: "DPO" })] });
  assert.equal(second.at(-1).role, "tool");
  assert.equal(second.at(-1).toolCallId, "id_search_site");
  assert.match(second.at(-1).content, /"url":"\/posts\/dpo"/);

  const reading = scriptedModel([{ calls: [call("read_article", {})] }, { text: "这篇讲 DPO。" }]);
  await run(reading);
  assert.match(reading.requests[1].messages.at(-1).content, /标题：DPO 笔记[\s\S]*正文/);
});

test("browser actions skip the follow-up call when the cat already said something", async () => {
  const model = scriptedModel([{ text: "关灯喵~", calls: [call("set_theme", { mode: "dark" })] }]);
  assert.deepEqual(await run(model), [
    { type: "text", text: "关灯喵~" },
    { type: "action", action: { type: "theme", mode: "dark" } },
  ]);
  assert.equal(model.requests.length, 1);

  const silent = scriptedModel([{ calls: [call("control_music", { command: "play_song", song: "simon" })] }, { text: "放上啦喵~" }]);
  assert.deepEqual(await run(silent), [
    { type: "action", action: { type: "music", command: "play_song", songId: "s1" } },
    { type: "text", text: "放上啦喵~" },
  ]);
  assert.equal(silent.requests.length, 2);
});

test("navigation and songs are checked before anything happens in the browser", async () => {
  for (const path of ["https://evil.example", "/admin", "/posts/not-there"]) {
    const model = scriptedModel([{ text: "走~", calls: [call("navigate", { path })] }, { text: "去不了喵" }]);
    const events = await run(model);
    assert.ok(!events.some((event) => event.type === "action"), path);
    assert.equal(model.requests.length, 2, path);
  }
  const ok = scriptedModel([{ text: "走~", calls: [call("navigate", { path: "/posts/dpo" })] }]);
  assert.deepEqual((await run(ok)).filter((event) => event.type === "action"), [{ type: "action", action: { type: "navigate", path: "/posts/dpo" } }]);

  const missing = scriptedModel([{ text: "找找~", calls: [call("control_music", { command: "play_song", song: "晴天" })] }, { text: "没有这首喵" }]);
  const events = await run(missing);
  assert.ok(!events.some((event) => event.type === "action"));
  assert.match(missing.requests[1].messages.at(-1).content, /曲库里没有"晴天"。曲库里有：《Simon》- 丁世光/);

  const same = scriptedModel([{ text: "嗯", calls: [call("set_theme", { mode: "light" })] }, { text: "已经是浅色啦" }]);
  assert.ok(!(await run(same)).some((event) => event.type === "action"));
});

test("tool loops stop after three model calls, the last one without tools", async () => {
  const looping = { text: "再找找", calls: [call("search_site", { query: "x" })] };
  const model = scriptedModel([looping, looping, { text: "就这些了" }]);
  await run(model);
  assert.equal(model.requests.length, 3);
  assert.deepEqual(model.requests.map((request) => request.toolChoice), ["auto", "auto", "none"]);
});

test("explanations get a longer reply budget and the quote rides on the visitor message", async () => {
  const model = scriptedModel([{ text: "就是……" }]);
  await run(model, { explain: true });
  assert.equal(model.requests[0].maxTokens, 500);

  const message = buildPetUserMessage("这段是什么意思？", {
    path: "/posts/dpo", title: "DPO 笔记", theme: "dark", music: { title: "Simon", artist: "丁世光", playing: true },
  }, { text: "KL 散度", context: "用 KL 散度约束策略" });
  assert.equal(message, [
    "（页面：/posts/dpo「DPO 笔记」｜主题：深色｜音乐：正在播放《Simon》- 丁世光）",
    "（访客在这篇文章里划选了一段文字，想让你讲讲）",
    "选中的文字：「KL 散度」",
    "所在段落：用 KL 散度约束策略",
    "访客说：这段是什么意思？",
  ].join("\n"));

  const prompt = buildPetSystemPrompt();
  assert.match(prompt, /^你现在是一只傲娇/);
  assert.match(prompt, /链接只能来自工具结果/);
});

test("the widget runs agent actions, works on phones, and articles offer 问煤球", async () => {
  const [route, cat, decorations, postPage, selection] = await Promise.all([
    readFile("app/api/chat/route.ts", "utf8"),
    readFile("components/CyberCat.tsx", "utf8"),
    readFile("components/ClientDecorations.tsx", "utf8"),
    readFile("app/posts/[[...slug]]/page.tsx", "utf8"),
    readFile("components/SelectionAsk.tsx", "utf8"),
  ]);

  assert.match(route, /runPetAgent\(/);
  assert.match(route, /application\/x-ndjson/);
  assert.match(route, /sanitizeQuote\(body\.quote\)/);

  assert.match(cat, /readPetEvents\(res\.body\)/);
  assert.match(cat, /normalizeSitePath\(action\.path\)/);
  assert.match(cat, /window\.addEventListener\(PET_ASK_EVENT/);
  // Above the article comments button, which sits in the bottom-right corner on phones.
  assert.match(cat, /md:hidden fixed bottom-\[calc\(env\(safe-area-inset-bottom\)\+5rem\)\] right-4/);
  assert.doesNotMatch(decorations, /hidden md:block"><CyberCat/);

  assert.match(postPage, /<SelectionAsk containerId="article-content" \/>/);
  assert.match(selection, /new CustomEvent<PetAskDetail>\(PET_ASK_EVENT/);
});
