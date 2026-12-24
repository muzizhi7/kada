import { mkdir, lstat } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { dirname, join, resolve } from "node:path";

const secured = new Map<string, Promise<{ dev: number; ino: number }>>();

/** Application-owned state directories only. Never apply this to a task workspace. */
export async function privateDirectory(path: string): Promise<void> {
  path = resolve(path);
  const pending = secured.get(path);
  if (pending) {
    const previous = await pending, current = await lstat(path).catch(() => undefined);
    if (current?.isDirectory() && !current.isSymbolicLink() && current.dev === previous.dev && current.ino === previous.ino) return;
    secured.delete(path);
  }
  const action = (async () => {
    const created = await mkdir(path, { recursive: true, mode: 0o700 });
    if ((await lstat(path)).isSymbolicLink()) throw new Error("Private application state cannot be a symbolic link");
    if (process.platform !== "win32") return lstat(path);
    // A freshly created child inherits its already secured direct parent's access rules.
    const parentPath = dirname(path), parentPending = secured.get(parentPath);
    if (created && parentPending) {
      const before = await parentPending, parent = await lstat(parentPath);
      if (parent.isDirectory() && !parent.isSymbolicLink() && parent.dev === before.dev && parent.ino === before.ino) return lstat(path);
    }
    // Static script with an environment argument. No user data is interpolated into shell code.
    // Windows PowerShell's .NET API also works when PSModulePath came from PowerShell 7.
    const script = `$ErrorActionPreference='Stop'; $p=$env:KADA_PRIVATE_DIRECTORY; $user=[System.Security.Principal.WindowsIdentity]::GetCurrent().User; $acl=[System.Security.AccessControl.DirectorySecurity]::new(); $acl.SetOwner($user); $acl.SetAccessRuleProtection($true,$false); foreach($sid in @($user,[System.Security.Principal.SecurityIdentifier]::new('S-1-5-18'),[System.Security.Principal.SecurityIdentifier]::new('S-1-5-32-544'))){$rule=[System.Security.AccessControl.FileSystemAccessRule]::new($sid,[System.Security.AccessControl.FileSystemRights]::FullControl,[System.Security.AccessControl.InheritanceFlags]3,[System.Security.AccessControl.PropagationFlags]0,[System.Security.AccessControl.AccessControlType]0); $acl.AddAccessRule($rule)}; [System.IO.Directory]::SetAccessControl($p,$acl)`;
    const rawSystemRoot = process.env.SystemRoot ?? "";
    const systemRoot = /^[A-Za-z]:\\Windows$/i.test(rawSystemRoot) ? rawSystemRoot : "C:\\Windows";
    await promisify(execFile)(join(systemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe"), ["-NoProfile", "-NonInteractive", "-Command", script], {
      windowsHide: true, timeout: 15000, env: { ...process.env, KADA_PRIVATE_DIRECTORY: path },
    });
    return lstat(path);
  })();
  secured.set(path, action);
  try { await action; } catch (error) { secured.delete(path); throw error; }
}
