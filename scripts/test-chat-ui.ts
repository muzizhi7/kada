import assert from "node:assert/strict";
import { createServer } from "node:net";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { chromium } from "playwright-core";
import { createClient } from "../src/client.js";
import { serve } from "../src/server.js";
import { scriptedFixture } from "../test/helpers.js";

// Use the built UI, an isolated local server and Pi's scripted provider. No API key needed.
const intro = [
  "你好！我是 Kada。",
  "- **本地记忆**：保留项目偏好\n- **项目交接**：整理 `Codex` 里的进度",
  "工作区 `/home/node/.kada/workspace`。",
].join("\n\n");
const code = "**保留原文** " + "a".repeat(120);
const detail = [
  "## 交接清单",
  "> **已验证。**下一步\n> 请核对。",
  "3. 支付模块\n   - [x] 测试",
  "| 项目 | 状态 |\n| --- | --- |\n| 支付 | *通过* |",
  "```txt\n" + code + "\n```",
  "[文档](https://example.org) [危险](javascript:alert(1)) ![远程图片](https://example.org/image)",
  '<img src=x onerror="alert(1)">',
].join("\n\n");
let calls = 0;
const f = await scriptedFixture(() => fauxAssistantMessage(++calls === 1 ? intro : detail));
const socket = createServer();
await new Promise<void>(resolve => socket.listen(0, "127.0.0.1", resolve));
const { port } = socket.address() as { port: number };
await new Promise<void>(resolve => socket.close(() => resolve()));
const settings = { ...f.settings, port };
const server = await serve(settings, { models: f.models, discovery: { home: f.directory } });
let browser;
try {
  const { url } = await createClient(settings).request<{ url: string }>("/v1/ui-session", "POST", {});
  browser = await chromium.launch({ channel: "chrome" });
  const page = await browser.newPage({ reducedMotion: "reduce", viewport: { width: 1171, height: 900 } });
  page.setDefaultTimeout(8000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("https://example.org/**", route => { errors.push("Unexpected remote request"); return route.abort(); });
  await page.goto(url);
  await page.locator("#chat-tab").click();
  const field = page.locator("#message");
  const replies = page.locator(".message.assistant");
  assert.match(await page.locator(".send-hint").innerText(), /Enter 发送.*(⌘|Ctrl) \+ Enter 换行/);
  await field.fill("  ");
  await field.press("Enter");
  assert.equal(await field.inputValue(), "  ");
  assert(await page.locator("#send").isDisabled());
  const question = "你好,你可以帮我做什么";
  await field.fill(question);
  for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
    const unhandled = await field.evaluate((el, flags) => el.dispatchEvent(new KeyboardEvent("keydown", {
      key: "Enter", bubbles: true, cancelable: true, ...flags,
    })), init);
    assert(unhandled, "let the IME handle candidate confirmation");
  }
  await field.dispatchEvent("keydown", { key: "Enter", repeat: true });
  assert.equal(await field.inputValue(), question);
  assert(await page.locator("#send").isEnabled());
  await field.press("Enter");
  await replies.first().waitFor();
  assert(await field.evaluate(el => document.activeElement === el));
  assert.equal(calls, 1);
  assert.deepEqual(await replies.locator("li strong").allTextContents(), ["本地记忆", "项目交接"]);
  assert.deepEqual(await replies.locator("code").allTextContents(), ["Codex", "/home/node/.kada/workspace"]);

  await field.fill("一二");
  await field.press("ArrowLeft");
  await field.press("Meta+Enter");
  assert.equal(await field.inputValue(), "一\n二");
  await field.press("Shift+ArrowRight");
  await field.press("Control+Enter");
  assert.equal(await field.inputValue(), "一\n\n");
  await field.press("Shift+Enter");
  await field.pressSequentially("**test**");
  assert.equal(await field.inputValue(), "一\n\n\n**test**");
  assert.equal(calls, 1);
  await field.press("Enter");
  const second = replies.nth(1);
  await second.waitFor();
  // The task view can deliver the answer before the full transcript arrives.
  assert.equal(await page.locator(".message.user").nth(1).textContent(), "一\n\n\n**test**");
  assert.equal(await second.locator("h2").textContent(), "交接清单");
  assert.equal(await second.locator("blockquote strong").textContent(), "已验证。");
  assert.equal(await second.locator("blockquote br").count(), 1);
  assert.equal(await second.locator('ol[start="3"] ul li').count(), 1);
  assert.equal(await second.locator("table td em").textContent(), "通过");
  assert.equal(await second.locator("pre code").textContent(), code);
  assert.deepEqual(await second.locator("a").allTextContents(), ["文档"]);
  assert.equal(await second.locator(".chat-markdown").locator("img, script, [onerror]").count(), 0);
  assert.equal(await second.locator("input[type=checkbox]:checked:disabled").count(), 1);

  await page.reload();
  await page.locator("#chat-tab").click();
  await page.locator(".recent button").filter({ hasText: question }).click();
  await second.locator("table").waitFor();
  assert.equal(await replies.first().locator("li strong").count(), 2);
  assert.equal(calls, 2);
  await page.setViewportSize({ width: 390, height: 780 });
  assert(await second.locator("pre").evaluate(el => el.scrollWidth > el.clientWidth && el.getBoundingClientRect().right <= innerWidth));
  assert.deepEqual(errors, []);
  console.log("Chat UI passed: keyboard, IME guards, Markdown, safe links, history and narrow layout.");
} finally {
  await browser?.close();
  await server.close();
  await f.close();
}
