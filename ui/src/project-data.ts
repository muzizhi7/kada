import { projectKey } from "../../src/project-key";
import type { ContinuityEntry, DiscoveredRepo, Fact, HotCapsule, MemoryAtom, RepoAnatomy, WikiPageMeta } from "./api";

export type ProjectInfo = {
  id: string;
  label: string;
  path?: string;
  capsule?: HotCapsule;
  anatomy?: RepoAnatomy;
  repo?: DiscoveredRepo;
  continuity?: ContinuityEntry;
  wikiPage?: WikiPageMeta;
  atoms: MemoryAtom[];
  cards: Fact[];
  raws: Fact[];
};

export function projectLabel(project?: string): string {
  if (!project) return "全局";
  if (project.startsWith("claude:")) {
    const raw = project.slice("claude:".length);
    return raw.split("--").filter(Boolean).at(-1) || raw;
  }
  return project.split(/[\\/]/).filter(Boolean).at(-1) || project;
}

// A progress snapshot is only one source. Preserve repositories without recent
// activity and keep legacy notes without paths separate from named checkouts.
export function projectIndex(sources: {
  capsules?: HotCapsule[];
  repos?: RepoAnatomy[];
  atoms?: MemoryAtom[];
  pages?: WikiPageMeta[];
  entries?: ContinuityEntry[];
  discovered?: DiscoveredRepo[];
  facts?: Fact[];
}): ProjectInfo[] {
  const map = new Map<string, ProjectInfo>();
  function ensure(label: string, path?: string): ProjectInfo {
    const id = projectKey(label, path);
    let item = map.get(id);
    if (!item) {
      item = { id, path, label, atoms: [], cards: [], raws: [] };
      map.set(id, item);
    }
    return item;
  }
  for (const c of sources.capsules ?? []) ensure(c.project, c.projectPath).capsule ??= c;
  for (const repo of sources.repos ?? []) ensure(repo.project, repo.path).anatomy = repo;
  for (const repo of sources.discovered ?? []) ensure(repo.name, repo.path).repo = repo;
  for (const entry of sources.entries ?? []) ensure(entry.project, entry.projectPath).continuity = entry;
  for (const a of sources.atoms ?? []) {
    if (a.state === "active" && a.project !== "global") ensure(a.project, a.projectPath).atoms.push(a);
  }
  for (const p of sources.pages ?? []) {
    if (p.project !== "global") ensure(p.project, p.projectPath).wikiPage = p;
  }
  for (const fact of sources.facts ?? []) {
    if (fact.scope !== "project" || fact.overview || fact.category === "environment") continue;
    const item = ensure(fact.project ? projectLabel(fact.project) : "未分组项目", fact.project);
    (fact.origin === "organized" ? item.cards : item.raws).push(fact);
  }
  return [...map.values()].sort((a, b) =>
    Number(!!b.capsule) - Number(!!a.capsule) ||
    (b.capsule?.updatedAt ?? 0) - (a.capsule?.updatedAt ?? 0) ||
    b.atoms.length - a.atoms.length ||
    (b.continuity?.updatedAt ?? 0) - (a.continuity?.updatedAt ?? 0) ||
    b.cards.length - a.cards.length || (b.repo?.sessions ?? 0) - (a.repo?.sessions ?? 0));
}
