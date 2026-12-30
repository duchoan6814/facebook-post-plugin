import { existsSync } from "node:fs";
import * as graph from "./graph.ts";
import { readToken } from "./secret.ts";
import { getDraft, getSettings, getStamps, listDrafts, moveDraft, pickPage, UserError, type Draft, type Page } from "./store.ts";

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

export const formatTime = (d: Date) =>
  new Intl.DateTimeFormat("vi-VN", { weekday: "long", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(d);

/** "2026-12-31T20:00" được hiểu theo giờ của máy; có múi giờ thì theo múi giờ đó. */
export function parseTime(s: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(:\d{2})?(Z|[+-]\d{2}:\d{2})?$/.exec(s);
  const d = m ? new Date(s) : new Date(NaN);
  const real = m && Number(m[2]) <= 12 && Number(m[3]) <= new Date(Number(m[1]), Number(m[2]), 0).getDate();
  if (!real || Number.isNaN(d.getTime())) throw new UserError(`Giờ đăng "${s}" không đúng. Dùng dạng 2026-12-31T20:00.`);
  return d;
}

export interface Connection { page: Page; token: string }

export async function connection(wanted?: string): Promise<Connection> {
  const page = pickPage(await getSettings(), wanted);
  if (!page) throw new UserError("Chưa kết nối Facebook Page. Mở trang cài đặt để kết nối.");
  const token = await readToken(page.id);
  if (!token) throw new UserError(`Page "${page.name}" cần kết nối lại. Mở trang cài đặt.`);
  return { page, token };
}

/** Ảnh mang watermark của Page khác thì không được dùng cho Page này. */
export async function checkStamps(photos: string[], page: Page | null) {
  const [stamps, s] = [await getStamps(), await getSettings()];
  for (const p of photos) {
    const owner = stamps[p]?.page;
    if (owner && owner !== page?.id)
      throw new UserError(`Ảnh ${p} mang watermark của Page "${s.pages.find((x) => x.id === owner)?.name ?? owner}", không phải "${page?.name ?? "chưa chọn"}". Đóng watermark lại từ ảnh gốc cho đúng Page.`);
  }
}

export async function publish(id: string, revision: number, wantedPage: string, now: boolean, checked: boolean): Promise<{ draft: Draft; at: Date | null; pageName: string }> {
  const d = await getDraft(id);
  if (!d.pageId) throw new UserError("Bản nháp chưa chọn Page. Lưu lại bản nháp với Page cần đăng rồi duyệt lại.");
  // Luôn đăng lên Page ghi trong bản nháp; wantedPage chỉ để đối chiếu.
  const { page, token } = await connection(d.pageId);
  if (pickPage(await getSettings(), wantedPage)?.id !== page.id)
    throw new UserError(`Bản nháp này dành cho Page "${page.name}", không phải "${wantedPage}".`);
  await checkStamps(d.photos, page);
  let at: Date | null = null;
  if (!now) {
    if (!d.scheduledAt) throw new UserError("Bản nháp chưa có giờ đăng.");
    at = new Date(d.scheduledAt);
    const wait = at.getTime() - Date.now();
    if (wait < 11 * MIN) throw new UserError("Giờ đăng phải cách hiện tại ít nhất 11 phút. Chọn giờ muộn hơn hoặc đăng ngay.");
    if (wait > 30 * DAY) throw new UserError("Facebook chỉ cho hẹn giờ trong vòng 30 ngày.");
  }
  const missing = d.photos.filter((p) => !existsSync(p));
  if (missing.length) throw new UserError(`Ảnh không còn trên máy: ${missing.join(", ")}`);

  await moveDraft(id, checked ? ["draft", "unclear"] : ["draft"], { status: "posting" }, (cur) => {
    if (cur.revision !== revision)
      throw new UserError(`Bản nháp đã đổi sang bản ${cur.revision}, khác bản ${revision} đã duyệt. Cho người dùng xem lại rồi duyệt lại.`);
    if (cur.status === "unclear" && !checked)
      throw new UserError("Lần gửi trước chưa rõ kết quả. Xem bài đã hẹn và bài gần đây trên Page trước khi gửi lại, để không đăng trùng.");
  });

  let photoIds: string[];
  try {
    photoIds = [];
    for (const p of d.photos) photoIds.push(await graph.uploadPhoto(page.id, token, p, at !== null));
  } catch (e) {
    await moveDraft(id, ["posting"], { status: "draft" }); // Ảnh lẻ chưa đăng: gửi lại an toàn.
    throw e;
  }
  try {
    const postId = await graph.createPost(page.id, token, d.message, photoIds, at);
    const draft = await moveDraft(id, ["posting"], { status: at ? "scheduled" : "published", postId });
    return { draft, at, pageName: page.name };
  } catch (e) {
    const refused = e instanceof graph.GraphError;
    await moveDraft(id, ["posting"], { status: refused ? "draft" : "unclear" });
    if (refused) throw e;
    throw new UserError("Mất kết nối đúng lúc tạo bài, nên chưa rõ bài đã lên Facebook hay chưa. Kiểm tra bài đã hẹn và bài gần đây trước khi gửi lại.");
  }
}

/** Hỏi từng Page; một Page lỗi không làm mất kết quả của các Page khác. */
export async function eachPage<T>(wanted: string | undefined, run: (c: Connection) => Promise<T>) {
  const { pages } = await getSettings();
  const targets = wanted || pages.length < 2 ? [wanted] : pages.map((p) => p.id);
  const done: { page: Page; value: T }[] = [], failed: { page: string; error: string }[] = [];
  for (const t of targets) {
    try {
      const c = await connection(t);
      done.push({ page: c.page, value: await run(c) });
    } catch (e) {
      if (!(e instanceof UserError) || targets.length === 1) throw e;
      failed.push({ page: pages.find((p) => p.id === t)?.name ?? "", error: e.message });
    }
  }
  return { done, failed };
}

export async function cancel(postId: string) {
  const { done, failed } = await eachPage(undefined, async (c) => ({ ...c, posts: await graph.scheduledPosts(c.page.id, c.token) }));
  const hit = done.map((d) => d.value).find((v) => v.posts.some((p) => p.id === postId));
  // Chỉ xóa bài còn đang chờ; không bao giờ xóa bài đã đăng.
  if (!hit) throw new UserError("Không thấy bài này trong danh sách đang hẹn giờ. Có thể bài đã đăng hoặc đã bị hủy."
    + failed.map((f) => ` Không kiểm tra được Page "${f.page}": ${f.error}`).join(""));
  await graph.deletePost(postId, hit.token);
  const draft = (await listDrafts()).find((x) => x.postId === postId);
  if (draft) await moveDraft(draft.id, ["scheduled"], { status: "draft", postId: null });
  return { post: hit.posts.find((p) => p.id === postId)!, page: hit.page.name, draftId: draft?.id ?? null };
}
