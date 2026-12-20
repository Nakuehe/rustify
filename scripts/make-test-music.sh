#!/usr/bin/env bash
# Tạo vài bài nhạc test (sine tone) để dùng thử Rustify.
# Cần ffmpeg trong PATH. Chạy: bash scripts/make-test-music.sh
set -euo pipefail
cd "$(dirname "$0")/.."
FF=$(command -v ffmpeg || echo "")
[ -z "$FF" ] && { echo "Cần cài ffmpeg"; exit 1; }

M=test-music
mkdir -p "$M/Tối Mumbai" "$M/Bình Minh"

$FF -y -f lavfi -i "gradients=s=600x600:c0=0x1db954:c1=0x191414:speed=0.02" -frames:v 1 /tmp/rustify_cover1.png
$FF -y -f lavfi -i "gradients=s=600x600:c0=0x8e44ad:c1=0xf39c12:speed=0.02" -frames:v 1 "$M/Bình Minh/cover.jpg"

gen() { # freq dur title album track artist out
  $FF -y -f lavfi -i "sine=frequency=$1:duration=$2" \
    -metadata title="$3" -metadata artist="$6" -metadata album="$4" \
    -metadata track="$5" -metadata date=2024 -metadata genre="Test Pop" \
    -codec:a libmp3lame -q:a 4 "/tmp/rustify_$7.mp3"
}
embed() { # in.mp3 out.mp3 (nhúng cover)
  $FF -y -i "$1" -i /tmp/rustify_cover1.png -map 0:a -map 1:v -c:a copy -c:v png \
    -id3v2_version 3 -metadata:s:v title="Album front cover" "$2"
}

gen 440 25 "Ánh sao chiều"    "Tối Mumbai" "1/3" "Naku"          a1
gen 523 30 "Mưa rơi trên phố" "Tối Mumbai" "2/3" "Naku"          a2
gen 349 22 "Ký ức nhạt"       "Tối Mumbai" "3/3" "Naku"          a3
gen 392 20 "Chào ngày mới"    "Bình Minh"  "1/2" "Naku & Band"   b1
gen 466 24 "Cà phê sáng"      "Bình Minh"  "2/2" "Naku & Band"   b2
gen 220 15 "Bản hòa tấu"      "Bình Minh"  "3/2" "Naku & Band"   b3

embed /tmp/rustify_a1.mp3 "$M/Tối Mumbai/01 - Ánh sao chiều.mp3"
embed /tmp/rustify_a2.mp3 "$M/Tối Mumbai/02 - Mưa rơi trên phố.mp3"
embed /tmp/rustify_a3.mp3 "$M/Tối Mumbai/03 - Ký ức nhạt.mp3"
cp /tmp/rustify_b1.mp3 "$M/Bình Minh/01 - Chào ngày mới.mp3"
cp /tmp/rustify_b2.mp3 "$M/Bình Minh/02 - Cà phê sáng.mp3"
$FF -y -i /tmp/rustify_b3.mp3 -codec:a flac "$M/Bình Minh/03 - Bản hòa tấu FLAC.flac"
rm -f /tmp/rustify_a*.mp3 /tmp/rustify_b*.mp3 /tmp/rustify_cover1.png

echo "Xong: $M/ — chạy MUSIC_DIR=\$PWD/test-music cargo run để nghe thử"