// ==========================================================================
// YouTube Cá Nhân · Apple Liquid Glass (9:16)
// Lưu tự động Kênh đăng ký, Đã lưu, Đã thích, Lịch sử & Giao diện vào localStorage
// Hỗ trợ dán trực tiếp link YouTube vào thanh tìm kiếm để xem qua youtube-nocookie.com
// ==========================================================================

// ==========================================================================
// Cầu nối Native Android (NewPipeExtractor + Media3 ExoPlayer)
// ==========================================================================
const IS_ANDROID = !!(window.AndroidApp && typeof window.AndroidApp.isAndroidApp === "function" && window.AndroidApp.isAndroidApp());
const nativeCallbacks = new Map();
let nativeReqSeq = 0;

function callNativeAsync(method, arg) {
  return new Promise((resolve) => {
    if (!IS_ANDROID || typeof window.AndroidApp[method] !== "function") {
      resolve({ ok: false, error: "Không ở trong môi trường Android" });
      return;
    }
    const reqId = `req_${++nativeReqSeq}_${Date.now()}`;
    const timer = setTimeout(() => {
      if (nativeCallbacks.has(reqId)) {
        nativeCallbacks.delete(reqId);
        resolve({ ok: false, error: "Hết thời gian chờ mạng" });
      }
    }, 25000);
    nativeCallbacks.set(reqId, (res) => {
      clearTimeout(timer);
      resolve(res);
    });
    window.AndroidApp[method](String(arg), reqId);
  });
}

window.onNativeResult = function (reqId, payload) {
  const cb = nativeCallbacks.get(reqId);
  if (cb) {
    nativeCallbacks.delete(reqId);
    cb(payload);
  }
};

let nativeFullscreen = false;
let currentWatchMode = "none"; // "none" | "open" | "mini" | "full"

function syncNativePlayerRect() {
  if (!IS_ANDROID) return;
  document.documentElement.setAttribute("data-native-video", currentWatchMode);
  // Ở chế độ mini, hiển thị thumbnail sạch trong Miniplayer (tránh nền .screen-content đè lên PlayerView)
  if (currentWatchMode === "none" || currentWatchMode === "mini") {
    window.AndroidApp.setPlayerRect(0, 0, 0, 0, false, false);
    return;
  }
  if (currentWatchMode === "full") {
    window.AndroidApp.setPlayerRect(0, 0, window.innerWidth, window.innerHeight, true, true);
    return;
  }
  // Không dùng getBoundingClientRect() vì khi watchSheet đang chạy hiệu ứng scale/translate sẽ trả về kích thước thu nhỏ/lệch nửa màn hình
  const safeTop = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--safe-top")) || 0;
  const w = window.innerWidth;
  const h = Math.round((w * 9) / 16);
  window.AndroidApp.setPlayerRect(0, safeTop, w, h, true, false);
}
window.syncNativePlayerRect = syncNativePlayerRect;

window.addEventListener("resize", () => {
  if (IS_ANDROID && currentWatchMode !== "none") {
    setTimeout(syncNativePlayerRect, 60);
  }
});

window.onNativeStreamFallback = function (msg) {
  showToast(msg || "Đã chuyển sang luồng dự phòng");
};

window.onNativePlaybackError = function (msg) {
  showToast(msg || "Không phát được video");
  const timeEl = document.getElementById("playerTime");
  if (timeEl) timeEl.textContent = "Lỗi phát video";
};

window.onNativeProgress = function (posSec, durSec, playing, buffering) {
  if (!IS_ANDROID || !state.activeVideo) return;
  const wasPlaying = state.isPlaying;
  state.isPlaying = !!playing;
  setPlayPauseIcon(state.isPlaying);
  if (wasPlaying !== state.isPlaying) {
    resetControlsAutoHide();
  }
  if (state.activeVideo.live) {
    document.getElementById("playerTime").textContent = "● TRỰC TIẾP";
    document.getElementById("playerTime").classList.add("live");
    document.getElementById("scrubberFill").style.width = "100%";
    return;
  }
  state.currentSec = posSec;
  if (durSec > 0) state.durationSec = durSec;
  const pct = state.durationSec > 0 ? Math.min(100, Math.max(0, (posSec / state.durationSec) * 100)) : 0;
  const durLabel = state.durationSec > 0 ? formatDuration(state.durationSec) : (state.activeVideo.duration || "00:00");
  document.getElementById("playerTime").textContent = buffering
    ? `Đang tải... ${formatDuration(posSec)}`
    : `${formatDuration(posSec)} / ${durLabel}`;
  document.getElementById("playerTime").classList.remove("live");
  document.getElementById("scrubberFill").style.width = `${pct}%`;
};

const STORAGE_KEY = "yt_personal_ui_state_v1";

const VIDEOS = [
  {
    id: "v1",
    title: "Trải nghiệm giao diện xem YouTube cá nhân không quảng cáo (9:16)",
    channel: "NewPipe Studio",
    avatar: "NP",
    avatarColor: "#cc2222",
    subs: "245N người đăng ký",
    views: "128N lượt xem",
    date: "5 giờ trước",
    duration: "12:34",
    progress: 35,
    category: "tech",
    gradient: "linear-gradient(135deg, #c62828, #4527a0)",
    emoji: "📱",
    tag: "NO ADS",
    likes: "12N"
  },
  {
    id: "v2",
    title: "Lo-Fi Chill Beats 24/7 – Nhạc tập trung làm việc & học tập đêm khuya",
    channel: "Chillhop VN",
    avatar: "CH",
    avatarColor: "#5e35b1",
    subs: "1,8Tr người đăng ký",
    views: "14N đang xem",
    date: "Đang phát trực tiếp",
    duration: "TRỰC TIẾP",
    live: true,
    progress: 0,
    category: "live",
    gradient: "linear-gradient(135deg, #1a237e, #7b1fa2)",
    emoji: "🎧",
    tag: "LIVE RADIO",
    likes: "48N"
  },
  {
    id: "v3",
    title: "Top 10 mẹo thiết kế giao diện Mobile App chuẩn Apple Liquid Glass",
    channel: "Design Daily",
    avatar: "DD",
    avatarColor: "#00897b",
    subs: "92N người đăng ký",
    views: "41N lượt xem",
    date: "2 ngày trước",
    duration: "08:45",
    progress: 70,
    category: "tech",
    gradient: "linear-gradient(135deg, #004d40, #0277bd)",
    emoji: "🎨",
    tag: "UI / UX",
    likes: "3,4N"
  },
  {
    id: "v4",
    title: "Acoustic Sunset – Tuyển tập nhạc guitar mộc thư giãn cuối tuần",
    channel: "Indie Acoustic",
    avatar: "IA",
    avatarColor: "#ef6c00",
    subs: "310N người đăng ký",
    views: "520N lượt xem",
    date: "1 tuần trước",
    duration: "26:10",
    progress: 0,
    category: "music",
    gradient: "linear-gradient(135deg, #e65100, #ad1457)",
    emoji: "🎸",
    tag: "AUDIO HD",
    likes: "29N"
  },
  {
    id: "v5",
    title: "Highlight giải đấu eSports – Pha lật kèo không tưởng ở phút cuối",
    channel: "VN Gaming Pro",
    avatar: "VG",
    avatarColor: "#1565c0",
    subs: "680N người đăng ký",
    views: "312N lượt xem",
    date: "1 ngày trước",
    duration: "14:22",
    progress: 15,
    category: "gaming",
    gradient: "linear-gradient(135deg, #0d47a1, #283593)",
    emoji: "🎮",
    tag: "ESPORTS",
    likes: "19N"
  },
  {
    id: "v6",
    title: "Podcast Công Nghệ #42: Tương lai của ứng dụng xem video mã nguồn mở",
    channel: "Tech Talk VN",
    avatar: "TT",
    avatarColor: "#455a64",
    subs: "150N người đăng ký",
    views: "27N lượt xem",
    date: "4 ngày trước",
    duration: "42:18",
    progress: 0,
    category: "podcast",
    gradient: "linear-gradient(135deg, #263238, #455a64)",
    emoji: "🎙️",
    tag: "PODCAST",
    likes: "2,1N"
  }
];

const TAB_INDEX = { home: 0, subscriptions: 1, library: 2 };

function loadPersisted() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

const saved = loadPersisted();

const state = {
  tab: "home",
  libraryTab: "saved",
  category: "all",
  search: "",
  theme: saved?.theme === "light" ? "light" : "dark",
  isPlaying: true,
  currentSec: 0,
  durationSec: 0,
  liveFeedItems: [],
  liveFeedLoading: false,
  liveFeedError: "",
  searchResults: null,
  relatedVideos: [],
  likedIds: new Set(saved?.likedIds || []),
  savedIds: new Set(saved?.savedIds || ["v2"]),
  historyIds: Array.isArray(saved?.historyIds) ? saved.historyIds : [],
  customVideos: Array.isArray(saved?.customVideos)
    ? saved.customVideos.filter((v) => v && typeof v.ytId === "string" && /^[a-zA-Z0-9_-]{11}$/.test(v.ytId))
    : [],
  subscribedChannels: new Set(saved?.subscribedChannels || ["NewPipe Studio", "Chillhop VN"]),
  selectedSubChannel: null,
  activeVideo: null
};

function persistState() {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        theme: state.theme,
        likedIds: [...state.likedIds],
        savedIds: [...state.savedIds],
        historyIds: state.historyIds.slice(0, 30),
        customVideos: state.customVideos.slice(0, 30),
        subscribedChannels: [...state.subscribedChannels]
      })
    );
  } catch {
    // Bỏ qua nếu trình duyệt chặn localStorage
  }
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (ch) => {
    const map = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
    return map[ch];
  });
}

function getAllVideos() {
  const map = new Map();
  if (IS_ANDROID) {
    for (const v of state.liveFeedItems) map.set(v.id, v);
    for (const v of state.relatedVideos) if (!map.has(v.id)) map.set(v.id, v);
    for (const v of state.customVideos) if (!map.has(v.id)) map.set(v.id, v);
    return [...map.values()];
  }
  return [...state.customVideos, ...VIDEOS];
}

function findVideoById(id) {
  return getAllVideos().find((item) => item.id === id) || null;
}

function ensureCustomVideo(ytId) {
  const id = `yt_${ytId}`;
  let existing = state.customVideos.find((v) => v.id === id);
  if (!existing) {
    existing = {
      id,
      ytId,
      title: `Video YouTube (${ytId})`,
      channel: "YouTube",
      avatar: "YT",
      avatarColor: "#cc2222",
      subs: "youtube-nocookie.com",
      views: "Video đã dán",
      date: "Đã lưu cục bộ",
      duration: "YT",
      progress: 0,
      category: "all",
      gradient: "linear-gradient(135deg, #b71c1c, #262834)",
      emoji: "▶",
      tag: "NO ADS",
      likes: "Thích"
    };
    state.customVideos = [existing, ...state.customVideos].slice(0, 30);
    persistState();
  }
  return existing;
}

document.documentElement.setAttribute("data-theme", state.theme);

// DOM elements
const phoneFrame = document.getElementById("phoneFrame");
const screenContent = document.getElementById("screenContent");
const tabContent = document.getElementById("tabContent");
const chipsBar = document.getElementById("chipsBar");
const searchOverlay = document.getElementById("searchOverlay");
const searchInput = document.getElementById("searchInput");
const clearSearchBtn = document.getElementById("clearSearchBtn");
const dockLens = document.getElementById("dockLens");
const watchSheet = document.getElementById("watchSheet");
const watchBody = document.getElementById("watchBody");
const watchBodyInner = document.getElementById("watchBodyInner");
const ambientGlow = document.getElementById("ambientGlow");
const embedContainer = document.getElementById("embedContainer");
const playerCenterGroup = document.getElementById("playerCenterGroup");
const rewindBtn = document.getElementById("rewindBtn");
const forwardBtn = document.getElementById("forwardBtn");
const playPauseBtn = document.getElementById("playPauseBtn");
const playerBottomControls = document.getElementById("playerBottomControls");
const playerScrubber = document.getElementById("playerScrubber");
const miniPlayer = document.getElementById("miniPlayer");
const miniThumb = document.getElementById("miniThumb");
const miniPlayPauseBtn = document.getElementById("miniPlayPauseBtn");
const toastEl = document.getElementById("toast");

function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => toastEl.classList.add("hidden"), 2200);
}

function setActiveNavTab(tab) {
  document.querySelectorAll(".bnav-item[data-tab]").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === tab);
  });
  const idx = TAB_INDEX[tab] ?? 0;
  dockLens.style.transform = `translateX(${idx * 100}%)`;
}

function extractYouTubeId(input) {
  const s = input.trim();
  const patterns = [
    /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/shorts\/)([a-zA-Z0-9_-]{11})/,
    /^([a-zA-Z0-9_-]{11})$/
  ];
  for (const re of patterns) {
    const m = s.match(re);
    if (m) return m[1];
  }
  return null;
}

const BOOKMARK_OUTLINE_SVG = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M6.5 4.8a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v16l-5.5-3.6-5.5 3.6v-16z"/></svg>`;
const BOOKMARK_FILL_SVG = `<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M8.5 2.3h7a2.5 2.5 0 0 1 2.5 2.5v16a.8.8 0 0 1-1.24.67L12 18.2l-4.76 3.27A.8.8 0 0 1 6 20.8v-16a2.5 2.5 0 0 1 2.5-2.5z"/></svg>`;
const EXPAND_SVG = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 4.5H19.5V9.5M19.2 4.8l-5.4 5.4"/><path d="M9.5 19.5H4.5V14.5M4.8 19.2l5.4-5.4"/></svg>`;
const COLLAPSE_SVG = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4.5V9.5H19M19.2 4.8l-5 5"/><path d="M10 19.5V14.5H5M4.8 19.2l5-5"/></svg>`;

function renderVideoCard(v) {
  const isSaved = state.savedIds.has(v.id);
  const safeTitle = escapeHtml(v.title);
  const safeChannel = escapeHtml(v.channel);
  const safeViews = escapeHtml(v.views);
  const safeDate = escapeHtml(v.date);
  const safeDuration = escapeHtml(v.duration);
  const safeId = escapeHtml(v.id);

  const thumbSrc = v.thumbUrl || (v.ytId ? `https://i.ytimg.com/vi/${escapeHtml(v.ytId)}/hqdefault.jpg` : "");
  const thumbContent = thumbSrc
    ? `<img class="yt-thumb-img" src="${escapeHtml(thumbSrc)}" alt="${safeTitle}" loading="lazy" data-fallback-gradient="${escapeHtml(v.gradient)}" />`
    : `<div class="yt-thumb-art" style="background: ${v.gradient};">
        <span class="yt-thumb-emoji">${v.emoji}</span>
        <span class="yt-thumb-tag">${escapeHtml(v.tag)}</span>
      </div>`;

  const avatarHtml = v.avatarUrl
    ? `<img class="yt-avatar" src="${escapeHtml(v.avatarUrl)}" alt="${escapeHtml(v.avatar)}" style="object-fit:cover;background:${v.avatarColor};" />`
    : `<div class="yt-avatar" style="background:${v.avatarColor}">${escapeHtml(v.avatar)}</div>`;

  return `
    <article class="yt-video-card" data-video-id="${safeId}">
      <div class="yt-thumb-box" style="background: ${v.gradient};">
        ${thumbContent}
        <span class="yt-duration ${v.live ? "live" : ""}">${safeDuration}</span>
        ${
          v.progress > 0
            ? `<div class="yt-progress-track"><div class="yt-progress-fill" style="width:${v.progress}%"></div></div>`
            : ""
        }
      </div>
      <div class="yt-video-meta">
        ${avatarHtml}
        <div class="yt-meta-text">
          <h3 class="yt-video-title">${safeTitle}</h3>
          <div class="yt-video-sub">${safeChannel}${safeViews ? ` • ${safeViews}` : ""}${safeDate ? ` • ${safeDate}` : ""}</div>
        </div>
        <button class="yt-save-mini ${isSaved ? "saved" : ""}" data-save-card="${safeId}" title="${isSaved ? "Bỏ lưu" : "Lưu xem sau"}" aria-label="Lưu video" type="button">
          ${isSaved ? BOOKMARK_FILL_SVG : BOOKMARK_OUTLINE_SVG}
        </button>
      </div>
    </article>
  `;
}

async function fetchAndroidFeed(category) {
  if (!IS_ANDROID) return;
  state.liveFeedLoading = true;
  state.liveFeedError = "";
  state.searchResults = null;
  if (state.tab === "home") renderHomeTab();

  const res = await callNativeAsync("loadCategory", category);
  state.liveFeedLoading = false;
  if (res && res.ok && Array.isArray(res.items)) {
    state.liveFeedItems = res.items;
    state.liveFeedError = "";
  } else {
    state.liveFeedError = (res && res.error) || "Không tải được danh sách YouTube";
  }
  if (state.tab === "home") renderHomeTab();
}

async function runAndroidSearch(query) {
  if (!IS_ANDROID || !query.trim()) return;
  state.liveFeedLoading = true;
  state.liveFeedError = "";
  if (state.tab === "home") renderHomeTab();

  const res = await callNativeAsync("searchVideos", query.trim());
  state.liveFeedLoading = false;
  if (res && res.ok && Array.isArray(res.items)) {
    state.searchResults = res.items;
    state.liveFeedItems = res.items;
    state.liveFeedError = "";
  } else {
    state.liveFeedError = (res && res.error) || "Lỗi tìm kiếm YouTube";
  }
  if (state.tab === "home") renderHomeTab();
}

function renderHomeTab() {
  chipsBar.classList.remove("hidden");
  screenContent.classList.remove("no-chips");

  if (IS_ANDROID) {
    if (state.liveFeedLoading) {
      tabContent.innerHTML = `<div class="loading-state"><div class="spinner"></div><div>Đang tải video YouTube...</div></div>`;
      return;
    }
    if (state.liveFeedError) {
      tabContent.innerHTML = `
        <div class="empty-state">
          <div style="font-size:32px;">📡</div>
          <div>${escapeHtml(state.liveFeedError)}</div>
          <button class="yt-sub-btn" id="retryFeedBtn" type="button">Thử lại</button>
        </div>
      `;
      document.getElementById("retryFeedBtn").addEventListener("click", () => fetchAndroidFeed(state.category));
      return;
    }
    const items = state.searchResults || state.liveFeedItems;
    if (!items.length) {
      tabContent.innerHTML = `<div class="empty-state"><div style="font-size:32px;">🔍</div><div>Không tìm thấy video phù hợp.</div></div>`;
      return;
    }
    tabContent.innerHTML = items.map(renderVideoCard).join("");
    return;
  }

  const filtered = getAllVideos().filter((v) => {
    const matchCat = state.category === "all" || v.category === state.category;
    const matchSearch =
      !state.search ||
      v.title.toLowerCase().includes(state.search) ||
      v.channel.toLowerCase().includes(state.search);
    return matchCat && matchSearch;
  });

  if (!filtered.length) {
    tabContent.innerHTML = `
      <div class="empty-state">
        <div style="font-size:32px;">🔍</div>
        <div>Không tìm thấy video phù hợp. Bạn có thể dán trực tiếp link YouTube vào ô tìm kiếm rồi nhấn Enter để phát ngay!</div>
      </div>
    `;
    return;
  }

  tabContent.innerHTML = filtered.map(renderVideoCard).join("");
}

function renderSubscriptionsTab() {
  chipsBar.classList.add("hidden");
  screenContent.classList.add("no-chips");
  const subVideos = getAllVideos().filter((v) => state.subscribedChannels.has(v.channel));
  const seen = new Set();
  const channels = subVideos.filter((v) => {
    if (seen.has(v.channel)) return false;
    seen.add(v.channel);
    return true;
  });

  if (!channels.length) {
    state.selectedSubChannel = null;
    tabContent.innerHTML = `
      <div class="empty-state">
        <div style="font-size:36px;">📺</div>
        <div>Bạn chưa đăng ký kênh nào.</div>
        <button class="yt-sub-btn" id="goHomeFromSubs" type="button">Về Trang chủ</button>
      </div>
    `;
    document.getElementById("goHomeFromSubs").addEventListener("click", () => {
      state.tab = "home";
      setActiveNavTab("home");
      render();
    });
    return;
  }

  if (state.selectedSubChannel && !state.subscribedChannels.has(state.selectedSubChannel)) {
    state.selectedSubChannel = null;
  }

  const list = state.selectedSubChannel
    ? subVideos.filter((v) => v.channel === state.selectedSubChannel)
    : subVideos;

  tabContent.innerHTML = `
    <div class="subs-strip">
      ${channels
        .map(
          (c) => `
        <div class="sub-circle-item" data-sub-filter="${escapeHtml(c.channel)}" style="opacity:${!state.selectedSubChannel || state.selectedSubChannel === c.channel ? 1 : 0.45}">
          <div class="sub-circle-avatar" style="background:${c.avatarColor}">
            ${escapeHtml(c.avatar)}
            <span class="sub-dot"></span>
          </div>
          <span style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis; width:100%;">${escapeHtml(c.channel)}</span>
        </div>
      `
        )
        .join("")}
    </div>
    <div>
      ${list.map(renderVideoCard).join("")}
    </div>
  `;
}

function renderLibraryTab() {
  chipsBar.classList.add("hidden");
  screenContent.classList.add("no-chips");
  const allVideos = getAllVideos();

  let listVideos = [];
  let emptyText = "";
  if (state.libraryTab === "saved") {
    listVideos = allVideos.filter((v) => state.savedIds.has(v.id));
    emptyText = "Chưa có video nào được lưu. Bấm biểu tượng ☆ để thêm vào Xem sau.";
  } else {
    listVideos = state.historyIds
      .map((id) => findVideoById(id))
      .filter(Boolean);
    emptyText = "Lịch sử xem đang trống.";
  }

  const isDark = state.theme === "dark";

  tabContent.innerHTML = `
    <div class="library-page">
      <div class="lib-settings-top">
        <button class="setting-row-compact" id="toggleThemeBtn" type="button">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
            ${isDark
              ? `<path d="M20.4 14.1A8.5 8.5 0 0 1 9.9 3.6a8.6 8.6 0 1 0 10.5 10.5z"/><path d="M17.5 4.2v2.4M16.3 5.4h2.4M20 8.8v1.8M19.1 9.7h1.8"/>`
              : `<circle cx="12" cy="12" r="4"/><path d="M12 2.4v2M12 19.6v2M5.2 5.2l1.4 1.4M17.4 17.4l1.4 1.4M2.4 12h2M19.6 12h2M5.2 18.8l1.4-1.4M17.4 6.6l1.4-1.4"/>`}
          </svg>
          <span>${isDark ? "Nền tối" : "Nền sáng"}</span>
        </button>
        <button class="setting-row-compact" id="clearHistoryBtn" type="button">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="3 6 5 6 21 6"/>
            <path d="M19 6l-1 14H6L5 6"/>
            <path d="M10 11v6M14 11v6"/>
            <path d="M9 6V4h6v2"/>
          </svg>
          <span>Xóa lịch sử (${state.historyIds.length})</span>
        </button>
      </div>

      <div class="lib-tabs">
        <button class="lib-tab-btn ${state.libraryTab === "saved" ? "active" : ""}" data-lib-tab="saved" type="button">Đã lưu (${state.savedIds.size})</button>
        <button class="lib-tab-btn ${state.libraryTab === "history" ? "active" : ""}" data-lib-tab="history" type="button">Đã xem (${state.historyIds.length})</button>
      </div>

      <div class="lib-list">
        ${
          listVideos.length
            ? listVideos.map(renderVideoCard).join("")
            : `<div class="empty-state" style="padding:28px 16px;">${emptyText}</div>`
        }
      </div>
    </div>
  `;

  document.getElementById("toggleThemeBtn").addEventListener("click", () => {
    state.theme = state.theme === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", state.theme);
    persistState();
    renderLibraryTab();
  });

  document.getElementById("clearHistoryBtn").addEventListener("click", () => {
    state.historyIds = [];
    persistState();
    renderLibraryTab();
    showToast("Đã xóa lịch sử xem");
  });
}

function render() {
  if (state.tab === "home") renderHomeTab();
  else if (state.tab === "subscriptions") renderSubscriptionsTab();
  else if (state.tab === "library") renderLibraryTab();
}

let watchTransitionTimer = null;
let miniCloseTimer = null;

function clearWatchTransitionClasses() {
  clearTimeout(watchTransitionTimer);
  watchSheet.classList.remove("is-minimizing", "is-closing", "is-dragging", "is-snap-back", "from-mini");
  watchSheet.style.transform = "";
  watchSheet.style.borderRadius = "";
  watchSheet.style.opacity = "";
}

function playTabReveal() {
  tabContent.classList.remove("tab-fade-in");
  void tabContent.offsetWidth;
  tabContent.classList.add("tab-fade-in");
}

function openWatch(videoId, externalYtId = null, fromMini = false) {
  const playerEl = document.getElementById("watchPlayer");
  const timeEl = document.getElementById("playerTime");
  const scrubberEl = document.getElementById("scrubberFill");

  clearWatchTransitionClasses();
  clearTimeout(miniCloseTimer);
  miniPlayer.classList.remove("is-hiding");
  playerEl.classList.remove("is-css-fullscreen", "fs-exiting");
  document.getElementById("fullscreenBtn").innerHTML = EXPAND_SVG;

  // Nếu dán link YouTube thật -> tạo/tìm bản ghi customVideos để lưu lịch sử, Like, Save
  let v = null;
  if (externalYtId && /^[a-zA-Z0-9_-]{11}$/.test(externalYtId)) {
    v = ensureCustomVideo(externalYtId);
  } else {
    v = findVideoById(videoId);
  }
  if (!v) return;

  state.activeVideo = v;
  state.isPlaying = true;
  miniPlayer.classList.add("hidden");
  state.historyIds = [v.id, ...state.historyIds.filter((id) => id !== v.id)].slice(0, 30);
  persistState();

  if (fromMini) {
    watchSheet.classList.add("from-mini");
  }

  // Nếu chạy trong App Android -> phát thật bằng Media3 ExoPlayer + NewPipeExtractor (1080p, không quảng cáo, phát nền)
  if (IS_ANDROID && (v.ytId || v.url)) {
    const targetUrl = v.url || `https://www.youtube.com/watch?v=${v.ytId}`;
    ambientGlow.style.background = v.gradient || "linear-gradient(135deg, #2b2d38, #14151c)";
    embedContainer.classList.add("hidden");
    embedContainer.innerHTML = "";
    playerCenterGroup.classList.remove("hidden");
    rewindBtn.classList.toggle("hidden", !!v.live);
    forwardBtn.classList.toggle("hidden", !!v.live);
    playerBottomControls.classList.remove("hidden");
    playerScrubber.classList.remove("hidden");
    document.getElementById("watchSubBtn").classList.remove("hidden");
    document.getElementById("saveBtn").classList.remove("hidden");

    playerEl.style.background = "transparent";
    setPlayPauseIcon(true);
    timeEl.textContent = "Đang tải luồng phát...";
    timeEl.classList.remove("live");
    scrubberEl.style.width = "0%";

    document.getElementById("watchTitle").textContent = v.title;
    document.getElementById("watchMeta").textContent = `${v.views || ""}${v.date ? ` · ${v.date}` : ""}`;
    const avatar = document.getElementById("watchAvatar");
    avatar.textContent = v.avatar || "YT";
    avatar.style.background = v.avatarColor || "#cc2222";
    document.getElementById("watchChannelName").textContent = v.channel || "YouTube";
    document.getElementById("watchChannelSubs").textContent = v.subs || "Đang lấy dữ liệu...";
    document.getElementById("upnextList").innerHTML = `<div class="loading-state"><div class="spinner"></div><div>Đang tải video đề xuất...</div></div>`;

    updateWatchButtons();
    watchBody.scrollTop = 0;
    playerEl.classList.remove("controls-hidden");
    watchSheet.classList.remove("hidden");
    currentWatchMode = "open";
    nativeFullscreen = false;
    syncNativePlayerRect();
    setTimeout(syncNativePlayerRect, 60);
    resetControlsAutoHide();

    // Lưu vào customVideos để có thể mở lại từ Đã lưu / Đã xem
    if (!state.customVideos.some((item) => item.id === v.id)) {
      state.customVideos = [v, ...state.customVideos].slice(0, 30);
      persistState();
    }

    callNativeAsync("playVideo", targetUrl).then((detail) => {
      if (!state.activeVideo || state.activeVideo.id !== v.id) return;
      if (!detail || !detail.ok) {
        showToast((detail && detail.error) || "Không phát được video");
        timeEl.textContent = "Lỗi tải luồng";
        return;
      }
      // Cập nhật metadata thật & danh sách liên quan
      const merged = { ...v, ...detail };
      state.activeVideo = merged;
      const idx = state.customVideos.findIndex((item) => item.id === merged.id);
      if (idx >= 0) {
        state.customVideos[idx] = merged;
        persistState();
      }
      document.getElementById("watchTitle").textContent = merged.title;
      document.getElementById("watchMeta").textContent = `${merged.views || ""}${merged.date ? ` · ${merged.date}` : ""}${merged.quality ? ` · ${merged.quality}` : ""}`;
      document.getElementById("watchChannelName").textContent = merged.channel;
      document.getElementById("watchChannelSubs").textContent = merged.subs || "";
      updateWatchButtons();

      if (Array.isArray(detail.related)) {
        state.relatedVideos = detail.related;
        document.getElementById("upnextList").innerHTML = detail.related.map(renderVideoCard).join("");
      }
      syncNativePlayerRect();
    });
    return;
  }

  // Nếu là video YouTube thật trên web -> nhúng youtube-nocookie.com bằng createElement an toàn
  if (v.ytId) {
    ambientGlow.style.background = "linear-gradient(135deg, rgba(255,45,32,0.55), rgba(40,40,48,0.4))";
    embedContainer.innerHTML = "";
    const iframe = document.createElement("iframe");
    iframe.src = `https://www.youtube-nocookie.com/embed/${v.ytId}?autoplay=1&rel=0&modestbranding=1`;
    iframe.allow = "autoplay; encrypted-media; picture-in-picture";
    iframe.allowFullscreen = true;
    iframe.title = v.title;
    embedContainer.appendChild(iframe);
    embedContainer.classList.remove("hidden");

    playerCenterGroup.classList.add("hidden");
    playerBottomControls.classList.add("hidden");
    playerScrubber.classList.add("hidden");
    playerEl.style.background = "#000";

    document.getElementById("watchTitle").textContent = v.title;
    document.getElementById("watchMeta").textContent = `Mã video: ${v.ytId} · youtube-nocookie.com`;
    document.getElementById("watchAvatar").textContent = "YT";
    document.getElementById("watchAvatar").style.background = "#cc2222";
    document.getElementById("watchChannelName").textContent = "YouTube";
    document.getElementById("watchChannelSubs").textContent = "Nhúng bảo vệ quyền riêng tư";
    document.getElementById("watchSubBtn").classList.add("hidden");
    document.getElementById("saveBtn").classList.remove("hidden");
    updateWatchButtons();

    const upNext = getAllVideos().filter((item) => item.id !== v.id);
    document.getElementById("upnextList").innerHTML = upNext.map(renderVideoCard).join("");
    watchBody.scrollTop = 0;
    watchSheet.classList.remove("hidden");
    return;
  }

  ambientGlow.style.background = v.gradient;
  embedContainer.classList.add("hidden");
  embedContainer.innerHTML = "";
  playerCenterGroup.classList.remove("hidden");
  rewindBtn.classList.toggle("hidden", !!v.live);
  forwardBtn.classList.toggle("hidden", !!v.live);
  playerBottomControls.classList.remove("hidden");
  playerScrubber.classList.remove("hidden");
  document.getElementById("watchSubBtn").classList.remove("hidden");
  document.getElementById("saveBtn").classList.remove("hidden");

  playerEl.style.background = v.gradient;
  setPlayPauseIcon(true);

  if (v.live) {
    state.durationSec = 0;
    state.currentSec = 0;
    timeEl.textContent = "● TRỰC TIẾP";
    timeEl.classList.add("live");
    scrubberEl.style.width = "100%";
  } else {
    state.durationSec = parseDuration(v.duration);
    state.currentSec = Math.round((state.durationSec * (v.progress > 0 ? v.progress : 12)) / 100);
    timeEl.classList.remove("live");
    updatePlayerTimeUI();
  }

  document.getElementById("watchTitle").textContent = v.title;
  document.getElementById("watchMeta").textContent = `${v.views} · ${v.date}`;

  const avatar = document.getElementById("watchAvatar");
  avatar.textContent = v.avatar;
  avatar.style.background = v.avatarColor;

  document.getElementById("watchChannelName").textContent = v.channel;
  document.getElementById("watchChannelSubs").textContent = v.subs;

  updateWatchButtons();

  const upNext = getAllVideos().filter((item) => item.id !== v.id);
  document.getElementById("upnextList").innerHTML = upNext.map(renderVideoCard).join("");

  watchBody.scrollTop = 0;
  playerEl.classList.remove("controls-hidden");
  watchSheet.classList.remove("hidden");
  resetControlsAutoHide();
}

function updateWatchButtons() {
  if (!state.activeVideo) return;
  const v = state.activeVideo;

  const subBtn = document.getElementById("watchSubBtn");
  const isSub = state.subscribedChannels.has(v.channel);
  subBtn.textContent = isSub ? "Đã đăng ký" : "Đăng ký";
  subBtn.classList.toggle("subscribed", isSub);

  const saveBtn = document.getElementById("saveBtn");
  const isSaved = state.savedIds.has(v.id);
  saveBtn.classList.toggle("active", isSaved);
  saveBtn.innerHTML = isSaved
    ? `${BOOKMARK_FILL_SVG}<span>Đã lưu</span>`
    : `${BOOKMARK_OUTLINE_SVG}<span>Lưu</span>`;
}

function closeWatch(instant = false) {
  const playerEl = document.getElementById("watchPlayer");
  playerEl.classList.remove("is-css-fullscreen", "fs-exiting");
  document.getElementById("fullscreenBtn").innerHTML = EXPAND_SVG;
  clearWatchTransitionClasses();
  clearTimeout(miniCloseTimer);

  embedContainer.innerHTML = "";
  embedContainer.classList.add("hidden");
  currentWatchMode = "none";
  if (IS_ANDROID) {
    if (nativeFullscreen) {
      nativeFullscreen = false;
      window.AndroidApp.setOrientationLandscape(false);
    }
    window.AndroidApp.stopPlayback();
    syncNativePlayerRect();
  }
  state.activeVideo = null;

  if (!instant && !miniPlayer.classList.contains("hidden")) {
    miniPlayer.classList.add("is-hiding");
    miniCloseTimer = setTimeout(() => {
      miniPlayer.classList.add("hidden");
      miniPlayer.classList.remove("is-hiding");
    }, 220);
  } else {
    miniPlayer.classList.add("hidden");
    miniPlayer.classList.remove("is-hiding");
  }

  watchSheet.classList.add("hidden");
  render();
}

function minimizeWatch() {
  const v = state.activeVideo;
  if (!v) {
    closeWatch(true);
    return;
  }
  const playerEl = document.getElementById("watchPlayer");
  playerEl.classList.remove("is-css-fullscreen", "fs-exiting");
  document.getElementById("fullscreenBtn").innerHTML = EXPAND_SVG;
  embedContainer.innerHTML = "";
  embedContainer.classList.add("hidden");

  if (IS_ANDROID && nativeFullscreen) {
    nativeFullscreen = false;
    window.AndroidApp.setOrientationLandscape(false);
  }

  // Ẩn PlayerView native mượt trước khi co Watch Sheet về góc màn hình
  currentWatchMode = IS_ANDROID ? "mini" : "none";
  if (IS_ANDROID) {
    syncNativePlayerRect();
  }

  // Chuẩn bị thumbnail sạch cho Miniplayer
  const thumbSrc = v.thumbUrl || (v.ytId ? `https://i.ytimg.com/vi/${escapeHtml(v.ytId)}/hqdefault.jpg` : "");
  if (thumbSrc) {
    miniThumb.style.background = v.gradient;
    miniThumb.innerHTML = `<img src="${escapeHtml(thumbSrc)}" alt="${escapeHtml(v.title)}" />`;
  } else {
    miniThumb.style.background = v.gradient;
    miniThumb.innerHTML = "";
  }
  miniPlayPauseBtn.innerHTML = state.isPlaying ? MINI_PAUSE_SVG : MINI_PLAY_SVG;

  // Hiệu ứng co Watch Sheet mềm mại về góc phải dưới đồng bộ với Miniplayer bật ra
  clearWatchTransitionClasses();
  watchSheet.classList.add("is-minimizing");
  clearTimeout(miniCloseTimer);
  miniPlayer.classList.remove("is-hiding", "hidden");

  watchTransitionTimer = setTimeout(() => {
    watchSheet.classList.add("hidden");
    clearWatchTransitionClasses();
  }, 290);

  render();
}

// Tự ẩn controls trên trình phát sau 3 giây khi đang phát; chạm vào video để hiện/ẩn
let controlsHideTimer = null;
function resetControlsAutoHide() {
  const playerEl = document.getElementById("watchPlayer");
  clearTimeout(controlsHideTimer);
  if (!playerEl || watchSheet.classList.contains("hidden")) return;
  if (state.isPlaying && embedContainer.classList.contains("hidden")) {
    controlsHideTimer = setTimeout(() => {
      if (state.isPlaying && !watchSheet.classList.contains("hidden")) {
        playerEl.classList.add("controls-hidden");
      }
    }, 3000);
  } else {
    playerEl.classList.remove("controls-hidden");
  }
}

document.getElementById("watchPlayer").addEventListener("click", (e) => {
  if (e.target.closest("button") || e.target.closest("#playerScrubber")) {
    document.getElementById("watchPlayer").classList.remove("controls-hidden");
    resetControlsAutoHide();
    return;
  }
  const playerEl = document.getElementById("watchPlayer");
  const isHidden = playerEl.classList.toggle("controls-hidden");
  if (!isHidden) {
    resetControlsAutoHide();
  } else {
    clearTimeout(controlsHideTimer);
  }
});

function resetSearch() {
  searchInput.value = "";
  state.search = "";
  clearSearchBtn.classList.add("hidden");
}

function setChromeHidden(hidden) {
  phoneFrame.classList.toggle("chrome-hidden", hidden);
  if (IS_ANDROID && currentWatchMode === "mini") {
    setTimeout(syncNativePlayerRect, 300);
  }
}

// Ẩn header, chip danh mục & dock khi cuộn xuống; hiện lại khi cuộn lên
let lastScrollTop = 0;
screenContent.addEventListener(
  "scroll",
  () => {
    const current = screenContent.scrollTop;
    if (!searchOverlay.classList.contains("hidden") || current <= 24) {
      setChromeHidden(false);
      lastScrollTop = current;
      return;
    }
    const delta = current - lastScrollTop;
    if (delta > 8) {
      setChromeHidden(true);
      lastScrollTop = current;
    } else if (delta < -6) {
      setChromeHidden(false);
      lastScrollTop = current;
    }
  },
  { passive: true }
);

function setSearchOpen(open) {
  phoneFrame.classList.toggle("search-open", open);
  searchOverlay.classList.toggle("hidden", !open);
}

// Navigation listeners
document.querySelectorAll(".bnav-item[data-tab]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const changed = state.tab !== btn.dataset.tab;
    setActiveNavTab(btn.dataset.tab);
    state.tab = btn.dataset.tab;
    setSearchOpen(false);
    screenContent.scrollTop = 0;
    lastScrollTop = 0;
    setChromeHidden(false);
    closeWatch(true);
    if (changed) playTabReveal();
  });
});

document.getElementById("brandHome").addEventListener("click", () => {
  state.tab = "home";
  state.category = "all";
  resetSearch();
  setSearchOpen(false);
  setActiveNavTab("home");
  document.querySelectorAll(".chip[data-category]").forEach((c) => {
    c.classList.toggle("active", c.dataset.category === "all");
  });
  chipsBar.scrollLeft = 0;
  screenContent.scrollTop = 0;
  lastScrollTop = 0;
  setChromeHidden(false);
  closeWatch();
});

// Search / dán link YouTube
document.getElementById("openSearchBtn").addEventListener("click", () => {
  setChromeHidden(false);
  setSearchOpen(true);
  searchInput.focus();
});

document.getElementById("closeSearchBtn").addEventListener("click", () => {
  setSearchOpen(false);
  resetSearch();
  render();
});

searchInput.addEventListener("input", () => {
  if (IS_ANDROID) {
    clearSearchBtn.classList.toggle("hidden", !searchInput.value.trim());
    return;
  }
  state.search = searchInput.value.trim().toLowerCase();
  clearSearchBtn.classList.toggle("hidden", !state.search);
  state.tab = "home";
  setActiveNavTab("home");
  screenContent.scrollTop = 0;
  closeWatch();
});

searchInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    const raw = searchInput.value.trim();
    const ytId = extractYouTubeId(raw);
    if (ytId) {
      setSearchOpen(false);
      resetSearch();
      openWatch(null, ytId);
    } else if (IS_ANDROID && raw) {
      setSearchOpen(false);
      state.tab = "home";
      setActiveNavTab("home");
      screenContent.scrollTop = 0;
      runAndroidSearch(raw);
    }
  } else if (e.key === "Escape") {
    document.getElementById("closeSearchBtn").click();
  }
});

clearSearchBtn.addEventListener("click", () => {
  resetSearch();
  render();
});

// Category chips
document.querySelectorAll(".chip[data-category]").forEach((chip) => {
  chip.addEventListener("click", () => {
    document.querySelectorAll(".chip[data-category]").forEach((c) => c.classList.remove("active"));
    chip.classList.add("active");
    state.category = chip.dataset.category;
    if (state.category === "all") chipsBar.scrollLeft = 0;
    screenContent.scrollTop = 0;
    if (IS_ANDROID) {
      fetchAndroidFeed(state.category);
    } else {
      renderHomeTab();
    }
  });
});

// Delegated clicks inside phoneFrame
document.getElementById("phoneFrame").addEventListener("click", (e) => {
  const libTabBtn = e.target.closest("[data-lib-tab]");
  if (libTabBtn) {
    state.libraryTab = libTabBtn.dataset.libTab;
    renderLibraryTab();
    return;
  }

  const saveMini = e.target.closest("[data-save-card]");
  if (saveMini) {
    e.stopPropagation();
    const id = saveMini.dataset.saveCard;
    const isNowSaved = !state.savedIds.has(id);
    if (isNowSaved) {
      state.savedIds.add(id);
      showToast("Đã lưu để xem sau");
    } else {
      state.savedIds.delete(id);
      showToast("Đã bỏ khỏi mục Đã lưu");
    }
    persistState();
    // Đồng bộ biểu tượng trên tất cả thẻ trùng ID (bao gồm danh sách Tiếp theo trong Watch Sheet)
    document.querySelectorAll(`[data-save-card="${id}"]`).forEach((btn) => {
      btn.classList.toggle("saved", isNowSaved);
      btn.innerHTML = isNowSaved ? BOOKMARK_FILL_SVG : BOOKMARK_OUTLINE_SVG;
      btn.title = isNowSaved ? "Bỏ lưu" : "Lưu xem sau";
    });
    render();
    if (state.activeVideo) updateWatchButtons();
    return;
  }

  const subFilter = e.target.closest("[data-sub-filter]");
  if (subFilter) {
    const ch = subFilter.dataset.subFilter;
    state.selectedSubChannel = state.selectedSubChannel === ch ? null : ch;
    renderSubscriptionsTab();
    return;
  }

  const card = e.target.closest(".yt-video-card");
  if (card) {
    openWatch(card.dataset.videoId);
  }
});

// Watch sheet controls
document.getElementById("closeWatchBtn").addEventListener("click", (e) => {
  e.stopPropagation();
  const playerEl = document.getElementById("watchPlayer");
  if (playerEl.classList.contains("is-css-fullscreen")) {
    playerEl.classList.remove("is-css-fullscreen");
    showToast("Đã thoát toàn màn hình");
    return;
  }
  minimizeWatch();
});

// Miniplayer controls (bấm vào khung thu nhỏ để bung mượt lại video, bấm ⏸/▶ hoặc ✕)
miniPlayer.addEventListener("click", () => {
  if (state.activeVideo) {
    if (IS_ANDROID) {
      clearWatchTransitionClasses();
      miniPlayer.classList.add("hidden");
      watchSheet.classList.remove("hidden");
      currentWatchMode = "open";
      syncNativePlayerRect();
      setTimeout(syncNativePlayerRect, 60);
      return;
    }
    openWatch(state.activeVideo.id, null, true);
  }
});

miniPlayPauseBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  if (IS_ANDROID) {
    window.AndroidApp.togglePlayPause();
    state.isPlaying = !state.isPlaying;
    setPlayPauseIcon(state.isPlaying);
    return;
  }
  state.isPlaying = !state.isPlaying;
  setPlayPauseIcon(state.isPlaying);
});

document.getElementById("miniCloseBtn").addEventListener("click", (e) => {
  e.stopPropagation();
  closeWatch();
});

function parseDuration(str) {
  const parts = String(str).split(":").map(Number);
  if (parts.length === 2 && !parts.some(isNaN)) return parts[0] * 60 + parts[1];
  if (parts.length === 3 && !parts.some(isNaN)) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 600;
}

function formatDuration(sec) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

const PAUSE_SVG = `<svg viewBox="0 0 28 28" width="32" height="32" fill="currentColor"><rect x="7" y="5" width="4.8" height="18" rx="1.8"/><rect x="16.2" y="5" width="4.8" height="18" rx="1.8"/></svg>`;
const PLAY_SVG = `<svg viewBox="0 0 28 28" width="32" height="32" fill="currentColor"><path d="M8.5 5.4a1.4 1.4 0 0 1 2.1-1.2l12.8 8.6a1.4 1.4 0 0 1 0 2.4l-12.8 8.6a1.4 1.4 0 0 1-2.1-1.2V5.4z"/></svg>`;
const MINI_PAUSE_SVG = `<svg viewBox="0 0 28 28" width="24" height="24" fill="currentColor"><rect x="7" y="5" width="4.8" height="18" rx="1.8"/><rect x="16.2" y="5" width="4.8" height="18" rx="1.8"/></svg>`;
const MINI_PLAY_SVG = `<svg viewBox="0 0 28 28" width="24" height="24" fill="currentColor"><path d="M8.5 5.4a1.4 1.4 0 0 1 2.1-1.2l12.8 8.6a1.4 1.4 0 0 1 0 2.4l-12.8 8.6a1.4 1.4 0 0 1-2.1-1.2V5.4z"/></svg>`;

function setPlayPauseIcon(playing) {
  playPauseBtn.innerHTML = playing ? PAUSE_SVG : PLAY_SVG;
  miniPlayPauseBtn.innerHTML = playing ? MINI_PAUSE_SVG : MINI_PLAY_SVG;
}

function updatePlayerTimeUI() {
  if (!state.activeVideo || state.activeVideo.live || !state.durationSec) return;
  const pct = Math.min(100, Math.max(0, (state.currentSec / state.durationSec) * 100));
  document.getElementById("playerTime").textContent = `${formatDuration(state.currentSec)} / ${state.activeVideo.duration}`;
  document.getElementById("scrubberFill").style.width = `${pct}%`;
}

function seekBy(deltaSec) {
  if (!state.activeVideo || state.activeVideo.live) return;
  if (IS_ANDROID) {
    window.AndroidApp.seekBy(deltaSec);
    showToast(deltaSec > 0 ? `Tua tới +${deltaSec} giây` : `Tua lùi ${deltaSec} giây`);
    return;
  }
  if (!state.durationSec) return;
  state.currentSec = Math.min(state.durationSec, Math.max(0, state.currentSec + deltaSec));
  updatePlayerTimeUI();
  showToast(deltaSec > 0 ? `Tua tới +${deltaSec} giây` : `Tua lùi ${deltaSec} giây`);
}

rewindBtn.addEventListener("click", () => seekBy(-10));
forwardBtn.addEventListener("click", () => seekBy(10));

playerScrubber.addEventListener("click", (e) => {
  if (!state.activeVideo || state.activeVideo.live) return;
  const rect = playerScrubber.getBoundingClientRect();
  const isRotated = document.getElementById("watchPlayer").classList.contains("is-css-fullscreen");
  const ratio = isRotated
    ? (e.clientY - rect.top) / rect.height
    : (e.clientX - rect.left) / rect.width;
  const clamped = Math.min(1, Math.max(0, ratio));
  if (IS_ANDROID) {
    window.AndroidApp.seekToRatio(clamped);
    return;
  }
  if (!state.durationSec) return;
  state.currentSec = Math.round(state.durationSec * clamped);
  updatePlayerTimeUI();
});

playPauseBtn.addEventListener("click", () => {
  if (IS_ANDROID) {
    window.AndroidApp.togglePlayPause();
    state.isPlaying = !state.isPlaying;
    setPlayPauseIcon(state.isPlaying);
    resetControlsAutoHide();
    return;
  }
  state.isPlaying = !state.isPlaying;
  setPlayPauseIcon(state.isPlaying);
  resetControlsAutoHide();
});

document.getElementById("watchSubBtn").addEventListener("click", () => {
  if (!state.activeVideo) return;
  const ch = state.activeVideo.channel;
  if (state.subscribedChannels.has(ch)) {
    state.subscribedChannels.delete(ch);
    showToast(`Đã hủy đăng ký ${ch}`);
  } else {
    state.subscribedChannels.add(ch);
    showToast(`Đã đăng ký ${ch}`);
  }
  persistState();
  updateWatchButtons();
});

document.getElementById("saveBtn").addEventListener("click", () => {
  if (!state.activeVideo) return;
  const id = state.activeVideo.id;
  if (state.savedIds.has(id)) {
    state.savedIds.delete(id);
    showToast("Đã bỏ khỏi mục Đã lưu");
  } else {
    state.savedIds.add(id);
    showToast("Đã lưu để xem sau");
  }
  persistState();
  updateWatchButtons();
});

document.getElementById("bgPlayBtn").addEventListener("click", () => {
  if (IS_ANDROID) {
    window.AndroidApp.enableBackgroundAudio();
    showToast("Đang phát nền (âm thanh)");
    return;
  }
  showToast("Phát nền tắt màn hình chỉ hỗ trợ trên app Android APK");
});

document.getElementById("shareBtn").addEventListener("click", async () => {
  const url = state.activeVideo?.ytId
    ? `https://www.youtube.com/watch?v=${state.activeVideo.ytId}`
    : window.location.href;
  if (IS_ANDROID) {
    window.AndroidApp.copyText(url);
    showToast("Đã sao chép liên kết");
    return;
  }
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url);
      showToast("Đã sao chép liên kết");
      return;
    }
  } catch {
    // Fallback bên dưới
  }
  showToast(`Liên kết: ${url.slice(0, 32)}...`);
});

document.getElementById("fullscreenBtn").addEventListener("click", () => {
  const fsBtn = document.getElementById("fullscreenBtn");
  if (IS_ANDROID) {
    nativeFullscreen = !nativeFullscreen;
    currentWatchMode = nativeFullscreen ? "full" : "open";
    fsBtn.innerHTML = nativeFullscreen ? COLLAPSE_SVG : EXPAND_SVG;
    window.AndroidApp.setOrientationLandscape(nativeFullscreen);
    setTimeout(syncNativePlayerRect, 120);
    return;
  }
  const target = document.getElementById("watchPlayer");
  const isNowFull = target.classList.toggle("is-css-fullscreen");
  if (!isNowFull) {
    target.classList.add("fs-exiting");
    setTimeout(() => target.classList.remove("fs-exiting"), 360);
  } else {
    target.classList.remove("fs-exiting");
  }
  fsBtn.innerHTML = isNowFull ? COLLAPSE_SVG : EXPAND_SVG;
  showToast(isNowFull ? "Đã xoay ngang toàn màn hình" : "Đã thoát toàn màn hình");
});

// ==========================================================================
// Kéo kịch phía trên để tải lại trang (Pull-to-Refresh)
// ==========================================================================
(function attachPullToRefresh() {
  const ptr = document.getElementById("ptrIndicator");
  if (!screenContent || !ptr) return;
  const ptrIcon = ptr.querySelector(".ptr-icon");

  const THRESHOLD = 64;
  const MAX_PULL = 104;
  let startY = 0;
  let pulling = false;
  let pullDist = 0;
  let refreshing = false;

  async function triggerRefresh() {
    if (refreshing) return;
    refreshing = true;
    ptr.classList.remove("pulling", "ready");
    ptr.classList.add("refreshing");
    ptr.style.transform = "";
    ptr.style.opacity = "";
    if (ptrIcon) ptrIcon.style.transform = "";

    const minDelay = new Promise((r) => setTimeout(r, 480));
    try {
      if (IS_ANDROID && state.tab === "home") {
        if (state.searchResults && searchInput.value.trim()) {
          await Promise.all([runAndroidSearch(searchInput.value.trim()), minDelay]);
        } else {
          await Promise.all([fetchAndroidFeed(state.category), minDelay]);
        }
      } else {
        render();
        playTabReveal();
        await minDelay;
      }
      showToast("Đã tải lại trang");
    } finally {
      refreshing = false;
      ptr.classList.remove("refreshing");
    }
  }

  function updatePullUI(dist) {
    const clamped = Math.min(MAX_PULL, Math.max(0, dist));
    const ratio = Math.min(1, clamped / THRESHOLD);
    const translateY = -28 + ratio * 44;
    const scale = 0.72 + ratio * 0.28;
    ptr.classList.add("pulling");
    ptr.classList.toggle("ready", clamped >= THRESHOLD);
    ptr.style.opacity = ratio.toFixed(2);
    ptr.style.transform = `translate3d(-50%, ${translateY.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`;
    if (ptrIcon) {
      ptrIcon.style.transform = `rotate(${(ratio * 240).toFixed(0)}deg)`;
    }
  }

  function resetPullUI() {
    ptr.classList.remove("pulling", "ready");
    ptr.style.transform = "";
    ptr.style.opacity = "";
    if (ptrIcon) ptrIcon.style.transform = "";
  }

  // Hỗ trợ kéo xuống bằng cảm ứng trên điện thoại Android
  screenContent.addEventListener(
    "touchstart",
    (e) => {
      if (refreshing || e.touches.length !== 1) return;
      if (screenContent.scrollTop <= 0) {
        startY = e.touches[0].clientY;
        pulling = true;
        pullDist = 0;
      } else {
        pulling = false;
      }
    },
    { passive: true }
  );

  screenContent.addEventListener(
    "touchmove",
    (e) => {
      if (!pulling || refreshing || e.touches.length !== 1) return;
      if (screenContent.scrollTop > 0) {
        pulling = false;
        pullDist = 0;
        resetPullUI();
        return;
      }
      const dy = e.touches[0].clientY - startY;
      if (dy > 6) {
        pullDist = dy * 0.6;
        updatePullUI(pullDist);
        if (e.cancelable) e.preventDefault();
      } else {
        pullDist = 0;
        resetPullUI();
      }
    },
    { passive: false }
  );

  function finishPull() {
    if (!pulling) return;
    pulling = false;
    if (pullDist >= THRESHOLD) {
      pullDist = 0;
      triggerRefresh();
    } else {
      pullDist = 0;
      resetPullUI();
    }
  }

  screenContent.addEventListener("touchend", finishPull, { passive: true });
  screenContent.addEventListener("touchcancel", finishPull, { passive: true });

  // Hỗ trợ kéo xuống bằng chuột trên bản xem trước web desktop
  let mouseDragging = false;
  let suppressNextClick = false;
  screenContent.addEventListener("mousedown", (e) => {
    if (e.button !== 0 || refreshing || screenContent.scrollTop > 0) return;
    startY = e.clientY;
    mouseDragging = true;
    pulling = true;
    pullDist = 0;
  });
  window.addEventListener("mousemove", (e) => {
    if (!mouseDragging || !pulling || refreshing) return;
    const dy = e.clientY - startY;
    if (dy > 10) {
      pullDist = dy * 0.6;
      updatePullUI(pullDist);
      suppressNextClick = true;
    } else {
      pullDist = 0;
      resetPullUI();
    }
  });
  window.addEventListener("mouseup", () => {
    if (!mouseDragging) return;
    mouseDragging = false;
    finishPull();
    if (suppressNextClick) {
      setTimeout(() => {
        suppressNextClick = false;
      }, 60);
    }
  });
  screenContent.addEventListener(
    "click",
    (e) => {
      if (suppressNextClick) {
        e.preventDefault();
        e.stopPropagation();
        suppressNextClick = false;
      }
    },
    true
  );
})();

// Vuốt xuống trực tiếp trên khung video để thu nhỏ mượt về Miniplayer kiểu iOS
(function attachSwipeToMinimize() {
  const playerEl = document.getElementById("watchPlayer");
  if (!playerEl) return;
  let startY = 0;
  let startX = 0;
  let dragging = false;
  let dragDy = 0;

  playerEl.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches.length !== 1) return;
      if (playerEl.classList.contains("is-css-fullscreen") || nativeFullscreen) return;
      if (e.target.closest("#playerScrubber")) return;
      startY = e.touches[0].clientY;
      startX = e.touches[0].clientX;
      dragging = false;
      dragDy = 0;
    },
    { passive: true }
  );

  playerEl.addEventListener(
    "touchmove",
    (e) => {
      if (e.touches.length !== 1) return;
      if (playerEl.classList.contains("is-css-fullscreen") || nativeFullscreen) return;
      const dy = e.touches[0].clientY - startY;
      const dx = Math.abs(e.touches[0].clientX - startX);
      if (!dragging && dy > 14 && dy > dx * 1.3) {
        dragging = true;
        watchSheet.classList.add("is-dragging");
      }
      if (dragging && dy > 0) {
        dragDy = dy;
        const progress = Math.min(1, dy / 260);
        const scale = 1 - progress * 0.22;
        const radius = progress * 24;
        watchSheet.style.transform = `translate3d(0, ${dy * 0.72}px, 0) scale(${scale.toFixed(3)})`;
        watchSheet.style.borderRadius = `${radius.toFixed(1)}px`;
        watchSheet.style.opacity = `${(1 - progress * 0.22).toFixed(3)}`;
        if (e.cancelable) e.preventDefault();
      }
    },
    { passive: false }
  );

  function finishDrag() {
    if (!dragging) return;
    dragging = false;
    if (dragDy > 82) {
      minimizeWatch();
    } else {
      watchSheet.classList.remove("is-dragging");
      watchSheet.classList.add("is-snap-back");
      watchSheet.style.transform = "";
      watchSheet.style.borderRadius = "";
      watchSheet.style.opacity = "";
      setTimeout(() => watchSheet.classList.remove("is-snap-back"), 440);
    }
    dragDy = 0;
  }

  playerEl.addEventListener("touchend", finishDrag, { passive: true });
  playerEl.addEventListener("touchcancel", finishDrag, { passive: true });
})();

// Fallback nếu ảnh thumbnail YouTube bị lỗi hoặc mất mạng
document.getElementById("phoneFrame").addEventListener(
  "error",
  (e) => {
    const img = e.target;
    if (img instanceof HTMLImageElement && img.classList.contains("yt-thumb-img")) {
      const box = img.parentElement;
      if (box) {
        img.remove();
        const fallback = document.createElement("div");
        fallback.className = "yt-thumb-art";
        fallback.style.background = img.dataset.fallbackGradient || "linear-gradient(135deg, #b71c1c, #262834)";
        fallback.innerHTML = `<span class="yt-thumb-emoji">▶</span><span class="yt-thumb-tag">NO ADS</span>`;
        box.prepend(fallback);
      }
    }
  },
  true
);

// Xử lý nút Back / vuốt quay lại trên Android APK
window.handleAndroidBack = function () {
  const playerEl = document.getElementById("watchPlayer");
  if (!watchSheet.classList.contains("hidden")) {
    if (IS_ANDROID && nativeFullscreen) {
      nativeFullscreen = false;
      currentWatchMode = "open";
      document.getElementById("fullscreenBtn").innerHTML = EXPAND_SVG;
      window.AndroidApp.setOrientationLandscape(false);
      setTimeout(syncNativePlayerRect, 80);
      return true;
    }
    if (playerEl.classList.contains("is-css-fullscreen")) {
      playerEl.classList.remove("is-css-fullscreen");
      document.getElementById("fullscreenBtn").innerHTML = EXPAND_SVG;
      showToast("Đã thoát toàn màn hình");
      return true;
    }
    minimizeWatch();
    return true;
  }
  if (!searchOverlay.classList.contains("hidden")) {
    setSearchOpen(false);
    resetSearch();
    render();
    return true;
  }
  if (state.tab !== "home") {
    state.tab = "home";
    setActiveNavTab("home");
    screenContent.scrollTop = 0;
    lastScrollTop = 0;
    setChromeHidden(false);
    render();
    return true;
  }
  return false;
};

// Khởi chạy
setActiveNavTab(state.tab);
render();
if (IS_ANDROID) {
  fetchAndroidFeed("all");
}
