use std::{
    net::SocketAddr,
    path::{Path, PathBuf},
    sync::Arc,
};

use axum::{
    body::Body,
    extract::{Path as AxumPath, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use lofty::file::{AudioFile, TaggedFileExt};
use rust_embed::RustEmbed;
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncReadExt, AsyncSeekExt, SeekFrom};
use walkdir::WalkDir;

#[derive(RustEmbed)]
#[folder = "static/"]
struct Asset;

#[derive(Clone, Serialize)]
struct Song {
    id: String,
    title: String,
    artist: String,
    album: String,
    year: Option<u32>,
    track: Option<u32>,
    genre: Option<String>,
    duration: u32,
    #[serde(skip)]
    path: PathBuf,
}

#[derive(Clone, Deserialize, Serialize)]
struct Playlist {
    name: String,
    songs: Vec<String>,
}

#[derive(Deserialize)]
struct PlaylistInput {
    name: String,
    songs: Vec<String>,
}

struct AppState {
    music_dir: PathBuf,
    playlists_path: PathBuf,
    songs: tokio::sync::Mutex<Vec<Song>>,
    playlists: tokio::sync::Mutex<Vec<Playlist>>,
}

type Shared = Arc<AppState>;

const AUDIO_EXTS: &[&str] = &[
    "mp3", "flac", "m4a", "mp4", "aac", "ogg", "oga", "opus", "wav", "wma", "m4b", "aiff", "aif",
];

// ---------- library scanning ----------

/// Stable id from file path (FNV-1a 64) so playlists survive rescans.
fn song_id(path: &Path) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in path.to_string_lossy().as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{h:016x}")
}

fn scan_music(dir: &Path) -> Vec<Song> {
    let mut songs = Vec::new();
    if !dir.is_dir() {
        return songs;
    }
    for entry in WalkDir::new(dir)
        .into_iter()
        .filter_entry(|e| !e.file_name().to_string_lossy().starts_with('.'))
        .filter_map(|e| e.ok())
    {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let ext = path
            .extension()
            .and_then(|s| s.to_str())
            .map(|s| s.to_lowercase())
            .unwrap_or_default();
        if !AUDIO_EXTS.contains(&ext.as_str()) {
            continue;
        }

        let mut title = None;
        let mut artist = None;
        let mut album = None;
        let mut year = None;
        let mut track = None;
        let mut genre = None;
        let mut duration = 0u32;

        if let Ok(file) = lofty::read_from_path(path) {
            duration = file.properties().duration().as_secs() as u32;
            if let Some(tag) = file.primary_tag() {
                use lofty::tag::Accessor;
                title = tag.title().map(|s| s.trim().to_string());
                artist = tag.artist().map(|s| s.trim().to_string());
                album = tag.album().map(|s| s.trim().to_string());
                genre = tag.genre().map(|s| s.trim().to_string());
                track = tag.track();
                if let Some(d) = tag.date() {
                    let s = d.to_string();
                    year = s
                        .split(|c: char| !c.is_ascii_digit())
                        .next()
                        .and_then(|y| y.parse().ok());
                }
            }
        }

        let clean = |o: Option<String>| o.filter(|s| !s.is_empty());
        let stem = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Unknown")
            .to_string();

        songs.push(Song {
            id: song_id(path),
            title: clean(title).unwrap_or(stem),
            artist: clean(artist).unwrap_or_else(|| "Ca sĩ không rõ".into()),
            album: clean(album).unwrap_or_else(|| "Album không rõ".into()),
            year,
            track,
            genre: clean(genre),
            duration,
            path: path.to_path_buf(),
        });
    }
    songs.sort_by(|a, b| {
        a.album
            .to_lowercase()
            .cmp(&b.album.to_lowercase())
            .then(
                a.track
                    .unwrap_or(u32::MAX)
                    .cmp(&b.track.unwrap_or(u32::MAX)),
            )
            .then(a.title.to_lowercase().cmp(&b.title.to_lowercase()))
    });
    songs
}

// ---------- playlists storage ----------

fn load_playlists(path: &Path) -> Vec<Playlist> {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

async fn write_playlists_file(path: &Path, pls: &[Playlist]) {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            let _ = tokio::fs::create_dir_all(parent).await;
        }
    }
    if let Ok(json) = serde_json::to_string_pretty(pls) {
        let _ = tokio::fs::write(path, json).await;
    }
}

// ---------- helpers ----------

fn expand_tilde(p: PathBuf) -> PathBuf {
    let s = p.to_string_lossy().to_string();
    if s == "~" {
        if let Ok(home) = std::env::var("HOME") {
            return PathBuf::from(home);
        }
    }
    if let Some(rest) = s.strip_prefix("~/") {
        if let Ok(home) = std::env::var("HOME") {
            return Path::new(&home).join(rest);
        }
    }
    p
}

fn mime_for_path(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_lowercase())
        .as_deref()
    {
        Some("mp3") | Some("m4b") => "audio/mpeg",
        Some("flac") => "audio/flac",
        Some("m4a") | Some("mp4") => "audio/mp4",
        Some("aac") => "audio/aac",
        Some("ogg") | Some("oga") => "audio/ogg",
        Some("opus") => "audio/opus",
        Some("wav") => "audio/wav",
        Some("wma") => "audio/x-ms-wma",
        Some("aiff") | Some("aif") => "audio/aiff",
        _ => "application/octet-stream",
    }
}

fn parse_range(header: &str, total: u64) -> Option<(u64, u64)> {
    if total == 0 {
        return None;
    }
    let spec = header.trim().strip_prefix("bytes=")?.trim().to_string();
    let (s, e) = spec.split_once('-')?;
    let (start, end) = if s.trim().is_empty() {
        // suffix range: bytes=-N -> last N bytes
        let n: u64 = e.trim().parse().ok()?;
        (total.saturating_sub(n.saturating_sub(1)), total - 1)
    } else {
        let start = s.trim().parse().ok()?;
        let end = if e.trim().is_empty() {
            total - 1
        } else {
            e.trim().parse().ok()?
        };
        (start, end)
    };
    if start >= total || start > end {
        return None;
    }
    Some((start, end.min(total - 1)))
}

fn error_response(status: StatusCode, msg: &str) -> Response {
    (
        status,
        Json(serde_json::json!({ "error": msg })),
    )
        .into_response()
}

fn asset(path: &str, mime: &str) -> Response {
    match Asset::get(path) {
        Some(content) => Response::builder()
            .header(header::CONTENT_TYPE, mime)
            .body(Body::from(content.data.into_owned()))
            .unwrap(),
        None => error_response(StatusCode::NOT_FOUND, "Not found"),
    }
}

async fn find_song(st: &Shared, id: &str) -> Option<Song> {
    st.songs.lock().await.iter().find(|s| s.id == id).cloned()
}

// ---------- handlers ----------

async fn index() -> Response {
    asset("index.html", "text/html; charset=utf-8")
}

async fn style_css() -> Response {
    asset("style.css", "text/css; charset=utf-8")
}

async fn app_js() -> Response {
    asset("app.js", "application/javascript; charset=utf-8")
}

async fn list_songs(State(st): State<Shared>) -> Json<Vec<Song>> {
    Json(st.songs.lock().await.clone())
}

async fn rescan(State(st): State<Shared>) -> impl IntoResponse {
    let dir = st.music_dir.clone();
    let songs = tokio::task::spawn_blocking(move || scan_music(&dir))
        .await
        .unwrap_or_default();
    let count = songs.len();
    *st.songs.lock().await = songs;
    Json(serde_json::json!({ "ok": true, "count": count }))
}

async fn list_playlists(State(st): State<Shared>) -> Json<Vec<Playlist>> {
    Json(st.playlists.lock().await.clone())
}

async fn save_playlist(
    State(st): State<Shared>,
    Json(input): Json<PlaylistInput>,
) -> Response {
    let name = input.name.trim().to_string();
    if name.is_empty() {
        return error_response(StatusCode::BAD_REQUEST, "Playlist name required");
    }
    let snapshot = {
        let mut pls = st.playlists.lock().await;
        if let Some(p) = pls.iter_mut().find(|p| p.name == name) {
            p.songs = input.songs;
        } else {
            pls.push(Playlist {
                name,
                songs: input.songs,
            });
        }
        pls.clone()
    };
    write_playlists_file(&st.playlists_path, &snapshot).await;
    Json(snapshot).into_response()
}

async fn delete_playlist(State(st): State<Shared>, AxumPath(name): AxumPath<String>) -> Json<Vec<Playlist>> {
    let snapshot = {
        let mut pls = st.playlists.lock().await;
        pls.retain(|p| p.name != name);
        pls.clone()
    };
    write_playlists_file(&st.playlists_path, &snapshot).await;
    Json(snapshot)
}

async fn stream_song(
    State(st): State<Shared>,
    AxumPath(id): AxumPath<String>,
    headers: HeaderMap,
) -> Response {
    let Some(song) = find_song(&st, &id).await else {
        return error_response(StatusCode::NOT_FOUND, "Song not found");
    };
    let Ok(meta) = tokio::fs::metadata(&song.path).await else {
        return error_response(StatusCode::NOT_FOUND, "File no longer exists on disk");
    };
    let total = meta.len();
    let mime = mime_for_path(&song.path);

    let range = headers
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
        .and_then(|r| parse_range(r, total));

    let builder = Response::builder()
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_TYPE, mime)
        .header("Cache-Control", "no-store");

    match range {
        Some((start, end)) => {
            let len = end - start + 1;
            let buf = async {
                let mut f = tokio::fs::File::open(&song.path).await.ok()?;
                f.seek(SeekFrom::Start(start)).await.ok()?;
                let mut buf = vec![0u8; len as usize];
                f.read_exact(&mut buf).await.ok()?;
                Some(buf)
            }
            .await;
            match buf {
                Some(buf) => builder
                    .status(StatusCode::PARTIAL_CONTENT)
                    .header(
                        header::CONTENT_RANGE,
                        format!("bytes {start}-{end}/{total}"),
                    )
                    .header(header::CONTENT_LENGTH, len.to_string())
                    .body(Body::from(buf))
                    .unwrap(),
                None => error_response(StatusCode::INTERNAL_SERVER_ERROR, "Read error"),
            }
        }
        None => match tokio::fs::read(&song.path).await {
            Ok(buf) => builder
                .header(header::CONTENT_LENGTH, total.to_string())
                .body(Body::from(buf))
                .unwrap(),
            Err(_) => error_response(StatusCode::INTERNAL_SERVER_ERROR, "Read error"),
        },
    }
}

fn sniff_mime(data: &[u8]) -> &'static str {
    if data.starts_with(&[0xFF, 0xD8]) {
        "image/jpeg"
    } else if data.starts_with(&[0x89, b'P', b'N', b'G']) {
        "image/png"
    } else if data.starts_with(b"GIF8") {
        "image/gif"
    } else if data.len() > 12 && data.starts_with(b"RIFF") && &data[8..12] == b"WEBP" {
        "image/webp"
    } else {
        "application/octet-stream"
    }
}

fn placeholder_cover() -> Response {
    let svg = r##"<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300" viewBox="0 0 300 300"><rect width="300" height="300" fill="#22262b"/><g fill="none" stroke="#1db954" stroke-width="10" stroke-linecap="round"><circle cx="120" cy="200" r="34"/><path d="M154 200 V90 l60 -18 v110"/><circle cx="184" cy="182" r="34"/></g></svg>"##;
    Response::builder()
        .header(header::CONTENT_TYPE, "image/svg+xml")
        .body(Body::from(svg.to_string()))
        .unwrap()
}

async fn cover_image(State(st): State<Shared>, AxumPath(id): AxumPath<String>) -> Response {
    let Some(song) = find_song(&st, &id).await else {
        return placeholder_cover();
    };

    // 1) embedded picture in the audio tag
    if let Ok(file) = lofty::read_from_path(&song.path) {
        if let Some(tag) = file.primary_tag() {
            use lofty::picture::PictureType;
            let pic = tag
                .get_picture_type(PictureType::CoverFront)
                .or_else(|| tag.pictures().first());
            if let Some(p) = pic {
                return Response::builder()
                    .header(header::CONTENT_TYPE, sniff_mime(p.data()))
                    .header("Cache-Control", "public, max-age=86400")
                    .body(Body::from(p.data().to_vec()))
                    .unwrap();
            }
        }
    }

    // 2) cover image file next to the audio file
    if let Some(dir) = song.path.parent() {
        for name in [
            "cover.jpg",
            "cover.jpeg",
            "cover.png",
            "folder.jpg",
            "folder.png",
            "front.jpg",
            "album.jpg",
            "AlbumArt.jpg",
        ] {
            let candidate = dir.join(name);
            if candidate.is_file() {
                if let Ok(data) = tokio::fs::read(&candidate).await {
                    return Response::builder()
                        .header(header::CONTENT_TYPE, sniff_mime(&data))
                        .header("Cache-Control", "public, max-age=86400")
                        .body(Body::from(data))
                        .unwrap();
                }
            }
        }
    }

    placeholder_cover()
}

// ---------- main ----------

#[tokio::main]
async fn main() {
    let music_dir = expand_tilde(
        std::env::var("MUSIC_DIR")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .map(PathBuf::from)
            .or_else(|| std::env::var("HOME").ok().map(|h| Path::new(&h).join("Music")))
            .unwrap_or_else(|| PathBuf::from("Music")),
    );
    let playlists_path = expand_tilde(
        std::env::var("PLAYLISTS_FILE")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("playlists.json")),
    );
    let port: u16 = std::env::var("PORT")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(3000);

    println!("Rustify đang quét thư viện: {}", music_dir.display());
    let songs = tokio::task::spawn_blocking({
        let d = music_dir.clone();
        move || scan_music(&d)
    })
    .await
    .unwrap_or_default();
    println!("Tìm thấy {} bài hát.", songs.len());

    let playlists = load_playlists(&playlists_path);
    let state = Arc::new(AppState {
        music_dir,
        playlists_path,
        songs: tokio::sync::Mutex::new(songs),
        playlists: tokio::sync::Mutex::new(playlists),
    });

    let app = Router::new()
        .route("/", get(index))
        .route("/style.css", get(style_css))
        .route("/app.js", get(app_js))
        .route("/api/songs", get(list_songs))
        .route("/api/rescan", get(rescan).post(rescan))
        .route("/api/playlists", get(list_playlists).post(save_playlist))
        .route("/api/playlists/{name}", axum::routing::delete(delete_playlist))
        .route("/stream/{id}", get(stream_song))
        .route("/cover/{id}", get(cover_image))
        .with_state(state);

    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    println!("Mở trình duyệt: http://localhost:{port}");
    let listener = tokio::net::TcpListener::bind(addr).await.unwrap();
    axum::serve(listener, app).await.unwrap();
}