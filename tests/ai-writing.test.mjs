import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import sharp from "sharp";

// The streaming client records usage through the default database client.
process.env.TURSO_DATABASE_URL = "file::memory:";

const { buildDraftMessages, DRAFT_FAILED_MARKER, splitDraft } = await import("../lib/ai/drafting.ts");
const { toDraftTextStream } = await import("../lib/ai/draft-stream.ts");
const { parseIssues, proofread, splitForProofreading } = await import("../lib/ai/proofread.ts");
const { applySuggestion } = await import("../lib/ai/proofread-apply.ts");
const { buildCaptionMessages, captionPhoto, loadCaptionImage, parseCaption } = await import("../lib/ai/photo-caption.ts");
const { openChatStream } = await import("../lib/ai/deepseek.ts");
const { getAiUsageByFeature } = await import("../lib/db/ai-usage.ts");
const { db } = await import("../lib/db.ts");

test("drafts are written from the material only, with the title on the first line", () => {
  const [system, user] = buildDraftMessages({ material: "PPO 需要四个模型", instruction: "写成笔记", title: "PPO 笔记" });
  assert.match(system.content, /只用素材里有的信息/);
  assert.match(system.content, /【待补充：要补什么】/);
  assert.match(system.content, /第一行写「标题：……」/);
  assert.match(user.content, /作者已经想好的标题：PPO 笔记/);
  assert.match(user.content, /作者的要求：写成笔记/);
  assert.match(user.content, /素材：\nPPO 需要四个模型$/);
  assert.doesNotMatch(buildDraftMessages({ material: "x" })[1].content, /标题|要求/);

  assert.deepEqual(splitDraft("标题：PPO 为什么要四个模型\n\n## 背景\n正文"), { title: "PPO 为什么要四个模型", body: "## 背景\n正文" });
  assert.deepEqual(splitDraft("# 标题: 《DPO》\n正文"), { title: "DPO", body: "正文" });
  assert.deepEqual(splitDraft("## 没有标题行\n正文"), { title: "", body: "## 没有标题行\n正文" });
  // While streaming, the title line may not be finished yet.
  assert.deepEqual(splitDraft("标题：半个"), { title: "半个", body: "" });
});

test("a draft that fails part-way reaches the editor as a failure, keeping the text so far", async () => {
  const read = (stream) => new Response(stream).text();
  const live = () => new AbortController().signal;
  async function* failing() {
    yield { type: "text", text: "标题：半篇\n\n第一段" };
    throw new Error("DeepSeek went quiet");
  }
  async function* finished() {
    yield { type: "text", text: "完整的草稿" };
  }
  assert.equal(await read(toDraftTextStream(failing(), live())), `标题：半篇\n\n第一段${DRAFT_FAILED_MARKER}`);
  assert.equal(await read(toDraftTextStream(finished(), live())), "完整的草稿");
  // The admin closed the drawer: nobody is listening, so nothing is added.
  const closed = new AbortController();
  closed.abort();
  assert.equal(await read(toDraftTextStream(failing(), closed.signal)), "标题：半篇\n\n第一段");

  // End to end: DeepSeek's connection drops after the first piece.
  const originalFetch = globalThis.fetch;
  process.env.DEEPSEEK_API_KEY = "test-key";
  let pulls = 0;
  globalThis.fetch = async () => new Response(new ReadableStream({
    pull(controller) {
      pulls += 1;
      if (pulls === 1) controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: "第一段" } }] })}\n\n`));
      else controller.error(new TypeError("terminated"));
    },
  }));
  try {
    const events = await openChatStream({ feature: "test-draft-drop", messages: [{ role: "user", content: "素材" }], maxTokens: 100 });
    assert.equal(await read(toDraftTextStream(events, live())), `第一段${DRAFT_FAILED_MARKER}`);
  } finally {
    globalThis.fetch = originalFetch;
    delete process.env.DEEPSEEK_API_KEY;
  }
});

test("the AI drawers keep partial drafts, never stick on 起草中, and ship no prompts", async () => {
  const [draftDrawer, proofreadDrawer, applyModule] = await Promise.all([
    readFile("app/admin/components/AiDraftDrawer.tsx", "utf8"),
    readFile("app/admin/components/AiProofreadDrawer.tsx", "utf8"),
    readFile("lib/ai/proofread-apply.ts", "utf8"),
  ]);
  assert.match(draftDrawer, /text\.indexOf\(DRAFT_FAILED_MARKER\)/);
  // Closing mid-generation resets the status instead of returning early.
  assert.match(draftDrawer, /if \(controller\.signal\.aborted\) \{\s*\/\/[^\n]*\n\s*setStatus\(text\.trim\(\) \? 'done' : 'idle'\)/);

  // The editor bundle gets applySuggestion without zod or the proofreading prompt.
  assert.match(proofreadDrawer, /from '\.\.\/\.\.\/\.\.\/lib\/ai\/proofread-apply'/);
  assert.doesNotMatch(proofreadDrawer, /lib\/ai\/proofread'/);
  assert.doesNotMatch(applyModule, /^import /m);
});

const ARTICLE = [
  "这是第一段，有一个错别子。",
  "",
  "```python",
  "print('错别子')  # 代码里的不算",
  "```",
  "",
  "$$",
  "L = 错别子",
  "$$",
  "",
  "![图](https://img.example/a.png)",
  "",
  "第二段也有错别子，还有英文逗号,在中文里。",
].join("\n");

test("proofreading skips code, math and image lines", () => {
  const { chunks, truncated } = splitForProofreading(ARTICLE);
  assert.equal(truncated, false);
  assert.deepEqual(chunks, ["这是第一段，有一个错别子。\n\n第二段也有错别子，还有英文逗号,在中文里。"]);

  const long = Array.from({ length: 30 }, (_, index) => `第${index}段。${"字".repeat(900)}`).join("\n\n");
  const split = splitForProofreading(long);
  assert.equal(split.truncated, true);
  assert.ok(split.chunks.every((chunk) => chunk.length <= 2500));
  assert.ok(split.chunks.join("").length <= 20000);
});

test("only issues quoting the article exactly are kept", () => {
  const chunk = "这是第一段，有一个错别子。";
  const raw = JSON.stringify({ issues: [
    { original: "错别子", replacement: "错别字", reason: "错别字", type: "错别字" },
    { original: "原文里没有", replacement: "x", type: "语病" },
    { original: "第一段", replacement: "第一段", type: "用词" },
    { original: "`code`", replacement: "x" },
    { original: "有一个", replacement: "有个", reason: "啰嗦", type: "风格" },
  ] });
  assert.deepEqual(parseIssues(raw, chunk), [
    { original: "错别子", replacement: "错别字", reason: "错别字", kind: "错别字" },
    { original: "有一个", replacement: "有个", reason: "啰嗦", kind: "其他" },
  ]);
  assert.deepEqual(parseIssues("not json", chunk), []);
  assert.deepEqual(parseIssues('{"issues":"nope"}', chunk), []);
});

test("proofreading merges chunk results and reports chunks that failed", async () => {
  const content = `${"甲".repeat(2000)}错别子。\n\n${"乙".repeat(2000)}错别子。\n\n${"丙".repeat(2000)}`;
  const requests = [];
  const result = await proofread(content, async (request) => {
    requests.push(request);
    if (request.messages[1].content.startsWith("丙")) throw new Error("boom");
    return JSON.stringify({ issues: [{ original: "错别子", replacement: "错别字", reason: "错字", type: "错别字" }] });
  });
  assert.equal(requests.length, 3);
  assert.ok(requests.every((request) => request.feature === "admin-proofread" && request.json && request.temperature === 0));
  assert.deepEqual(result.suggestions, [{ id: "s0", original: "错别子", replacement: "错别字", reason: "错字", kind: "错别字" }]);
  assert.equal(result.failedChunks, 1);
});

test("accepting a suggestion edits prose but never code or math", () => {
  const fixed = applySuggestion(ARTICLE, "错别子", "错别字");
  assert.match(fixed, /有一个错别字。/);
  assert.match(fixed, /print\('错别子'\)/);
  assert.match(fixed, /L = 错别子/);
  assert.match(fixed, /第二段也有错别子/);

  // Inside code only: nothing to change.
  assert.equal(applySuggestion("```\n只在代码里\n```", "只在代码里", "x"), null);
  assert.equal(applySuggestion("正文", "不存在", "x"), null);
  assert.equal(applySuggestion("$$a=1$$\n正文 a=1", "a=1", "a=2"), "$$a=1$$\n正文 a=2");
});

test("photo captions send the image with the album details", () => {
  const [system, user] = buildCaptionMessages("data:image/webp;base64,AAAA", { title: "西湖", description: "周末散步", location: "杭州" });
  assert.match(system.content, /不要编造照片里看不出来/);
  assert.match(system.content, /"title": "\.\.\.", "description": "\.\.\."/);
  assert.deepEqual(user.content, [
    { type: "text", text: "相册：西湖\n相册简介：周末散步\n地点：杭州" },
    { type: "image_url", image_url: { url: "data:image/webp;base64,AAAA" } },
  ]);

  assert.deepEqual(parseCaption('{"title":"「断桥」","description":"傍晚的断桥，人比荷叶多！"}'), { title: "断桥", description: "傍晚的断桥，人比荷叶多" });
  assert.equal(parseCaption('{"title":"","description":""}'), null);
  assert.equal(parseCaption("oops"), null);
  assert.equal(parseCaption('{"title":"x"}'), null);
});

test("photos are shrunk to a small WebP before going to DeepSeek", async () => {
  const png = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: "#88aaff" } }).png().toBuffer();
  let sentAccept;
  const dataUrl = await loadCaptionImage("https://img.example/photo.png", async (_url, init) => {
    sentAccept = init.headers.Accept;
    return new Response(png);
  });
  assert.match(sentAccept, /image\/webp/);
  assert.doesNotMatch(sentAccept, /avif/);
  assert.ok(dataUrl.startsWith("data:image/webp;base64,"));
  const meta = await sharp(Buffer.from(dataUrl.split(",")[1], "base64")).metadata();
  assert.equal(meta.format, "webp");
  assert.equal(meta.width, 1024);
  assert.equal(meta.height, 683);

  await assert.rejects(loadCaptionImage("file:///etc/passwd"), /HTTP 或 HTTPS/);
  await assert.rejects(loadCaptionImage("https://img.example/x.png", async () => new Response("no", { status: 404 })), /HTTP 404/);

  let request;
  const caption = await captionPhoto(dataUrl, { title: "相册", description: null, location: null }, async (req) => {
    request = req;
    return '{"title":"蓝色","description":"一整片蓝"}';
  });
  assert.deepEqual(caption, { title: "蓝色", description: "一整片蓝" });
  assert.equal(request.feature, "admin-photo-caption");
  assert.equal(request.json, true);
});

test("image messages reach DeepSeek as content parts and count toward cut-short estimates", async () => {
  const originalFetch = globalThis.fetch;
  process.env.DEEPSEEK_API_KEY = "test-key";
  let sent;
  const sse = `data: ${JSON.stringify({ choices: [{ delta: { content: "看" } }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: { content: "到了" } }] })}\n\n`;
  globalThis.fetch = async (_url, init) => {
    sent = JSON.parse(init.body);
    return new Response(sse);
  };
  try {
    const stream = await openChatStream({
      feature: "test-image",
      maxTokens: 50,
      messages: [{ role: "user", content: [{ type: "text", text: "这是什么" }, { type: "image_url", image_url: { url: "data:image/webp;base64,AAAA" } }] }],
    });
    await stream.next();
    await stream.return(undefined);
  } finally {
    globalThis.fetch = originalFetch;
    delete process.env.DEEPSEEK_API_KEY;
  }
  assert.deepEqual(sent.messages[0].content[1], { type: "image_url", image_url: { url: "data:image/webp;base64,AAAA" } });
  const [row] = (await getAiUsageByFeature(new Date(0), db)).filter((entry) => entry.feature === "test-image");
  // 4 characters of text plus the 1024-token ceiling for the image.
  assert.equal(row.cacheMissTokens, 3 + 1024);
});

test("the writing tools are admin-only, outside the visitor budget, and wired into the editor", async () => {
  const [draftRoute, proofreadRoute, captionRoute, editor, vditor, photosPage] = await Promise.all([
    readFile("app/api/admin/ai/draft/route.ts", "utf8"),
    readFile("app/api/admin/ai/proofread/route.ts", "utf8"),
    readFile("app/api/admin/ai/photo-caption/route.ts", "utf8"),
    readFile("app/admin/components/PostEditorWorkspace.tsx", "utf8"),
    readFile("app/admin/components/VditorEditor.tsx", "utf8"),
    readFile("app/admin/albums/[id]/photos/page.tsx", "utf8"),
  ]);
  for (const route of [draftRoute, proofreadRoute, captionRoute]) {
    assert.match(route, /await requireAdmin\(\)/);
    assert.match(route, /isAiConfigured\(\)/);
    assert.match(route, /export const maxDuration = 60/);
  }
  assert.match(draftRoute, /feature: 'admin-post-draft'/);
  assert.match(draftRoute, /signal: request\.signal/);
  assert.match(captionRoute, /photo\.thumbnail_url \|\| photo\.preview_url \|\| photo\.image_url/);

  assert.match(vditor, /setContent: \(markdown: string\) => \{\s*editorRef\.current\?\.setValue\(markdown\);/);
  assert.match(editor, /<AiDraftDrawer/);
  assert.match(editor, /<AiProofreadDrawer/);
  assert.match(editor, /if \(title && !form\.title\.trim\(\)\) handleTitleChange\(title\)/);

  // Batch captions only touch photos with no text, and send nothing but the caption.
  assert.match(photosPage, /!photo\.title\?\.trim\(\) && !photo\.description\?\.trim\(\)/);
  assert.match(photosPage, /body: JSON\.stringify\(\{ title: caption\.title, description: caption\.description \}\)/);
  assert.match(photosPage, /CAPTION_CONCURRENCY = 2/);
});
