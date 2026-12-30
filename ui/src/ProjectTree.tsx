import { Conversation } from "./HistoryFlow";
import { Fragment, useState } from "react";
import {
  ArrowUpRight, ChevronDown, Copy, FileText, FolderGit2, History, Layers, Lightbulb,
  Network, Plus, Terminal, type LucideIcon,
} from "lucide-react";
import { time, type AtomKind, type DossiersStatus } from "./api";
import type { ProjectInfo } from "./project-data";
import { useKada } from "./useKada";

type Leaf = { origin?: ProjectInfo["atoms"][number]["origin"]; title: string; text?: string; source?: string; command?: string };
type Branch = { name: string; icon: LucideIcon; kind?: AtomKind; leaves: Leaf[]; hint?: string; empty: string };
type Chunk = DossiersStatus["docChunksByProject"][string][number];

function branchesFor(project: ProjectInfo, chunks: Chunk[]): Branch[] {
  const { anatomy: repo, capsule: progress, continuity, atoms } = project;
  // Keep hand-written notes and architecture documents ahead of the automatic
  // file inventory. A folder count alone does not describe dependencies.
  const inventory = (a: ProjectInfo["atoms"][number]) => a.sources.length === 1 && a.sources[0] === "仓库解剖";
  const notes = (...kinds: AtomKind[]): Leaf[] => atoms.filter(a => kinds.includes(a.kind) && !((a.kind === "architecture" || a.kind === "runbook") && inventory(a)))
    .map(a => ({ title: a.title, text: a.content, origin: a.origin,
      source: a.origin ? [a.origin.provider, time(a.origin.at), a.origin.role === "user" ? "用户原话" : "Agent 自述，待核对",
        a.method === "model" ? "模型整理" : "本机提取"].join(" · ") : a.sources.join(" · ") || "项目记忆" }));
  const document = (c: Chunk) => ({ title: c.heading || c.fileName, text: c.content, source: c.fileName });
  const architecture = notes("architecture");
  const docs = chunks.filter(c => /架构|模块划分|系统结构|architecture|system design/i.test(c.heading + " " + c.fileName));
  for (const c of docs) if (!architecture.some(a => a.text === c.content)) architecture.push(document(c));
  const hasDescription = architecture.length > 0;
  const indexed = atoms.filter(inventory);
  const stack = repo?.stack.length ? repo.stack : project.repo?.stack.length ? project.repo.stack : project.wikiPage?.stack;
  if (stack?.length) architecture.push({ title: "技术栈", text: stack.join(" · "), source: "项目资料" });
  if (repo?.entryPoints.length) architecture.push({ title: "入口文件", text: repo.entryPoints.join("\n"), source: "仓库索引" });
  for (const m of repo?.modules ?? []) {
    architecture.push({ title: m.name, text: m.role, source: "目录 · " + m.files + " 个文件" });
  }
  for (const item of indexed.filter(a => a.kind === "architecture")) {
    architecture.push({ title: "仓库概览", text: item.content, source: "仓库索引" });
  }
  const runtime: Leaf[] = (repo?.commands ?? []).map(c => ({ title: c.label, command: c.cmd, source: c.source }));
  runtime.push(...notes("runbook"));
  if (!repo?.commands.length) {
    for (const item of indexed.filter(a => a.kind === "runbook")) {
      runtime.push({ title: item.title, text: item.content, source: "仓库索引" });
    }
  }
  if (repo?.runtime.length) runtime.push({ title: "运行环境", text: repo.runtime.join(" · "), source: "仓库索引" });
  if (repo?.ports.length) runtime.push({ title: "端口", text: repo.ports.join("、"), source: "仓库索引" });
  const decisions = notes("decision", "pitfall", "preference");
  for (const card of project.cards) decisions.push({ title: "整理笔记", text: card.text, source: "项目资料" });
  const recent: Leaf[] = [];
  if (progress) {
    const source = progress.lastAgent + " · " + time(progress.updatedAt);
    if (progress.lastOutcome) recent.push({ title: "上次进展", text: progress.lastOutcome, source });
    if (progress.recentRequests.length) recent.push({ title: "上次请求", text: progress.recentRequests.at(-1), source });
    if (progress.dirtyFiles.length) recent.push({ title: "未提交的改动", text: progress.dirtyFiles.join("\n"), source: progress.branch || "Git" });
    if (progress.recentCommits.length) recent.push({ title: "最近提交", text: progress.recentCommits.join("\n"), source: "Git" });
    for (const text of progress.recentFixes) recent.push({ title: "修复记录", text, source });
    for (const text of progress.verifiedFindings ?? []) recent.push({ title: "会话结论", text, source });
  }
  if (continuity) {
    const source = continuity.lastAgent + " · " + time(continuity.updatedAt);
    if (continuity.summary && continuity.summary !== progress?.lastOutcome) recent.push({ title: "进度摘要", text: continuity.summary, source });
    if (continuity.nextSteps.length) recent.push({ title: "当时的下一步", text: continuity.nextSteps.join("\n"), source });
    for (const text of continuity.decisions) decisions.push({ title: "项目决策", text, source });
  }
  for (const session of repo?.recentSessions ?? []) {
    const text = session.outcome || session.task;
    if (text && !recent.some(r => r.text === text)) recent.push({ title: session.task || "近期对话", text: session.outcome, source: session.agent + " · " + time(session.updatedAt) });
  }
  const documents: Leaf[] = chunks.map(document);
  for (const path of repo?.docFiles ?? []) {
    if (!chunks.some(c => c.fileName === path)) documents.push({ title: path, source: "仓库文件名 · 暂无摘录" });
  }
  for (const f of project.raws) documents.push({ title: "资料片段", text: f.text, source: "项目资料" });
  return [
    { name: "项目架构", icon: Network, kind: "architecture", leaves: architecture,
      hint: !hasDescription && architecture.length ? "目前只有仓库信息。可以补充模块之间的协作方式。" : undefined,
      empty: "还没有架构说明。可以先记下项目有哪些模块、它们如何协作。" },
    { name: "运行与调试", icon: Terminal, kind: "runbook", leaves: runtime, empty: "还没有运行说明。可以补充安装、启动或测试命令。" },
    { name: "决策与经验", icon: Lightbulb, kind: "decision", leaves: decisions, empty: "还没有决策记录。可以记下技术选型及原因，或遇到过的问题。" },
    { name: "最近进展", icon: History, leaves: recent, empty: "还没有进度记录。允许读取本机会话后，Kada 会检查近期的项目对话。" },
    { name: "项目文档", icon: FileText, leaves: documents, empty: "暂时没有收录这个项目的文档或资料片段。" },
  ];
}

function Leaves({ branch, onAdd }: { branch: Branch; onAdd: (kind: AtomKind) => void }) {
  const { copy, busy } = useKada();
  const { kind, leaves } = branch;
  return <div className="tree-leaves" role="region" aria-label={branch.name}>
    <div className="tree-leaf-head">
      <h3>{branch.name}</h3>
      {kind && <button className="accent" onClick={() => onAdd(kind)}><Plus />
        {kind === "architecture" ? "补充架构" : kind === "runbook" ? "添加命令" : "添加记忆"}</button>}
    </div>
    {branch.hint && <p>{branch.hint}</p>}
    {!leaves.length && <p>{branch.empty}</p>}
    {leaves.map((leaf, i) => <details className="tree-leaf" key={i + leaf.title} open={i < 2 || !!leaf.command}>
      <summary><ChevronDown /><strong>{leaf.title}</strong></summary>
      {leaf.command && <div className="tree-command"><code>{leaf.command}</code>
        <button aria-label={"复制 " + leaf.command} disabled={!!busy} onClick={() => void copy(leaf.command!, "已复制命令")}><Copy /></button></div>}
      {leaf.text && <p>{leaf.text}</p>}
      {leaf.source && <small>{leaf.source}</small>}
      {leaf.origin && <>
        {leaf.origin.quote !== leaf.text && <p>原文　{leaf.origin.quote}</p>}
        <Conversation session={leaf.origin.session} stamp={leaf.origin.at} />
      </>}
    </details>)}
  </div>;
}

export function ProjectTree({ project, chunks, onAdd }: {
  project: ProjectInfo; chunks: Chunk[]; onAdd: (kind: AtomKind) => void;
}) {
  const { showDialog } = useKada();
  const branches = branchesFor(project, chunks);
  const [selected, select] = useState<number>();
  const index = selected ?? Math.max(0, branches.findIndex(b => b.leaves.length));
  const description = project.anatomy?.description || project.repo?.description || project.wikiPage?.summary;
  const id = project.capsule?.id;
  return <section className="knowledge-tree" aria-label={project.label + " 项目知识树"}>
    <div className="tree-caption">
      <div>
        {description && <p>{description}</p>}
        <code>{project.path || "未绑定项目路径"}</code>
      </div>
      {id && <button className="secondary" onClick={() => showDialog({ kind: "handoff", id })}>预览项目进度<ArrowUpRight /></button>}
    </div>
    <div className="tree-canvas">
      <div className="tree-root"><FolderGit2 /><strong>{project.label}</strong></div>
      <div className="tree-branches">
        <svg className="tree-edges" viewBox="0 0 44 320" preserveAspectRatio="none" aria-hidden="true">
          {branches.map((b, i) => <path key={b.name} className={i === index ? "chosen" : ""}
            d={"M0 160 C30 160 14 " + (i * 64 + 32) + " 44 " + (i * 64 + 32)} />)}
        </svg>
        {branches.map((b, i) => <Fragment key={b.name}>
          <button type="button" className="tree-branch" aria-expanded={i === index} onClick={event => {
            const button = event.currentTarget;
            select(i);
            requestAnimationFrame(() => {
              if (button.getBoundingClientRect().top < 55) button.scrollIntoView({ block: "nearest" });
            });
          }}>
            <b.icon /><span>{b.name}</span><small>{b.leaves.length}</small>
          </button>
          {index === i && <div className="tree-panel"><Leaves branch={b} onAdd={onAdd} /></div>}
        </Fragment>)}
      </div>
    </div>
    <small className="tree-key"><Layers />分支旁的数字是条目数。展开条目可查看内容和来源。</small>
  </section>;
}
