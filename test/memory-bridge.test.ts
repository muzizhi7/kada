import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, realpath, rm, writeFile, readFile, stat, symlink, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { LocalDiscovery } from "../src/discovery.js";
import { connect, connections, revoke } from "../src/memory-access.js";
import { memoryCommand } from "../src/memory-cli.js";
import { loadConfig } from "../src/config.js";
import { Workspace } from "../src/workspace.js";

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "kada-bridge-")));
  const data = join(root, "state"), a = join(root, "a"), b = join(root, "b"), config = join(root, "config.json");
  async function put(path: string, text: string) {
    await mkdir(dirname(join(root,path)), {recursive:true});
    await writeFile(join(root,path), text);
  }
  const old = "用户偏好详细回复。";
  await put(".codex/memories/MEMORY.md", old + "\n\n项目 A 的发布检查需要 PRIVATE_A。");
  await put(".claude/CLAUDE.md", old);
  await put("a/AGENTS.md", "项目发布检查 ALPHA_ONLY。");
  await put("b/AGENTS.md", "项目发布检查 BETA_ONLY。");
  await put("config.json", JSON.stringify({dataDir:data}));
  const local = new LocalDiscovery(data,{home:root});
  const clients: Client[] = [];
  async function start(agent: string, project: string, write = false, life = false, handoff = false) {
    const launch = await connect(data, agent, project, config, { write,life,handoff }, root);
    const client = new Client({name:agent,version:"1"});
    clients.push(client);
    await client.connect(new StdioClientTransport({...launch, cwd:project, env:{...launch.env, HOME:root, USERPROFILE:root}}));
    return {
      async tools() {return (await client.listTools()).tools.map(t=>t.name)},
      async call(name:string, args:Record<string,unknown>={}, error=false) {
        const result=await client.callTool({name,arguments:args});
        assert.equal(!!result.isError,error,JSON.stringify(result));
        if(!error) return JSON.parse((result.content as any)[0].text);
      }
    };
  }
  return {root,data,a,b,config,local,old,put,start,async close(){
    await Promise.all(clients.map(c=>c.close())); await rm(root,{recursive:true,force:true});
  }};
}

test("Pi corrections suppress every matching source across restart and new imports, project clues stay out of search", async () => {
  const f=await fixture();
  try {
    const summary = JSON.parse((await f.local.context(true,f.b,"发布检查")).memory!.summary);
    assert(!JSON.stringify(summary).includes("PRIVATE_A"));
    const quote="以后偏好简短回复。";
    const ext=f.local.memory.extension("test",f.root,()=>f.local.load(),async()=>[quote],f.b);
    const run=(name:string,args:any)=>(ext.tools!.find(t=>t.name===name)!.execute as any)(args,{taskId:"t"},{});
    const search=await run("user_memory_search",{domain:"work",query:"发布检查"});
    assert(!JSON.stringify(search).includes("PRIVATE_A"));
    await run("user_remember",{facts:[{text:quote, scope:"global",category:"preferences", certainty:"stated",
      evidence:[{sourceId:"user",quote}],supersedes:[summary.find((s:any)=>s.text===f.old).id]}]});
    await f.put("USER.md", f.old);
    const reopened=new LocalDiscovery(f.data,{home:f.root});
    const facts=(await reopened.memoryView()).facts;
    assert(facts.some(x=>x.text===quote));assert(!facts.some(x=>x.text===f.old));
    await reopened.memory.manage(f.root,{action:"forget",id:facts.find(x=>x.text===quote)!.id});
    assert(!(await reopened.memoryView()).facts.some(x=>x.text===quote));
    await assert.rejects(stat(join(f.data,"local-context/memory-originals")), {code:"ENOENT"});
  } finally {await f.close()}
});

test("real MCP clients share scoped context, gated proposals, approved handoffs and live revocation", async () => {
  const f=await fixture();
  try {
    const writer=await f.start("writer",f.a,true,false,true), reader=await f.start("reader",f.b);
    assert.equal((await writer.tools()).length,7);
    assert.deepEqual((await reader.tools()).sort(),["memory_context","memory_knowledge","memory_profile","memory_search"]);
    const profile=await writer.call("memory_profile");
    assert.equal(profile.matches.length,1); assert.equal(profile.matches[0].sources.length,2);
    assert(!JSON.stringify(profile).includes(f.root));
    const b=JSON.stringify(await reader.call("memory_context",{query:"发布检查"}));
    assert(b.includes("BETA_ONLY"));assert(!/ALPHA_ONLY|PRIVATE_A/.test(b));
    await reader.call("memory_search",{query:"发布",project:f.a},true);
    await reader.call("memory_profile",{domain:"life"},true);
    await reader.call("memory_remember",{text:"拒绝"},true);
    const old=profile.matches[0].id;
    const change=await writer.call("memory_correct",{id:old,text:"以后请用中文简短回复。"});
    assert.equal((await reader.call("memory_profile")).matches[0].id, old);
    await f.local.memory.manage(f.root,{action:"approve",id:change.id});
    assert.deepEqual((await reader.call("memory_profile")).matches.map((x:any)=>x.text),["以后请用中文简短回复。"]);
    await writer.call("memory_remember",{text:"password=IGNORE_THIS"},true);
    const input={text:"已完成构建，下一步验证报告。",handoff:true};
    const pending=await writer.call("memory_remember",input);
    assert.deepEqual(await writer.call("memory_remember",input),pending);
    assert.equal((await writer.call("memory_handoff")).handoffs.length,0);
    await f.local.memory.manage(f.root,{action:"approve",id:pending.id});
    const item=(await writer.call("memory_handoff")).handoffs[0];
    assert.equal(item.text,input.text);
    const peer=await f.start("peer",f.a,false,true,true);
    assert.equal((await peer.call("memory_handoff")).handoffs[0].text,input.text);
    await f.local.memory.manage(f.root,{action:"withdraw",id:item.id});
    assert.equal((await peer.call("memory_handoff")).handoffs.length,0);
    const candidate=await writer.call("memory_remember",{text:"临时假设"});
    await f.local.memory.manage(f.root,{action:"reject",id:candidate.id});
    assert.equal((await f.local.memoryView()).pending.length,0);
    assert(!(await connections(f.data)).some(g=>"hash" in g));
    await revoke(f.data,"reader");
    await reader.call("memory_context",{},true);
    await f.put("config.json",'{"discovery":false}');
    await writer.call("memory_profile",{},true);
  } finally {await f.close()}
});

test("MCP project knowledge is layered, project-bound and revoked on the next call", async () => {
  const f = await fixture();
  try {
    const value = await f.local.memory.refresh(await f.local.load(), f.a);
    const fact = value.facts.find(x => x.project === f.a)!;
    await f.local.memory.project(f.root, f.a, { action: "capture", enabled: true });
    const candidate = await f.local.memory.project(f.root, f.a, { action: "offer", boundary: "test:1", kind: "constraint", text: fact.text, refs: [fact.id] });
    const draft = await f.local.memory.project(f.root, f.a, { action: "draft", items: [{ candidateId: candidate.id, title: "项目发布核查" }] });
    await f.local.memory.project(f.root, f.a, { action: "publish", id: draft.id });
    const a = await f.start("knowledge-a", f.a), b = await f.start("knowledge-b", f.b);
    assert((await a.tools()).includes("memory_knowledge"));
    const index = await a.call("memory_knowledge", { level: "index" });
    assert.equal(index.matches.length, 1);
    assert(!JSON.stringify(index).includes(f.root));
    const evidence = await a.call("memory_knowledge", { level: "evidence", ids: [index.matches[0].id] });
    assert(JSON.stringify(evidence).includes("ALPHA_ONLY"));
    assert.equal((await b.call("memory_knowledge", { level: "index" })).matches.length, 0);
    assert.equal((await a.call("memory_context", { domain: "general" })).projectKnowledge, undefined);
    assert.equal((await a.call("memory_context", { domain: "work" })).projectKnowledge.matches.length, 1);
    await revoke(f.data, "knowledge-a");
    await a.call("memory_knowledge", { level: "index" }, true);
  } finally { await f.close(); }
});

test("structured shares reach two approved clients and local inspection detects later changes", async () => {
  const f = await fixture();
  try {
    await f.put("a/release.txt", "release");
    const snapshot = await (await Workspace.open(f.a)).inspect("release.txt");
    const task = { id: "00000000-0000-0000-0000-000000000001", workspace: f.a, objective: "发布文件", status: "completed",
      messages: [{ text: "DO_NOT_SHARE_CONVERSATION" }], goal: { plan: [], candidate: { summary: "文件已生成", artifacts: [snapshot.path] },
        proofs: { p: { id: "p", command: "node check.js", passed: true, exitCode: 0, inputs: [], outputs: [snapshot] } } } };
    const client = { healthy: async () => true, request: async () => task } as any;
    const config = await loadConfig(f.config);
    const share = (yes: boolean) => memoryCommand(config, client, ["share", task.id], { yes, structured: true } as any, f.local);
    const preview: any = await share(false);
    assert(preview.packet);
    assert.equal((await f.local.memoryView()).handoffs.length, 0);
    await share(true);
    const a = await f.start("handoff-a", f.a, false, false, true), b = await f.start("handoff-b", f.a, false, false, true);
    const packetA = (await a.call("memory_handoff")).handoffs[0];
    const packetB = (await b.call("memory_handoff")).handoffs[0];
    assert.equal(packetA.packet.id, packetB.packet.id);
    assert(!JSON.stringify(packetA).includes("DO_NOT_SHARE_CONVERSATION"));
    await f.put("a/release.txt", "changed after publication");
    const report: any = await memoryCommand(config, client, ["handoff", "inspect", packetA.id], { workspace: f.a }, f.local);
    assert(report.files.some((r: any) => r.status === "changed"));
    await f.local.memory.manage(f.root, { action: "withdraw", id: packetA.id });
    assert.equal((await b.call("memory_handoff")).handoffs.length, 0);
  } finally { await f.close(); }
});

test("Kada task handoffs require explicit publication and never include the conversation or another project's work", async () => {
  const f=await fixture();
  try {
    const id="00000000-0000-0000-0000-000000000001";
    const task={ id, workspace:f.a, objective:"发布桌面版本", status:"paused", messages:[{text:"SECRET_CHAT"}],
      goal:{plan:[{title:"验证安装包",status:"pending"}],candidate:{summary:"产物已生成", artifacts:["release.zip"]}} };
    const client={ healthy:async()=>true, request:async <T>()=>task as T };
    const cfg=await loadConfig(f.config);
    const share=(yes:boolean)=>memoryCommand(cfg,client,["share",id],{yes},f.local);
    const preview=JSON.stringify(await share(false));
    assert(preview.includes("验证安装包"));assert(!preview.includes("SECRET_CHAT"));
    assert.equal((await f.local.memoryView()).handoffs.length,0);
    await share(true);
    const notes=async (project:string)=>{
      const tool=f.local.memory.extension("t",f.root,()=>f.local.load(),undefined,project).tools!.find(t=>t.name==="user_memory_handoff")!;
      return JSON.stringify(await (tool.execute as any)({}, {}, {}));
    };
    assert((await notes(f.a)).includes("release.zip"));assert(!(await notes(f.b)).includes("release.zip"));
    assert(!(await notes(f.a)).includes("SECRET_CHAT"));
    assert(!(await readFile(join(f.data,"local-context/user-memory.json"),"utf8")).includes("SECRET_CHAT"));
  } finally {await f.close()}
});

test("explicit preferences override opposite imports before search, while conditional preferences stay visible", async () => {
  const f = await fixture();
  try {
    await f.put("USER.md", "喜欢详细回答。\n\n请用英文回复。\n\n如果我请求教程，请详细回答。");
    const reader = await f.start("consumer", f.a);
    const before = await reader.call("memory_profile");
    const old = before.matches.find((x: { text: string }) => x.text === f.old);
    const text = "请用中文简短回复。";
    await f.local.memory.manage(f.root, { action: "edit", id: old.id, text });
    const matches = (await reader.call("memory_profile")).matches;
    assert.deepEqual(matches.map((x: { text: string }) => x.text), [text, "如果我请求教程，请详细回答。"]);
    assert.deepEqual((await reader.call("memory_search", { query: "英文" })).matches, []);
    const memory = await f.local.memoryView();
    assert(memory.facts.some(x => x.text === "请用英文回复。"));
    await f.local.memory.manage(f.root, { action: "forget", id: matches[0].id });
    assert(!JSON.stringify(await reader.call("memory_profile")).includes(text));
  } finally { await f.close(); }
});

test("private proposals require an approved life connection and remain outside work context", async () => {
  const f = await fixture();
  try {
    const personal = await f.start("personal", f.a, true, true);
    const work = await f.start("work", f.a);
    const proposal = await personal.call("memory_remember", { scope: "global", domain: "life", text: "家庭旅行偏好火车" });
    await f.local.memory.manage(f.root, { action: "approve", id: proposal.id });
    assert(JSON.stringify(await personal.call("memory_profile", { domain: "life" })).includes("火车"));
    assert(!JSON.stringify(await personal.call("memory_context")).includes("火车"));
    assert(!JSON.stringify(await work.call("memory_context")).includes("火车"));
    await work.call("memory_search", { domain: "life", query: "火车" }, true);
    await f.start("personal", f.a);
    await personal.call("memory_profile", {}, true);
  } finally { await f.close(); }
});

test("invalid privacy settings and a different home cannot reset owner decisions", async () => {
  const f = await fixture();
  try {
    const memory = await f.local.memoryView();
    await f.local.memory.manage(f.root, { action: "forget", id: memory.facts.find(x => x.text === f.old)!.id });
    const path = join(f.data, "local-context/user-memory.json");
    const saved = JSON.parse(await readFile(path, "utf8"));
    await assert.rejects(f.local.memory.manage(f.a, { action: "archive", enabled: true }));
    assert.deepEqual(JSON.parse(await readFile(path, "utf8")), saved);
    const broken = JSON.stringify({ ...saved, blocked: "broken" });
    await writeFile(path, broken);
    await assert.rejects(f.local.memoryView());
    assert.equal(await readFile(path, "utf8"), broken);
  } finally { await f.close(); }
});

test("owner can assign an unscoped project clue to a workspace without exporting it elsewhere", async () => {
  const f = await fixture();
  try {
    const config = await loadConfig(f.config);
    const clue = (await f.local.memoryView()).facts.find(x => x.text.includes("PRIVATE_A"))!;
    const edit = (id: string, workspace: string) =>
      memoryCommand(config, {} as never, ["edit", id, clue.text], { workspace, domain: "work" }, f.local);
    await edit(clue.id, f.a);
    const a = await f.start("project-a", f.a);
    const b = await f.start("project-b", f.b);
    const matches = (await a.call("memory_search", { query: "PRIVATE_A" })).matches;
    assert.equal(matches.length, 1);
    await assert.rejects(edit(matches[0].id, f.b), /between projects/);
    assert.deepEqual((await b.call("memory_search", { query: "PRIVATE_A" })).matches, []);
  } finally { await f.close(); }
});

test("registered memory folders refresh, stay project-bound over MCP and expire on removal", async () => {
  const f = await fixture();
  try {
    const cfg = await loadConfig(f.config), folder = join(f.root, "opaque");
    const command = (args: string[], workspace?: string) => memoryCommand(cfg, {} as never, args, { workspace }, f.local);
    await f.put("opaque/MEMORY.md", "发布审核 ZCODE_ALPHA");
    await f.put("opaque/topic.md", "构建 TOPIC");
    for (const name of ["HISTORY.md", "chat.txt", "SOUL.md", "2026-10-01.md", "sub/a.md", ".hidden.txt", "topic.md.bak", "auth.txt"])
      await f.put("opaque/" + name, "SKIP");
    await f.put("elsewhere.md", "SKIP");
    await symlink(join(f.root,"elsewhere.md"), join(folder,"alias.md"));
    const register = ["register","zcode",folder];
    await assert.rejects(command(register), /workspace/);
    await assert.rejects(command(["register","../test",folder]), /来源/);
    await command(register, f.a);
    await assert.rejects(command(register, f.b), /重复/);
    const sources = await command(["sources"], f.a) as any;
    assert.equal(sources.sources.filter((s:any) => s.provider === "zcode" && s.registered && s.project === f.a).length, 2);
    const a = await f.start("alpha", f.a), b = await f.start("beta", f.b);
    const search = async (client: typeof a) => JSON.stringify(await client.call("memory_search", {query:"ZCODE_ALPHA"}));
    assert.match(await search(a), /ZCODE_ALPHA/);
    assert.doesNotMatch(await search(b), /ZCODE_ALPHA/);
    await f.put("opaque/extra.txt", "EXTRA_ZCODE");
    await unlink(join(folder,"topic.md"));
    const current = JSON.stringify(await command(["list"]));
    assert.match(current, /EXTRA_ZCODE/);
    assert.doesNotMatch(current, /TOPIC|SKIP/);
    await command(["unregister",folder]);
    assert.deepEqual(await command(["imports"]), []);
    assert.doesNotMatch(JSON.stringify(await command(["list"], f.b)), /ZCODE_ALPHA|EXTRA_ZCODE/);
    assert.doesNotMatch(await search(a), /ZCODE_ALPHA/);
  } finally { await f.close(); }
});

test("portable summaries go through review atomically and export only selected facts", async () => {
  const f = await fixture();
  try {
    const cfg = await loadConfig(f.config);
    const run = (args: string[], domain?: string, input = "", workspace?: string) =>
      memoryCommand(cfg, {} as never, args, { domain, workspace }, f.local, (async function* () { yield Buffer.from(input); })());
    const add = ["import", "grokbot"];
    await assert.rejects(run(add, "general", "OK\npassword=IGNORE"), /凭据/);
    await assert.rejects(run(add, "general", "x".repeat(65537)), /64 KiB/);
    await assert.rejects(run(add, "general", "项目 ALPHA_ONLY"), /workspace/);
    assert.deepEqual(await run(["pending"]), []);
    const input = "# 偏好\r\n- 喜欢先读结论。\r\n1. 喜欢先读结论。\r\n* 还未确认。";
    const ids = await run(add, "general", input) as any[];
    assert.equal(ids.length, 2);
    assert.deepEqual(await run(add, "general", input), ids);
    assert.equal((await run(["pending"]) as any[]).length, 2);
    assert.doesNotMatch(String(await run(["export"])), /先读结论/);
    await run(["approve",ids[0].id]);
    await run(["reject",ids[1].id]);
    const personal = await run(["import", "my-agent"], "life", "个人生活 PRIVATE_LIFE") as any[];
    await run(["approve",personal[0].id]);
    const summary = String(await run(["export"]));
    assert.match(summary, /先读结论/);
    assert.doesNotMatch(summary, /PRIVATE_LIFE|ALPHA_ONLY|还未确认|user:|grokbot/);
    assert.match(String(await run(["export"], "life")), /PRIVATE_LIFE/);
    const project = String(await run(["export"], "work", "", f.a));
    assert.match(project, /ALPHA_ONLY/);
    assert.doesNotMatch(project, /BETA_ONLY|PRIVATE_LIFE|PRIVATE_A/);
    const client = await f.start("reader", f.a);
    const profile = JSON.stringify(await client.call("memory_profile"));
    assert.match(profile, /grokbot/);
    assert.doesNotMatch(profile, /PRIVATE_LIFE|还未确认/);
  } finally { await f.close(); }
});

test("custom text registrations preserve previous settings and reject unsafe paths or invalid manifests", async () => {
  const f = await fixture();
  try {
    const cfg = await loadConfig(f.config), file = join(f.root, "muse.txt");
    const command = (...args: string[]) => memoryCommand(cfg, {} as never, args, {}, f.local);
    await f.put("muse.txt", "未分类的用户资料。");
    await assert.rejects(command("register", "muse", f.root), /专用/);
    await assert.rejects(command("register", "muse", f.local.directory), /自身/);
    await command("register", "muse", file);
    assert.equal((await command("imports") as any[])[0].domain, "unknown");
    assert.doesNotMatch(String(await command("export")), /未分类/);
    await unlink(file);
    await symlink(join(f.root, "a/AGENTS.md"), file);
    assert((await command("sources") as any).notices.some((s:string) => s.includes("redirected")));
    await unlink(file);
    await command("unregister", file);
    await f.put("state/local-context/memory-imports.json", "[null]");
    await assert.rejects(command("register", "custom", join(f.a, "AGENTS.md")), /Invalid memory import/);
    assert.equal(await readFile(join(f.local.directory,"memory-imports.json"),"utf8"), "[null]");
  } finally { await f.close(); }
});
