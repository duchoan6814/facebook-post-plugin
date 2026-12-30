import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { UserError } from "./store.ts";

const BASE = process.env.DBFB_GRAPH_BASE ?? "https://graph.facebook.com/v27.0";

/** Facebook đã trả lời là từ chối: chắc chắn chưa có gì được tạo. */
export class GraphError extends UserError {
  constructor(message: string, readonly code: number) { super(message); }
}
/** Mất kết nối, quá giờ hoặc lỗi phía Facebook: không biết yêu cầu đã được thực hiện hay chưa. */
export class GraphUnclear extends UserError {}

function explain(code: number, raw: string): string {
  const hint =
    code === 190 ? "Kết nối với Page đã hết hiệu lực. Mở trang cài đặt để kết nối lại."
    : code === 10 || code === 3 || (code >= 200 && code <= 299) ? "Thiếu quyền đăng bài lên Page. Kiểm tra vai trò trên Page và các quyền của token."
    : code === 4 || code === 17 || code === 32 || code === 613 ? "Facebook đang giới hạn số lần gọi. Chờ một lúc rồi thử lại."
    : code === 368 ? "Facebook đang tạm chặn thao tác này của tài khoản hoặc Page."
    : code === 506 ? "Facebook báo nội dung trùng với bài vừa đăng."
    : "Facebook từ chối yêu cầu.";
  return `${hint} (mã ${code}: ${raw})`;
}

async function call<T>(method: "GET" | "POST" | "DELETE", path: string, token: string | null, params: Record<string, string> = {}, file?: Blob, name?: string): Promise<T> {
  const url = new URL(`${BASE}/${path}`);
  let body: FormData | URLSearchParams | undefined;
  const all = token ? { ...params, access_token: token } : params;
  if (method === "POST") {
    // FormData đổi xuống dòng thành \r\n, nên chỉ dùng khi có file đính kèm.
    const form = file ? new FormData() : new URLSearchParams();
    for (const [k, v] of Object.entries(all)) form.set(k, v);
    if (file && form instanceof FormData) form.set("source", file, name);
    body = form;
  } else for (const [k, v] of Object.entries(all)) url.searchParams.set(k, v);

  let res: Response, json: { error?: { code?: number; message?: string } } & T;
  try {
    res = await fetch(url, { method, body, signal: AbortSignal.timeout(90_000), redirect: "error" });
    json = (await res.json()) as typeof json;
  } catch {
    // Không đưa lỗi gốc ra ngoài: nó có thể chứa địa chỉ kèm token.
    throw new GraphUnclear("Không nhận được trả lời từ Facebook. Kiểm tra mạng rồi thử lại.");
  }
  if (json?.error) {
    const { code = 0, message = "" } = json.error;
    if (code === 1 || code === 2) throw new GraphUnclear(`Facebook đang gặp lỗi tạm thời (mã ${code}).`);
    throw new GraphError(explain(code, message), code);
  }
  if (!res.ok) throw new GraphUnclear(`Facebook trả về lỗi ${res.status}.`);
  return json;
}

export interface PageAccount { id: string; name: string; access_token: string; tasks?: string[] }

/** Token ngắn hạn -> token dài hạn -> danh sách Page kèm token không có ngày hết hạn. */
export async function listPages(appId: string, appSecret: string, userToken: string): Promise<PageAccount[]> {
  const long = await call<{ access_token: string }>("GET", "oauth/access_token", null, {
    grant_type: "fb_exchange_token", client_id: appId, client_secret: appSecret, fb_exchange_token: userToken,
  });
  const pages: PageAccount[] = [];
  let after = "";
  do {
    const r = await call<{ data: PageAccount[]; paging?: { next?: string; cursors?: { after?: string } } }>(
      "GET", "me/accounts", long.access_token, { fields: "id,name,access_token,tasks", limit: "100", ...(after && { after }) });
    pages.push(...r.data);
    after = r.paging?.next ? (r.paging.cursors?.after ?? "") : "";
  } while (after);
  return pages;
}

/** Với token của Page, "me" chính là Page đó. */
export const whoAmI = (token: string) => call<{ id: string; name: string }>("GET", "me", token, { fields: "id,name" });

export async function uploadPhoto(pageId: string, token: string, path: string, temporary: boolean) {
  const file = new Blob([new Uint8Array(await readFile(path))], { type: "image/jpeg" });
  const r = await call<{ id: string }>("POST", `${pageId}/photos`, token,
    { published: "false", ...(temporary && { temporary: "true" }) }, file, basename(path));
  return r.id;
}

export async function createPost(pageId: string, token: string, message: string, photoIds: string[], at: Date | null) {
  const params: Record<string, string> = { message };
  photoIds.forEach((id, i) => (params[`attached_media[${i}]`] = JSON.stringify({ media_fbid: id })));
  if (at) Object.assign(params, {
    published: "false", scheduled_publish_time: String(Math.floor(at.getTime() / 1000)), unpublished_content_type: "SCHEDULED",
  });
  return (await call<{ id: string }>("POST", `${pageId}/feed`, token, params)).id;
}

export interface ScheduledPost { id: string; message?: string; scheduled_publish_time: number }
export async function scheduledPosts(pageId: string, token: string): Promise<ScheduledPost[]> {
  const r = await call<{ data: ScheduledPost[] }>("GET", `${pageId}/scheduled_posts`, token,
    { fields: "id,message,scheduled_publish_time", limit: "100" });
  return r.data.sort((a, b) => a.scheduled_publish_time - b.scheduled_publish_time);
}

export const recentPosts = async (pageId: string, token: string, limit: number) =>
  (await call<{ data: { id: string; message?: string; created_time: string; permalink_url?: string }[] }>(
    "GET", `${pageId}/published_posts`, token, { fields: "id,message,created_time,permalink_url", limit: String(limit) })).data;

export const deletePost = (postId: string, token: string) => call<{ success: boolean }>("DELETE", postId, token);
