# Kết nối Facebook Page

Giao diện của Meta hay đổi tên mục. Nếu họ không thấy mục nào, nhờ họ tả hoặc chụp màn hình (che App Secret và token) thay vì đoán.

## Cần có

- Tài khoản Facebook có quyền tạo nội dung trên Page.
- Page thuộc công ty thì công ty phải đồng ý cho app truy cập.
- Node.js 20 trở lên trên máy chạy Claude Desktop.

## Các bước

1. Vào https://developers.facebook.com/apps, tạo app mới. Chọn use case quản lý Page ("Manage everything on your Page").
2. Trong use case đó, thêm các quyền: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`.
3. Người tạo app không phải người đăng bài: thêm tài khoản của người đăng bài vào mục App roles, và người đó phải chấp nhận lời mời.
4. Vào App settings › Basic, lấy App ID và App Secret, dán vào trang cài đặt.
5. Trên trang cài đặt, bấm "Mở trang lấy token" (hoặc vào https://developers.facebook.com/tools/explorer), đăng nhập bằng tài khoản có quyền trên Page. Chọn đúng app, chọn User Token, thêm ba quyền trên, bấm Generate Access Token và chọn Page khi được hỏi.
6. Dán token vào trang cài đặt ngay, vì token này chỉ sống một thời gian ngắn. Bấm "Lấy danh sách Page", đánh dấu các Page cần dùng, bấm "Kết nối các Page đã chọn".

Công cụ đổi token ngắn hạn thành token của Page không có ngày hết hạn. Token vẫn mất hiệu lực khi đổi mật khẩu Facebook, mất quyền trên Page hoặc gỡ app; khi đó làm lại bước 5 và 6.

App chỉ phục vụ người có vai trò trên app thì dùng Standard Access, không cần App Review.

## Nhiều Page

- Các Page cùng một tài khoản quản lý: ở bước 5 chọn tất cả Page cần dùng trong hộp thoại cấp quyền, rồi đánh dấu một lượt ở bước 6. Một app Meta là đủ.
- Page do tài khoản Facebook khác quản lý: người đó cần vai trò trên app, rồi làm lại bước 5 và 6 bằng tài khoản đó. Page đã kết nối trước không bị ảnh hưởng.
- Thêm Page sau này: làm lại bước 5 và 6. Chọn lại Page cũ chỉ thay token, giữ nguyên watermark và giọng văn.

## Kiểm tra lần đầu

Hẹn một bài thử có ảnh cách hiện tại khoảng 15 phút. Khi bài lên, mở Page bằng một tài khoản Facebook **không** có vai trò trên app. Tài khoản đó không thấy bài nghĩa là app còn ở chế độ thử nghiệm: chuyển app sang Live/Published trong bảng điều khiển của Meta rồi thử bài mới.

## Lỗi thường gặp

| Hiện tượng | Cách xử lý |
| --- | --- |
| Danh sách Page trống | Tạo lại token và nhớ chọn Page trong hộp thoại cấp quyền. Page nằm trong Business thì thêm quyền `business_management` |
| Page bị mờ, "chưa có quyền đăng bài" | Quản trị viên Page cấp quyền tạo nội dung |
| Mã 190 | Token của Page đó hết hiệu lực: làm lại bước 5 và 6 |
| Mã 200 hoặc 10 | Token thiếu `pages_manage_posts`, hoặc tài khoản mất vai trò |
| Báo cần `appsecret_proof` | Tắt "Require App Secret" trong App settings › Advanced |
