import { existsSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import decodeHeic from "heic-decode";
import { Jimp, JimpMime } from "jimp";
import { addStamp, DATA_DIR, getFolders, logoPath, UserError, type Page, type Position, type Watermark } from "./store.ts";

const ASSETS = join(dirname(fileURLToPath(import.meta.url)), "assets");
const MAX_EDGE = 2048;
type Image = Awaited<ReturnType<typeof Jimp.read>>;

export const IMAGE_EXT = new Set([".jpg", ".jpeg", ".png", ".heic", ".heif"]);

let font: Promise<Uint8Array> | undefined;
const loadFont = () => (font ??= (async () => {
  await initWasm(await readFile(join(ASSETS, "resvg.wasm")));
  return new Uint8Array(await readFile(join(ASSETS, "BeVietnamPro-SemiBold.ttf")));
})());

const isHeic = (b: Buffer) => b.toString("latin1", 4, 8) === "ftyp" && /^(hei[cmxs]|hev[cmxs]|mif1|msf1)/.test(b.toString("latin1", 8, 12));

export async function decode(buf: Buffer, name: string): Promise<Image> {
  try {
    if (isHeic(buf)) {
      const { width, height, data } = await decodeHeic({ buffer: buf });
      return Jimp.fromBitmap({ width, height, data: Buffer.from(data) }) as unknown as Image;
    }
    return await Jimp.read(buf, { "image/jpeg": { maxMemoryUsageInMB: 1536, maxResolutionInMP: 220 } } as never);
  } catch {
    throw new UserError(`Không mở được ảnh ${name}. Công cụ nhận ảnh JPG, PNG và HEIC.`);
  }
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

async function textMark(text: string, width: number): Promise<Image> {
  const fontBuffer = await loadFont();
  // Viền tối mờ quanh chữ trắng để đọc được trên cả nền sáng lẫn nền tối.
  const svg = (box: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" ${box}><text x="0" y="0" font-family="Be Vietnam Pro" font-size="100" fill="#fff" stroke="#000" stroke-opacity="0.55" stroke-width="9" stroke-linejoin="round" paint-order="stroke">${esc(text)}</text></svg>`;
  const options = { font: { fontBuffers: [fontBuffer], defaultFontFamily: "Be Vietnam Pro" } };
  const bbox = new Resvg(svg('width="10" height="10"'), options).getBBox();
  if (!bbox || bbox.width < 1) throw new UserError("Chữ watermark đang trống hoặc chỉ có ký tự không vẽ được.");
  const pad = 8;
  const view = `viewBox="${bbox.x - pad} ${bbox.y - pad} ${bbox.width + 2 * pad} ${bbox.height + 2 * pad}" width="${bbox.width + 2 * pad}" height="${bbox.height + 2 * pad}"`;
  const png = new Resvg(svg(view), { ...options, fitTo: { mode: "width", value: width } }).render().asPng();
  return Jimp.read(Buffer.from(png));
}

async function logoMark(key: string, width: number, maxHeight: number): Promise<Image> {
  if (!existsSync(logoPath(key))) throw new UserError("Chưa có logo. Mở trang cài đặt để tải logo lên.");
  const logo = await Jimp.read(await readFile(logoPath(key)));
  const scale = Math.min(width / logo.width, maxHeight / logo.height);
  return logo.resize({ w: Math.max(1, Math.round(logo.width * scale)), h: Math.max(1, Math.round(logo.height * scale)) }) as Image;
}

export async function stamp(photo: Image, wm: Watermark, key: string): Promise<Image> {
  if (Math.max(photo.width, photo.height) > MAX_EDGE) photo.scaleToFit({ w: MAX_EDGE, h: MAX_EDGE });
  // Ảnh PNG nền trong suốt sẽ thành nền đen khi lưu JPG, nên lót nền trắng.
  const base = new Jimp({ width: photo.width, height: photo.height, color: 0xffffffff }) as unknown as Image;
  base.composite(photo, 0, 0);
  const width = Math.round((base.width * wm.widthPercent) / 100);
  const mark = wm.mode === "logo" ? await logoMark(key, width, base.height * 0.25) : await textMark(wm.text, width);
  const gap = Math.round(Math.min(base.width, base.height) * 0.03);
  const [x, y] = place(wm.position, base.width - mark.width, base.height - mark.height, gap);
  base.composite(mark, x, y, { opacitySource: wm.opacity });
  return base;
}

function place(p: Position, freeX: number, freeY: number, gap: number): [number, number] {
  if (p === "center") return [Math.round(freeX / 2), Math.round(freeY / 2)];
  return [p.endsWith("left") ? gap : freeX - gap, p.startsWith("top") ? gap : freeY - gap].map((v) => Math.max(0, Math.round(v))) as [number, number];
}

export async function toPreview(img: Image, edge = 900): Promise<string> {
  const small = img.clone() as Image;
  if (Math.max(small.width, small.height) > edge) small.scaleToFit({ w: edge, h: edge });
  return (await small.getBuffer(JimpMime.jpeg, { quality: 78 })).toString("base64");
}

/** Tên file trong thư mục "1 Anh moi", hoặc đường dẫn đầy đủ tới một ảnh trên máy. */
export async function resolvePhoto(file: string): Promise<string> {
  const { inbox } = await getFolders();
  const path = file === basename(file) ? join(inbox, file) : file;
  if (!IMAGE_EXT.has(extname(path).toLowerCase())) throw new UserError(`${basename(path)} không phải ảnh JPG, PNG hay HEIC.`);
  const info = await stat(path).catch(() => null);
  if (!info?.isFile()) throw new UserError(`Không tìm thấy ảnh ${file}.`);
  return path;
}

export async function stampFile(file: string, wm: Watermark, page: Page | null) {
  const source = await resolvePhoto(file);
  const out = await stamp(await decode(await readFile(source), basename(source)), wm, page?.id ?? "default");
  const { done } = await getFolders(page);
  const stem = basename(source, extname(source));
  const data = await out.getBuffer(JimpMime.jpeg, { quality: 90 });
  for (let n = 1; ; n++) {
    const path = join(done, `${stem}${n > 1 ? `-${n}` : ""}.jpg`);
    try {
      await writeFile(path, data, { flag: "wx" });
      await addStamp(path, page?.id ?? "", source);
      return { source, path, width: out.width, height: out.height, preview: await toPreview(out) };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
  }
}

export async function saveLogo(key: string, buf: Buffer) {
  const logo = await decode(buf, "logo");
  if (Math.max(logo.width, logo.height) > 1600) logo.scaleToFit({ w: 1600, h: 1600 });
  await mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
  await writeFile(logoPath(key), await logo.getBuffer(JimpMime.png), { mode: 0o600 });
}
