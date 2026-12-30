const hashes = {
  home: "#home", chat: "#chat", inbox: "#inbox", me: "#me", playbooks: "#playbooks",
  projects: "#projects", updates: "#settings", connect: "#connect",
} as const;

export type Tab = keyof typeof hashes;

export function readRoute(hash: string) {
  const [, destination, id] = /^#(projects|connect)\/([0-9a-f]{16})$/.exec(hash) ?? [];
  const tab: Tab = id ? destination === "connect" ? "connect" : "projects" : hash === "#model" ? "updates" :
    (Object.keys(hashes) as Tab[]).find(key => hashes[key] === hash) ?? "home";
  return { tab, selectedProject: id ? "capsule:" + id : "" };
}

// Local paths and project labels must never become part of a shareable URL.
export function routeHash(tab: Tab, capsuleId?: string, modelOpen = false) {
  if (tab === "updates" && modelOpen) return "#model";
  if (tab === "projects" && capsuleId && /^[0-9a-f]{16}$/.test(capsuleId)) return "#projects/" + capsuleId;
  return hashes[tab];
}
