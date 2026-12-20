# Rustify — thiết kế (đã duyệt qua chat, 2026-12-20)

## Intent
Web app nghe nhạc cá nhân kiểu Spotify, viết bằng Rust, chạy bằng `cargo run`, phát nhạc từ thư viện nhạc local trên máy người dùng.

## Goals
- Phát MP3/FLAC/M4A/OGG/OPUS/WAV/AIFF… từ một thư viện nhạc local (quét đệ quy, đọc tag ID3/Vorbis: tên, ca sĩ, album, số track, năm, ảnh bìa).
- UI tối màu kiểu Spotify: sidebar (nav + playlists), lưới album, danh sách bài, thanh player cố định.
- Player: play/pause, prev/next, seek (Range requests — tua được), volume, shuffle, repeat (off/all/one), phím Space.
- Playlist: tạo/xóa, thêm bài vào playlist (lưu `playlists.json`).
- Tìm kiếm theo tên bài/ca sĩ/album (không dấu cũng khớp được).
- Ảnh bìa: ảnh trong tag → file cover trong folder album → SVG placeholder.

## Non-goals
- Không đăng nhập/tài khoản, không multi-user.
- Không stream từ dịch vụ bên ngoài (Spotify/YouTube API).
- Không sync đa thiết bị, không mobile app.

## Approach đã chọn
Backend Rust single-binary: **axum 0.8 + lofty 0.26 + rust-embed 8**, frontend HTML/CSS/JS thuần đóng gói vào binary.
Loại bỏ: (a) dùng API Spotify/YouTube — cần key/OAuth, phụ thuộc bên ngoài, dễ hỏng; (b) framework JS (React/Vue) — thừa cho một trang; (c) ServeDir từ tower-http — rust-embed cho binary gọn hơn.

## Kiến trúc
- Quét thư viện lúc khởi động; `MUSIC_DIR` (mặc định `~/Music`), `PORT` (mặc định 3000), `PLAYLISTS_FILE` (mặc định `playlists.json`). Bind 127.0.0.1.
- ID bài hát = FNV-1a 64 của đường dẫn (hex) — ổn định qua rescan nên playlist không bị hỏng.
- API:
  - `GET /api/songs` — toàn bộ thư viện (JSON, không lộ đường dẫn file)
  - `POST /api/rescan` — quét lại
  - `GET/POST /api/playlists`, `DELETE /api/playlists/{name}`
  - `GET /stream/{id}` — audio, hỗ trợ `Range` (206 Partial Content)
  - `GET /cover/{id}` — ảnh bìa (tag → folder → placeholder)
- Playlist lưu một file JSON duy nhất; ID bài trong playlist trỏ theo id ổn định ở trên, bài đã xóa khỏi thư viện được lọc bỏ khi hiển thị.

## Đã quyết (builder không cần hỏi lại)
- UI tiếng Việt. Cổng 3000, chỉ bind localhost.
- Sắp xếp mặc định theo album → track → tên bài.

## Việc để builder
- Chi tiết CSS/UI, xử lý lỗi (file mất khỏi disk, tag lỗi), smoke test bằng curl + trình duyệt.