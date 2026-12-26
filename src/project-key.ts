/** Project names are display labels. Never use a name to identify a workspace. */
export function normalizePathKey(path: string): string {
  // A backslash is a valid filename character on POSIX.
  const windows = /^(?:[a-z]:[\\/]|\\\\|\/\/)/i.test(path);
  const normalized = windows ? path.replaceAll("\\", "/").toLowerCase() : path;
  return normalized.replace(/\/+$/, "") || "/";
}

export function sameProjectPath(left?: string, right?: string): boolean {
  return !!left && !!right && normalizePathKey(left) === normalizePathKey(right);
}

/** Legacy unscoped notes stay available in the library, separate from any repository. */
export function projectKey(label: string, path?: string): string {
  return path ? "path:" + normalizePathKey(path) : "label:" + label.toLowerCase();
}

export function recordKey(item: { project: string; projectPath?: string }): string {
  return projectKey(item.project, item.projectPath);
}
