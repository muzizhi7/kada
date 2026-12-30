import { withHistory } from "./history-notes.js";
import { DeepIndexStore } from "./deep-index.js";
import { HotCapsuleStore } from "./hot-context.js";
import { sessionAccess } from "./memory-consent.js";
import { ContinuityStore } from "./memory-continuity.js";
import { PlaybookStore } from "./memory-playbooks.js";
import { MemoryWikiStore } from "./memory-wiki.js";
import { RepoAnatomyStore } from "./repo-anatomy.js";

// Used by both daemon and offline readers. Derivatives can survive revocation on disk.
// Legacy generated entries have no trustworthy provenance, so only manual Wiki notes
// can be safely returned when the user has not granted local session access.
export async function readHookContext(dataDir: string) {
  const sessions = (await sessionAccess(dataDir)).local;
  const wikiStore = new MemoryWikiStore(dataDir);
  if (!sessions) {
    const notes = await wikiStore.read();
    const empty = { version: 1 as const, updatedAt: 0 };
    return {
      sessions,
      continuity: { ...empty, entries: [] },
      playbooks: { ...empty, playbooks: [] },
      wiki: { ...empty, wikiDir: notes.wikiDir, atoms: notes.atoms.filter(a => a.sources.length === 1 && a.sources[0] === "手动补充"), pages: [] },
      deepIndex: { ...empty, docChunks: [], skills: [] },
      capsules: { ...empty, capsules: [] },
      repoAnatomy: { ...empty, repos: [] },
    };
  }
  const [continuity, playbooks, wiki, deepIndex, capsules, repoAnatomy] = await Promise.all([
    new ContinuityStore(dataDir).read(),
    new PlaybookStore(dataDir).read(),
    wikiStore.read().then(wiki => withHistory(dataDir, wiki)),
    new DeepIndexStore(dataDir).read(),
    new HotCapsuleStore(dataDir).read(),
    new RepoAnatomyStore(dataDir).read(),
  ]);
  return { sessions, continuity, playbooks, wiki, deepIndex, capsules, repoAnatomy };
}
