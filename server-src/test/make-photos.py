import sys, os
from PIL import Image, ImageDraw, ImageFilter
import pillow_heif
out = sys.argv[1]; os.makedirs(out, exist_ok=True)
def scene(w, h):
    im = Image.new("RGB", (w, h), (196, 184, 166)); d = ImageDraw.Draw(im)
    for i in range(6): d.rectangle([0, i*h//6, w, i*h//6+h//60], fill=(120, 96, 70))
    d.rectangle([w*.25, h*.3, w*.75, h*.8], fill=(188, 140, 88)); d.rectangle([w*.47, h*.3, w*.53, h*.8], fill=(226, 208, 170))
    d.rectangle([0, 0, w*.06, h*.06], fill=(220, 30, 30))  # góc trên trái màu đỏ để kiểm tra chiều ảnh
    return im.filter(ImageFilter.GaussianBlur(2))
up = scene(3024, 4032)
ex = Image.Exif(); ex[0x0112] = 6; g = ex.get_ifd(0x8825); g[1]="N"; g[2]=(10.0,46.0,0.0); g[3]="E"; g[4]=(106.0,40.0,0.0)
up.rotate(90, expand=True).save(f"{out}/IMG_0001.JPG", quality=90, exif=ex)
pillow_heif.from_pillow(up).save(f"{out}/IMG_0002.HEIC", quality=80)
Image.new("RGBA", (900, 900), (0,0,0,0)).save(f"{out}/nen trong.png")
t = Image.new("RGBA", (600, 200), (0,0,0,0)); ImageDraw.Draw(t).ellipse([10,10,590,190], fill=(23,98,74,255)); t.save(f"{out}/../logo.png")
open(f"{out}/hong.jpg","w").write("khong phai anh")
