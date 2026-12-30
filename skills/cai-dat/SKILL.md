---
name: cai-dat
description: Cài đặt công cụ đăng bài Facebook - kết nối một hoặc nhiều Page, thêm hay gỡ Page, đổi logo hoặc chữ watermark, giọng văn, thông tin cuối bài, thư mục ảnh; sửa lỗi kết nối. Dùng khi người dùng nói "cài đặt đăng bài", "hướng dẫn kết nối Page", "kết nối Facebook", "thêm Page", "gỡ Page", "đổi watermark", "đổi logo", "đổi giọng văn", hoặc khi công cụ báo hết hiệu lực kết nối hay thiếu quyền.
---

# Cài đặt công cụ đăng bài

1. Gọi `status` để biết phần nào đã xong, chỉ hướng dẫn phần còn thiếu.
2. Gọi `open_settings`. Nếu `opened` là false, đưa đường dẫn trả về để họ tự mở trên chính máy đó.
3. Watermark, giọng văn, thông tin cuối bài: họ tự điền trên trang và xem thử ngay ở đó. Có nhiều Page thì chọn Page ở ô "Đang chỉnh cho Page" rồi lưu từng Page. Page thêm sau bắt đầu trống, để không mang nhầm logo hay số điện thoại của Page khác; muốn giống nhau thì đánh dấu "Áp dụng ... cho mọi Page".
4. Kết nối Page: đọc `references/ket-noi-page.md` và dẫn từng bước, mỗi lần một bước, chờ họ làm xong. Phần này cần làm một lần, hợp với người rành kỹ thuật.
5. Gỡ Page: làm trên trang cài đặt. Bài đã hẹn vẫn nằm trên Facebook và vẫn sẽ đăng; muốn bỏ thì hủy các bài đó trước khi gỡ.
6. Họ báo đã xong thì gọi lại `status`, đọc tên từng Page và nói Page nào còn thiếu gì.

**Không bao giờ nhận App Secret hay token qua chat.** Nếu họ lỡ dán vào chat, đừng nhắc lại giá trị đó, bảo họ tạo lại App Secret hoặc token mới, rồi nhập trên trang cài đặt.
