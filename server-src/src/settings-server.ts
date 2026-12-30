import { spawn } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, readFile, rm } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Jimp } from "jimp";
import { z } from "zod";
import { listPages, whoAmI, type PageAccount } from "./graph.ts";
import { saveLogo, stamp, toPreview } from "./image.ts";
import { deleteToken, readToken, saveToken } from "./secret.ts";
import { changeSettings, getFolders, getSettings, logoPath, POSITIONS, UserError, type Settings } from "./store.ts";

const ASSETS = join(dirname(fileURLToPath(import.meta.url)), "assets");
const IDLE = 30 * 60_000;

const Watermark = z.object({
  mode: z.enum(["text", "logo"]), text: z.string().max(80), position: z.enum(POSITIONS),
  opacity: z.number().min(0.2).max(1), widthPercent: z.number().min(8).max(70),
});
const Content = z.object({ watermark: Watermark, voice: z.string().max(5000), footer: z.string().max(2000), folder: z.string().min(1).max(500), everyPage: z.boolean() });
const Connect = z.object({ appId: z.string().regex(/^\d{5,25}$/, "App ID chỉ gồm chữ số."), appSecret: z.string().regex(/^[0-9a-f]{32}$/i, "App Secret gồm 32 ký tự."), userToken: z.string().min(20, "Token quá ngắn.") });

/** Đúng một hồ sơ có thật: "default" khi chưa có Page, còn lại là ID của Page đã kết nối. */
function profileOf(s: Settings, key: string) {
  const p = key === "default" ? s.defaults : s.pages.find((x) => x.id === key);
  if (!p) throw new UserError("Page này đã được gỡ. Tải lại trang.");
  return p;
}
async function copyLogo(from: string, to: string) {
  if (from !== to && existsSync(logoPath(from))) await copyFile(logoPath(from), logoPath(to));
}

let running: { server: Server; url: string; timer: NodeJS.Timeout } | undefined;

function stop() {
  if (!running) return;
  clearTimeout(running.timer);
  running.server.close();
  running.server.closeAllConnections();
  running = undefined;
}

async function readBody(req: IncomingMessage, max: number): Promise<Buffer> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > max) throw new UserError("File quá lớn.");
    parts.push(c as Buffer);
  }
  return Buffer.concat(parts);
}

function sampleImage() {
  // Dải sáng tối xen kẽ, để thấy watermark đọc được trên cả hai nền.
  const img = new Jimp({ width: 1200, height: 900, color: 0xd9d4caff });
  for (const x of [300, 900]) img.composite(new Jimp({ width: 300, height: 900, color: 0x4a4f57ff }), x, 0);
  return img as unknown as Parameters<typeof stamp>[0];
}

export async function openSettings(): Promise<{ url: string; opened: boolean }> {
  if (!running) {
    const key = randomBytes(24).toString("base64url");
    let found: PageAccount[] = [];
    let origin = "";

    const json = async (req: IncomingMessage) => JSON.parse((await readBody(req, 80_000)).toString()) as unknown;

    const routes: Record<string, (req: IncomingMessage, key: string) => Promise<unknown>> = {
      "GET state": async () => {
        const s = await getSettings();
        return {
          folder: s.folder, defaults: { ...s.defaults, hasLogo: existsSync(logoPath("default")) },
          pages: await Promise.all(s.pages.map(async (p) => ({ ...p, hasLogo: existsSync(logoPath(p.id)), connected: Boolean(await readToken(p.id)) }))),
        };
      },
      "POST find": async (req) => {
        const c = Connect.parse(await json(req));
        found = await listPages(c.appId, c.appSecret, c.userToken);
        const have = new Set((await getSettings()).pages.map((p) => p.id));
        return found.map((p) => ({ id: p.id, name: p.name, added: have.has(p.id), canPost: !p.tasks || p.tasks.includes("CREATE_CONTENT") }));
      },
      "POST add": async (req) => {
        const { ids } = z.object({ ids: z.array(z.string()).min(1, "Chọn ít nhất một Page.") }).parse(await json(req));
        const picked = ids.map((id) => found.find((p) => p.id === id));
        const names: string[] = [];
        let vault = "";
        for (const page of picked) {
          if (!page) throw new UserError("Lấy lại danh sách Page rồi chọn.");
          const me = await whoAmI(page.access_token);
          if (me.id !== page.id) throw new UserError(`Token nhận được không khớp với Page "${page.name}".`);
          const v = await saveToken(me.id, page.access_token);
          vault = vault === "file" ? vault : v;
          await changeSettings(async (s) => {
            const old = s.pages.find((p) => p.id === me.id);
            if (old) return void (old.name = me.name); // Kết nối lại: giữ nguyên watermark và giọng văn.
            // Chỉ Page đầu tiên nhận cài đặt có sẵn. Page sau để trống, tránh mang nhầm logo hay số điện thoại của Page khác.
            const first = !s.pages.length;
            if (first) await copyLogo("default", me.id);
            s.pages.push({ id: me.id, name: me.name, ...(first ? structuredClone(s.defaults)
              : { watermark: { ...s.defaults.watermark, mode: "text", text: "" }, voice: "", footer: "" }) });
          });
          names.push(me.name);
        }
        return { names, vault };
      },
      "POST remove": async (_req, key) => {
        profileOf(await getSettings(), key);
        await deleteToken(key);
        await changeSettings((s) => void (s.pages = s.pages.filter((p) => p.id !== key)));
        await rm(logoPath(key), { force: true });
        return {};
      },
      "POST logo": async (req, key) => {
        profileOf(await getSettings(), key);
        await saveLogo(key, await readBody(req, 12_000_000));
        return {};
      },
      "POST preview": async (req, key) => {
        profileOf(await getSettings(), key);
        return { image: await toPreview(await stamp(sampleImage(), Watermark.parse(await json(req)), key), 1200) };
      },
      "POST content": async (req, key) => {
        const { everyPage, ...c } = Content.parse(await json(req));
        const folder = c.folder.replace(/^~(?=$|[\\/])/, homedir());
        if (!isAbsolute(folder)) throw new UserError("Thư mục ảnh phải là đường dẫn đầy đủ.");
        if (c.watermark.mode === "text" && !c.watermark.text.trim()) throw new UserError("Nhập chữ watermark, hoặc chuyển sang dùng logo.");
        if (c.watermark.mode === "logo" && !existsSync(logoPath(key))) throw new UserError("Tải logo lên trước khi lưu.");
        const next = { watermark: c.watermark, voice: c.voice, footer: c.footer };
        await changeSettings(async (s) => {
          s.folder = folder;
          Object.assign(profileOf(s, key), next);
          if (everyPage) for (const p of s.pages) { Object.assign(p, structuredClone(next)); await copyLogo(key, p.id); }
        });
        await getFolders();
        return {};
      },
    };

    const server = createServer(async (req, res) => {
      const send = (code: number, type: string, body: string | Buffer) =>
        res.writeHead(code, {
          "content-type": type, "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff",
          "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src 'self'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
        }).end(body);
      try {
        const [, given = "", route = "", profile = "default"] = (req.url ?? "").split("/");
        const okKey = given.length === key.length && timingSafeEqual(Buffer.from(given), Buffer.from(key));
        const okHost = `http://${req.headers.host}` === origin;
        const okOrigin = req.method === "GET" || req.headers.origin === origin;
        if (!okKey || !okHost || !okOrigin) return void send(404, "text/plain", "");
        running?.timer.refresh();
        if (req.method === "GET" && !route) return void send(200, "text/html; charset=utf-8", await readFile(join(ASSETS, "settings.html")));
        if (req.method === "GET" && route === "font.ttf") return void send(200, "font/ttf", await readFile(join(ASSETS, "BeVietnamPro-SemiBold.ttf")));
        const handler = routes[`${req.method} ${route}`];
        if (!handler) return void send(404, "text/plain", "");
        send(200, "application/json", JSON.stringify(await handler(req, profile)));
      } catch (e) {
        if (!(e instanceof UserError || e instanceof z.ZodError)) console.error("[settings]", e instanceof Error ? e.message : e);
        const message = e instanceof UserError ? e.message
          : e instanceof z.ZodError ? (e.issues[0]?.message ?? "Dữ liệu chưa đúng.")
          : "Có lỗi ngoài dự kiến. Thử lại, hoặc khởi động lại Claude.";
        if (!res.headersSent) send(400, "application/json", JSON.stringify({ error: message }));
      }
    });
    await new Promise<void>((ok, fail) => server.once("error", fail).listen(0, "127.0.0.1", ok));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    running = { server, url: `${origin}/${key}/`, timer: setTimeout(stop, IDLE) };
    running.timer.unref();
    server.unref();
  }
  return { url: running.url, opened: await openBrowser(running.url) };
}

function openBrowser(url: string): Promise<boolean> {
  if (process.env.DBFB_NO_BROWSER) return Promise.resolve(false);
  const [cmd, args] =
    process.platform === "darwin" ? ["/usr/bin/open", [url]] as const
    : process.platform === "win32" ? ["rundll32.exe", ["url.dll,FileProtocolHandler", url]] as const
    : ["xdg-open", [url]] as const;
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { stdio: "ignore", detached: true });
    p.on("error", () => resolve(false));
    p.on("spawn", () => { p.unref(); resolve(true); });
  });
}
