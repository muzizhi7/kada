import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Identify the actual source and dependencies, without reading task data or credentials. */
export function sourceBuildId(root: string): string {
  const files = ["package.json", "package-lock.json", "tsconfig.json", "scripts/build.ts"];
  for (const extra of ["ui/index.html", "ui/tsconfig.json", "ui/vite.config.ts", "site/assets/kada-cube-3d.png"]) {
    if (existsSync(join(root, extra))) files.push(extra);
  }
  const visit = (directory: string, extensions: string[]) => {
    if (!existsSync(directory)) return;
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) visit(path, extensions);
      else if (entry.isFile() && extensions.some((ext) => path.endsWith(ext))) files.push(relative(root, path));
    }
  };
  visit(join(root, "src"), [".ts"]);
  visit(join(root, "ui/src"), [".ts", ".tsx", ".css"]);
  visit(join(root, "ui/public"), [".glb", ".png", ".svg"]);
  const hash = createHash("sha256");
  for (const path of files.sort()) hash.update(path).update("\0").update(readFileSync(join(root, path))).update("\0");
  return hash.digest("hex");
}

const here = dirname(fileURLToPath(import.meta.url));
export const BUILD_ID = import.meta.url.endsWith(".ts")
  ? sourceBuildId(resolve(here, ".."))
  : (() => {
      try {
        const id = readFileSync(join(here, "build-id"), "utf8").trim();
        return /^[a-f0-9]{64}$/.test(id) ? id : "unbuilt";
      } catch { return "unbuilt"; }
    })();
