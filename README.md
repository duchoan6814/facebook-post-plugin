# Đăng bài Facebook

Plugin Claude cho người bán hàng: đưa ảnh sản phẩm, nhận ảnh đã đóng watermark và nội dung bài, duyệt xong thì đăng hoặc hẹn giờ lên một hoặc nhiều Facebook Page.

## Cài đặt

1. Cài Node.js 20 trở lên trên máy chạy Claude Desktop.
2. Trong Claude: Plugins › Add › Upload plugin, chọn file plugin.
3. Mở một phiên Cowork chạy trên máy đó, gõ "cài đặt đăng bài".

MCP server cục bộ không chạy ở chat thường.

## Dùng

- "Làm bài cho ảnh mới"
- "Hẹn bài này 8 giờ tối mai"
- "Tuần này có bài nào sắp đăng?"
- "Hủy bài hẹn ngày mai"
- "Đăng sản phẩm này lên cả hai Page"

## Dữ liệu

- Ảnh: `Pictures/Dang bai Facebook`, đổi được trong cài đặt. Có nhiều Page thì ảnh đã đóng dấu nằm trong thư mục con theo tên Page. Ảnh gốc không bị sửa; ảnh đã đóng dấu không còn thông tin vị trí GPS.
- Cấu hình và bản nháp: `~/.dang-bai-facebook`.
- Mỗi Page có token, watermark, giọng văn và thông tin cuối bài riêng. Token của Page: Keychain trên macOS, mã hóa DPAPI trên Windows. Nếu kho đó không dùng được, token nằm trong một file chỉ tài khoản máy đọc được, và trang cài đặt sẽ báo.
- Plugin chỉ gửi dữ liệu tới Graph API của Facebook. Nội dung và ảnh xem trước cũng đi qua Claude.

## Phát triển

Mã nguồn ở `server-src`, bản đã đóng gói ở `server`.

    cd server-src
    npm install
    npm test        # cần Python với Pillow và pillow-heif để tạo ảnh mẫu
    npm run check

`src/publish.ts`, `src/image.ts`, `src/graph.ts` và `src/store.ts` không phụ thuộc MCP, nên dùng lại được ở nơi khác. Phiên bản Graph API nằm ở đầu `src/graph.ts`.

Đừng tạo thư mục `bin/` ở gốc: Cowork sẽ từ chối cài.

Thư viện chính: Model Context Protocol SDK, Jimp, resvg-wasm, heic-decode (libheif, giấy phép LGPL). Phông Be Vietnam Pro theo giấy phép OFL.
