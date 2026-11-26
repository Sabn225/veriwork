# Cập nhật: 16 ngôn ngữ, phông chữ mới, đăng ký tài khoản và xác minh danh tính

## Chạy thử trên máy

1. Chép đè thư mục `src/`, `scripts/` và hai file `.env.example`, `CHANGES-ACCOUNTS-I18N.md` vào dự án. Không cần cài thêm thư viện.
2. Thêm dòng `.data/` vào `.gitignore`. Đây là nơi chứa dữ liệu tài khoản.
3. `npm run dev`, mở `/signup`.
4. Mã xác minh email và liên kết đặt lại mật khẩu được **in ra terminal** (chưa gửi email thật).
5. Duyệt hồ sơ KYC (chạy ở thư mục gốc dự án):

```
node scripts/kyc-review.mjs list
node scripts/kyc-review.mjs show nguoidung@example.com
node scripts/kyc-review.mjs export nguoidung@example.com <thư-mục-trống>
node scripts/kyc-review.mjs approve nguoidung@example.com
node scripts/kyc-review.mjs changes nguoidung@example.com "Ảnh mặt sau bị mờ"
node scripts/kyc-review.mjs reject  nguoidung@example.com "Lý do"
```

Nếu dùng `.env.local` thì thêm `--env-file=.env.local` ngay sau `node`. Xóa các file đã `export` sau khi duyệt.

## Ngôn ngữ

Anh, Việt, Trung giản thể, Tây Ban Nha, Hindi, Ả Rập (phải sang trái), Bồ Đào Nha, Pháp, Nga, Indonesia, Đức, Nhật, Hàn, Thổ Nhĩ Kỳ, Ý, Thái.

| Phần | Anh, Việt | 14 ngôn ngữ mới |
|---|---|---|
| Trang công khai (gồm dự án mẫu), đăng nhập, đăng ký, KYC, khung ứng dụng và menu | Đầy đủ | Đã dịch |
| Dashboard, hồ sơ, điểm tin cậy, dự án, dịch vụ, cài đặt, các màn hình tiền | Đầy đủ | **Hiển thị tiếng Anh** |

- Bản dịch 14 ngôn ngữ do AI thực hiện, **chưa có người bản ngữ rà soát**.
- Danh sách ngôn ngữ: `src/lib/languages.js`. Bản dịch: `src/lib/locales/<mã>.js`, chỉ tải khi được chọn.

## Phông chữ

Source Sans 3 (có đủ tiếng Việt và Cyrillic), giảm độ đậm tiêu đề từ 800 xuống 700. Tiếng Trung, Nhật, Hàn, Ả Rập, Hindi, Thái dùng Noto tương ứng.
Muốn đổi phông: sửa thẻ `<link>` trong `src/app/layout.jsx` và biến `--font` (kèm `font-size-adjust`) trong `src/app/globals.css`.

## Đăng ký tài khoản

`/signup` → chọn **Freelancer** hoặc **Doanh nghiệp** → tạo tài khoản → mã xác minh email → hoàn tất hồ sơ (lưu từng bước, quay lại làm tiếp được).

| Freelancer | Doanh nghiệp |
|---|---|
| Hồ sơ nghề nghiệp | Thông tin doanh nghiệp, mã số thuế |
| Thông tin cá nhân (đủ 18 tuổi) | Danh tính người đại diện |
| Danh tính: giấy tờ và ảnh chân dung | Giấy đăng ký kinh doanh, giấy ủy quyền (nếu cần) |
| Nhận tiền: ngân hàng, PayPal, Payoneer (BTC mặc định tắt) | Thanh toán: chuyển khoản, thẻ, PayPal và thông tin hóa đơn |
| Xem lại và gửi duyệt | Xem lại và gửi duyệt |

- Người dùng Việt Nam: CCCD (12 số) hoặc hộ chiếu. Nước khác: hộ chiếu, thẻ căn cước hoặc bằng lái.
- Tên chủ tài khoản ngân hàng phải khớp tên trên giấy tờ.
- **Không thu số thẻ hay CVV.** Lựa chọn "thẻ" chỉ ghi nhận mong muốn; việc thu tiền phải làm qua cổng thanh toán được cấp phép.
- Phải đồng ý riêng về dữ liệu nhạy cảm trước khi nhập và tải giấy tờ.
- Danh sách ngân hàng và danh sách quốc gia bị chặn BTC/PayPal (`src/lib/accounts/rules.js`) cần đối chiếu lại với nguồn chính thức.

## Bảo mật đã làm

Mật khẩu băm scrypt; số giấy tờ, thông tin nhận tiền và file tải lên mã hóa AES-256-GCM; file tải lên không được trả lại trình duyệt; cookie HttpOnly, SameSite=Lax; kiểm tra cùng nguồn; giới hạn số lần thử; kiểm tra loại file theo nội dung (JPG, PNG; PDF cho giấy tờ doanh nghiệp; tối đa 5 MB).

## Bắt buộc trước khi mở cho người dùng thật

1. **Email thật:** nối dịch vụ gửi mail tại `src/lib/server/mailer.js`. Khi chạy production mà chưa nối, đăng ký sẽ báo lỗi.
2. **Cơ sở dữ liệu:** kho lưu bằng file chỉ dùng cho **một** máy chủ có ổ đĩa bền. Không chạy được trên Vercel, Netlify hay nhiều instance. Cần viết kho database với cùng các hàm trong `src/lib/server/store.js`.
3. **Cấu hình:** `AUTH_ENCRYPTION_KEY`, `AUTH_STORE`, `APP_ORIGIN`, `AUTH_MAILER` (xem `.env.example`). Chạy sau HTTPS.
4. **Điều khoản và Chính sách bảo mật:** ô đồng ý lúc đăng ký nhắc tới hai văn bản này nhưng **trang chưa tồn tại**.
5. **Pháp lý:** nhờ luật sư rà soát việc thu thập CCCD, thời hạn lưu trữ, nội dung đồng ý, và BTC nếu muốn bật.
6. **KYC tự động** (nên làm): hiện duyệt tay, chưa đối chiếu khuôn mặt, chưa chống giả mạo giấy tờ, chưa xác minh số điện thoại. Có thể cân nhắc VNPT eKYC, FPT.AI hoặc Sumsub.
7. **Phân quyền:** menu ẩn theo vai trò **không phải** kiểm soát truy cập. Dữ liệu và lời chào trong khu làm việc vẫn là dữ liệu mẫu (có thông báo trên màn hình).

## Đã kiểm tra

- Build production thành công; 175/175 kiểm thử (tài khoản và phần tài chính).
- Trên Chrome: đăng ký đến duyệt hồ sơ cho cả hai vai trò (gồm tiếng Ả Rập, tiếng Nhật trên khổ di động), đặt lại và đổi mật khẩu, xóa tài khoản, đổi đủ 16 ngôn ngữ.
- Chạy thử trong một khung Next.js riêng vì bản mã nhận được không có `package.json` và `public/`.
- **Chưa kiểm tra:** dịch vụ email thật, hosting thật, Safari/iOS và thiết bị thật, `package.json` của dự án gốc.
