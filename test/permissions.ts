import assert from "node:assert/strict";
import { stat } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";

/** Test Windows access rules directly. POSIX mode bits do not express a Windows DACL. */
export async function assertPrivate(path: string, mode: number) {
  if (process.platform !== "win32") { assert.equal((await stat(path)).mode & 0o777, mode); return; }
  const command = `$ErrorActionPreference='Stop'; $p=$env:KADA_PERMISSION_TEST_PATH; $acl=if([System.IO.Directory]::Exists($p)){[System.IO.Directory]::GetAccessControl($p)}else{[System.IO.File]::GetAccessControl($p)}; [Console]::WriteLine([System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value); foreach($rule in $acl.GetAccessRules($true,$true,[System.Security.Principal.SecurityIdentifier])){if($rule.AccessControlType -eq 'Allow'){[Console]::WriteLine($rule.IdentityReference.Value)}}`;
  const { stdout } = await promisify(execFile)(join(process.env.SystemRoot ?? "C:\\Windows", "System32/WindowsPowerShell/v1.0/powershell.exe"), ["-NoProfile", "-NonInteractive", "-Command", command], {
    windowsHide: true, timeout: 15000, env: { ...process.env, KADA_PERMISSION_TEST_PATH: path },
  });
  const [user, ...rules] = stdout.trim().split(/\r?\n/);
  const result = { user: user!, rules };
  assert(result.rules.includes(result.user), "Current owner must retain access");
  assert(result.rules.every(id => [result.user, "S-1-5-18", "S-1-5-32-544"].includes(id)), "Private state must exclude unrelated Windows identities");
}
