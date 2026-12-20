# Rustify 🎵

Web nghe nhạc kiểu Spotify, viết bằng **Rust**, phát nhạc từ thư viện local trên máy bạn.
Không tài khoản, không cloud — nhạc của bạn chạy trên máy bạn.

## Chạy

```bash
cd ~/hermes/rustify
cargo run
```

Mở trình duyệt: http://localhost:3000

## Cấu hình (biến môi trường)

| Biến | Mặc định | Ý nghĩa |
|------|----------|---------|
| `MUSIC_DIR` | `~/Music` | Thư mục chứa nhạc (quét đệ quy) |
| `PORT` | `3000` | Cổng web |
| `PLAYLISTS_FILE` | `playlists.json` | File lưu playlist |

Ví dụ chạy với thư viện riêng:

```bash
MUSIC_DIR=~/Nhạc PORT=8080 cargo run
```

## Định dạng hỗ trợ

MP3, FLAC, M4A/MP4, AAC, OGG/OPUS, WAV, AIFF, WMA, M4B…

- Tên bài / ca sĩ / album / số track / năm / ảnh bìa đọc từ tag (ID3, Vorbis Comments…).
- Ảnh bìa: ảnh nhúng trong tag → file `cover.jpg`/`folder.jpg`… cùng folder → hình note nhạc mặc định.
- Bài chưa có tag sẽ hiển thị theo tên file.

## Tính năng

- Quét thư viện lúc khởi động + nút "⟳ Quét lại thư viện".
- Trang chủ: lưới album + danh sách tất cả bài hát.
- Tìm kiếm (gõ không dấu vẫn khớp có dấu).
- Playlist: tạo, thêm bài (nút ＋ khi hover vào bài hát), xóa; lưu vào `playlists.json`.
- Player: phát/dừng, bài trước/sau, tua, âm lượng, shuffle, lặp (tắt/tất cả/một bài), phím **Space**.
- Phát được ngay cả khi tua (HTTP Range requests).

## Build bản release

```bash
cargo build --release
./target/release/rustify
```