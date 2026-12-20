'use strict';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));

const audio = new Audio();
audio.preload = 'metadata';

const S = {
  songs: [],
  byId: new Map(),
  playlists: [],
  view: { type: 'home' },
  viewSongs: [],
  query: '',
  queue: [],
  order: [],
  qPos: 0,
  currentId: null,
  shuffle: false,
  repeat: 'off', // off | all | one
  seeking: false,
};

// ---------- helpers ----------

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

const fmt = (sec) => {
  sec = Math.max(0, Math.floor(sec || 0));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
};

// lowercase + strip diacritics so "mot" matches "một"
const norm = (s) => String(s).toLowerCase()
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/đ/g, 'd');

async function api(path, opts) {
  const r = await fetch(path, opts);
  if (!r.ok) {
    const body = await r.json().catch(() => ({}));
    throw new Error(body.error || r.statusText);
  }
  return r.json();
}

const postJson = (path, body) => api(path, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

function shuffleInPlace(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
}

// ---------- data ----------

async function loadAll() {
  const [songs, playlists] = await Promise.all([api('/api/songs'), api('/api/playlists')]);
  S.songs = songs;
  S.byId = new Map(songs.map((s) => [s.id, s]));
  S.playlists = playlists;
  renderSidebar();
  renderMain();
  updatePlayerBar();
}

function groupAlbums(songs) {
  const map = new Map();
  for (const s of songs) {
    if (!map.has(s.album)) {
      map.set(s.album, { name: s.album, artist: s.artist, year: s.year, songs: [] });
    }
    map.get(s.album).songs.push(s);
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, 'vi'));
}

// ---------- rendering ----------

function emptyHTML(title, sub) {
  return `<div class="hint"><h2 style="margin-bottom:10px">${title}</h2><p class="muted">${sub}</p></div>`;
}

function rowHTML(s, i) {
  return `<div class="trow ${s.id === S.currentId ? 'current' : ''}" data-i="${i}" data-id="${s.id}">
    <div class="trow-num"><span class="num">${i + 1}</span><span class="rowplay">▶</span></div>
    <div class="trow-title">
      <img class="trow-cover" loading="lazy" src="/cover/${s.id}" alt="">
      <div class="trow-names">
        <div class="trow-name">${esc(s.title)}</div>
        <div class="trow-artist muted">${esc(s.artist)}</div>
      </div>
    </div>
    <div class="trow-album muted">${esc(s.album)}</div>
    <div class="trow-dur muted">${fmt(s.duration)}</div>
    <div class="trow-add"><button class="rowadd" title="Thêm vào playlist">＋</button></div>
  </div>`;
}

function trackTable(songs) {
  S.viewSongs = songs;
  return `<div class="ttable">
    <div class="thead">
      <div class="th-num">#</div><div class="th-title">Tiêu đề</div>
      <div class="th-album">Album</div><div class="th-dur"></div><div class="th-add"></div>
    </div>
    ${songs.map(rowHTML).join('')}
  </div>`;
}

function albumCard(a) {
  const first = a.songs[0];
  return `<div class="card" data-album="${esc(a.name)}">
    <div class="card-cover">
      <img loading="lazy" src="/cover/${first.id}" alt="">
      <button class="card-play" tabindex="-1" title="Phát">▶</button>
    </div>
    <div class="card-title">${esc(a.name)}</div>
    <div class="card-sub muted">${esc(a.artist)}${a.year ? ' • ' + a.year : ''}</div>
  </div>`;
}

function homeHTML() {
  if (!S.songs.length) {
    return emptyHTML('Thư viện trống',
      'Chưa tìm thấy bài hát nào. Cho file nhạc (MP3, FLAC, M4A, OGG…) vào thư viện rồi nhấn "⟳ Quét lại thư viện" ở sidebar.<br>Mặc định thư viện là <code>~/Music</code> — đổi bằng biến môi trường <code>MUSIC_DIR</code> khi chạy.');
  }
  const albums = groupAlbums(S.songs);
  const h = new Date().getHours();
  const greet = h < 12 ? 'Chào buổi sáng' : h < 18 ? 'Chào buổi chiều' : 'Chào buổi tối';
  return `
    <h1 class="greeting">${greet}</h1>
    ${albums.length ? `<section><div class="sec-head"><h2>Album</h2></div><div class="grid">${albums.map(albumCard).join('')}</div></section>` : ''}
    <section>
      <div class="sec-head"><h2>Tất cả bài hát</h2><button class="btn-green" id="play-all">▶&nbsp; Phát tất cả</button></div>
      ${trackTable(S.songs)}
    </section>`;
}

function searchHTML() {
  return `
    <h1 class="greeting" style="margin-bottom:16px">Tìm kiếm</h1>
    <input id="search-input" type="text" placeholder="Tìm theo tên bài, ca sĩ, album…" autocomplete="off">
    <div id="search-results"></div>`;
}

function renderSearchResults() {
  const box = $('#search-results');
  if (!box) return;
  const q = norm(S.query.trim());
  if (!q) {
    box.innerHTML = `<p class="muted hint">Nhập để tìm trong ${S.songs.length} bài hát…</p>`;
    return;
  }
  const res = S.songs.filter((s) =>
    norm(s.title).includes(q) || norm(s.artist).includes(q) ||
    norm(s.album).includes(q) || norm(s.genre || '').includes(q));
  box.innerHTML = res.length
    ? `<p class="muted count">${res.length} kết quả</p>` + trackTable(res)
    : `<p class="muted hint">Không tìm thấy gì cho “${esc(S.query)}”.</p>`;
  box.querySelectorAll('.trow').forEach((row) => {
    row.addEventListener('click', (e) => {
      if (e.target.closest('.rowadd')) return;
      playFrom(S.viewSongs, +row.dataset.i);
    });
  });
}

function albumHTML(name) {
  const a = groupAlbums(S.songs).find((x) => x.name === name);
  if (!a) return emptyHTML('Album không tồn tại', '');
  const first = a.songs[0];
  return `
    <div class="page-header">
      <img class="ph-cover" src="/cover/${first.id}" alt="">
      <div>
        <div class="ph-kind">Album</div>
        <h1 class="ph-title">${esc(a.name)}</h1>
        <div class="ph-meta muted">${esc(a.artist)}${a.year ? ' • ' + a.year : ''} • ${a.songs.length} bài hát</div>
      </div>
    </div>
    <div class="page-actions"><button class="btn-green big" id="album-play">▶&nbsp; Phát</button></div>
    ${trackTable(a.songs)}`;
}

function playlistHTML(name) {
  const pl = S.playlists.find((p) => p.name === name);
  if (!pl) return emptyHTML('Playlist không tồn tại', '');
  const songs = pl.songs.map((id) => S.byId.get(id)).filter(Boolean);
  return `
    <div class="page-header">
      <div class="ph-cover ph-pl">🎶</div>
      <div>
        <div class="ph-kind">Playlist</div>
        <h1 class="ph-title">${esc(pl.name)}</h1>
        <div class="ph-meta muted">${songs.length} bài hát</div>
      </div>
    </div>
    <div class="page-actions">
      <button class="btn-green big" id="pl-play">▶&nbsp; Phát</button>
      <button class="btn-ghost" id="pl-delete">Xóa playlist</button>
    </div>
    ${songs.length
      ? trackTable(songs)
      : '<p class="muted hint">Playlist trống. Di chuột tới một bài hát bất kỳ rồi nhấn ＋ để thêm vào đây.</p>'}`;
}

function renderMain() {
  const main = $('#main');
  switch (S.view.type) {
    case 'home': main.innerHTML = homeHTML(); break;
    case 'search': main.innerHTML = searchHTML(); break;
    case 'album': main.innerHTML = albumHTML(S.view.name); break;
    case 'playlist': main.innerHTML = playlistHTML(S.view.name); break;
    default: main.innerHTML = homeHTML();
  }
  bindViewEvents();
}

function renderSidebar() {
  const ul = $('#playlist-list');
  ul.innerHTML = S.playlists.map((p) => `
    <li class="pl-item ${S.view.type === 'playlist' && S.view.name === p.name ? 'active' : ''}" data-pl="${esc(p.name)}">
      <span>🎶</span><span class="pl-name">${esc(p.name)}</span>
      <button class="pl-del" title="Xóa playlist">×</button>
    </li>`).join('');
  $('#library-info').textContent = `${S.songs.length} bài hát trong thư viện`;
}

function bindViewEvents() {
  const main = $('#main');
  main.querySelectorAll('.trow').forEach((row) => {
    row.addEventListener('click', (e) => {
      if (e.target.closest('.rowadd')) return;
      playFrom(S.viewSongs, +row.dataset.i);
    });
  });
  main.querySelectorAll('.card').forEach((card) => {
    card.addEventListener('click', () => {
      S.view = { type: 'album', name: card.dataset.album };
      renderMain();
    });
  });
  const bind = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', fn); };
  bind('#play-all', () => playFrom(S.viewSongs, 0));
  bind('#album-play', () => playFrom(S.viewSongs, 0));
  bind('#pl-play', () => playFrom(S.viewSongs, 0));
  bind('#pl-delete', () => deletePlaylist(S.view.name));
  const si = $('#search-input');
  if (si) {
    si.value = S.query;
    si.addEventListener('input', () => { S.query = si.value; renderSearchResults(); });
    renderSearchResults();
    if (S.view.type === 'search') setTimeout(() => si.focus(), 0);
  }
}

// ---------- playback ----------

function playFrom(list, i) {
  if (!list.length) return;
  i = Math.max(0, Math.min(i, list.length - 1));
  S.queue = list.map((s) => s.id);
  if (S.shuffle) {
    const rest = list.map((_, k) => k).filter((k) => k !== i);
    shuffleInPlace(rest);
    S.order = [i, ...rest];
    S.qPos = 0;
  } else {
    S.order = list.map((_, k) => k);
    S.qPos = i;
  }
  playIndex();
}

function playIndex() {
  if (!S.queue.length) return;
  const id = S.queue[S.order[S.qPos]];
  if (!id) return;
  S.currentId = id;
  audio.src = '/stream/' + encodeURIComponent(id);
  audio.play().catch(() => {});
  updatePlayerBar();
  updatePlayBtn();
  highlightCurrent();
  updateMediaSession();
}

function highlightCurrent() {
  $$('.trow').forEach((el) => el.classList.toggle('current', el.dataset.id === S.currentId));
}

function next(auto = false) {
  if (auto && S.repeat === 'one') {
    audio.currentTime = 0;
    audio.play().catch(() => {});
    return;
  }
  if (S.qPos + 1 >= S.order.length) {
    if (S.repeat === 'all') { S.qPos = 0; playIndex(); }
    else { audio.pause(); }
    return;
  }
  S.qPos++;
  playIndex();
}

function prev() {
  if (audio.currentTime > 3) { audio.currentTime = 0; return; }
  if (S.qPos - 1 < 0) { audio.currentTime = 0; return; }
  S.qPos--;
  playIndex();
}

function toggleShuffle() {
  S.shuffle = !S.shuffle;
  $('#btn-shuffle').classList.toggle('on', S.shuffle);
  if (!S.queue.length) return;
  const cur = S.order[S.qPos];
  if (S.shuffle) {
    const rest = S.queue.map((_, k) => k).filter((k) => k !== cur);
    shuffleInPlace(rest);
    S.order = [cur, ...rest];
    S.qPos = 0;
  } else {
    S.order = S.queue.map((_, k) => k);
    S.qPos = cur;
  }
}

function cycleRepeat() {
  S.repeat = S.repeat === 'off' ? 'all' : S.repeat === 'all' ? 'one' : 'off';
  const btn = $('#btn-repeat');
  btn.classList.toggle('on', S.repeat !== 'off');
  btn.textContent = S.repeat === 'one' ? '🔂' : '🔁';
}

function updatePlayBtn() {
  $('#btn-play').textContent = audio.paused ? '▶' : '⏸\uFE0E';
}

function updatePlayerBar() {
  const s = S.currentId && S.byId.get(S.currentId);
  const cover = $('#player-cover');
  if (s) {
    $('#player-title').textContent = s.title;
    $('#player-artist').textContent = [s.artist, s.album].filter(Boolean).join(' • ');
    cover.src = '/cover/' + s.id;
    cover.hidden = false;
    document.title = `${s.title} — ${s.artist} | Rustify`;
  } else {
    $('#player-title').textContent = '—';
    $('#player-artist').textContent = 'Chọn một bài hát để phát';
    cover.hidden = true;
    document.title = 'Rustify';
  }
}

function updateMediaSession() {
  if (!('mediaSession' in navigator)) return;
  const s = S.byId.get(S.currentId);
  if (!s) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: s.title, artist: s.artist, album: s.album,
      artwork: [{ src: '/cover/' + s.id, sizes: '300x300' }],
    });
    navigator.mediaSession.setActionHandler('previoustrack', prev);
    navigator.mediaSession.setActionHandler('nexttrack', () => next(false));
  } catch (_) { /* not critical */ }
}

// ---------- playlists ----------

async function createPlaylist(withSongId) {
  const name = (prompt('Tên playlist mới:') || '').trim();
  if (!name) return;
  const songs = withSongId ? [withSongId] : [];
  S.playlists = await postJson('/api/playlists', { name, songs });
  renderSidebar();
  if (withSongId) toast(`Đã tạo playlist "${name}"`);
}

async function addToPlaylist(name, songId) {
  const pl = S.playlists.find((p) => p.name === name);
  if (!pl) return;
  pl.songs.push(songId);
  S.playlists = await postJson('/api/playlists', { name, songs: pl.songs });
  renderSidebar();
  if (S.view.type === 'playlist' && S.view.name === name) renderMain();
  toast(`Đã thêm vào "${name}"`);
}

async function deletePlaylist(name) {
  if (!confirm(`Xóa playlist "${name}"?`)) return;
  S.playlists = await api('/api/playlists/' + encodeURIComponent(name), { method: 'DELETE' });
  renderSidebar();
  if (S.view.type === 'playlist' && S.view.name === name) S.view = { type: 'home' };
  renderMain();
}

function openAddMenu(songId, anchorEl) {
  const menu = $('#add-menu');
  const items = S.playlists.map((p) =>
    `<button class="add-item" data-pl="${esc(p.name)}">＋ ${esc(p.name)}</button>`).join('');
  menu.innerHTML = items + `<button class="add-item add-new" id="add-new-pl">＋ Tạo playlist mới…</button>`;
  menu.hidden = false;
  const r = anchorEl.getBoundingClientRect();
  menu.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 240)) + 'px';
  menu.style.top = Math.max(8, Math.min(r.bottom + 4, window.innerHeight - menu.offsetHeight - 8)) + 'px';
  menu.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    menu.hidden = true;
    if (b.id === 'add-new-pl') await createPlaylist(songId);
    else if (b.dataset.pl) await addToPlaylist(b.dataset.pl, songId);
  };
}

let toastTimer = null;
function toast(msg) {
  let t = $('#toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'toast';
    t.style.cssText = 'position:fixed;left:50%;bottom:110px;transform:translateX(-50%);background:#1db954;color:#000;font-weight:700;padding:10px 20px;border-radius:999px;z-index:99;box-shadow:0 8px 24px rgba(0,0,0,.5)';
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.style.opacity = '1';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.style.opacity = '0'; }, 1800);
}

// ---------- events ----------

audio.addEventListener('play', updatePlayBtn);
audio.addEventListener('pause', updatePlayBtn);
audio.addEventListener('ended', () => next(true));
audio.addEventListener('loadedmetadata', () => { $('#time-total').textContent = fmt(audio.duration); });
audio.addEventListener('timeupdate', () => {
  if (S.seeking) return;
  const d = audio.duration || 0;
  $('#seek').value = d ? Math.round((audio.currentTime / d) * 1000) : 0;
  $('#time-current').textContent = fmt(audio.currentTime);
});
audio.addEventListener('error', () => {
  if (audio.src) console.warn('Lỗi phát:', audio.src);
});

$('#btn-play').addEventListener('click', () => {
  if (!audio.src) {
    if (S.songs.length) playFrom(S.songs, 0);
    return;
  }
  if (audio.paused) audio.play().catch(() => {});
  else audio.pause();
});
$('#btn-prev').addEventListener('click', prev);
$('#btn-next').addEventListener('click', () => next(false));
$('#btn-shuffle').addEventListener('click', toggleShuffle);
$('#btn-repeat').addEventListener('click', cycleRepeat);

const seek = $('#seek');
seek.addEventListener('input', () => {
  S.seeking = true;
  $('#time-current').textContent = fmt((seek.value / 1000) * (audio.duration || 0));
});
seek.addEventListener('change', () => {
  if (audio.duration) audio.currentTime = (seek.value / 1000) * audio.duration;
  S.seeking = false;
});

const vol = $('#volume');
vol.value = localStorage.getItem('rustify-vol') ?? 80;
audio.volume = vol.value / 100;
vol.addEventListener('input', () => {
  audio.volume = vol.value / 100;
  localStorage.setItem('rustify-vol', vol.value);
});

document.addEventListener('keydown', (e) => {
  const tag = document.activeElement && document.activeElement.tagName;
  if (e.code === 'Space' && tag !== 'INPUT' && tag !== 'TEXTAREA') {
    e.preventDefault();
    $('#btn-play').click();
  }
});

$$('.nav-item').forEach((b) => {
  b.addEventListener('click', () => {
    S.view = { type: b.dataset.view };
    $$('.nav-item').forEach((x) => x.classList.toggle('active', x === b));
    renderMain();
  });
});

$('#btn-new-playlist').addEventListener('click', () => createPlaylist(null));

$('#btn-rescan').addEventListener('click', async () => {
  try {
    const r = await api('/api/rescan', { method: 'POST' });
    await loadAll();
    toast(`Đã quét lại: ${r.count} bài hát`);
  } catch (e) {
    alert('Quét lại thất bại: ' + e.message);
  }
});

$('#playlist-list').addEventListener('click', (e) => {
  const li = e.target.closest('.pl-item');
  if (!li) return;
  const name = li.dataset.pl;
  if (e.target.closest('.pl-del')) { deletePlaylist(name); return; }
  S.view = { type: 'playlist', name };
  renderSidebar();
  renderMain();
});

document.addEventListener('click', (e) => {
  const addBtn = e.target.closest('.rowadd');
  if (addBtn) {
    e.stopPropagation();
    const row = addBtn.closest('.trow');
    if (row) openAddMenu(row.dataset.id, addBtn);
    return;
  }
  const menu = $('#add-menu');
  if (!menu.hidden && !e.target.closest('#add-menu')) menu.hidden = true;
});

// ---------- init ----------

loadAll().catch((err) => {
  $('#main').innerHTML = `<div class="hint"><h2>Không tải được thư viện</h2><p class="muted">${esc(err.message)}</p></div>`;
});