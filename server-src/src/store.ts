import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

export class UserError extends Error {}

/** Nơi giữ cấu hình và bản nháp. Nằm ngoài thư mục plugin để không mất khi cập nhật. */
export const DATA_DIR = process.env.DBFB_HOME ?? join(homedir(), ".dang-bai-facebook");
const SETTINGS = join(DATA_DIR, "settings.json");
const DRAFTS = join(DATA_DIR, "drafts");
const STAMPS = join(DATA_DIR, "stamps.json");

export type Position = "top-left" | "top-right" | "bottom-left" | "bottom-right" | "center";
export const POSITIONS = ["top-left", "top-right", "bottom-left", "bottom-right", "center"] as const;

export interface Watermark { mode: "text" | "logo"; text: string; position: Position; opacity: number; widthPercent: number }
/** Phần riêng của từng Page. */
export interface Profile { watermark: Watermark; voice: string; footer: string }
export interface Page extends Profile { id: string; name: string }
export interface Settings {
  folder: string;
  /** Dùng khi chưa có Page nào, và là bản gốc để chép cho Page mới thêm. */
  defaults: Profile;
  pages: Page[];
}

const EMPTY: Profile = {
  watermark: { mode: "text", text: "", position: "bottom-right", opacity: 0.85, widthPercent: 28 }, voice: "", footer: "",
};

/** key là "default" hoặc ID của Page. */
export const logoPath = (key: string) => {
  if (!/^(default|\d+)$/.test(key)) throw new UserError("Page không hợp lệ.");
  return join(DATA_DIR, `logo-${key}.png`);
};

async function writeAtomic(path: string, data: string) {
  await mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(tmp, data, { mode: 0o600 });
  await rename(tmp, path);
}

/** Hai phiên Claude có thể chạy hai server cùng lúc; khóa này chặn việc đăng trùng. */
async function withLock<T>(fn: () => Promise<T>): Promise<T> {
  await mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
  const lock = join(DATA_DIR, ".lock");
  for (let i = 0; ; i++) {
    try {
      await mkdir(lock);
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      const age = await stat(lock).then((s) => Date.now() - s.mtimeMs, () => 0);
      if (age > 15_000) await rm(lock, { recursive: true, force: true });
      else if (i > 200) throw new UserError("Dữ liệu đang bận, thử lại sau vài giây.");
      else await new Promise((r) => setTimeout(r, 50));
    }
  }
  try {
    return await fn();
  } finally {
    await rm(lock, { recursive: true, force: true });
  }
}

const profile = (p: Partial<Profile> = {}): Profile => ({
  watermark: { ...EMPTY.watermark, ...p.watermark }, voice: p.voice ?? "", footer: p.footer ?? "",
});

export async function getSettings(): Promise<Settings> {
  const saved = existsSync(SETTINGS)
    ? (JSON.parse(await readFile(SETTINGS, "utf8")) as Partial<Settings> & Partial<Profile> & { page?: { id: string; name: string } | null })
    : {};
  // Bản 0.1 để watermark, giọng văn và một Page duy nhất ở cấp ngoài cùng.
  const defaults = profile(saved.defaults ?? saved);
  const pages = saved.pages ?? (saved.page ? [{ ...saved.page, ...defaults }] : []);
  return {
    folder: saved.folder ?? join(homedir(), "Pictures", "Dang bai Facebook"),
    defaults, pages: pages.map((p) => ({ id: p.id, name: p.name, ...profile(p) })),
  };
}

export function changeSettings(change: (s: Settings) => void | Promise<void>): Promise<Settings> {
  return withLock(async () => {
    const s = await getSettings();
    await change(s);
    await writeAtomic(SETTINGS, JSON.stringify(s, null, 2));
    return s;
  });
}

export const plain = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase().replace(/\s+/g, " ").trim();

/** Tìm Page theo ID hoặc tên. Có nhiều Page mà không nói rõ thì báo lỗi, không tự chọn. */
export function pickPage(s: Settings, wanted?: string): Page | null {
  const names = s.pages.map((p) => `"${p.name}" (${p.id})`).join(", ");
  if (!wanted) {
    if (s.pages.length > 1) throw new UserError(`Có ${s.pages.length} Page: ${names}. Hỏi người dùng muốn dùng Page nào.`);
    return s.pages[0] ?? null;
  }
  if (!s.pages.length) throw new UserError("Chưa kết nối Facebook Page. Mở trang cài đặt để kết nối.");
  const byId = s.pages.find((p) => p.id === wanted.trim());
  if (byId) return byId;
  const exact = s.pages.filter((p) => plain(p.name) === plain(wanted));
  const found = exact.length ? exact : s.pages.filter((p) => plain(wanted) && plain(p.name).includes(plain(wanted)));
  if (found.length === 1) return found[0]!;
  throw new UserError(found.length
    ? `"${wanted}" khớp với nhiều Page: ${found.map((p) => `"${p.name}" (${p.id})`).join(", ")}. Dùng ID.`
    : `Không có Page "${wanted}". Các Page đã kết nối: ${names}.`);
}

export async function getFolders(page?: Page | null) {
  const { folder, pages } = await getSettings();
  const inbox = join(folder, "1 Anh moi");
  let done = join(folder, "2 Da dong dau");
  if (page && pages.length > 1) {
    const safe = page.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60).replace(/[. ]+$/, "");
    const twin = pages.some((p) => p.id !== page.id && plain(p.name) === plain(page.name));
    done = join(done, safe && !twin ? safe : `${safe} ${page.id}`.trim());
  }
  await mkdir(inbox, { recursive: true });
  await mkdir(done, { recursive: true });
  return { inbox, done };
}

type Stamps = Record<string, { page: string; source: string }>;
/** Ghi ảnh nào mang watermark của Page nào, để không dùng nhầm sang Page khác. */
export const getStamps = async (): Promise<Stamps> => (existsSync(STAMPS) ? JSON.parse(await readFile(STAMPS, "utf8")) : {});
export const addStamp = (path: string, page: string, source: string) =>
  withLock(async () => writeAtomic(STAMPS, JSON.stringify({ ...(await getStamps()), [path]: { page, source } }, null, 1)));

export type Status = "draft" | "posting" | "scheduled" | "published" | "unclear";
export interface Draft {
  id: string;
  revision: number;
  status: Status;
  message: string;
  photos: string[];
  scheduledAt: string | null;
  pageId: string | null;
  postId: string | null;
  updatedAt: string;
}

const draftPath = (id: string) => {
  if (!/^[a-z0-9]{6}$/.test(id)) throw new UserError(`Mã bản nháp không hợp lệ: ${id}`);
  return join(DRAFTS, `${id}.json`);
};

export async function getDraft(id: string): Promise<Draft> {
  const path = draftPath(id);
  if (!existsSync(path)) throw new UserError(`Không có bản nháp ${id}.`);
  const d = JSON.parse(await readFile(path, "utf8")) as Draft;
  // Server bị tắt giữa lúc đăng: không biết Facebook đã nhận hay chưa.
  if (d.status === "posting" && Date.now() - Date.parse(d.updatedAt) > 15 * 60_000) d.status = "unclear";
  return d;
}

async function putDraft(d: Draft) {
  await mkdir(DRAFTS, { recursive: true, mode: 0o700 });
  d.updatedAt = new Date().toISOString();
  await writeAtomic(draftPath(d.id), JSON.stringify(d, null, 2));
  return d;
}

export async function listDrafts(): Promise<Draft[]> {
  if (!existsSync(DRAFTS)) return [];
  const ids = (await readdir(DRAFTS)).filter((f) => /^[a-z0-9]{6}\.json$/.test(f)).map((f) => f.slice(0, 6));
  const all = await Promise.all(ids.map(getDraft));
  return all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function saveDraft(input: { id?: string; pageId: string | null; message: string; photos: string[]; scheduledAt: string | null }) {
  return withLock(async () => {
    if (!input.id) {
      const id = randomBytes(8).toString("hex").slice(0, 6);
      return putDraft({
        id, revision: 1, status: "draft", message: input.message, photos: input.photos,
        scheduledAt: input.scheduledAt, pageId: input.pageId, postId: null, updatedAt: "",
      });
    }
    const d = await getDraft(input.id);
    if (d.status !== "draft") throw new UserError(`Bản nháp ${d.id} đang ở trạng thái "${STATUS_VI[d.status]}", không sửa được.`);
    return putDraft({ ...d, revision: d.revision + 1, pageId: input.pageId, message: input.message, photos: input.photos, scheduledAt: input.scheduledAt });
  });
}

/** Đổi trạng thái chỉ khi trạng thái hiện tại nằm trong `from`. */
export function moveDraft(id: string, from: Status[], change: Partial<Draft>, check?: (d: Draft) => void) {
  return withLock(async () => {
    const d = await getDraft(id);
    check?.(d);
    if (!from.includes(d.status)) throw new UserError(`Bản nháp ${id} đang ở trạng thái "${STATUS_VI[d.status]}".`);
    return putDraft({ ...d, ...change });
  });
}

export const STATUS_VI: Record<Status, string> = {
  draft: "nháp",
  posting: "đang gửi lên Facebook",
  scheduled: "đã hẹn giờ",
  published: "đã đăng",
  unclear: "chưa rõ đã lên Facebook hay chưa",
};
