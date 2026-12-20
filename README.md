# LiquidTube

Ứng dụng xem YouTube **không quảng cáo** trên Android với giao diện phong cách **Apple Liquid Glass**, sử dụng lõi trích xuất mã nguồn mở **NewPipeExtractor** và trình phát **Media3 ExoPlayer**.

## Tính năng chính
- **Không quảng cáo & không cần API Key:** Lấy trực tiếp Thịnh hành, Tìm kiếm, thông tin kênh và luồng phát từ YouTube qua `NewPipeExtractor`.
- **Phát native 1080p & Livestream HLS:** Tự ghép luồng hình + tiếng (`MergingMediaSource`), tự động chuyển sang luồng dự phòng `360p/720p` nếu luồng cao gặp lỗi.
- **Phát nền tắt màn hình:** Hỗ trợ `MediaSessionService`, thanh điều khiển ngoài màn hình khóa, `AudioFocus` và tự dừng khi rút tai nghe.
- **Giao diện Liquid Glass (Dark & Light):** Cuộn ẩn/hiện thông minh, Miniplayer góc phải dưới, tự ẩn nút điều khiển sau 3 giây, xoay ngang toàn màn hình thật, xử lý nút Back chuẩn Android và hỗ trợ Safe Area.
- **Lưu trữ cục bộ riêng tư:** Kênh đăng ký, video Đã lưu và Lịch sử xem lưu hoàn toàn trên thiết bị.

## Build từ mã nguồn
Yêu cầu: **JDK 21** và **Android SDK 35**.

```bash
./gradlew assembleDebug
# hoặc
./gradlew assembleRelease
```

## Phát hành qua GitHub Actions
Workflow [.github/workflows/build-apk.yml](.github/workflows/build-apk.yml) tự động build APK khi push lên `main`/`master` hoặc tạo tag `v*` (ví dụ `v1.0.0`).

Để bản Release luôn dùng **chữ ký cố định** khi phát hành cập nhật, thêm 4 GitHub Repository Secrets:
- `SIGNING_KEYSTORE_BASE64`: file `.jks`/`.keystore` mã hóa base64
- `SIGNING_STORE_PASSWORD`: mật khẩu keystore
- `SIGNING_KEY_ALIAS`: alias của key
- `SIGNING_KEY_PASSWORD`: mật khẩu key

*(Nếu chưa cấu hình Secrets, build vẫn tự fallback sang debug key để APK cài đặt được ngay.)*

## Giấy phép & Ghi nhận
Dự án phát hành theo giấy phép **GNU General Public License v3.0 (GPL-3.0)** — xem tệp [LICENSE](LICENSE).
Sử dụng thư viện mã nguồn mở [TeamNewPipe/NewPipeExtractor](https://github.com/TeamNewPipe/NewPipeExtractor) (GPL-3.0-or-later) và AndroidX Media3.
