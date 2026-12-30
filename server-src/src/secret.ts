import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DATA_DIR, UserError } from "./store.ts";

const fileOf = (pageId: string) => {
  if (!/^\d+$/.test(pageId)) throw new UserError("Page không hợp lệ.");
  return join(DATA_DIR, `token-${pageId}`);
};
const SERVICE = "dang-bai-facebook";
export type Vault = "keychain" | "dpapi" | "file";

function run(cmd: string, args: string[], stdin: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ["pipe", "pipe", "ignore"], windowsHide: true, timeout: 20_000 });
    let out = "";
    p.stdout.on("data", (c) => (out += c));
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve(out.trim()) : reject(new Error(`${cmd} thoát với mã ${code}`))));
    p.stdin.on("error", () => {});
    p.stdin.end(stdin);
  });
}
const powershell = (script: string, stdin: string) =>
  run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], stdin);

const platformVault: Vault =
  process.env.DBFB_VAULT === "file" ? "file"
  : process.platform === "darwin" ? "keychain"
  : process.platform === "win32" ? "dpapi"
  : "file";

async function write(vault: Vault, pageId: string, token: string) {
  // Token đi qua stdin, không nằm trong tham số lệnh (tham số lệnh bị lộ trong danh sách tiến trình).
  if (vault === "keychain")
    return void (await run("/usr/bin/security", ["-i"], `add-generic-password -U -a ${pageId} -s ${SERVICE} -w "${token}"\n`));
  let body = token;
  if (vault === "dpapi")
    body = "dpapi:" + (await powershell(
      "$t=[Console]::In.ReadToEnd().Trim(); ConvertTo-SecureString $t -AsPlainText -Force | ConvertFrom-SecureString", token));
  await mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
  await writeFile(fileOf(pageId), body, { mode: 0o600 });
}

export async function readToken(pageId: string): Promise<string | null> {
  const file = fileOf(pageId);
  if (existsSync(file)) {
    const body = (await readFile(file, "utf8")).trim();
    if (!body.startsWith("dpapi:")) return body || null;
    return powershell(
      "$s=ConvertTo-SecureString ([Console]::In.ReadToEnd().Trim()); [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))",
      body.slice(6)).catch(() => null);
  }
  if (platformVault === "keychain")
    return run("/usr/bin/security", ["find-generic-password", "-a", pageId, "-s", SERVICE, "-w"], "").catch(() => null);
  return null;
}

/** Lưu rồi đọc lại để kiểm chứng; kho của hệ điều hành lỗi thì dùng file chỉ chủ máy đọc được và báo rõ. */
export async function saveToken(pageId: string, token: string): Promise<Vault> {
  const file = fileOf(pageId);
  if (!/^[\w|.\-]{20,}$/.test(token)) throw new UserError("Token không đúng định dạng. Kiểm tra lại xem có copy thiếu không.");
  await rm(file, { force: true });
  if (platformVault !== "file") {
    try {
      await write(platformVault, pageId, token);
      if ((await readToken(pageId)) === token) return platformVault;
    } catch { /* xuống dưới dùng file */ }
    await rm(file, { force: true });
  }
  await write("file", pageId, token);
  return "file";
}

export async function deleteToken(pageId: string) {
  await rm(fileOf(pageId), { force: true });
  if (platformVault === "keychain")
    await run("/usr/bin/security", ["delete-generic-password", "-a", pageId, "-s", SERVICE], "").catch(() => {});
}
