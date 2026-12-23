import { execFile } from "node:child_process";
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import type { HotCapsule } from "./hot-context.js";
import { ATOM_KINDS, type MemoryAtom } from "./memory-wiki.js";
import { redact } from "./redact.js";
import type { HarvestedSession, ProjectSummary } from "./session-harvester.js";
import { atomicJson, readJson } from "./util.js";

const execFileAsync = promisify(execFile);

export const repoCommandSchema = z.strictObject({
  label: z.string().min(1).max(40),
  cmd: z.string().min(2).max(180),
  source: z.string().min(1).max(40),
});

export const repoModuleSchema = z.strictObject({
  name: z.string().min(1).max(80),
  files: z.number().int().nonnegative(),
  role: z.string().max(80).optional(),
});

export const repoHotspotSchema = z.strictObject({
  file: z.string().min(1).max(160),
  touches: z.number().int().min(1),
});

export const repoTimelineItemSchema = z.strictObject({
  agent: z.string().min(1).max(40),
  updatedAt: z.number(),
  task: z.string().max(180).optional(),
  outcome: z.string().max(220).optional(),
});

export const repoAnatomySchema = z.strictObject({
  project: z.string().min(1).max(120),
  path: z.string().min(1).max(360),
  stack: z.array(z.string().max(40)).max(10),
  runtime: z.array(z.string().max(64)).max(10),
  description: z.string().max(220).optional(),
  commands: z.array(repoCommandSchema).max(12),
  ports: z.array(z.string().max(24)).max(8),
  envKeys: z.array(z.string().max(48)).max(12),
  modules: z.array(repoModuleSchema).max(12),
  entryPoints: z.array(z.string().max(120)).max(8),
  hotspots: z.array(repoHotspotSchema).max(8),
  docFiles: z.array(z.string().max(80)).max(12),
  experimentNotes: z.array(z.string().max(220)).max(6),
  recentSessions: z.array(repoTimelineItemSchema).max(6),
  agentCounts: z.record(z.string(), z.number().int().nonnegative()).default({}),
  updatedAt: z.number(),
});

export type RepoAnatomy = z.infer<typeof repoAnatomySchema>;

const storeSchema = z.strictObject({
  version: z.literal(1),
  updatedAt: z.number(),
  repos: z.array(repoAnatomySchema).max(32),
});

export type RepoAnatomyStoreData = z.infer<typeof storeSchema>;

const PROVIDER_LABELS: Record<HarvestedSession["provider"], string> = {
  codex: "Codex",
  claude: "Claude Code",
  antigravity: "Antigravity",
  pi: "Pi",
  qoder: "Qoder",
  qwenwork: "QwenWork",
};

const MODULE_ROLES: Record<string, string> = {
  src: "核心源码",
  ui: "前端界面",
  frontend: "前端应用",
  web: "Web 前端",
  client: "客户端",
  backend: "后端服务",
  server: "服务端",
  api: "接口层",
  app: "应用主模块",
  desktop: "桌面壳",
  site: "官网/文档站",
  scripts: "工程脚本",
  test: "自动化测试",
  tests: "自动化测试",
  docs: "架构与说明文档",
  config: "配置目录",
  configs: "配置目录",
  resources: "模型与资源",
  models: "模型与数据层",
  deploy: "部署与容器",
  docker: "容器编排",
};

const IGNORE_DIRS = new Set([
  ".git", "node_modules", "dist", "build", "target", ".next", ".venv", "venv",
  "__pycache__", ".idea", ".vscode", ".pytest_cache", ".mypy_cache", "coverage",
  "out", "tmp", "logs", "data", ".turbo", ".cache",
]);

const ENTRY_CANDIDATES = [
  "src/server.ts", "src/runtime.ts", "src/index.ts", "src/main.ts", "src/app.ts",
  "ui/src/App.tsx", "ui/src/main.tsx", "frontend/src/main.ts", "frontend/src/App.vue",
  "app/main.py", "src/main.py", "main.py", "manage.py", "server.py", "api/main.py",
  "src/main/java", "pom.xml", "docker-compose.yml", "Dockerfile",
] as const;

const DOC_CANDIDATES = [
  "CLAUDE.md", "AGENTS.md", "CODINGSTANDARD.md", "QWEN.md", "README.md",
  "RESEARCH_BOARD.md", "PSTACK_ACCURACY_PLAYBOOK.md", "RESEARCH_EFFICIENCY.md",
  "decisions.tsv", "docs/architecture.md", "docs/README.md", "docs/deployment/runbook.md",
] as const;

async function countFilesBounded(dirPath: string, maxDepth = 3, maxCount = 240): Promise<number> {
  let count = 0;
  const walk = async (cur: string, depth: number) => {
    if (depth > maxDepth || count >= maxCount) return;
    const entries = await readdir(cur, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (count >= maxCount) break;
      if (e.isDirectory()) {
        if (IGNORE_DIRS.has(e.name) || e.name.startsWith(".")) continue;
        await walk(join(cur, e.name), depth + 1);
      } else if (e.isFile()) {
        count++;
      }
    }
  };
  await walk(dirPath, 0);
  return count;
}

async function inspectGitHotspots(dirPath: string): Promise<Array<{ file: string; touches: number }>> {
  try {
    const st = await stat(join(dirPath, ".git")).catch(() => undefined);
    if (!st) return [];
    const { stdout } = await execFileAsync(
      "git",
      ["log", "-n", "45", "--name-only", "--format="],
      { cwd: dirPath, timeout: 1800, windowsHide: true, maxBuffer: 512 * 1024 },
    );
    const counts = new Map<string, number>();
    for (const raw of stdout.split(/\r?\n/)) {
      const f = raw.trim().replace(/^"(.*)"$/, "$1");
      if (!f || f.length > 150) continue;
      if (/(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|\.min\.js$|\.png$|\.jpg$|\.svg$|\.ico$|\.glb$|\.woff2?$)/i.test(f)) continue;
      counts.set(f, (counts.get(f) ?? 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 8)
      .map(([file, touches]) => ({ file, touches }));
  } catch {
    return [];
  }
}

async function extractExperimentNotes(dirPath: string): Promise<string[]> {
  const notes: string[] = [];
  const seen = new Set<string>();
  const push = (raw: string) => {
    const clean = redact(raw).replace(/\s+/g, " ").trim();
    if (clean.length < 14 || clean.includes("[凭据内容已省略]")) return;
    const key = clean.slice(0, 36).toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    notes.push(clean.slice(0, 210));
  };

  // 1. Parse decisions.tsv (structured ML/engineering experiment ledger)
  const tsvRaw = await readFile(join(dirPath, "decisions.tsv"), "utf8").catch(() => undefined);
  if (tsvRaw) {
    const lines = tsvRaw.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (lines.length >= 2) {
      const header = lines[0]!.split("\t").map(h => h.trim());
      for (const row of lines.slice(-5).reverse()) {
        const cols = row.split("\t").map(c => c.trim());
        if (cols.length < 2) continue;
        const pairs = cols
          .map((v, i) => (v && header[i] ? `${header[i]}=${v}` : v))
          .filter(Boolean)
          .slice(0, 5)
          .join(" | ");
        push(`[decisions.tsv] ${pairs}`);
        if (notes.length >= 4) break;
      }
    }
  }

  // 2. Parse RESEARCH_BOARD.md (latest findings / ruled-out items)
  const boardRaw = await readFile(join(dirPath, "RESEARCH_BOARD.md"), "utf8").catch(() => undefined);
  if (boardRaw) {
    const lines = boardRaw.split(/\r?\n/).map(l => l.trim());
    for (const l of lines) {
      if (notes.length >= 6) break;
      if (/^[-*]\s+/.test(l) && /(?:排除|保留|通过|未复现|提升|下降|回归|结论|基线|盲测|keep|reject|baseline|mae|rmse|mape)/i.test(l)) {
        push(l.replace(/^[-*]\s+/, "").replace(/\*\*/g, ""));
      }
    }
  }
  return notes.slice(0, 6);
}

/**
 * Deterministic, zero-LLM deep anatomy inspector for a single local repository.
 * Extracts real runtime versions, executable commands, ports, env var names, module map,
 * 30-day git hotspot files, local experiment boards, and cross-tool session activity.
 */
export async function inspectRepoAnatomy(
  proj: ProjectSummary,
  sessions: HarvestedSession[] = [],
  now = Date.now(),
): Promise<RepoAnatomy | undefined> {
  const dirPath = proj.path;
  const st = await stat(dirPath).catch(() => undefined);
  if (!st?.isDirectory()) return undefined;

  const runtime = new Set<string>();
  const commands: Array<{ label: string; cmd: string; source: string }> = [];
  const seenCmds = new Set<string>();
  const addCmd = (label: string, cmd: string, source: string) => {
    const clean = redact(cmd).replace(/\s+/g, " ").trim().slice(0, 175);
    if (clean.length < 2 || clean.includes("[凭据内容已省略]")) return;
    const key = clean.toLowerCase();
    if (seenCmds.has(key) || commands.length >= 12) return;
    seenCmds.add(key);
    commands.push({ label: label.slice(0, 36), cmd: clean, source: source.slice(0, 36) });
  };
  const ports = new Set<string>();
  const envKeys = new Set<string>();
  const modules: Array<{ name: string; files: number; role?: string }> = [];
  const entryPoints: string[] = [];

  const scanPortsAndEnvs = (text: string) => {
    for (const m of text.matchAll(/(?:127\.0\.0\.1|localhost|0\.0\.0\.0|port\s*[:=]\s*):?(\d{4,5})/gi)) {
      const p = Number(m[1]);
      if (p >= 1024 && p <= 65535) ports.add(`:${p}`);
    }
    for (const m of text.matchAll(/\b([A-Z][A-Z0-9_]{3,32})\s*=/g)) {
      const k = m[1]!;
      if (!/^(?:PATH|HOME|USER|SHELL|TERM|LANG|NODE_ENV|PWD|TEMP|TMP|ERROR|TRUE|FALSE)$/.test(k)) {
        envKeys.add(k);
      }
    }
  };

  // 1. package.json
  const pkgRaw = await readFile(join(dirPath, "package.json"), "utf8").catch(() => undefined);
  if (pkgRaw) {
    try {
      const pkg = JSON.parse(pkgRaw) as Record<string, any>;
      if (pkg.engines?.node) runtime.add(`Node ${pkg.engines.node}`);
      const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) } as Record<string, string>;
      if (deps.react) runtime.add(`React ${String(deps.react).replace(/^[\^~]/, "")}`);
      if (deps.next) runtime.add(`Next.js ${String(deps.next).replace(/^[\^~]/, "")}`);
      if (deps.vue) runtime.add(`Vue ${String(deps.vue).replace(/^[\^~]/, "")}`);
      if (deps.vite) runtime.add(`Vite ${String(deps.vite).replace(/^[\^~]/, "")}`);
      if (deps.typescript) runtime.add(`TS ${String(deps.typescript).replace(/^[\^~]/, "")}`);
      if (deps.electron) runtime.add(`Electron ${String(deps.electron).replace(/^[\^~]/, "")}`);
      if (deps["@modelcontextprotocol/sdk"]) runtime.add("MCP SDK");
      if (pkg.scripts && typeof pkg.scripts === "object") {
        const order = ["dev", "start", "build", "typecheck", "test", "check", "check:commit", "lint", "preview", "serve"];
        for (const k of order) {
          const val = (pkg.scripts as Record<string, unknown>)[k];
          if (typeof val === "string" && val.trim()) {
            addCmd(k, `npm run ${k}  # ${val.trim().slice(0, 70)}`, "package.json");
            scanPortsAndEnvs(val);
          }
        }
      }
    } catch { /* ignore */ }
  }

  // 2. pyproject.toml / Dockerfile / requirements.txt
  const pyRaw = await readFile(join(dirPath, "pyproject.toml"), "utf8").catch(() => undefined);
  if (pyRaw) {
    const pyVer = /requires-python\s*=\s*"([^"]+)"/i.exec(pyRaw)?.[1];
    if (pyVer) runtime.add(`Python ${pyVer}`);
    else runtime.add("Python");
    if (/pytest/i.test(pyRaw)) addCmd("test", "pytest", "pyproject.toml");
    if (/uvicorn|fastapi/i.test(pyRaw)) runtime.add("FastAPI");
    if (/catboost/i.test(pyRaw)) runtime.add("CatBoost");
    if (/lightgbm/i.test(pyRaw)) runtime.add("LightGBM");
    if (/torch|pytorch/i.test(pyRaw)) runtime.add("PyTorch");
  }
  const dockerRaw = await readFile(join(dirPath, "Dockerfile"), "utf8").catch(() => undefined);
  if (dockerRaw) {
    const fromImg = /^FROM\s+([^\s]+)/im.exec(dockerRaw)?.[1];
    if (fromImg) {
      const cleanImg = fromImg.replace(/@sha256:[a-f0-9]+/i, "").replace(/^(?:[^/]+\.[^/]+\/)+/, "").replace(/^(?:library|public)\//, "");
      runtime.add(`Docker ${cleanImg.slice(0, 36)}`);
    }
    const expPort = /^EXPOSE\s+(\d{4,5})/im.exec(dockerRaw)?.[1];
    if (expPort) ports.add(`:${expPort}`);
  }
  const composeRaw = await readFile(join(dirPath, "docker-compose.yml"), "utf8").catch(() => undefined);
  if (composeRaw) {
    addCmd("docker", "docker compose up -d", "docker-compose.yml");
    for (const m of composeRaw.matchAll(/["']?(\d{4,5}):(\d{4,5})["']?/g)) {
      if (m[1]) ports.add(`:${m[1]}`);
    }
    scanPortsAndEnvs(composeRaw);
  }

  // 3. pom.xml (Java / Maven multi-module)
  const pomRaw = await readFile(join(dirPath, "pom.xml"), "utf8").catch(() => undefined);
  if (pomRaw) {
    const javaVer = /<java\.version>\s*([^<\s]+)\s*<\/java\.version>/i.exec(pomRaw)?.[1]
      ?? /<maven\.compiler\.source>\s*([^<\s]+)\s*<\/maven\.compiler\.source>/i.exec(pomRaw)?.[1];
    runtime.add(javaVer ? `Java ${javaVer}` : "Java/Maven");
    const sbVer = /<spring-boot\.version>\s*([^<\s]+)\s*<\/spring-boot\.version>/i.exec(pomRaw)?.[1];
    if (sbVer) runtime.add(`Spring Boot ${sbVer}`);
    addCmd("build", "mvn clean package -DskipTests", "pom.xml");
    addCmd("test", "mvn test", "pom.xml");
    for (const m of pomRaw.matchAll(/<module>\s*([^<\s]+)\s*<\/module>/gi)) {
      if (m[1] && modules.length < 10) {
        modules.push({ name: m[1], files: await countFilesBounded(join(dirPath, m[1]), 2, 160), role: "Maven 模块" });
      }
    }
  }

  // 4. .env.example (keys ONLY — zero values!)
  for (const envFile of [".env.example", ".env.template", ".env.sample"]) {
    const raw = await readFile(join(dirPath, envFile), "utf8").catch(() => undefined);
    if (raw) scanPortsAndEnvs(raw);
  }

  // 5. Top-level directory anatomy + entry points + doc files
  const topEntries = await readdir(dirPath, { withFileTypes: true }).catch(() => []);
  const existingModuleNames = new Set(modules.map(m => m.name.toLowerCase()));
  for (const e of topEntries) {
    if (!e.isDirectory() || IGNORE_DIRS.has(e.name) || e.name.startsWith(".")) continue;
    if (existingModuleNames.has(e.name.toLowerCase()) || modules.length >= 10) continue;
    const files = await countFilesBounded(join(dirPath, e.name), 2, 180);
    if (files === 0) continue;
    const role = MODULE_ROLES[e.name.toLowerCase()];
    modules.push({ name: `${e.name}/`, files, ...(role ? { role } : {}) });
  }
  modules.sort((a, b) => Number(Boolean(b.role)) - Number(Boolean(a.role)) || b.files - a.files);

  for (const cand of ENTRY_CANDIDATES) {
    if (entryPoints.length >= 8) break;
    const exists = await stat(join(dirPath, cand)).catch(() => undefined);
    if (exists) entryPoints.push(cand);
  }

  const docFiles: string[] = [];
  for (const doc of DOC_CANDIDATES) {
    const exists = await stat(join(dirPath, doc)).catch(() => undefined);
    if (exists?.isFile()) {
      docFiles.push(doc);
      if (doc === "CLAUDE.md" || doc === "AGENTS.md" || doc === "README.md") {
        const raw = await readFile(join(dirPath, doc), "utf8").catch(() => "");
        scanPortsAndEnvs(raw.slice(0, 6000));
      }
    }
  }

  // 6. Git 30d hotspots + local experiment boards + cross-tool session telemetry
  const [hotspots, experimentNotes] = await Promise.all([
    inspectGitHotspots(dirPath),
    extractExperimentNotes(dirPath),
  ]);

  const projKey = proj.name.toLowerCase();
  const pathKey = dirPath.replaceAll("/", "\\").replace(/\\+$/, "").toLowerCase();
  const matchedSessions = sessions
    .filter(s =>
      s.projectLabel.toLowerCase() === projKey
      || (s.project && s.project.replaceAll("/", "\\").replace(/\\+$/, "").toLowerCase() === pathKey),
    )
    .sort((a, b) => b.updatedAt - a.updatedAt);

  const agentCounts: Record<string, number> = {};
  for (const s of matchedSessions) {
    const label = PROVIDER_LABELS[s.provider] ?? s.provider;
    agentCounts[label] = (agentCounts[label] ?? 0) + 1;
    for (const cmd of s.verifiedCommands ?? []) {
      addCmd("实测命令", cmd, `${label} 会话`);
    }
  }

  const recentSessions = matchedSessions.slice(0, 5).map(s => ({
    agent: PROVIDER_LABELS[s.provider] ?? s.provider,
    updatedAt: s.updatedAt,
    ...(s.userTurns.length ? { task: redact(s.userTurns[s.userTurns.length - 1]!).slice(0, 170) } : {}),
    ...(s.lastOutcome ? { outcome: redact(s.lastOutcome).slice(0, 210) } : {}),
  }));

  return repoAnatomySchema.parse({
    project: proj.name.slice(0, 120),
    path: dirPath.slice(0, 360),
    stack: proj.stack.slice(0, 10),
    runtime: [...runtime].slice(0, 10),
    ...(proj.description ? { description: proj.description.slice(0, 220) } : {}),
    commands: commands.slice(0, 12),
    ports: [...ports].slice(0, 8),
    envKeys: [...envKeys].slice(0, 12),
    modules: modules.slice(0, 10),
    entryPoints: entryPoints.slice(0, 8),
    hotspots,
    docFiles: docFiles.slice(0, 12),
    experimentNotes,
    recentSessions,
    agentCounts,
    updatedAt: now,
  });
}

export class RepoAnatomyStore {
  readonly file: string;

  constructor(dataDir: string) {
    this.file = join(dataDir, "local-context", "repo-anatomy.json");
  }

  async read(): Promise<RepoAnatomyStoreData> {
    try {
      const raw = await readJson<unknown>(this.file);
      const parsed = storeSchema.safeParse(raw);
      if (parsed.success) return parsed.data;
    } catch { /* fresh */ }
    return { version: 1, updatedAt: 0, repos: [] };
  }

  async rebuild(
    projects: ProjectSummary[],
    sessions: HarvestedSession[],
    now = Date.now(),
  ): Promise<RepoAnatomyStoreData> {
    const repos: RepoAnatomy[] = [];
    for (const proj of projects.slice(0, 24)) {
      const item = await inspectRepoAnatomy(proj, sessions, now).catch(() => undefined);
      if (item) repos.push(item);
    }
    const next: RepoAnatomyStoreData = { version: 1, updatedAt: now, repos };
    await atomicJson(this.file, next);
    return next;
  }
}

/**
 * Format a surgical, code-level Project Deep Handoff Briefing combining:
 * - Deterministic Repo Anatomy (runtime versions, verified commands, ports, modules, 30d hotspots)
 * - Active Cross-Agent Hot Capsule (live branch, mtime-sorted dirty files + diff symbols)
 * - Experiment Ledger & Verified Findings / Error -> Fix history
 * - Structured Wiki Atoms + Cross-Tool Session Timeline + User Red Lines
 */
export function formatProjectDeepBriefing(options: {
  project: string;
  anatomy?: RepoAnatomy;
  capsule?: HotCapsule;
  wikiAtoms?: MemoryAtom[];
  globalRules?: string[];
  docHeadings?: string[];
}): string {
  const { project, anatomy, capsule, wikiAtoms = [], globalRules = [], docHeadings = [] } = options;
  const lines: string[] = [
    `# 项目深度工程档案与接力现场 · ${project}`,
    "",
    "> 以下由 Kada 从本机仓库结构、Git 实时状态与跨工具历史（Codex / Claude Code / Antigravity / Qoder / Pi）自动汇编；请直接进入执行，无需重新向我确认已知背景。",
    "",
  ];

  // 1. Runtime & Path & Architecture Map
  const overview: string[] = [];
  const repoPath = anatomy?.path ?? capsule?.projectPath;
  if (repoPath) overview.push(`- 仓库路径：\`${repoPath}\``);
  if (anatomy?.description) overview.push(`- 定位：${anatomy.description}`);
  if (anatomy?.runtime.length) overview.push(`- 运行时与版本：${anatomy.runtime.join(" · ")}`);
  else if (anatomy?.stack.length) overview.push(`- 技术栈：${anatomy.stack.join(" · ")}`);
  if (anatomy?.ports.length) overview.push(`- 常用端口：${anatomy.ports.join(" / ")}`);
  if (anatomy?.envKeys.length) overview.push(`- 关键环境变量名：\`${anatomy.envKeys.slice(0, 8).join("` / `")}\``);
  if (anatomy?.modules.length) {
    overview.push(`- 模块结构：${anatomy.modules.slice(0, 7).map(m => `${m.name}(${m.files}${m.role ? `·${m.role}` : ""})`).join("，")}`);
  }
  if (anatomy?.entryPoints.length) overview.push(`- 核心入口：\`${anatomy.entryPoints.slice(0, 6).join("` · `")}\``);
  if (anatomy?.hotspots.length) {
    overview.push(`- 近 45 次提交高频热点文件：${anatomy.hotspots.slice(0, 6).map(h => `\`${h.file}\`(${h.touches})`).join("、")}`);
  }
  if (anatomy?.docFiles.length) overview.push(`- 本地工程文档：\`${anatomy.docFiles.join("` · `")}\``);
  if (docHeadings.length) overview.push(`- 已索引文档章节：${docHeadings.slice(0, 8).join(" / ")}`);
  if (overview.length) lines.push("## 1. 仓库解剖与代码地图", ...overview, "");

  // 2. Verified Executable Commands
  if (anatomy?.commands.length) {
    lines.push(
      "## 2. 可直接运行的命令（含历史实测通过命令）",
      ...anatomy.commands.slice(0, 8).map(c => `- [${c.label} · ${c.source}] \`${c.cmd}\``),
      "",
    );
  }

  // 3. Live Cross-Agent Hot State
  if (capsule) {
    const hot: string[] = [
      `- 最近活跃工具：**${capsule.lastAgent}**${capsule.branch ? ` · 分支 \`${capsule.branch}\`` : ""}${capsule.dirtyCount > 0 ? ` · ${capsule.dirtyCount} 处未提交改动` : " · 工作区干净"}`,
    ];
    if (capsule.dirtyFiles.length) hot.push(`- 最近修改文件（按修改时间）：${capsule.dirtyFiles.slice(0, 6).map(f => `\`${f}\``).join("，")}`);
    if (capsule.editedSymbols.length) hot.push(`- 正在改动类/函数：\`${capsule.editedSymbols.slice(0, 6).join("` / `")}\``);
    if (capsule.recentRequests.length) hot.push(`- 刚在做：${capsule.recentRequests[capsule.recentRequests.length - 1]}`);
    if (capsule.lastOutcome) hot.push(`- 上一工具最新结果：${capsule.lastOutcome}`);
    lines.push("## 3. 实时跨工具热现场", ...hot, "");
  }

  // 4. Experiment Ledger, Verified Findings & Error->Fix Pitfalls
  const findingsAndFixes: string[] = [];
  for (const n of anatomy?.experimentNotes ?? []) findingsAndFixes.push(`- [实验台账] ${n}`);
  for (const f of capsule?.verifiedFindings ?? []) findingsAndFixes.push(`- [已验证结论/排除项] ${f}`);
  for (const fx of capsule?.recentFixes ?? []) findingsAndFixes.push(`- [刚修好的坑] ${fx}`);
  const kindLabel = new Map(ATOM_KINDS.map(k => [k.kind, k.label]));
  for (const a of wikiAtoms.slice(0, 10)) {
    const line = `- [${kindLabel.get(a.kind) ?? a.kind}] **${a.title}**：${a.content}`;
    if (!findingsAndFixes.some(x => x.includes(a.content.slice(0, 24)))) findingsAndFixes.push(line);
  }
  if (findingsAndFixes.length) {
    lines.push("## 4. 已验证结论、踩坑记录与项目 Wiki（不要重踩）", ...findingsAndFixes.slice(0, 14), "");
  }

  // 5. Cross-Tool Timeline
  if (anatomy?.recentSessions.length) {
    const tl = anatomy.recentSessions.slice(0, 4).map(s => {
      const dt = new Date(s.updatedAt).toISOString().slice(5, 16).replace("T", " ");
      return `- [${dt} · ${s.agent}] ${s.task ? `需求：${s.task.slice(0, 90)}` : ""}${s.outcome ? `｜进展：${s.outcome.slice(0, 110)}` : ""}`;
    });
    lines.push("## 5. 跨工具近期接力时间线", ...tl, "");
  }

  // 6. Core User Collaboration Red Lines
  if (globalRules.length) {
    lines.push("## 6. 我的协作与工程底线", ...globalRules.slice(0, 6).map(r => `- ${redact(r)}`), "");
  }

  return lines.join("\n").trimEnd() + "\n";
}
