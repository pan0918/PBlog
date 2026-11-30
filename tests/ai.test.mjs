import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createClient } from "@libsql/client";

// The streaming client records usage through the default database client.
process.env.TURSO_DATABASE_URL = "file::memory:";

const { estimateCostUsd, isPeakTime } = await import("../lib/ai/pricing.ts");
const { startOfSiteMonth } = await import("../lib/datetime.ts");
const { recordAiUsage, getAiUsageByFeature } = await import("../lib/db/ai-usage.ts");
const { getMonthlyAiUsage, isAdminFeature } = await import("../lib/ai/budget.ts");
const { completeChat, openChatStream, readSseData, toTokenUsage, AiUnavailableError } = await import("../lib/ai/deepseek.ts");
const { buildSummaryMessages, buildTagMessages, cleanSummary, countSummaryLength, findSummaryProblem, generatePostMeta, parseTags } = await import("../lib/ai/post-meta.ts");
const { toPlainDescription } = await import("../lib/seo.ts");
const { db } = await import("../lib/db.ts");

const usage = (cacheHitTokens, cacheMissTokens, completionTokens) => ({ cacheHitTokens, cacheMissTokens, completionTokens });

function streamOf(chunks) {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(typeof chunk === "string" ? encoder.encode(chunk) : chunk);
      controller.close();
    },
  });
}

async function withStubbedFetch(respond, run) {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.DEEPSEEK_API_KEY;
  const requests = [];
  process.env.DEEPSEEK_API_KEY = "test-key";
  globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), init, body: JSON.parse(init.body) });
    return respond(init);
  };
  try {
    await run(requests);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = originalKey;
  }
}

test("DeepSeek cost estimates follow peak hours and fall back to the dearest model", () => {
  const mondayPeak = new Date("2026-11-23T02:00:00Z");
  const mondayOffPeak = new Date("2026-11-23T05:00:00Z");
  const saturday = new Date("2026-11-28T02:00:00Z");
  assert.equal(isPeakTime(mondayPeak), true);
  assert.equal(isPeakTime(mondayOffPeak), false);
  assert.equal(isPeakTime(saturday), false);

  const million = usage(0, 1_000_000, 0);
  assert.equal(estimateCostUsd(million, "deepseek-flash", mondayPeak), 0.3);
  assert.equal(estimateCostUsd(million, "deepseek-flash", mondayOffPeak), 0.15);
  assert.equal(estimateCostUsd(million, "some-future-model", mondayPeak), estimateCostUsd(million, "deepseek-v4-pro", mondayPeak));
});

test("the AI budget month starts at midnight Beijing time", () => {
  assert.equal(startOfSiteMonth(new Date("2026-11-30T17:00:00Z")).toISOString(), "2026-11-30T16:00:00.000Z");
  assert.equal(startOfSiteMonth(new Date("2026-11-30T15:00:00Z")).toISOString(), "2026-10-31T16:00:00.000Z");
});

test("the monthly budget counts this month's visitor usage only", async () => {
  const client = createClient({ url: "file::memory:" });
  const now = new Date("2026-11-27T12:00:00Z");
  const log = (feature, costUsd, at) => recordAiUsage({ feature, model: "deepseek-flash", usage: usage(1, 2, 3), costUsd, at: new Date(at) }, client);

  await log("pet-chat", 1.5, "2026-11-20T00:00:00Z");
  await log("admin-post-meta", 5, "2026-11-21T00:00:00Z");
  await log("pet-chat", 10, "2026-10-15T00:00:00Z");

  let monthly = await getMonthlyAiUsage(now, client);
  assert.equal(monthly.visitor.calls, 1);
  assert.equal(monthly.visitor.costUsd, 1.5);
  assert.equal(monthly.admin.costUsd, 5);
  assert.equal(monthly.exhausted, false);

  await log("pet-chat", 0.6, "2026-11-26T00:00:00Z");
  monthly = await getMonthlyAiUsage(now, client);
  assert.equal(monthly.visitor.calls, 2);
  assert.equal(monthly.visitor.completionTokens, 6);
  assert.equal(monthly.exhausted, true);

  assert.equal(isAdminFeature("admin-post-meta"), true);
  assert.equal(isAdminFeature("pet-chat"), false);
  client.close();
});

test("SSE parsing handles split multi-byte characters, comments, and [DONE]", async () => {
  const bytes = new TextEncoder().encode('data: {"t":"喵"}\n');
  const chunks = [
    ": keep-alive\n",
    bytes.slice(0, 13),
    bytes.slice(13),
    "data: second\n\ndata: [DONE]\n",
    "data: after-done\n",
  ];
  const seen = [];
  for await (const data of readSseData(streamOf(chunks))) seen.push(data);
  assert.deepEqual(seen, ['{"t":"喵"}', "second"]);

  assert.deepEqual(toTokenUsage({ prompt_tokens: 10, prompt_cache_hit_tokens: 4, completion_tokens: 3 }), usage(4, 6, 3));
});

test("streamed chat disables thinking, yields deltas, and records reported usage", async () => {
  const events = [
    { choices: [{ delta: { content: "你好" } }] },
    { choices: [{ delta: { content: "喵~" } }] },
    { choices: [], usage: { prompt_cache_hit_tokens: 100, prompt_cache_miss_tokens: 20, completion_tokens: 5 } },
  ];
  const sse = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") + "data: [DONE]\n\n";

  await withStubbedFetch(() => new Response(streamOf([sse])), async (requests) => {
    const deltas = await openChatStream({
      feature: "test-stream",
      messages: [{ role: "user", content: "hi" }],
      maxTokens: 50,
    });
    let text = "";
    for await (const event of deltas) text += event.text;
    assert.equal(text, "你好喵~");

    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, "https://api.deepseek.com/chat/completions");
    assert.equal(requests[0].init.headers.Authorization, "Bearer test-key");
    assert.deepEqual(requests[0].body.thinking, { type: "disabled" });
    assert.equal(requests[0].body.stream, true);
    assert.deepEqual(requests[0].body.stream_options, { include_usage: true });
    assert.equal(requests[0].body.max_tokens, 50);
  });

  const [row] = (await getAiUsageByFeature(new Date(0), db)).filter((entry) => entry.feature === "test-stream");
  assert.equal(row.calls, 1);
  assert.equal(row.cacheHitTokens, 100);
  assert.equal(row.cacheMissTokens, 20);
  assert.equal(row.completionTokens, 5);
});

test("a chat stream cut short records a high estimate instead of nothing", async () => {
  const sse = `data: ${JSON.stringify({ choices: [{ delta: { content: "第一段" } }] })}\n\n`
    + `data: ${JSON.stringify({ choices: [{ delta: { content: "第二段" } }] })}\n\n`;

  await withStubbedFetch(() => new Response(streamOf([sse])), async () => {
    const deltas = await openChatStream({
      feature: "test-cancel",
      messages: [{ role: "user", content: "一二三四五" }],
      maxTokens: 200,
    });
    assert.deepEqual(await deltas.next(), { value: { type: "text", text: "第一段" }, done: false });
    await deltas.return(undefined);
  });

  const [row] = (await getAiUsageByFeature(new Date(0), db)).filter((entry) => entry.feature === "test-cancel");
  assert.equal(row.calls, 1);
  assert.equal(row.completionTokens, 200);
  assert.equal(row.cacheMissTokens, 3);
});

/** An upstream body the test feeds by hand. */
function controlledStream() {
  const encoder = new TextEncoder();
  let controller;
  const state = { cancelled: false };
  state.body = new ReadableStream({
    start(c) { controller = c; },
    cancel() { state.cancelled = true; },
  });
  state.push = (text) => controller.enqueue(encoder.encode(text));
  state.close = () => controller.close();
  state.fail = (error) => controller.error(error);
  return state;
}

const sseText = (text) => `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`;
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("a streamed reply may run past the request timeout as long as it keeps moving", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const upstream = controlledStream();
  await withStubbedFetch((init) => {
    // Like real fetch, an aborted request signal also breaks the body.
    init.signal.addEventListener("abort", () => upstream.fail(init.signal.reason));
    return new Response(upstream.body);
  }, async (requests) => {
    const deltas = await openChatStream({ feature: "test-long-stream", messages: [{ role: "user", content: "写长一点" }], maxTokens: 3000 });
    const reading = (async () => {
      let text = "";
      for await (const event of deltas) text += event.text;
      return text;
    })();
    // 20 s between pieces, 100 s in all: far past the 30 s wait for the headers.
    for (const piece of ["一", "二", "三", "四", "五"]) {
      await settle();
      t.mock.timers.tick(20_000);
      upstream.push(sseText(piece));
    }
    upstream.push("data: [DONE]\n\n");
    upstream.close();
    assert.equal(await reading, "一二三四五");
    assert.equal(requests[0].init.signal.aborted, false);
  });
});

test("a streamed reply that goes silent is cut off instead of hanging", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const upstream = controlledStream();
  await withStubbedFetch(() => new Response(upstream.body), async () => {
    const deltas = await openChatStream({ feature: "test-stalled-stream", messages: [{ role: "user", content: "hi" }], maxTokens: 50 });
    upstream.push(sseText("开头"));
    assert.deepEqual(await deltas.next(), { value: { type: "text", text: "开头" }, done: false });
    const next = deltas.next();
    await settle();
    t.mock.timers.tick(30_000);
    await assert.rejects(next, AiUnavailableError);
    assert.equal(upstream.cancelled, true);
  });
});

test("the caller's signal still aborts a stream that has started", async () => {
  const upstream = controlledStream();
  const caller = new AbortController();
  await withStubbedFetch((init) => {
    init.signal.addEventListener("abort", () => upstream.fail(init.signal.reason));
    return new Response(upstream.body);
  }, async () => {
    const deltas = await openChatStream({ feature: "test-aborted-stream", messages: [{ role: "user", content: "hi" }], maxTokens: 50, signal: caller.signal });
    upstream.push(sseText("开头"));
    await deltas.next();
    const next = deltas.next();
    caller.abort();
    await assert.rejects(next, { name: "AbortError" });
  });
});

test("an error response is released, not left open", async () => {
  const upstream = controlledStream();
  await withStubbedFetch(() => new Response(upstream.body, { status: 503 }), async () => {
    await assert.rejects(
      openChatStream({ feature: "test-503", messages: [{ role: "user", content: "hi" }], maxTokens: 50 }),
      AiUnavailableError,
    );
    assert.equal(upstream.cancelled, true);
  });
});

test("single-shot JSON completions request JSON mode and reject empty replies", async () => {
  const reply = (content) => Response.json({
    choices: [{ message: { content } }],
    usage: { prompt_cache_hit_tokens: 0, prompt_cache_miss_tokens: 10, completion_tokens: 5 },
  });

  await withStubbedFetch(() => reply('{"tags":[]}'), async (requests) => {
    const text = await completeChat({ feature: "test-json", messages: [{ role: "user", content: "json" }], maxTokens: 100, json: true });
    assert.equal(text, '{"tags":[]}');
    assert.deepEqual(requests[0].body.response_format, { type: "json_object" });
    assert.equal(requests[0].body.stream, undefined);
  });

  await withStubbedFetch(() => reply("  \n"), async () => {
    await assert.rejects(
      completeChat({ feature: "test-json", messages: [{ role: "user", content: "json" }], maxTokens: 100, json: true }),
      AiUnavailableError,
    );
  });

  await withStubbedFetch(() => new Response("busy", { status: 503 }), async () => {
    await assert.rejects(
      completeChat({ feature: "test-json", messages: [{ role: "user", content: "json" }], maxTokens: 100 }),
      AiUnavailableError,
    );
  });
});

test("post meta prompts skip images, ban stock phrases, and tags are cleaned up", () => {
  const [system, user] = buildSummaryMessages("标题", "正文![图](https://img.example/a.png)继续");
  assert.match(system.content, /15～35 个字/);
  assert.match(system.content, /不要用"本文""本篇""这篇文章""笔者"开头/);
  assert.match(system.content, /深入、全面/);
  assert.doesNotMatch(user.content, /img\.example/);
  assert.match(user.content, /正文继续/);

  const [tagSystem, tagUser] = buildTagMessages("标题", "正文", ["Next.js", "随笔"]);
  assert.match(tagSystem.content, /JSON/);
  assert.match(tagUser.content, /已有标签：Next\.js、随笔/);

  assert.equal(cleanSummary('摘要："两句话。\n第二句。"'), "两句话。第二句。");
  assert.deepEqual(
    parseTags('{"tags":["#Next.js","Next.js"," 随笔 ",3,"","一二三四五六七八九十一二三四五六七八九十多"]}'),
    ["Next.js", "随笔"],
  );
  assert.equal(parseTags('{"tags":["1","2","3","4","5","6"]}').length, 5);
  assert.equal(parseTags("not json"), null);

  // Chinese characters and English words count one each; punctuation doesn't count.
  assert.equal(countSummaryLength("RLHF 场景下 PPO 的概念梳理笔记"), 12);
  assert.equal(countSummaryLength("Next.js 16.2.1 升级。"), 4);

  assert.equal(findSummaryProblem("DPO 把奖励模型并进策略里，省掉了单独训练奖励模型和跑 PPO 这两步。"), null);
  assert.match(findSummaryProblem("字".repeat(36)), /36 个字，太长了/);
  assert.match(findSummaryProblem("只有短短一句"), /6 个字，太短了/);
  assert.match(findSummaryProblem("本文深入介绍了 DPO 的推导过程和几个容易踩的坑"), /"本文""深入"/);
});

test("summaries outside 15-35 characters or full of stock phrases get one rewrite", async () => {
  const calls = [];
  const scripted = (summaryReplies) => async (request) => {
    calls.push(request);
    if (request.json) return '{"tags":["Next.js","DeepSeek"]}';
    return summaryReplies.shift();
  };
  const input = { title: "接入 DeepSeek", content: "正文", existingTags: ["Next.js"] };

  let meta = await generatePostMeta(input, scripted(["给煤球接上了 DeepSeek，回复改成流式输出。"]));
  assert.deepEqual(meta, { summary: "给煤球接上了 DeepSeek，回复改成流式输出。", summaryLength: 15, tags: ["Next.js", "DeepSeek"] });
  assert.equal(calls.filter((call) => !call.json).length, 1);
  assert.ok(calls.every((call) => call.feature.startsWith("admin-")));

  calls.length = 0;
  meta = await generatePostMeta(input, scripted([
    "本文深入探讨了如何接入 DeepSeek……".repeat(4),
    "博客的猫和后台写作都接上了 DeepSeek，猫改成边想边说。",
  ]));
  assert.equal(meta.summary, "博客的猫和后台写作都接上了 DeepSeek，猫改成边想边说。");
  assert.equal(meta.summaryLength, 21);
  const retry = calls.filter((call) => !call.json)[1];
  assert.equal(retry.messages.at(-2).role, "assistant");
  assert.match(retry.messages.at(-1).content, /48 个字，太长了.*"本文""深入"/);

  // Tag failures still return the summary.
  meta = await generatePostMeta(input, async (request) => {
    if (request.json) throw new Error("boom");
    return "这是一句长度正常、没有套话的普通摘要文字。";
  });
  assert.deepEqual(meta.tags, []);
});

test("page descriptions are plain one-line text", () => {
  assert.equal(
    toPlainDescription("# 标题\n\n这是**加粗**和[链接](https://a.b)，![图](x.png)\n\n- 列表项"),
    "标题 这是加粗和链接， 列表项",
  );
  assert.equal(toPlainDescription("字".repeat(200)).length, 160);
});

test("the cat chat uses only the server key, with rate limits and a monthly budget", async () => {
  const [route, cat, siteConfig] = await Promise.all([
    readFile("app/api/chat/route.ts", "utf8"),
    readFile("components/CyberCat.tsx", "utf8"),
    readFile("siteConfig.ts", "utf8"),
  ]);

  assert.match(route, /isAiConfigured\(\)/);
  assert.match(route, /consumePublicRateLimit\(['"]pet-chat['"]/);
  assert.match(route, /Promise\.all\(\[\s*consumePublicRateLimit[\s\S]*?getMonthlyAiUsage\(\)/);
  assert.match(route, /usage\.exhausted/);
  assert.match(route, /'Server-Timing'/);
  assert.match(route, /getClientIp\(request\)/);
  assert.match(route, /after\(settled\)/);
  assert.doesNotMatch(route, /apiKey|baseUrl|allowedApiHosts|GEMINI/i);

  assert.doesNotMatch(cat, /apiKey|localStorage|pet-config/i);
  assert.match(cat, /readPetEvents\(res\.body\)/);
  assert.doesNotMatch(siteConfig, /allowedApiHosts|geminiConfig/);
  assert.match(siteConfig, /monthlyBudgetUsd/);
});

test("admin AI writing help is admin-only and kept out of the visitor budget", async () => {
  const [route, editor, dashboard, schema, initDb] = await Promise.all([
    readFile("app/api/admin/ai/post-meta/route.ts", "utf8"),
    readFile("app/admin/components/PostEditorWorkspace.tsx", "utf8"),
    readFile("app/admin/page.tsx", "utf8"),
    readFile("lib/schema.sql", "utf8"),
    readFile("scripts/init-db.ts", "utf8"),
  ]);

  assert.match(route, /await requireAdmin\(\)/);
  assert.match(route, /generatePostMeta\(/);
  assert.match(editor, /\/api\/admin\/ai\/post-meta/);
  assert.match(editor, /suggestedTags/);
  assert.match(dashboard, /getMonthlyAiUsage/);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS ai_usage_logs/);
  assert.match(initDb, /CREATE TABLE IF NOT EXISTS ai_usage_logs/);
});

test("search engines get a sitemap, robots rules, and per-post metadata", async () => {
  const [robots, sitemap, layout, postPage] = await Promise.all([
    readFile("app/robots.ts", "utf8"),
    readFile("app/sitemap.ts", "utf8"),
    readFile("app/layout.tsx", "utf8"),
    readFile("app/posts/[[...slug]]/page.tsx", "utf8"),
  ]);

  assert.match(robots, /disallow:\s*\[['"]\/admin['"],\s*['"]\/api\/['"]\]/);
  assert.match(robots, /sitemap\.xml/);
  assert.match(sitemap, /getAllPosts\(\)/);
  assert.match(layout, /metadataBase:\s*new URL\(siteConfig\.siteUrl\)/);
  assert.match(postPage, /export async function generateMetadata/);
  assert.match(postPage, /getAllPosts\(\)/);
});
