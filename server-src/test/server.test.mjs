import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const root = mkdtempSync(join(tmpdir(), "dbfb-"));
const TOKEN = "EAAB" + "x".repeat(60), TOKEN2 = "EAAC" + "y".repeat(60);
const OWNER = { [TOKEN]: "111", [TOKEN2]: "333" };
const calls = [];
let mode = "ok", scheduled = [], graph, client, settingsUrl;

const parse = (req) => new Promise((r) => { const b = []; req.on("data", (c) => b.push(c)).on("end", async () => {
  const buf = Buffer.concat(b);
  r(buf.length ? await new Response(buf, { headers: { "content-type": req.headers["content-type"] } }).formData() : new FormData());
}); });
const start = async () => {
  client = new Client({ name: "t", version: "1" });
  await client.connect(new StdioClientTransport({ command: "node", args: ["../server/main.mjs"], env: { ...process.env, DBFB_HOME: join(root, "home"), DBFB_VAULT: "file", DBFB_NO_BROWSER: "1", DBFB_GRAPH_BASE: `http://127.0.0.1:${graph.address().port}/v` } }));
};
const call = async (name, args = {}) => {
  const r = await client.callTool({ name, arguments: args });
  const text = r.content[0].text;
  assert.ok(!text.includes(TOKEN) && !text.includes(TOKEN2), "token lộ ra ngoài");
  return { err: r.isError ? text : null, data: r.isError ? null : JSON.parse(text), images: r.content.slice(1) };
};
const post = (route, body, headers = {}) => fetch(settingsUrl + route, { method: "POST", body, headers: { origin: new URL(settingsUrl).origin, ...headers } });
const local = (ms) => { const d = new Date(Date.now() + ms); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
const posts = () => calls.filter((c) => c.path.endsWith("/feed"));

before(async () => {
  graph = createServer(async (req, res) => {
    const u = new URL(req.url, "http://x"); const f = await parse(req);
    const c = { method: req.method, path: u.pathname, q: Object.fromEntries(u.searchParams), f: Object.fromEntries(f) }; calls.push(c);
    const j = (o, s = 200) => res.writeHead(s, { "content-type": "application/json" }).end(JSON.stringify(o));
    if (c.path.endsWith("oauth/access_token")) return j({ access_token: "LONG" });
    if (c.path.endsWith("me/accounts")) return j({ data: [{ id: "111", name: "Shop Thử", access_token: TOKEN, tasks: ["CREATE_CONTENT"] }, { id: "222", name: "Page khác", access_token: "Z".repeat(40), tasks: ["ANALYZE"] }, { id: "333", name: "Đai Thép Miền Nam", access_token: TOKEN2, tasks: ["CREATE_CONTENT"] }] });
    if (c.path.endsWith("/me")) return j(c.q.access_token === TOKEN2 ? { id: "333", name: "Đai Thép Miền Nam" } : { id: "111", name: "Shop Thử" });
    const who = OWNER[c.q.access_token ?? c.f.access_token], target = /^\/v\/(\d+)/.exec(c.path)?.[1];
    if (who !== target) return j({ error: { code: 200, message: "sai token" } }, 403);
    if (mode === "expired2" && who === "333") return j({ error: { code: 190, message: "expired" } }, 400);
    if (mode === "expired") return j({ error: { code: 190, message: "expired" } }, 400);
    if (c.path.endsWith("/photos")) return j({ id: "p" + calls.length });
    if (c.path.endsWith("/feed")) {
      if (mode === "drop") return req.socket.destroy();
      if (mode === "refuse") return j({ error: { code: 200, message: "no permission" } }, 403);
      const id = target + "_" + (900 + calls.length);
      if (f.get("published") === "false") scheduled.push({ id, message: f.get("message"), scheduled_publish_time: +f.get("scheduled_publish_time") });
      return j({ id });
    }
    if (c.path.endsWith("/scheduled_posts")) return j({ data: scheduled.filter((p) => p.id.startsWith(target)) });
    if (c.path.endsWith("/published_posts")) return j({ data: [{ id: "111_1", message: "Bài cũ", created_time: "2026-12-01" }] });
    if (req.method === "DELETE") { scheduled = scheduled.filter((p) => !c.path.endsWith(p.id)); return j({ success: true }); }
    j({}, 404);
  });
  await new Promise((r) => graph.listen(0, "127.0.0.1", r));
  execFileSync("python3", ["test/make-photos.py", join(root, "anh", "1 Anh moi")]);
  await start();
});
after(async () => { await client.close(); graph.close(); graph.closeAllConnections(); console.log("ẢNH:", join(root, "anh")); });

test("chưa cấu hình thì báo rõ", async () => {
  // Đặt thư mục ảnh trước, để test không đụng vào thư mục Pictures thật.
  settingsUrl = (await call("open_settings")).data.url;
  assert.match((await call("list_scheduled")).err, /Chưa kết nối/);
});

test("trang cài đặt chặn truy cập lạ", async () => {
  const o = new URL(settingsUrl).origin;
  assert.equal((await fetch(o + "/")).status, 404);
  assert.equal((await fetch(o + "/sai/state")).status, 404);
  assert.equal((await post("content", "{}", { origin: "https://xau.example" })).status, 404);
  const page = await fetch(settingsUrl);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /href="https:\/\/developers\.facebook\.com\/tools\/explorer\/" target="_blank" rel="noopener noreferrer"/);
});

test("lưu watermark, logo và kết nối Page", async () => {
  const wm = { mode: "text", text: "Kho Phụ Tùng Ngành Thép · 0900 000 000", position: "bottom-right", opacity: 0.85, widthPercent: 45 };
  assert.equal((await post("logo/default", readFileSync(join(root, "anh", "logo.png")))).status, 200);
  assert.ok((await (await post("preview/default", JSON.stringify(wm))).json()).image.length > 1000);
  assert.match((await (await post("content", JSON.stringify({ watermark: { ...wm, text: " " }, voice: "", footer: "", folder: join(root, "anh"), everyPage: false }))).json()).error, /Nhập chữ/);
  assert.equal((await post("content", JSON.stringify({ watermark: wm, voice: "Xưng shop", footer: "#thu", folder: join(root, "anh"), everyPage: false }))).status, 200);
  const list = await (await post("find", JSON.stringify({ appId: "123456789", appSecret: "a".repeat(32), userToken: "u".repeat(30) }))).json();
  assert.deepEqual(list.map((p) => p.canPost), [true, false, true]);
  assert.ok(!JSON.stringify(list).includes(TOKEN));
  assert.deepEqual(await (await post("add", JSON.stringify({ ids: ["111"] }))).json(), { names: ["Shop Thử"], vault: "file" });
  assert.ok(!(await (await fetch(settingsUrl + "state")).text()).includes(TOKEN));
  if (process.platform !== "win32") assert.equal(statSync(join(root, "home", "token-111")).mode & 0o777, 0o600);
  const s = (await call("status")).data;
  assert.equal(s.pages[0].connected && s.pages[0].watermark_ready && s.pages[0].voice, "Xưng shop");
});

let stamped;
test("đóng watermark: xoay đúng, xóa GPS, giữ ảnh gốc", async () => {
  const inbox = join(root, "anh", "1 Anh moi"), sum = readFileSync(join(inbox, "IMG_0001.JPG"));
  assert.equal((await call("list_inbox")).data.total, 4);
  const t = Date.now();
  const r = await call("apply_watermark", { files: ["IMG_0001.JPG", "IMG_0002.HEIC", "nen trong.png"] });
  console.log("3 ảnh:", Date.now() - t, "ms");
  assert.equal(r.err, null);
  assert.equal(r.images.length, 3);
  stamped = r.data.photos.map((x) => x.path);
  for (const x of r.data.photos.slice(0, 2)) assert.deepEqual([x.width, x.height], [1536, 2048]);
  const exif = execFileSync("python3", ["-c", "import sys;from PIL import Image\nfor p in sys.argv[1:]:\n i=Image.open(p);print(len(i.getexif()),*i.convert('RGB').getpixel((20,20)))", ...stamped]).toString().trim().split("\n").map((l) => l.split(" ").map(Number));
  for (const [n, red, green] of exif.slice(0, 2)) { assert.equal(n, 0); assert.ok(red > 180 && green < 90, "sai chiều ảnh"); }
  assert.ok(exif[2][1] > 240, "nền trong phải thành trắng");
  assert.ok(sum.equals(readFileSync(join(inbox, "IMG_0001.JPG"))));
  const again = (await call("apply_watermark", { files: ["IMG_0001.JPG"], position: "top-left" })).data.photos[0].path;
  assert.match(again, /IMG_0001-2\.jpg$/);
  assert.match((await call("apply_watermark", { files: ["hong.jpg"] })).err, /Không mở được/);
  assert.match((await call("apply_watermark", { files: ["khong co.jpg"] })).err, /Không tìm thấy/);
});

test("hẹn giờ: đúng tham số, đúng giờ, không gửi hai lần", async () => {
  const at = local(26 * 3600_000);
  const d = (await call("save_draft", { message: "Dây đai mới về\r\nGiá tốt", photos: stamped.slice(0, 2), scheduled_at: at })).data;
  const d2 = (await call("save_draft", { id: d.id, message: "Dây đai mới về\nGọi shop nhé", photos: stamped.slice(0, 2), scheduled_at: at })).data;
  assert.equal(d2.revision, 2);
  assert.match((await call("schedule_post", { page: "Shop Thử", id: d.id, revision: 1 })).err, /khác bản 1/);
  assert.equal(posts().length, 0);
  const [a, b] = await Promise.all([call("schedule_post", { page: "Shop Thử", id: d.id, revision: 2 }), call("schedule_post", { page: "Shop Thử", id: d.id, revision: 2 })]);
  assert.equal([a, b].filter((x) => !x.err).length, 1);
  assert.equal(posts().length, 1);
  const f = posts()[0].f;
  assert.equal(f.message, "Dây đai mới về\nGọi shop nhé");
  assert.equal(+f.scheduled_publish_time * 1000, new Date(at).getTime());
  assert.equal(f.unpublished_content_type + f.published, "SCHEDULEDfalse");
  assert.ok(JSON.parse(f["attached_media[1]"]).media_fbid);
  const ph = calls.filter((c) => c.path.endsWith("/photos"));
  assert.ok(ph.every((c) => c.f.temporary === "true" && c.f.published === "false" && c.f.source.size > 10_000));
  assert.match((await call("save_draft", { id: d.id, message: "x", photos: [] })).err, /không sửa được/);
});

test("hủy bài hẹn, không đụng bài đã đăng", async () => {
  const s = (await call("list_scheduled")).data.posts;
  assert.equal(s.length, 1);
  assert.match((await call("cancel_post", { post_id: "111_1" })).err, /Không thấy bài/);
  assert.equal(calls.filter((c) => c.method === "DELETE").length, 0);
  assert.equal((await call("cancel_post", { post_id: s[0].post_id })).data.draft.status, "nháp");
  assert.equal((await call("list_scheduled")).data.posts.length, 0);
});

test("giờ sai và giờ quá gần, quá xa", async () => {
  assert.match((await call("save_draft", { message: "x", photos: [], scheduled_at: "2027-02-30T10:00" })).err, /không đúng/);
  for (const [ms, re] of [[5 * 60_000, /11 phút/], [31 * 86400_000, /30 ngày/]]) {
    const d = (await call("save_draft", { message: "x", photos: [], scheduled_at: local(ms) })).data;
    assert.match((await call("schedule_post", { page: "Shop Thử", id: d.id, revision: 1 })).err, re);
  }
  const d = (await call("save_draft", { message: "x", photos: [] })).data;
  assert.match((await call("schedule_post", { page: "Shop Thử", id: d.id, revision: 1 })).err, /chưa có giờ/);
});

test("lỗi Facebook: từ chối thì về nháp, mất mạng thì khóa lại", async () => {
  const d = (await call("save_draft", { message: "Bài lỗi", photos: [stamped[2]] })).data;
  const send = (x = {}) => call("schedule_post", { page: "Shop Thử", id: d.id, revision: 1, publish_now: true, ...x });
  const status = async () => (await call("list_drafts", { limit: 50 })).data.find((x) => x.id === d.id).status;
  mode = "expired"; assert.match((await send()).err, /kết nối lại/); assert.equal(await status(), "nháp");
  mode = "refuse"; assert.match((await send()).err, /Thiếu quyền/); assert.equal(await status(), "nháp");
  mode = "drop"; assert.match((await send()).err, /chưa rõ/); assert.match(await status(), /chưa rõ/);
  mode = "ok"; const n = posts().length;
  assert.match((await send()).err, /không đăng trùng/); assert.equal(posts().length, n);
  const r = await send({ checked_page: true });
  assert.equal(r.data.result, "Đã đăng"); assert.equal(posts().at(-1).f.published, undefined);
  assert.match((await send({ checked_page: true })).err, /đã đăng/);
});

test("dùng logo và khởi động lại vẫn giữ dữ liệu", async () => {
  await post("content/111", JSON.stringify({ everyPage: false, watermark: { mode: "logo", text: "", position: "top-right", opacity: 1, widthPercent: 30 }, voice: "v", footer: "", folder: join(root, "anh") }));
  await client.close(); await start();
  assert.equal((await call("status")).data.pages[0].connected, true);
  assert.equal((await call("apply_watermark", { files: ["IMG_0002.HEIC"] })).err, null);
  assert.equal((await call("recent_posts")).data.posts[0].message, "Bài cũ");
  assert.equal(readdirSync(join(root, "home")).filter((f) => /tmp|lock/.test(f)).length, 0);
});

let multi;
test("nhiều Page: phải nói rõ Page, Page mới không mang cài đặt của Page cũ", async () => {
  settingsUrl = (await call("open_settings")).data.url;
  await post("find", JSON.stringify({ appId: "123456789", appSecret: "a".repeat(32), userToken: "u".repeat(30) }));
  assert.match((await (await post("add", JSON.stringify({ ids: ["222x"] }))).json()).error, /Lấy lại/);
  assert.equal((await post("add", JSON.stringify({ ids: ["333"] }))).status, 200);
  const s = (await call("status")).data;
  assert.deepEqual(s.pages.map((p) => [p.name, p.watermark_ready, p.voice]), [["Shop Thử", true, "v"], ["Đai Thép Miền Nam", false, ""]]);
  assert.match((await call("apply_watermark", { files: ["IMG_0002.HEIC"] })).err, /Có 2 Page.*Hỏi người dùng/);
  assert.match((await call("save_draft", { message: "x", photos: [] })).err, /Có 2 Page/);
  assert.match((await call("apply_watermark", { page: "dai thep", files: ["IMG_0002.HEIC"] })).err, /watermark đang trống/);
  const wm = { mode: "text", text: "Đai Thép Miền Nam", position: "center", opacity: 1, widthPercent: 50 };
  assert.equal((await post("content/333", JSON.stringify({ watermark: wm, voice: "Trang trọng", footer: "HCM", folder: join(root, "anh"), everyPage: false }))).status, 200);
  assert.equal((await call("status")).data.pages[0].voice, "v");
  assert.equal((await post("content/999", JSON.stringify({ watermark: wm, voice: "", footer: "", folder: join(root, "anh"), everyPage: false }))).status, 400);
  multi = {
    a: (await call("apply_watermark", { page: "111", files: ["IMG_0002.HEIC"] })).data.photos[0].path,
    b: (await call("apply_watermark", { page: "đai thép", files: ["IMG_0002.HEIC"] })).data.photos[0].path,
  };
  assert.match(multi.a, /2 Da dong dau.Shop Thử.IMG_0002\.jpg$/); assert.match(multi.b, /Đai Thép Miền Nam.IMG_0002\.jpg$/);
});

test("nhiều Page: chặn nhầm ảnh, nhầm Page, và dùng đúng token", async () => {
  const at = local(30 * 3600_000);
  assert.match((await call("save_draft", { page: "333", message: "x", photos: [multi.a] })).err, /watermark của Page "Shop Thử"/);
  const a = (await call("save_draft", { page: "111", message: "Bài A", photos: [multi.a], scheduled_at: at })).data;
  const b = (await call("save_draft", { page: "333", message: "Bài B", photos: [multi.b], scheduled_at: at })).data;
  const n = posts().length;
  assert.match((await call("schedule_post", { page: "Shop Thử", id: b.id, revision: 1 })).err, /dành cho Page "Đai Thép Miền Nam"/);
  assert.equal(posts().length, n);
  for (const [d, page] of [[a, "Shop Thử"], [b, "Đai Thép Miền Nam"]]) assert.equal((await call("schedule_post", { page, id: d.id, revision: 1 })).data.page, page);
  assert.deepEqual(posts().slice(n).map((c) => [c.path, c.f.access_token, c.f.message]), [["/v/111/feed", TOKEN, "Bài A"], ["/v/333/feed", TOKEN2, "Bài B"]]);
  assert.deepEqual((await call("list_inbox")).data.photos.find((p) => p.name === "IMG_0002.HEIC").used_for.sort(), ["Shop Thử", "Đai Thép Miền Nam"].sort());
});

test("nhiều Page: xem gộp, một Page lỗi không che Page kia, hủy đúng Page", async () => {
  const all = (await call("list_scheduled")).data;
  assert.deepEqual(all.posts.map((p) => p.page).sort(), ["Shop Thử", "Đai Thép Miền Nam"].sort());
  assert.equal((await call("list_scheduled", { page: "mien nam" })).data.posts.length, 1);
  mode = "expired2";
  const part = (await call("list_scheduled")).data;
  assert.equal(part.posts.length, 1); assert.equal(part.pages_failed[0].page, "Đai Thép Miền Nam");
  const idB = all.posts.find((p) => p.page !== "Shop Thử").post_id;
  assert.match((await call("cancel_post", { post_id: idB })).err, /Không kiểm tra được Page "Đai Thép Miền Nam"/);
  mode = "ok";
  assert.equal((await call("cancel_post", { post_id: idB })).data.page, "Đai Thép Miền Nam");
  assert.deepEqual((await call("list_scheduled")).data.posts.map((p) => p.page), ["Shop Thử"]);
});

test("đổi Page của bản nháp thì phải duyệt lại; gỡ Page thì không đăng được", async () => {
  const d = (await call("save_draft", { page: "111", message: "Chung", photos: [] })).data;
  await call("save_draft", { id: d.id, page: "333", message: "Chung", photos: [] });
  assert.match((await call("schedule_post", { page: "333", id: d.id, revision: 1, publish_now: true })).err, /khác bản 1/);
  assert.equal((await post("remove/333", "{}")).status, 200);
  assert.match((await call("schedule_post", { page: "Shop Thử", id: d.id, revision: 2, publish_now: true })).err, /Không có Page/);
  assert.ok(!readdirSync(join(root, "home")).includes("token-333"));
  assert.equal((await call("status")).data.pages.length, 1);
});

test("đọc được cấu hình của bản 0.1", async () => {
  await client.close();
  writeFileSync(join(root, "home", "settings.json"), JSON.stringify({ folder: join(root, "anh"), page: { id: "111", name: "Shop Thử" }, watermark: { mode: "text", text: "Cũ", position: "center", opacity: 1, widthPercent: 40 }, voice: "giọng cũ", footer: "f" }));
  await start();
  const p = (await call("status")).data.pages[0];
  assert.deepEqual([p.name, p.watermark.text, p.voice, p.footer], ["Shop Thử", "Cũ", "giọng cũ", "f"]);
});
