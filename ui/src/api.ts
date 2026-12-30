export type Meta = {
  version: string;
  dataDir: string;
  defaultWorkspace: string;
  maxEstimatedCostUsd: number;
  maxDurationMs: number;
};

export type ProviderModelOption = {
  id: string;
  name: string;
  reasoning?: boolean;
  live?: boolean;
};

export type ProviderOption = {
  id: string;
  name: string;
  baseUrl: string;
  defaultBaseUrl: string;
  hasKey: boolean;
  models: ProviderModelOption[];
};

export type Portrait = {
  decision: "allowed" | "pending" | "skipped" | "disabled";
  selection: { history?: boolean; historyRange?: import("./history-range").HistoryRange; guidance: boolean; memory: boolean; sessions: boolean; modelSessions: boolean };
  models: string[];
  providers?: ProviderOption[];
  model?: string;
  baseUrl?: string;
  state?: "idle" | "running" | "paused" | "ready" | "failed";
  error?: string;
  completed?: number;
  total?: number;
  count?: number;
  processed?: number;
  reused?: number;
  summarizing?: boolean;
};

export type Environment = {
  enabled: boolean;
  notices: string[];
  agents: number;
  agentList?: { id: string; name: string }[];
  skills: number;
  memoryFacts: number;
};

export type Fact = {
  id: string;
  text: string;
  scope: "global" | "project";
  domain?: "general" | "work" | "life" | "unknown";
  project?: string;
  category: string;
  provider?: string;
  certainty: "inferred" | "stated";
  origin?: "imported" | "organized";
  overview?: boolean;
  updatedAt?: number;
  evidence: { path: string; quote: string }[];
};
export type Proposal = {
  id: string;
  text: string;
  agent: string;
  domain?: "general" | "work" | "life" | "unknown";
  project?: string;
  target?: string;
  forget?: boolean;
  handoff?: boolean;
  reason?: string;
};
export type MemorySourceItem = {
  id: string;
  path: string;
  provider: string;
  kind: string;
  scope: "global" | "project";
  project?: string;
  registered?: boolean;
  factsCount: number;
  observedAt: number;
};
export type MemoryProjectItem = {
  key: string;
  label: string;
  path?: string;
  count: number;
};
export type DigestChangeItem = {
  kind: "promote" | "evolve" | "consolidate" | "continuity" | "playbook" | "forget";
  label: string;
  before?: string;
  after: string;
  reason?: string;
};
export type DigestHistoryItem = {
  at: number;
  mode: "ai" | "local";
  status: "skipped" | "digested" | "error";
  proposed: number;
  applied?: number;
  summary: string;
};
export type PortfolioGroup = {
  domain: string;
  projects: string[];
  summary: string;
};
export type DiscoveredRepo = {
  name: string;
  path: string;
  stack: string[];
  description?: string;
  sessions: number;
  lastActiveAt?: number;
};
export type PersonaHeader = {
  headline: string;
  bio: string;
};
export type SkillGroup = {
  scenario: string;
  skills: string[];
  note: string;
};
export type ReferenceAnchor = {
  kind: string;
  target: string;
  note: string;
};
export type ToolkitProfile = {
  skills: SkillGroup[];
  references: ReferenceAnchor[];
  environment: string[];
};
export type DigestStatus = {
  enabled: boolean;
  intervalHours: number;
  useAi: boolean;
  includeSessions: boolean;
  autoApply: boolean;
  autoSync: boolean;
  running: boolean;
  aiAvailable: boolean;
  lastRunAt?: number;
  nextRunAt?: number;
  lastMode?: "ai" | "local";
  lastStatus?: "idle" | "skipped" | "digested" | "error";
  lastSummary?: string;
  lastError?: string;
  lastProposed?: number;
  lastApplied?: number;
  lastScanned?: number;
  lastSessionsScanned?: number;
  lastUndoSteps?: number;
  lastAutoSynced?: string[];
  lastChanges?: DigestChangeItem[];
  discoveredProjects?: number;
  discoveredRepos?: DiscoveredRepo[];
  persona?: PersonaHeader;
  portfolio?: PortfolioGroup[];
  toolkit?: ToolkitProfile;
  calibrationNotes?: string[];
  history: DigestHistoryItem[];
};
export type ContinuityEntry = {
  id: string;
  project: string;
  projectPath?: string;
  lastAgent: string;
  updatedAt: number;
  summary: string;
  decisions: string[];
  nextSteps: string[];
};
export type PlaybookTopic = "ui_design" | "tech_stack" | "ai_workflow" | "engineering";
export type PlaybookItem = {
  id: string;
  topic: PlaybookTopic;
  title: string;
  summary: string;
  practices: string[];
  avoid: string[];
  sources: string[];
  updatedAt: number;
};
export type PlaybookStoreData = {
  version: number;
  updatedAt: number;
  playbooks: PlaybookItem[];
};
export type ContinuityData = {
  version: number;
  updatedAt: number;
  entries: ContinuityEntry[];
};
export type McpMountStatus = {
  warning?: string;
  target: "codex" | "claude" | "pi" | "qwen" | "qoder" | "gemini" | "antigravity" | "cursor" | "copilot" | "opencode";
  name: string;
  file: string;
  detected: boolean;
  mounted: boolean;
};
export type HookMountStatus = {
  warning?: string;
  target: "claude" | "codex" | "qwen" | "qoder" | "gemini";
  name: string;
  file: string;
  detected: boolean;
  installed: boolean;
};
export type UnifiedToolItem = {
  warnings?: string[];
  target: McpMountStatus["target"];
  name: string;
  detected: boolean;
  connected: boolean;
  supportedChannels: string[];
  activeChannels: string[];
  channels: {
    hooks?: { enabled: boolean; file: string };
    mcp: { enabled: boolean; file: string };
    rules?: { enabled: boolean; file: string; action: string };
  };
};
export type UnifiedToolsStatus = {
  items: UnifiedToolItem[];
  connectedCount: number;
  detectedCount: number;
};
export type AtomKind = "decision" | "pitfall" | "architecture" | "runbook" | "preference";
export type MemoryAtom = {
  origin?: { session: string; role: string; at: number; quote: string; provider: string };
  method?: "local" | "model";
  id: string;
  kind: AtomKind;
  project: string;
  projectPath?: string;
  title: string;
  content: string;
  entities: string[];
  sources: string[];
  confidence: "high" | "medium" | "low";
  reinforcements: number;
  state: "active" | "superseded";
  supersedes?: string;
  createdAt: number;
  updatedAt: number;
  lastSeenAt: number;
};
export type WikiPageMeta = {
  slug: string;
  project: string;
  projectPath?: string;
  stack: string[];
  summary?: string;
  file: string;
  atomCount: number;
  entities: string[];
  updatedAt: number;
};
export type EntityNode = {
  name: string;
  key: string;
  projects: string[];
  atomIds: string[];
  mentions: number;
};
export type MemoryWikiStatus = {
  version: number;
  updatedAt: number;
  wikiDir: string;
  atoms: MemoryAtom[];
  pages: WikiPageMeta[];
  entities: EntityNode[];
};
export type LiveMemoryEvent = {
  id: string;
  at: number;
  sourceAgent: string;
  project: string;
  projectPath?: string;
  kind: "correction" | "pitfall" | "decision" | "error_fix" | "finding";
  title: string;
  text: string;
  entities: string[];
  autoSaved: boolean;
  status: "active" | "dismissed";
};
export type HotCapsule = {
  sessionCount?: number;
  id: string;
  project: string;
  projectPath?: string;
  lastAgent: string;
  updatedAt: number;
  branch?: string;
  dirtyCount: number;
  dirtyFiles: string[];
  editedSymbols?: string[];
  recentCommits: string[];
  recentRequests: string[];
  lastOutcome?: string;
  priorProgress?: string;
  recentFixes: string[];
  verifiedFindings?: string[];
};
export type HookReceipt = {
  id: string;
  at: number;
  mode: "session-start" | "prompt";
  targetAgent: string;
  project?: string;
  query?: string;
  injectedCapsule?: string;
  capsuleId?: string;
  sourceAgent?: string;
  injectedSkills: string[];
  injectedCount: number;
  latencyMs: number;
  preview: string;
};
export type LiveFeedStatus = {
  watching: boolean;
  watchedAgents: string[];
  events: LiveMemoryEvent[];
  hotCapsules: HotCapsule[];
  receipts: HookReceipt[];
  updatedAt: number;
  deepIndex: { docChunks: number; skills: number; updatedAt: number };
};
export type SkillMatch = {
  name: string;
  owner: string;
  path: string;
  description: string;
  score: number;
};
export type HybridRecallHit = {
  id: string;
  kind: "global" | "project_card" | "project_fact" | "continuity" | "playbook" | "wiki_atom" | "doc_chunk";
  atomKind?: AtomKind;
  text: string;
  project?: string;
  file?: string;
  agent?: string;
  score: number;
  matchedConcepts: string[];
  matchedEntities?: string[];
  reinforcements?: number;
};
export type RepoAnatomy = {
  project: string;
  path: string;
  stack: string[];
  runtime: string[];
  description?: string;
  commands: Array<{ label: string; cmd: string; source: string }>;
  ports: string[];
  envKeys: string[];
  modules: Array<{ name: string; files: number; role?: string }>;
  entryPoints: string[];
  hotspots: Array<{ file: string; touches: number }>;
  docFiles: string[];
  experimentNotes: string[];
  recentSessions: Array<{ agent: string; updatedAt: number; task?: string; outcome?: string }>;
  agentCounts: Record<string, number>;
  updatedAt: number;
};
export type DossiersStatus = {
  updatedAt: number;
  repos: RepoAnatomy[];
  docChunksByProject: Record<string, Array<{ fileName: string; heading: string; content: string }>>;
};
export type HybridRecallResult = {
  hits: HybridRecallHit[];
  concepts: string[];
  matchedEntities?: string[];
  recommendedSkills?: SkillMatch[];
  latencyMs?: number;
  hookPreview?: string;
  hookMeta?: {
    project?: string;
    injectedCapsule?: string;
    injectedSkills: string[];
    injectedCount: number;
  };
};
export type AbTestResult = {
  prompt: string;
  project?: string;
  packItems: number;
  packBytes: number;
  baseline: string;
  withKada: string;
  durationMs: number;
};
export type McpConnection = {
  agent: string;
  project: string;
  write: boolean;
  life: boolean;
  handoff: boolean;
};
export type Memory = {
  facts: Fact[];
  project?: string;
  pending?: Proposal[];
  notices: string[];
  connections?: McpConnection[];
  sourceCatalog?: MemorySourceItem[];
  projects?: MemoryProjectItem[];
  understanding?: {
    text: string;
    count?: number;
    sections?: { project?: string; domain?: string; text: string; refs: string[] }[];
  };
};
export type MemoryAction =
  | { action: "undo" }
  | { action: "revoke"; agent: string }
  | { action: "approve" | "reject" | "forget"; id: string }
  | { action: "add"; text: string; scope?: "global" | "project"; domain?: "general" | "work" | "life"; project?: string }
  | { action: "promote"; id: string; text?: string; domain?: "general" | "work" | "life" }
  | { action: "edit"; id: string; text: string; domain?: "general" | "work" | "life" | "unknown" };

export type SyncTargetItem = {
  target: "codex" | "claude" | "pi" | "qwen" | "qoder" | "gemini" | "antigravity" | "cursor" | "copilot" | "opencode";
  file: string;
  action: "create" | "append" | "update" | "unchanged" | "empty";
  bytes: number;
};
export type SyncOverview = {
  enabled: boolean;
  scope?: "global" | "project";
  empty: boolean;
  items: SyncTargetItem[];
};
export type McpConnectResult = {
  agent: string;
  config: { mcpServers: Record<string, { command: string; args: string[]; env: Record<string, string> }> };
};

export type SyncResult = {
  file: string;
  action: "create" | "append" | "update" | "unchanged" | "removed" | "absent";
  applied: boolean;
  block?: string;
  notice?: string;
};

export type Dream = {
  reason?: string;
  skipped: boolean;
  scannedActive: number;
  findings: { summary: string }[];
  proposed: number;
  reportPath: string;
};

export type Quiet = { enabled: boolean; start: number; end: number };
export type Inbox = {
  unread: number;
  partial: boolean;
  quiet: boolean;
  settings: { timezone: string; quiet: Quiet; groups: number[] };
  items: {
    id: string;
    kind: "approval" | "delivery" | "blocked" | "reminder" | "memory_review";
    title: string;
    at: number;
    read: boolean;
    taskId?: string;
    workspace?: string;
    entryId?: string;
  }[];
  notices: string[];
};

export type AutomationSpec = {
  key: string;
  kind: "reminder" | "dream" | "goal";
  objective: string;
  at: number;
  intervalMs: number;
  maxOccurrences: number;
  maxRunsPerDay: number;
  runTimeoutMs: number;
  missed: "latest" | "skip";
  model?: { provider: string; modelId: string };
};
export type AutomationEvent = { key: string; at: number; status: string; detail: string; count?: number };
export type Automation = {
  enabled: boolean;
  spec?: AutomationSpec;
  nextAt: number;
  occurrences: number;
  pending?: { key: string };
  history: AutomationEvent[];
};

export type Task = { id: string; objective: string; workspace: string; status: string; automation?: AutomationSpec };
export type Brief = {
  revision: number;
  outcome: string;
  deliverables: string[];
  inputs: string[];
  scope: string[];
  assumptions: string[];
  questions: string[];
  criteria: { text: string; method: string; verification?: { command: string; inputs: string[]; outputs: string[] } }[];
  budget: { maxDurationMs: number; maxEstimatedCostUsd: number; maxTotalTokens?: number };
};
export type TaskView = Omit<Task, "automation"> & {
  interaction: "chat" | "goal";
  handoffSummary?: boolean;
  reply: { timestamp: number; text: string } | null;
  brief: Brief | null;
  briefDigest: string | null;
  confirmed: boolean;
  reason: string | null;
  question: string | null;
  wait: { reason: string; path?: string; until: number } | null;
  approval: { id: string; proposal: string; reason: string; decision?: string } | null;
  automation: Automation | null;
  budget: { estimatedCostUsd: number; costLimit: number | null; unknownCostBuckets: string[] };
  resumeBudget: { maxDurationMs: number; maxEstimatedCostUsd: number | null; maxTotalTokens: number | null };
  delivery: { summary: string; artifacts: string[]; verification: string; assumptions: string[] } | null;
};

export type Message = {
  role: string;
  timestamp: number;
  content: string | { type: string; text?: string }[];
  stopReason?: string;
};
export type Transcript = { messages: Message[]; goal?: { userMessages: string[] } };

export type Demo = {
  taskId: string;
  workspace: string;
  reportPath: string;
  report: string;
  workerCount: number;
  summary: string;
  verdict: string;
};

export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export async function request<T>(path: string, data?: object, token?: string): Promise<T> {
  const headers = new Headers();
  if (data) headers.set("Content-Type", "application/json");
  if (token) headers.set("Authorization", "Bearer " + token);
  const response = await fetch("/v1/" + path, {
    method: data ? "POST" : "GET", credentials: "same-origin", headers,
    // Preserve the console port for the daemon without forwarding URL parameters.
    mode: "same-origin", referrer: "/", referrerPolicy: "same-origin",
    body: data ? JSON.stringify(data) : undefined,
  });
  const result = await response.json();
  if (!response.ok) {
    if (response.status === 401 && !token) window.dispatchEvent(new Event("kada-unauthorized"));
    throw new ApiError(response.status, result.error || "本机服务暂时无法完成操作");
  }
  return result;
}

export async function readHandoff(source: HotCapsule) {
  const pack = await request<{ capsule: HotCapsule; markdown: string }>("environment/live-feed", {
    action: "copy_capsule", id: source.id,
  });
  if (pack.capsule?.id !== source.id || pack.capsule.projectPath !== source.projectPath || !pack.markdown?.trim()) {
    throw new ApiError(409, "无法核对这条进度，请返回列表重新选择。");
  }
  return pack;
}

export function errorText(error: unknown) {
  if (error instanceof ApiError) {
    if (error.status === 401) return "令牌无效或会话已过期，请重新解锁。";
    if (error.message.includes("KADA_PRIVATE_DIRECTORY")) return "无法设置本机数据目录的访问权限，请检查目录权限后重试。";
    if (error.message.startsWith("Command failed:")) return "本机命令未能完成，请检查服务日志后重试。";
    if (error.message.includes("Expected an existing project workspace")) return "找不到工作目录，请选择已存在的文件夹。";
    if (error.message.startsWith("[") || error.message.startsWith("{")) return "操作未完成，请检查当前设置后重试。";
    return error.message;
  }
  return "无法连接 Kada 本机服务，请检查服务状态后重试。";
}

export const workspaceQuery = (path: string) => "?workspace=" + encodeURIComponent(path);

export async function loadMemory(workspace: string): Promise<Memory> {
  // Show the complete personal knowledge base (global + all scanned project memories),
  // while also refreshing the active workspace's project files.
  const all = await request<Memory>("environment/memory");
  const project = await request<Memory>("environment/memory" + workspaceQuery(workspace)).catch(() => undefined);
  const byId = new Map<string, Fact>();
  for (const fact of all.facts) byId.set(fact.id, fact);
  for (const fact of project?.facts ?? []) byId.set(fact.id, fact);
  return {
    ...all,
    project: project?.project,
    facts: [...byId.values()],
    pending: all.pending ?? [],
    notices: [...new Set([...all.notices, ...(project?.notices ?? [])])],
  };
}

export const statusNames: Record<string, string> = {
  answered: "已回复", completed: "已完成", cancelled: "已取消", paused: "已暂停",
  budget_limited: "已达到预算上限", scheduled: "已排期", blocked: "任务受阻",
  needs_attention: "需要关注", failed: "执行失败", verifying: "正在验证交付物",
  running: "正在处理", pending: "等待执行", clarifying: "需要补充信息",
  waiting_user: "等待你的回复", waiting_trigger: "等待触发条件",
  awaiting_approval: "等待授权", awaiting_confirmation: "等待确认",
};

export const fileName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) || path;
export const time = (value: number) => new Date(value).toLocaleString("zh-CN", {
  month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
});
export const hour = (value: number) => String(value).padStart(2, "0") + ":00";
export const usd = (value: number) => "$" + (Number(value.toFixed(2)) === value ? value.toFixed(2) : String(value));
export const duration = (value: number) => value % 60000 === 0 ? value / 60000 + " 分钟" : value / 1000 + " 秒";
