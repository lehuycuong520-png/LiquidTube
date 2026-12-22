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
let hd1080Enabled = false;
let lastScrubEndAt = 0;

function setQualityMode(enable1080, notifyNative = true) {
  hd1080Enabled = !!enable1080;
  const qBtn = document.getElementById("qualityBtn");
  if (qBtn) {
    qBtn.textContent = hd1080Enabled ? "1080p" : "720p";
    qBtn.classList.toggle("is-1080p", hd1080Enabled);
  }
  if (notifyNative && IS_ANDROID && typeof window.AndroidApp?.setMaxVideoHeight === "function") {
    window.AndroidApp.setMaxVideoHeight(hd1080Enabled ? 1080 : 720);
  }
}

function updateMiniChromeState() {
  if (!IS_ANDROID || typeof window.AndroidApp?.updateMiniChrome !== "function") return;
  const cs = getComputedStyle(document.documentElement);
  const safeTop = parseFloat(cs.getPropertyValue("--safe-top")) || 0;
  const isSearchOpen = phoneFrame.classList.contains("search-open");
  const isChannelOpen = phoneFrame.classList.contains("channel-open");
  const isChromeHidden = phoneFrame.classList.contains("chrome-hidden");
  const topGlassBar = document.getElementById("topGlassBar");
  const topReserveDp = isSearchOpen || isChannelOpen
    ? safeTop + 48
    : isChromeHidden
      ? safeTop
      : (topGlassBar ? topGlassBar.offsetHeight : safeTop + 94);
  const bottomReserveDp = isSearchOpen || isChannelOpen || isChromeHidden ? 0 : 48;
  window.AndroidApp.updateMiniChrome(topReserveDp, bottomReserveDp);
}

window.onNativeMiniExpand = function () {
  if (!state.activeVideo) return;
  clearWatchTransitionClasses();
  hidePlayerPoster(false);
  embedContainer.classList.add("hidden");
  embedContainer.innerHTML = "";
  const playerEl = document.getElementById("watchPlayer");
  if (playerEl) {
    playerEl.style.background = "transparent";
    playerEl.classList.remove("controls-hidden", "is-loading");
  }
  miniPlayer.classList.add("hidden");
  watchSheet.classList.remove("hidden");
  currentWatchMode = "open";
  syncNativePlayerRect();
  setTimeout(syncNativePlayerRect, 60);
  resetControlsAutoHide();
};

window.onNativeMiniClosed = function () {
  clearWatchTransitionClasses();
  miniPlayer.classList.add("hidden");
  watchSheet.classList.add("hidden");
  currentWatchMode = "none";
  state.activeVideo = null;
  render();
};

function syncNativePlayerRect() {
  if (!IS_ANDROID) return;
  document.documentElement.setAttribute("data-native-video", currentWatchMode);
  if (currentWatchMode === "none") {
    if (typeof window.AndroidApp.setMiniMode === "function") {
      window.AndroidApp.setMiniMode(false);
    }
    window.AndroidApp.setPlayerRect(0, 0, 0, 0, false, false);
    return;
  }
  if (currentWatchMode === "mini") {
    // Trên Android, hiển thị video thật chạy nổi trên WebView qua native playerContainer
    miniPlayer.classList.add("hidden");
    updateMiniChromeState();
    if (typeof window.AndroidApp.setMiniMode === "function") {
      window.AndroidApp.setMiniMode(true);
    }
    return;
  }
  if (typeof window.AndroidApp.setMiniMode === "function") {
    window.AndroidApp.setMiniMode(false);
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
  scheduleMiniPosition(true);
});

if (window.visualViewport) {
  window.visualViewport.addEventListener("resize", () => {
    scheduleMiniPosition(true);
  });
}

window.onNativeStreamFallback = function (msg) {
  showToast(msg || "Đã chuyển sang luồng dự phòng");
};

const playerPosterOverlay = document.getElementById("playerPosterOverlay");
const playerPosterImg = document.getElementById("playerPosterImg");
let posterFadeTimer = null;

function getThumbCandidates(v) {
  const list = [];
  const pushUnique = (u) => {
    if (u && typeof u === "string" && !list.includes(u)) list.push(u);
  };
  if (v && typeof v.ytId === "string" && /^[a-zA-Z0-9_-]{11}$/.test(v.ytId)) {
    // Ưu tiên hq720.jpg (1280x720, không viền đen) -> sddefault.jpg (640x480) -> URL gốc -> hqdefault.jpg
    pushUnique(`https://i.ytimg.com/vi/${v.ytId}/hq720.jpg`);
    pushUnique(`https://i.ytimg.com/vi/${v.ytId}/sddefault.jpg`);
    if (v.thumbUrl) pushUnique(v.thumbUrl);
    pushUnique(`https://i.ytimg.com/vi/${v.ytId}/hqdefault.jpg`);
  } else if (v && v.thumbUrl) {
    pushUnique(v.thumbUrl);
  }
  return list;
}

function advanceThumbFallback(img) {
  if (!(img instanceof HTMLImageElement)) return false;
  const raw = img.dataset.thumbFallbacks;
  if (!raw) return false;
  try {
    const queue = JSON.parse(raw);
    if (Array.isArray(queue) && queue.length > 0) {
      const next = queue.shift();
      img.dataset.thumbFallbacks = JSON.stringify(queue);
      if (next && img.src !== next) {
        img.src = next;
        return true;
      }
    }
  } catch {
    // Bỏ qua nếu dữ liệu fallback không hợp lệ
  }
  img.dataset.thumbFallbacks = "[]";
  return false;
}

function showPlayerPoster(vOrUrl, showSpinner = true) {
  if (!playerPosterOverlay || !playerPosterImg) return;
  clearTimeout(posterFadeTimer);
  let candidates = [];
  if (typeof vOrUrl === "string") {
    if (vOrUrl) candidates = [vOrUrl];
  } else if (vOrUrl) {
    candidates = getThumbCandidates(vOrUrl);
  }
  const thumbUrl = candidates[0] || "";
  const fallbacks = candidates.slice(1);
  if (thumbUrl) {
    playerPosterImg.dataset.thumbFallbacks = JSON.stringify(fallbacks);
    playerPosterImg.src = thumbUrl;
    playerPosterImg.style.display = "block";
  } else {
    playerPosterImg.dataset.thumbFallbacks = "[]";
    playerPosterImg.removeAttribute("src");
    playerPosterImg.style.display = "none";
  }
  playerPosterOverlay.classList.toggle("no-spinner", !showSpinner);
  playerPosterOverlay.classList.remove("hidden", "is-fading");
  document.getElementById("watchPlayer")?.classList.toggle("is-loading", showSpinner);
}

function hidePlayerPoster(fade = false) {
  if (!playerPosterOverlay) return;
  clearTimeout(posterFadeTimer);
  document.getElementById("watchPlayer")?.classList.remove("is-loading");
  if (!fade || playerPosterOverlay.classList.contains("hidden")) {
    playerPosterOverlay.classList.add("hidden");
    playerPosterOverlay.classList.remove("is-fading", "no-spinner");
    return;
  }
  playerPosterOverlay.classList.add("is-fading");
  posterFadeTimer = setTimeout(() => {
    playerPosterOverlay.classList.add("hidden");
    playerPosterOverlay.classList.remove("is-fading", "no-spinner");
  }, 260);
}

window.onNativeFirstFrame = function () {
  hidePlayerPoster(true);
};

window.onNativePlaybackError = function (msg) {
  hidePlayerPoster(false);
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
  if (durSec > 0) state.durationSec = durSec;
  if (playerScrubber.classList.contains("is-scrubbing") || Date.now() - lastScrubEndAt < 450) {
    return;
  }
  state.currentSec = posSec;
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
    tag: "NO ADS"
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
    tag: "LIVE RADIO"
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
    tag: "UI / UX"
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
    tag: "AUDIO HD"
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
    tag: "ESPORTS"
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
    tag: "PODCAST"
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

const DEMO_IDS = new Set(["v1", "v2", "v3", "v4", "v5", "v6"]);
const DEMO_CHANNELS = new Set(["NewPipe Studio", "Chillhop VN"]);

const initialSavedIds = IS_ANDROID
  ? (Array.isArray(saved?.savedIds) ? saved.savedIds.filter((id) => !DEMO_IDS.has(id)) : [])
  : (saved?.savedIds || ["v2"]);
const initialHistoryIds = IS_ANDROID
  ? (Array.isArray(saved?.historyIds) ? saved.historyIds.filter((id) => !DEMO_IDS.has(id)) : [])
  : (Array.isArray(saved?.historyIds) ? saved.historyIds : []);
const initialSubChannels = IS_ANDROID
  ? (Array.isArray(saved?.subscribedChannels) ? saved.subscribedChannels.filter((ch) => !DEMO_CHANNELS.has(ch)) : [])
  : (saved?.subscribedChannels || ["NewPipe Studio", "Chillhop VN"]);

const state = {
  tab: "home",
  libraryTab: "saved",
  category: "all",
  search: "",
  theme: saved?.theme === "dark" ? "dark" : "light",
  isPlaying: true,
  currentSec: 0,
  durationSec: 0,
  liveFeedItems: [],
  liveFeedLoading: false,
  liveFeedError: "",
  feedLoadingMore: false,
  feedHasMore: true,
  feedGenSeq: 0,
  searchResults: null,
  relatedVideos: Array.isArray(saved?.relatedVideos)
    ? saved.relatedVideos.filter((v) => v && typeof v.id === "string" && typeof v.title === "string").slice(0, 30)
    : [],
  savedIds: new Set(initialSavedIds),
  historyIds: initialHistoryIds,
  searchHistory: Array.isArray(saved?.searchHistory)
    ? saved.searchHistory.filter((q) => typeof q === "string" && q.trim()).slice(0, 15)
    : [],
  customVideos: Array.isArray(saved?.customVideos)
    ? saved.customVideos.filter((v) => v && typeof v.ytId === "string" && /^[a-zA-Z0-9_-]{11}$/.test(v.ytId))
    : [],
  subscribedChannels: new Set(initialSubChannels),
  selectedSubChannel: null,
  activeVideo: null
};

function persistState() {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        theme: state.theme,
        savedIds: [...state.savedIds],
        historyIds: state.historyIds.slice(0, 30),
        searchHistory: state.searchHistory.slice(0, 15),
        relatedVideos: state.relatedVideos.slice(0, 30),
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
    for (const v of channelState.videos) if (!map.has(v.id)) map.set(v.id, v);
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
      tag: "NO ADS"
    };
    state.customVideos = [existing, ...state.customVideos].slice(0, 30);
    persistState();
  }
  return existing;
}

function syncNativeTheme(theme) {
  if (IS_ANDROID && typeof window.AndroidApp?.setAppTheme === "function") {
    window.AndroidApp.setAppTheme(theme === "light" ? "light" : "dark");
  }
}

document.documentElement.setAttribute("data-theme", state.theme);
syncNativeTheme(state.theme);

// DOM elements
const phoneFrame = document.getElementById("phoneFrame");
const screenContent = document.getElementById("screenContent");
const tabContent = document.getElementById("tabContent");
const chipsBar = document.getElementById("chipsBar");
const searchOverlay = document.getElementById("searchOverlay");
const searchInput = document.getElementById("searchInput");
const clearSearchBtn = document.getElementById("clearSearchBtn");
const searchDropdown = document.getElementById("searchDropdown");
const channelOverlay = document.getElementById("channelOverlay");
const channelHeaderTitle = document.getElementById("channelHeaderTitle");
const channelScroll = document.getElementById("channelScroll");
const channelContent = document.getElementById("channelContent");
const closeChannelBtn = document.getElementById("closeChannelBtn");
const dockLens = document.getElementById("dockLens");

const channelState = {
  open: false,
  url: "",
  name: "",
  avatarUrl: "",
  avatarColor: "#cc2222",
  initials: "YT",
  subs: "",
  verified: false,
  bannerUrl: "",
  description: "",
  loading: false,
  loadingMore: false,
  hasMore: false,
  error: "",
  genSeq: 0,
  videos: []
};

const VERIFIED_BADGE_SVG = `<span class="channel-verified" title="Đã xác minh" aria-label="Đã xác minh"><svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M12 2.2a9.8 9.8 0 1 0 0 19.6 9.8 9.8 0 0 0 0-19.6zm4.6 7.5-5.3 5.3a.9.9 0 0 1-1.27 0l-2.6-2.6a.9.9 0 1 1 1.27-1.27l1.96 1.96 4.66-4.66a.9.9 0 1 1 1.28 1.27z"/></svg></span>`;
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

  const thumbCandidates = getThumbCandidates(v);
  const thumbSrc = thumbCandidates[0] || "";
  const thumbFallbacksAttr = escapeHtml(JSON.stringify(thumbCandidates.slice(1)));
  const thumbContent = thumbSrc
    ? `<img class="yt-thumb-img" src="${escapeHtml(thumbSrc)}" alt="${safeTitle}" loading="lazy" referrerpolicy="no-referrer" data-fallback-gradient="${escapeHtml(v.gradient)}" data-thumb-fallbacks="${thumbFallbacksAttr}" />`
    : `<div class="yt-thumb-art" style="background: ${v.gradient};">
        <span class="yt-thumb-emoji">${v.emoji}</span>
        <span class="yt-thumb-tag">${escapeHtml(v.tag)}</span>
      </div>`;

  const avatarInner = v.avatarUrl
    ? `<img class="avatar-img" src="${escapeHtml(v.avatarUrl)}" alt="${escapeHtml(v.avatar)}" loading="lazy" referrerpolicy="no-referrer" data-fallback-initials="${escapeHtml(v.avatar)}" />`
    : escapeHtml(v.avatar);
  const avatarHtml = `<div class="yt-avatar" style="background:${v.avatarColor}" data-channel-url="${escapeHtml(v.channelUrl || "")}" data-channel-name="${escapeHtml(v.channel || "")}" data-channel-color="${escapeHtml(v.avatarColor || "#cc2222")}" data-channel-avatar-url="${escapeHtml(v.avatarUrl || "")}" data-fallback-initials="${escapeHtml(v.avatar)}">${avatarInner}</div>`;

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

const MAX_FEED_ITEMS = 120;

function removeFeedFooter() {
  tabContent.querySelectorAll(".feed-more-loader, .feed-end-note").forEach((el) => el.remove());
}

function showFeedMoreLoader() {
  removeFeedFooter();
  tabContent.insertAdjacentHTML(
    "beforeend",
    `<div class="feed-more-loader"><div class="spinner"></div><span>Đang tải thêm video...</span></div>`
  );
}

function showFeedEndNote() {
  removeFeedFooter();
  if (state.liveFeedItems.length >= 10) {
    tabContent.insertAdjacentHTML(
      "beforeend",
      `<div class="feed-end-note">Đã hiển thị hết video</div>`
    );
  }
}

let feedSpinnerTimer = null;

async function fetchAndroidFeed(category, silent = false, useCache = false) {
  if (!IS_ANDROID) return;
  const reqGen = ++state.feedGenSeq;
  clearTimeout(feedSpinnerTimer);
  state.feedLoadingMore = false;
  state.feedHasMore = true;
  const hasExisting = state.liveFeedItems.length > 0;
  const canUseCache = useCache && !silent && typeof window.AndroidApp?.loadCategoryCached === "function";

  if (!silent || !hasExisting) {
    state.liveFeedError = "";
    state.searchResults = null;
    if (canUseCache) {
      // Tránh chớp vòng xoay khi lấy tức thì từ bộ nhớ đệm Kotlin
      feedSpinnerTimer = setTimeout(() => {
        if (reqGen === state.feedGenSeq && state.tab === "home") {
          state.liveFeedLoading = true;
          renderHomeTab();
        }
      }, 100);
    } else {
      state.liveFeedLoading = true;
      if (state.tab === "home") renderHomeTab();
    }
  }

  const res = canUseCache
    ? await callNativeAsync("loadCategoryCached", category)
    : await callNativeAsync("loadCategory", category);
  if (reqGen !== state.feedGenSeq) return;
  clearTimeout(feedSpinnerTimer);
  state.liveFeedLoading = false;
  if (res && res.ok && Array.isArray(res.items) && res.items.length > 0) {
    state.liveFeedItems = res.items;
    state.liveFeedError = "";
    state.feedHasMore = res.hasMore !== false && res.items.length < MAX_FEED_ITEMS;
    if (!res.fromCache) requestMissingChannelAvatars(res.items);
  } else if (!silent || !hasExisting) {
    state.liveFeedError = (res && res.error) || "Không tải được danh sách YouTube";
    state.feedHasMore = false;
  }
  if (state.tab === "home") renderHomeTab();
}

async function runAndroidSearch(query, silent = false) {
  if (!IS_ANDROID || !query.trim()) return;
  const reqGen = ++state.feedGenSeq;
  state.feedLoadingMore = false;
  state.feedHasMore = true;
  const hasExisting = state.liveFeedItems.length > 0;
  if (!silent || !hasExisting) {
    state.liveFeedLoading = true;
    state.liveFeedError = "";
    if (state.tab === "home") renderHomeTab();
  }

  const res = await callNativeAsync("searchVideos", query.trim());
  if (reqGen !== state.feedGenSeq) return;
  state.liveFeedLoading = false;
  if (res && res.ok && Array.isArray(res.items)) {
    state.searchResults = res.items;
    state.liveFeedItems = res.items;
    state.liveFeedError = "";
    state.feedHasMore = res.hasMore === true && res.items.length < MAX_FEED_ITEMS;
    requestMissingChannelAvatars(res.items);
  } else if (!silent || !hasExisting) {
    state.liveFeedError = (res && res.error) || "Lỗi tìm kiếm YouTube";
    state.feedHasMore = false;
  }
  if (state.tab === "home") renderHomeTab();
}

async function loadMoreAndroidFeed() {
  if (!IS_ANDROID || state.tab !== "home") return;
  if (state.liveFeedLoading || state.feedLoadingMore || !state.feedHasMore) return;
  if (!watchSheet.classList.contains("hidden") || !searchOverlay.classList.contains("hidden")) return;
  if (state.liveFeedItems.length === 0 || state.liveFeedItems.length >= MAX_FEED_ITEMS) {
    state.feedHasMore = false;
    showFeedEndNote();
    return;
  }
  if (typeof window.AndroidApp?.loadMoreFeed !== "function") return;

  const reqGen = state.feedGenSeq;
  state.feedLoadingMore = true;
  showFeedMoreLoader();

  const res = await callNativeAsync("loadMoreFeed", "");
  if (reqGen !== state.feedGenSeq || state.tab !== "home") return;
  state.feedLoadingMore = false;
  removeFeedFooter();

  if (res && res.ok && Array.isArray(res.items) && res.items.length > 0) {
    const domIds = new Set(
      [...tabContent.querySelectorAll(".yt-video-card[data-video-id]")].map((el) => el.dataset.videoId)
    );
    const knownIds = new Set(state.liveFeedItems.map((v) => v.id));
    const fresh = [];
    for (const item of res.items) {
      if (!item || !item.id || knownIds.has(item.id)) continue;
      knownIds.add(item.id);
      if (state.liveFeedItems.length < MAX_FEED_ITEMS) {
        state.liveFeedItems.push(item);
        if (state.searchResults) state.searchResults.push(item);
        if (!domIds.has(item.id)) {
          domIds.add(item.id);
          fresh.push(item);
        }
      }
    }
    if (fresh.length > 0) {
      tabContent.insertAdjacentHTML("beforeend", fresh.map(renderVideoCard).join(""));
      requestMissingChannelAvatars(fresh);
    }
    state.feedHasMore = res.hasMore !== false && state.liveFeedItems.length < MAX_FEED_ITEMS;
    if (!state.feedHasMore) showFeedEndNote();
  } else {
    state.feedHasMore = false;
    showFeedEndNote();
  }
}

function requestMissingChannelAvatars(items) {
  if (!IS_ANDROID || !Array.isArray(items) || typeof window.AndroidApp?.fetchChannelAvatars !== "function") return;
  const missing = [...new Set(
    items
      .filter((v) => v && !v.avatarUrl && v.channelUrl)
      .map((v) => v.channelUrl)
  )];
  if (missing.length > 0) {
    window.AndroidApp.fetchChannelAvatars(JSON.stringify(missing));
  }
}

function setWatchAvatar(v) {
  const avatarEl = document.getElementById("watchAvatar");
  if (!avatarEl || !v) return;
  avatarEl.style.background = v.avatarColor || "#cc2222";
  avatarEl.dataset.channelUrl = v.channelUrl || "";
  avatarEl.dataset.fallbackInitials = v.avatar || "YT";
  if (v.avatarUrl) {
    avatarEl.innerHTML = `<img class="avatar-img" src="${escapeHtml(v.avatarUrl)}" alt="${escapeHtml(v.avatar || "YT")}" referrerpolicy="no-referrer" data-fallback-initials="${escapeHtml(v.avatar || "YT")}" />`;
  } else {
    avatarEl.textContent = v.avatar || "YT";
  }
}

window.onNativeChannelAvatars = function (avatarMap) {
  if (!avatarMap || typeof avatarMap !== "object") return;
  const updateList = (list) => {
    if (!Array.isArray(list)) return;
    for (const v of list) {
      if (v && !v.avatarUrl && v.channelUrl && avatarMap[v.channelUrl]) {
        v.avatarUrl = avatarMap[v.channelUrl];
      }
    }
  };
  updateList(state.liveFeedItems);
  updateList(state.searchResults);
  updateList(state.relatedVideos);
  updateList(state.customVideos);
  if (state.activeVideo && !state.activeVideo.avatarUrl && avatarMap[state.activeVideo.channelUrl]) {
    state.activeVideo.avatarUrl = avatarMap[state.activeVideo.channelUrl];
    setWatchAvatar(state.activeVideo);
  }
  document.querySelectorAll("[data-channel-url]").forEach((el) => {
    const url = el.dataset.channelUrl;
    if (!url || !avatarMap[url] || el.querySelector("img.avatar-img")) return;
    const initials = el.dataset.fallbackInitials || "YT";
    const dot = el.querySelector(".sub-dot");
    el.innerHTML = `<img class="avatar-img" src="${escapeHtml(avatarMap[url])}" alt="${escapeHtml(initials)}" loading="lazy" referrerpolicy="no-referrer" data-fallback-initials="${escapeHtml(initials)}" />${dot ? '<span class="sub-dot"></span>' : ""}`;
  });
};

function buildPersonalizedHomeFeed(baseItems) {
  if (!state.relatedVideos.length || state.category !== "all" || state.searchResults) {
    return baseItems;
  }
  const historySet = new Set(state.historyIds);
  const seen = new Set();
  const baseUnique = [];
  for (const item of baseItems) {
    if (item && item.id && !seen.has(item.id)) {
      seen.add(item.id);
      baseUnique.push(item);
    }
  }
  // Ưu tiên đề xuất chưa xem từ lịch sử nhiều video gần nhất
  const recPool = state.relatedVideos
    .filter((item) => item && item.id && !seen.has(item.id) && !historySet.has(item.id))
    .slice(0, 12);
  if (!recPool.length) return baseUnique;

  // Xen kẽ đề xuất cá nhân cùng bảng xếp hạng Trang chủ
  const mixed = [];
  let rIdx = 0;
  let bIdx = 0;
  while (bIdx < baseUnique.length || rIdx < recPool.length) {
    if (bIdx < baseUnique.length) mixed.push(baseUnique[bIdx++]);
    if (bIdx < baseUnique.length) mixed.push(baseUnique[bIdx++]);
    if (rIdx < recPool.length) mixed.push(recPool[rIdx++]);
  }
  return mixed;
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
    const items = state.searchResults || buildPersonalizedHomeFeed(state.liveFeedItems);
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
          <div class="sub-circle-avatar" style="background:${c.avatarColor}" data-channel-url="${escapeHtml(c.channelUrl || "")}" data-fallback-initials="${escapeHtml(c.avatar)}">
            ${c.avatarUrl ? `<img class="avatar-img" src="${escapeHtml(c.avatarUrl)}" alt="${escapeHtml(c.avatar)}" loading="lazy" referrerpolicy="no-referrer" data-fallback-initials="${escapeHtml(c.avatar)}" />` : escapeHtml(c.avatar)}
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

  const savedVideos = allVideos.filter((v) => state.savedIds.has(v.id));
  const historyVideos = state.historyIds
    .map((id) => findVideoById(id))
    .filter(Boolean);

  let listVideos = [];
  let emptyText = "";
  if (state.libraryTab === "saved") {
    listVideos = savedVideos;
    emptyText = "Chưa có video nào được lưu. Bấm biểu tượng đánh dấu để thêm vào Xem sau.";
  } else {
    listVideos = historyVideos;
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
          <span>Xóa lịch sử (${historyVideos.length})</span>
        </button>
      </div>

      <div class="lib-tabs">
        <button class="lib-tab-btn ${state.libraryTab === "saved" ? "active" : ""}" data-lib-tab="saved" type="button">Đã lưu (${savedVideos.length})</button>
        <button class="lib-tab-btn ${state.libraryTab === "history" ? "active" : ""}" data-lib-tab="history" type="button">Đã xem (${historyVideos.length})</button>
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
    syncNativeTheme(state.theme);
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
  if (IS_ANDROID && currentWatchMode === "mini") {
    requestAnimationFrame(updateMiniChromeState);
  } else if (!IS_ANDROID && !miniPlayer.classList.contains("hidden")) {
    scheduleMiniPosition(true);
  }
}

let watchTransitionTimer = null;
let miniCloseTimer = null;

function clearWatchTransitionClasses() {
  clearTimeout(watchTransitionTimer);
  phoneFrame.classList.remove("is-swipe-minimizing");
  watchSheet.classList.remove("is-minimizing", "is-closing", "is-dragging", "is-snap-back", "from-mini");
  watchSheet.style.transform = "";
  watchSheet.style.borderRadius = "";
  watchSheet.style.opacity = "";
}

function playTabReveal() {
  tabContent.classList.remove("tab-fade-in", "cat-slide-left", "cat-slide-right");
  void tabContent.offsetWidth;
  tabContent.classList.add("tab-fade-in");
}

function playCategoryReveal(swipeDir) {
  if (!swipeDir) return;
  tabContent.classList.remove("tab-fade-in", "cat-slide-left", "cat-slide-right");
  void tabContent.offsetWidth;
  tabContent.classList.add(swipeDir > 0 ? "cat-slide-left" : "cat-slide-right");
}

function getHomeCategories() {
  return [...document.querySelectorAll(".chip[data-category]")].map((c) => c.dataset.category);
}

function selectHomeCategory(category, { swipeDir = 0, useCache = true } = {}) {
  const categories = getHomeCategories();
  if (!categories.includes(category)) return;
  const changed = state.category !== category || state.searchResults !== null;
  state.category = category;
  state.searchResults = null;
  resetSearch();

  let activeChip = null;
  document.querySelectorAll(".chip[data-category]").forEach((c) => {
    const isAct = c.dataset.category === category;
    c.classList.toggle("active", isAct);
    if (isAct) activeChip = c;
  });

  if (category === "all") {
    chipsBar.scrollTo({ left: 0, behavior: "smooth" });
  } else if (activeChip && typeof activeChip.scrollIntoView === "function") {
    activeChip.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
  }

  screenContent.scrollTop = 0;
  lastScrollTop = 0;
  setChromeHidden(false);
  removeFeedFooter();

  if (IS_ANDROID) {
    if (changed || !state.liveFeedItems.length) {
      fetchAndroidFeed(category, false, useCache);
    }
  } else {
    renderHomeTab();
  }
  if (swipeDir !== 0 && changed) {
    playCategoryReveal(swipeDir);
  }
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
  setQualityMode(false);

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
    showPlayerPoster(v);
    setPlayPauseIcon(true);
    timeEl.textContent = "Đang tải luồng phát...";
    timeEl.classList.remove("live");
    scrubberEl.style.width = "0%";

    document.getElementById("watchTitle").textContent = v.title;
    document.getElementById("watchMeta").textContent = `${v.views || ""}${v.date ? ` · ${v.date}` : ""}`;
    setWatchAvatar(v);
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
        hidePlayerPoster(false);
        showToast((detail && detail.error) || "Không phát được video");
        timeEl.textContent = "Lỗi tải luồng";
        return;
      }
      // Cập nhật metadata thật & danh sách liên quan (giữ lại avatarUrl nếu detail trả rỗng)
      const merged = { ...v, ...detail, avatarUrl: detail.avatarUrl || v.avatarUrl || "" };
      state.activeVideo = merged;
      const idx = state.customVideos.findIndex((item) => item.id === merged.id);
      if (idx >= 0) {
        state.customVideos[idx] = merged;
        persistState();
      }
      document.getElementById("watchTitle").textContent = merged.title;
      document.getElementById("watchMeta").textContent = `${merged.views || ""}${merged.date ? ` · ${merged.date}` : ""}${merged.quality ? ` · ${merged.quality}` : ""}`;
      setWatchAvatar(merged);
      document.getElementById("watchChannelName").textContent = merged.channel;
      document.getElementById("watchChannelSubs").textContent = merged.subs || "";
      updateWatchButtons();

      if (Array.isArray(detail.related)) {
        // Gộp đề xuất từ nhiều video gần nhất thay vì ghi đè sạch để Trang chủ nhớ gu người xem
        const historySet = new Set(state.historyIds);
        const freshPool = detail.related.slice(0, 8);
        const combined = [...freshPool, ...state.relatedVideos];
        const deduped = [];
        const seenRel = new Set();
        for (const item of combined) {
          if (item && item.id && !seenRel.has(item.id) && !historySet.has(item.id)) {
            seenRel.add(item.id);
            deduped.push(item);
            if (deduped.length >= 30) break;
          }
        }
        state.relatedVideos = deduped;
        persistState();
        document.getElementById("upnextList").innerHTML = detail.related.map(renderVideoCard).join("");
        requestMissingChannelAvatars(detail.related);
      }
      syncNativePlayerRect();
    });
    return;
  }

  // Nếu là video YouTube thật trên web -> nhúng youtube-nocookie.com bằng createElement an toàn
  if (v.ytId) {
    hidePlayerPoster(false);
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

  hidePlayerPoster(false);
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
  setQualityMode(false);
  clearWatchTransitionClasses();
  clearTimeout(miniCloseTimer);

  hidePlayerPoster(false);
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

function minimizeWatch(fromRect = null) {
  const v = state.activeVideo;
  if (!v) {
    closeWatch(true);
    return;
  }
  const playerEl = document.getElementById("watchPlayer");
  playerEl.classList.remove("is-css-fullscreen", "fs-exiting");
  document.getElementById("fullscreenBtn").innerHTML = EXPAND_SVG;
  setQualityMode(false);
  hidePlayerPoster(false);
  embedContainer.innerHTML = "";
  embedContainer.classList.add("hidden");

  if (IS_ANDROID && nativeFullscreen) {
    nativeFullscreen = false;
    window.AndroidApp.setOrientationLandscape(false);
  }

  // Chế độ mini trên Android dùng playerContainer native chạy hình video thật (ẩn #miniPlayer HTML)
  if (IS_ANDROID) {
    currentWatchMode = "mini";
    miniPlayer.classList.add("hidden");
    clearWatchTransitionClasses();
    watchSheet.classList.add("hidden");
    if (fromRect && typeof window.AndroidApp?.setMiniModeFrom === "function") {
      document.documentElement.setAttribute("data-native-video", "mini");
      updateMiniChromeState();
      window.AndroidApp.setMiniModeFrom(fromRect.left, fromRect.top, fromRect.scale);
    } else {
      syncNativePlayerRect();
    }
    render();
    return;
  }

  // Trên Web preview: dùng #miniPlayer HTML + thumbnail sạch
  currentWatchMode = "none";
  const thumbCandidates = getThumbCandidates(v);
  const thumbSrc = thumbCandidates[0] || "";
  const thumbFallbacksAttr = escapeHtml(JSON.stringify(thumbCandidates.slice(1)));
  if (thumbSrc) {
    miniThumb.style.background = v.gradient;
    miniThumb.innerHTML = `<img src="${escapeHtml(thumbSrc)}" alt="${escapeHtml(v.title)}" draggable="false" referrerpolicy="no-referrer" data-thumb-fallbacks="${thumbFallbacksAttr}" />`;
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
  applyMiniPosition(false);

  watchTransitionTimer = setTimeout(() => {
    watchSheet.classList.add("hidden");
    clearWatchTransitionClasses();
  }, 520);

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
  const next = !!hidden;
  if (phoneFrame.classList.contains("chrome-hidden") === next) return;
  phoneFrame.classList.toggle("chrome-hidden", next);
  if (IS_ANDROID) {
    if (currentWatchMode === "mini") updateMiniChromeState();
  } else {
    scheduleMiniPosition(true);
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
    // Lướt vô tận: tự tải thêm video khi cuộn còn cách đáy <= 450px trên Trang chủ
    if (
      IS_ANDROID &&
      state.tab === "home" &&
      delta >= 0 &&
      screenContent.scrollTop + screenContent.clientHeight >= screenContent.scrollHeight - 450
    ) {
      loadMoreAndroidFeed();
    }
  },
  { passive: true }
);

function setSearchOpen(open) {
  phoneFrame.classList.toggle("search-open", open);
  searchOverlay.classList.toggle("hidden", !open);
  if (open) {
    renderSearchDropdown(searchInput.value);
  } else if (searchDropdown) {
    searchDropdown.classList.add("hidden");
  }
  if (IS_ANDROID) {
    if (currentWatchMode === "mini") updateMiniChromeState();
  } else {
    scheduleMiniPosition(true);
  }
}

const CLOCK_SVG = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><polyline points="12 7.5 12 12 15 13.8"/></svg>`;
const SEARCH_ICO_SVG = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="10.8" cy="10.8" r="6.8"/><line x1="15.8" y1="15.8" x2="20.2" y2="20.2"/></svg>`;
const FILL_ARROW_SVG = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><line x1="17" y1="17" x2="7" y2="7"/><polyline points="7 15 7 7 15 7"/></svg>`;
const REMOVE_X_SVG = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>`;

let suggestTimer = null;
let suggestSeq = 0;

function addSearchHistory(query) {
  const q = String(query || "").trim();
  if (!q) return;
  state.searchHistory = [q, ...state.searchHistory.filter((item) => item.toLowerCase() !== q.toLowerCase())].slice(0, 15);
  persistState();
}

function submitSearchQuery(rawQuery) {
  const raw = String(rawQuery || "").trim();
  if (!raw) return;
  const ytId = extractYouTubeId(raw);
  if (ytId) {
    setSearchOpen(false);
    resetSearch();
    openWatch(null, ytId);
    return;
  }
  addSearchHistory(raw);
  searchInput.value = raw;
  clearSearchBtn.classList.remove("hidden");
  setSearchOpen(false);
  state.tab = "home";
  setActiveNavTab("home");
  screenContent.scrollTop = 0;
  if (IS_ANDROID) {
    runAndroidSearch(raw);
  } else {
    state.search = raw.toLowerCase();
    if (!watchSheet.classList.contains("hidden")) {
      minimizeWatch();
    } else {
      render();
    }
  }
}

function renderSearchDropdown(rawQuery, remoteSuggestions = null) {
  if (!searchDropdown || searchOverlay.classList.contains("hidden")) return;
  const q = String(rawQuery || "").trim();
  const qLower = q.toLowerCase();

  if (!q) {
    if (!state.searchHistory.length) {
      searchDropdown.innerHTML = `<div class="search-dropdown-empty">Chưa có lịch sử tìm kiếm. Nhập từ khóa hoặc dán link YouTube.</div>`;
    } else {
      searchDropdown.innerHTML = `
        <div class="search-dropdown-header">
          <span>Tìm kiếm gần đây</span>
          <button class="search-clear-all-btn" data-clear-search-history="1" type="button">Xóa tất cả</button>
        </div>
        ${state.searchHistory
          .map(
            (item) => `
          <div class="search-suggest-row" data-suggest-run="${escapeHtml(item)}" role="option">
            <span class="search-suggest-ico">${CLOCK_SVG}</span>
            <span class="search-suggest-text">${escapeHtml(item)}</span>
            <button class="search-suggest-action" data-remove-history="${escapeHtml(item)}" title="Xóa khỏi lịch sử" aria-label="Xóa" type="button">${REMOVE_X_SVG}</button>
          </div>
        `
          )
          .join("")}
      `;
    }
    searchDropdown.classList.remove("hidden");
    return;
  }

  // Đang nhập chữ: kết hợp lịch sử khớp + đề xuất (YouTube thật trên Android / local trên Web)
  const historyMatches = state.searchHistory.filter((h) => h.toLowerCase().includes(qLower)).slice(0, 3);
  const seen = new Set(historyMatches.map((h) => h.toLowerCase()));
  let suggestions = [];
  if (Array.isArray(remoteSuggestions)) {
    suggestions = remoteSuggestions.filter((s) => s && !seen.has(s.toLowerCase()));
  } else if (!IS_ANDROID) {
    const localPool = [];
    for (const v of getAllVideos()) {
      if (v.title.toLowerCase().includes(qLower)) localPool.push(v.title);
      if (v.channel.toLowerCase().includes(qLower)) localPool.push(v.channel);
    }
    suggestions = [...new Set(localPool)].filter((s) => !seen.has(s.toLowerCase())).slice(0, 8);
  }

  const rows = [
    ...historyMatches.map((item) => ({ text: item, isHistory: true })),
    ...suggestions.map((item) => ({ text: item, isHistory: false }))
  ];

  if (!rows.length) {
    searchDropdown.innerHTML = `
      <div class="search-suggest-row" data-suggest-run="${escapeHtml(q)}" role="option">
        <span class="search-suggest-ico">${SEARCH_ICO_SVG}</span>
        <span class="search-suggest-text">${escapeHtml(q)}</span>
      </div>
    `;
  } else {
    searchDropdown.innerHTML = rows
      .map(
        (r) => `
      <div class="search-suggest-row" data-suggest-run="${escapeHtml(r.text)}" role="option">
        <span class="search-suggest-ico">${r.isHistory ? CLOCK_SVG : SEARCH_ICO_SVG}</span>
        <span class="search-suggest-text">${escapeHtml(r.text)}</span>
        <button class="search-suggest-action" data-suggest-fill="${escapeHtml(r.text)}" title="Điền vào ô tìm kiếm" aria-label="Điền" type="button">${FILL_ARROW_SVG}</button>
      </div>
    `
      )
      .join("");
  }
  searchDropdown.classList.remove("hidden");
}

if (searchDropdown) {
  searchDropdown.addEventListener("click", (e) => {
    const clearAll = e.target.closest("[data-clear-search-history]");
    if (clearAll) {
      e.stopPropagation();
      state.searchHistory = [];
      persistState();
      renderSearchDropdown("");
      return;
    }
    const rmBtn = e.target.closest("[data-remove-history]");
    if (rmBtn) {
      e.stopPropagation();
      const target = rmBtn.dataset.removeHistory;
      state.searchHistory = state.searchHistory.filter((item) => item !== target);
      persistState();
      renderSearchDropdown(searchInput.value);
      return;
    }
    const fillBtn = e.target.closest("[data-suggest-fill]");
    if (fillBtn) {
      e.stopPropagation();
      const text = fillBtn.dataset.suggestFill;
      searchInput.value = text;
      clearSearchBtn.classList.toggle("hidden", !text);
      searchInput.focus();
      searchInput.dispatchEvent(new Event("input"));
      return;
    }
    const row = e.target.closest("[data-suggest-run]");
    if (row) {
      submitSearchQuery(row.dataset.suggestRun);
    }
  });
}

function syncChannelSubBtn() {
  const btn = document.getElementById("channelSubBtn");
  if (!btn || !channelState.open) return;
  const isSub = state.subscribedChannels.has(channelState.name);
  btn.textContent = isSub ? "Đã đăng ký" : "Đăng ký";
  btn.classList.toggle("subscribed", isSub);
}

function renderChannelFooter() {
  channelContent.querySelectorAll(".channel-more-loader, .channel-end-note").forEach((el) => el.remove());
  const listEl = channelContent.querySelector(".channel-videos-list");
  if (!listEl) return;
  if (channelState.loadingMore) {
    listEl.insertAdjacentHTML(
      "afterend",
      `<div class="feed-more-loader channel-more-loader"><div class="spinner"></div><span>Đang tải thêm video...</span></div>`
    );
  } else if (!channelState.hasMore && channelState.videos.length >= 10) {
    listEl.insertAdjacentHTML(
      "afterend",
      `<div class="feed-end-note channel-end-note">Đã hiển thị hết video của kênh</div>`
    );
  }
}

function renderChannelPage() {
  if (!channelOverlay || !channelContent) return;
  channelHeaderTitle.textContent = channelState.name || "Kênh";

  const avatarInner = channelState.avatarUrl
    ? `<img class="avatar-img" src="${escapeHtml(channelState.avatarUrl)}" alt="${escapeHtml(channelState.initials)}" referrerpolicy="no-referrer" data-fallback-initials="${escapeHtml(channelState.initials)}" />`
    : escapeHtml(channelState.initials);
  const bannerHtml = channelState.bannerUrl
    ? `<div class="channel-banner-wrap"><img class="channel-banner-img" src="${escapeHtml(channelState.bannerUrl)}" alt="" referrerpolicy="no-referrer" /></div>`
    : "";
  const isSub = state.subscribedChannels.has(channelState.name);
  const metaText = channelState.subs || (channelState.videos.length ? `${channelState.videos.length} video` : "");

  let bodyHtml = "";
  if (channelState.loading) {
    bodyHtml = `<div class="loading-state"><div class="spinner"></div><div>Đang tải video của kênh...</div></div>`;
  } else if (channelState.error) {
    bodyHtml = `
      <div class="empty-state">
        <div style="font-size:32px;">📡</div>
        <div>${escapeHtml(channelState.error)}</div>
        <button class="yt-sub-btn" id="retryChannelBtn" type="button">Thử lại</button>
      </div>
    `;
  } else if (!channelState.videos.length) {
    bodyHtml = `<div class="empty-state"><div style="font-size:32px;">🎬</div><div>Kênh chưa có video hiển thị.</div></div>`;
  } else {
    bodyHtml = `
      <div class="channel-section-title">Video</div>
      <div class="channel-videos-list">${channelState.videos.map(renderVideoCard).join("")}</div>
    `;
  }

  channelContent.innerHTML = `
    ${bannerHtml}
    <div class="channel-profile">
      <div class="channel-profile-row">
        <div class="channel-avatar-xl" style="background:${escapeHtml(channelState.avatarColor || "#cc2222")}">${avatarInner}</div>
        <div class="channel-profile-info">
          <div class="channel-name-row">
            <h2 class="channel-name-text">${escapeHtml(channelState.name || "Kênh")}</h2>
            ${channelState.verified ? VERIFIED_BADGE_SVG : ""}
          </div>
          ${metaText ? `<div class="channel-meta">${escapeHtml(metaText)}</div>` : ""}
        </div>
      </div>
      ${channelState.description ? `<p class="channel-desc">${escapeHtml(channelState.description)}</p>` : ""}
      <button class="yt-sub-btn channel-sub-btn ${isSub ? "subscribed" : ""}" id="channelSubBtn" type="button">${isSub ? "Đã đăng ký" : "Đăng ký"}</button>
    </div>
    ${bodyHtml}
  `;

  const subBtn = document.getElementById("channelSubBtn");
  if (subBtn) {
    subBtn.addEventListener("click", () => {
      const ch = channelState.name;
      if (!ch) return;
      if (state.subscribedChannels.has(ch)) {
        state.subscribedChannels.delete(ch);
        showToast(`Đã hủy đăng ký ${ch}`);
      } else {
        state.subscribedChannels.add(ch);
        showToast(`Đã đăng ký ${ch}`);
      }
      persistState();
      syncChannelSubBtn();
      if (state.activeVideo && state.activeVideo.channel === ch) {
        updateWatchButtons();
      }
      if (state.tab === "subscriptions") {
        renderSubscriptionsTab();
      }
    });
  }

  const retryBtn = document.getElementById("retryChannelBtn");
  if (retryBtn) {
    retryBtn.addEventListener("click", () => {
      openChannelPage({
        channelUrl: channelState.url,
        channel: channelState.name,
        avatarUrl: channelState.avatarUrl,
        avatarColor: channelState.avatarColor,
        avatar: channelState.initials,
        subs: channelState.subs
      });
    });
  }
  renderChannelFooter();
}

async function openChannelPage(info) {
  if (!info || !channelOverlay) return;
  const chUrl = (info.channelUrl || "").trim();
  const chName = (info.channel || "").trim() || "Kênh YouTube";
  if (IS_ANDROID && (!chUrl || !chUrl.startsWith("http"))) {
    showToast("Không tìm thấy đường dẫn kênh");
    return;
  }

  const reqGen = ++channelState.genSeq;
  channelState.open = true;
  channelState.url = chUrl;
  channelState.name = chName;
  channelState.avatarUrl = info.avatarUrl || "";
  channelState.avatarColor = info.avatarColor || "#cc2222";
  channelState.initials = info.avatar || chName.slice(0, 2).toUpperCase();
  channelState.subs = info.subs || "";
  channelState.verified = false;
  channelState.bannerUrl = "";
  channelState.description = "";
  channelState.loadingMore = false;
  channelState.error = "";
  channelState.videos = [];

  setSearchOpen(false);
  setChromeHidden(false);
  phoneFrame.classList.add("channel-open");
  channelOverlay.classList.remove("hidden");
  channelScroll.scrollTop = 0;

  if (IS_ANDROID) {
    if (currentWatchMode === "mini") updateMiniChromeState();
    channelState.loading = true;
    channelState.hasMore = false;
    renderChannelPage();

    const res = await callNativeAsync("loadChannel", chUrl);
    if (reqGen !== channelState.genSeq || !channelState.open) return;
    channelState.loading = false;
    if (res && res.ok && res.channel) {
      const ch = res.channel;
      channelState.url = ch.url || chUrl;
      channelState.name = ch.name || chName;
      channelState.avatarUrl = ch.avatarUrl || channelState.avatarUrl;
      channelState.avatarColor = ch.avatarColor || channelState.avatarColor;
      channelState.initials = ch.avatar || channelState.initials;
      channelState.bannerUrl = ch.bannerUrl || "";
      channelState.subs = ch.subs || channelState.subs;
      channelState.verified = !!ch.verified;
      channelState.description = ch.description || "";
      channelState.videos = Array.isArray(res.items) ? res.items : [];
      channelState.hasMore = res.hasMore === true && channelState.videos.length < MAX_FEED_ITEMS;
      channelState.error = "";
    } else {
      channelState.error = (res && res.error) || "Không tải được thông tin kênh";
      channelState.hasMore = false;
    }
    renderChannelPage();
    return;
  }

  // Bản xem trước Web: lọc video mẫu của kênh ngay lập tức
  const matched = getAllVideos().filter((v) => v.channel === chName);
  channelState.loading = false;
  channelState.hasMore = false;
  channelState.verified = true;
  channelState.description = `Kênh xem trước trên LiquidTube Web UI. Trong app Android APK, trang này tải trực tiếp banner, số người đăng ký và toàn bộ video thật từ YouTube.`;
  channelState.videos = matched;
  renderChannelPage();
  scheduleMiniPosition(true);
}

function closeChannelPage() {
  if (!channelState.open && channelOverlay?.classList.contains("hidden")) return;
  channelState.genSeq++;
  channelState.open = false;
  channelState.loading = false;
  channelState.loadingMore = false;
  channelState.hasMore = false;
  if (IS_ANDROID && typeof window.AndroidApp?.cancelChannelLoad === "function") {
    window.AndroidApp.cancelChannelLoad();
  }
  phoneFrame.classList.remove("channel-open");
  channelOverlay?.classList.add("hidden");
  if (IS_ANDROID) {
    if (currentWatchMode === "mini") updateMiniChromeState();
  } else {
    scheduleMiniPosition(true);
  }
}

async function loadMoreChannelVideos() {
  if (!IS_ANDROID || !channelState.open) return;
  if (channelState.loading || channelState.loadingMore || !channelState.hasMore) return;
  if (!watchSheet.classList.contains("hidden") || !searchOverlay.classList.contains("hidden")) return;
  if (channelState.videos.length >= MAX_FEED_ITEMS) {
    channelState.hasMore = false;
    renderChannelFooter();
    return;
  }
  if (typeof window.AndroidApp?.loadMoreChannelVideos !== "function") return;

  const reqGen = channelState.genSeq;
  channelState.loadingMore = true;
  renderChannelFooter();

  const res = await callNativeAsync("loadMoreChannelVideos", "");
  if (reqGen !== channelState.genSeq || !channelState.open) return;
  channelState.loadingMore = false;

  const listEl = channelContent.querySelector(".channel-videos-list");
  if (res && res.ok && Array.isArray(res.items) && res.items.length > 0 && listEl) {
    const known = new Set(channelState.videos.map((v) => v.id));
    const fresh = [];
    for (const item of res.items) {
      if (!item || !item.id || known.has(item.id)) continue;
      known.add(item.id);
      if (channelState.videos.length < MAX_FEED_ITEMS) {
        channelState.videos.push(item);
        fresh.push(item);
      }
    }
    if (fresh.length > 0) {
      listEl.insertAdjacentHTML("beforeend", fresh.map(renderVideoCard).join(""));
    }
    channelState.hasMore = res.hasMore === true && channelState.videos.length < MAX_FEED_ITEMS;
  } else {
    channelState.hasMore = false;
  }
  renderChannelFooter();
}

if (closeChannelBtn) {
  closeChannelBtn.addEventListener("click", closeChannelPage);
}

if (channelScroll) {
  channelScroll.addEventListener(
    "scroll",
    () => {
      if (!IS_ANDROID || !channelState.open) return;
      if (channelScroll.scrollTop + channelScroll.clientHeight >= channelScroll.scrollHeight - 450) {
        loadMoreChannelVideos();
      }
    },
    { passive: true }
  );
}

// Navigation listeners (giữ nguyên video thu nhỏ khi chuyển tab Trang chủ / Đăng ký / Thư viện)
document.querySelectorAll(".bnav-item[data-tab]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const changed = state.tab !== btn.dataset.tab;
    setActiveNavTab(btn.dataset.tab);
    state.tab = btn.dataset.tab;
    closeChannelPage();
    setSearchOpen(false);
    screenContent.scrollTop = 0;
    lastScrollTop = 0;
    setChromeHidden(false);
    if (!watchSheet.classList.contains("hidden")) {
      minimizeWatch();
    } else {
      render();
    }
    if (changed) playTabReveal();
  });
});

document.getElementById("brandHome").addEventListener("click", () => {
  state.tab = "home";
  state.category = "all";
  state.searchResults = null;
  closeChannelPage();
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
  if (!watchSheet.classList.contains("hidden")) {
    minimizeWatch();
  } else {
    render();
  }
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
  const val = searchInput.value;
  const trimmed = val.trim();
  clearSearchBtn.classList.toggle("hidden", !trimmed);

  if (IS_ANDROID) {
    renderSearchDropdown(trimmed);
    clearTimeout(suggestTimer);
    if (!trimmed) return;
    const reqSeq = ++suggestSeq;
    suggestTimer = setTimeout(async () => {
      const res = await callNativeAsync("getSearchSuggestions", trimmed);
      if (reqSeq !== suggestSeq || searchOverlay.classList.contains("hidden")) return;
      if (res && res.ok && Array.isArray(res.suggestions)) {
        renderSearchDropdown(trimmed, res.suggestions);
      }
    }, 180);
    return;
  }

  state.search = trimmed.toLowerCase();
  renderSearchDropdown(trimmed);
  state.tab = "home";
  setActiveNavTab("home");
  screenContent.scrollTop = 0;
  renderHomeTab();
});

searchInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    submitSearchQuery(searchInput.value);
  } else if (e.key === "Escape") {
    document.getElementById("closeSearchBtn").click();
  }
});

clearSearchBtn.addEventListener("click", () => {
  resetSearch();
  renderSearchDropdown("");
  searchInput.focus();
  render();
});

// Category chips
document.querySelectorAll(".chip[data-category]").forEach((chip) => {
  chip.addEventListener("click", () => {
    selectHomeCategory(chip.dataset.category, { swipeDir: 0, useCache: true });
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

  const avatarEl = e.target.closest(".yt-avatar");
  if (avatarEl && !avatarEl.closest("#channelOverlay")) {
    e.stopPropagation();
    const card = avatarEl.closest(".yt-video-card");
    const vid = card ? findVideoById(card.dataset.videoId) : null;
    const channelInfo = vid || {
      channel: avatarEl.dataset.channelName || "",
      channelUrl: avatarEl.dataset.channelUrl || "",
      avatarUrl: avatarEl.dataset.channelAvatarUrl || "",
      avatarColor: avatarEl.dataset.channelColor || "#cc2222",
      avatar: avatarEl.dataset.fallbackInitials || "YT",
      subs: ""
    };
    if (!watchSheet.classList.contains("hidden")) {
      minimizeWatch();
    }
    openChannelPage(channelInfo);
    return;
  }

  const watchChannelLeft = e.target.closest(".watch-channel-left");
  if (watchChannelLeft && state.activeVideo) {
    e.stopPropagation();
    const targetVideo = { ...state.activeVideo };
    minimizeWatch();
    openChannelPage(targetVideo);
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
    document.getElementById("fullscreenBtn").innerHTML = EXPAND_SVG;
    setQualityMode(false);
    showToast("Đã thoát toàn màn hình");
    return;
  }
  minimizeWatch();
});

// Miniplayer controls (bấm để bung lại video, kéo để hút gọn vào 4 góc màn hình bằng GPU translate3d)
let miniPos = { side: "right", vSide: "bottom" }; // 4 góc: left/right × top/bottom
let miniX = 0;
let miniY = 0;
let miniRafId = null;
let suppressMiniClick = false;

function getMiniBounds() {
  const margin = 10;
  const frameW = phoneFrame.clientWidth || window.innerWidth;
  const vvH = window.visualViewport ? window.visualViewport.height : window.innerHeight;
  const frameH = Math.min(phoneFrame.clientHeight || window.innerHeight, vvH);
  const miniW = miniPlayer.offsetWidth || 156;
  const miniH = miniPlayer.offsetHeight || 88;
  const cs = getComputedStyle(document.documentElement);
  const safeTop = parseFloat(cs.getPropertyValue("--safe-top")) || 0;
  const safeBottom = parseFloat(cs.getPropertyValue("--safe-bottom")) || 0;

  const isSearchOpen = phoneFrame.classList.contains("search-open");
  const isChannelOpen = phoneFrame.classList.contains("channel-open");
  const isChromeHidden = phoneFrame.classList.contains("chrome-hidden");
  const topGlassBar = document.getElementById("topGlassBar");
  const topBarReserve = isSearchOpen || isChannelOpen
    ? safeTop + 48
    : isChromeHidden
      ? safeTop
      : (topGlassBar ? topGlassBar.offsetHeight : safeTop + 88);

  const dockReserve = isSearchOpen || isChannelOpen || isChromeHidden ? 0 : 48;
  const keyboardOpen = window.innerHeight - vvH > 120;
  const effectiveBottomSafe = keyboardOpen ? 0 : safeBottom;

  const minTop = topBarReserve + margin;
  const maxTop = Math.max(minTop, frameH - miniH - dockReserve - effectiveBottomSafe - margin);
  const leftEdge = margin;
  const rightEdge = Math.max(margin, frameW - miniW - margin);
  return { minTop, maxTop, leftEdge, rightEdge, frameW, frameH, miniW, miniH };
}

function scheduleMiniPosition(animate = true) {
  if (miniRafId !== null) return;
  miniRafId = requestAnimationFrame(() => {
    miniRafId = null;
    applyMiniPosition(animate);
  });
}

function applyMiniPosition(animate = false) {
  if (!miniPos || miniPlayer.classList.contains("hidden")) return;
  const b = getMiniBounds();
  miniX = Math.round(miniPos.side === "left" ? b.leftEdge : b.rightEdge);
  miniY = Math.round(miniPos.vSide === "top" ? b.minTop : b.maxTop);
  if (!animate) {
    miniPlayer.style.transition = "none";
    miniPlayer.style.transform = `translate3d(${miniX}px, ${miniY}px, 0)`;
    void miniPlayer.offsetWidth;
    miniPlayer.style.transition = "";
  } else {
    miniPlayer.style.transform = `translate3d(${miniX}px, ${miniY}px, 0)`;
  }
}

(function attachDraggableMiniPlayer() {
  let pointerId = null;
  let startX = 0;
  let startY = 0;
  let originX = 0;
  let originY = 0;
  let curX = 0;
  let curY = 0;
  let dragging = false;

  miniPlayer.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (e.target.closest("#miniPlayPauseBtn, #miniCloseBtn")) return;
    pointerId = e.pointerId;
    startX = e.clientX;
    startY = e.clientY;
    originX = miniX;
    originY = miniY;
    curX = originX;
    curY = originY;
    dragging = false;
    try {
      miniPlayer.setPointerCapture(pointerId);
    } catch {
      // Bỏ qua nếu trình duyệt không hỗ trợ capture
    }
  });

  miniPlayer.addEventListener("pointermove", (e) => {
    if (pointerId === null || e.pointerId !== pointerId) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (!dragging && Math.hypot(dx, dy) >= 6) {
      dragging = true;
      suppressMiniClick = true;
      miniPlayer.classList.add("is-dragging");
    }
    if (!dragging) return;
    const b = getMiniBounds();
    curX = Math.min(b.rightEdge, Math.max(b.leftEdge, originX + dx));
    curY = Math.min(b.maxTop, Math.max(b.minTop, originY + dy));
    miniPlayer.style.transform = `translate3d(${curX.toFixed(1)}px, ${curY.toFixed(1)}px, 0) scale(1.04)`;
  });

  function finishMiniDrag(e) {
    if (pointerId === null || e.pointerId !== pointerId) return;
    try {
      miniPlayer.releasePointerCapture(pointerId);
    } catch {
      // Bỏ qua
    }
    pointerId = null;
    if (!dragging) return;
    dragging = false;
    miniPlayer.classList.remove("is-dragging");
    const b = getMiniBounds();
    const centerX = curX + b.miniW / 2;
    const centerY = curY + b.miniH / 2;
    const side = centerX < b.frameW / 2 ? "left" : "right";
    const vSide = centerY < (b.minTop + b.maxTop + b.miniH) / 2 ? "top" : "bottom";
    miniPos = { side, vSide };
    applyMiniPosition(true);
    setTimeout(() => {
      suppressMiniClick = false;
    }, 80);
  }

  miniPlayer.addEventListener("dragstart", (e) => e.preventDefault());
  miniPlayer.addEventListener("pointerup", finishMiniDrag);
  miniPlayer.addEventListener("pointercancel", finishMiniDrag);
})();

miniPlayer.addEventListener("click", () => {
  if (suppressMiniClick) {
    suppressMiniClick = false;
    return;
  }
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

// Thanh tua video kiểu YouTube / TikTok: kéo tương đối theo độ trượt ngón tay (không nhảy đè chỗ chạm)
(function attachScrubberControls() {
  const DRAG_THRESHOLD_PX = 5;
  let scrubbing = false;
  let scrubPointerId = null;
  let hasDragged = false;
  let wasHidden = false;
  let isRotated = false;
  let startCoord = 0;
  let trackSize = 1;
  let startRatio = 0;
  let lastRatio = 0;

  function clampRatio(val) {
    return Math.min(1, Math.max(0, val));
  }

  function calcAbsoluteRatio(e) {
    const rect = playerScrubber.getBoundingClientRect();
    const rot = document.getElementById("watchPlayer").classList.contains("is-css-fullscreen");
    const raw = rot
      ? (e.clientY - rect.top) / (rect.height || 1)
      : (e.clientX - rect.left) / (rect.width || 1);
    return clampRatio(raw);
  }

  function previewRatio(ratio) {
    const clamped = clampRatio(ratio);
    lastRatio = clamped;
    document.getElementById("scrubberFill").style.width = `${(clamped * 100).toFixed(2)}%`;
    if (state.durationSec > 0) {
      const previewSec = Math.round(state.durationSec * clamped);
      const durLabel = formatDuration(state.durationSec);
      document.getElementById("playerTime").textContent = `${formatDuration(previewSec)} / ${durLabel}`;
    }
  }

  function commitRatio(ratio) {
    const clamped = clampRatio(ratio);
    if (state.durationSec > 0) {
      state.currentSec = Math.round(state.durationSec * clamped);
    }
    previewRatio(clamped);
    if (IS_ANDROID) {
      window.AndroidApp.seekToRatio(clamped);
      return;
    }
    if (!state.durationSec) return;
    updatePlayerTimeUI();
  }

  playerScrubber.addEventListener("pointerdown", (e) => {
    if (!state.activeVideo || state.activeVideo.live || state.durationSec <= 0) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.stopPropagation();

    const playerEl = document.getElementById("watchPlayer");
    const rect = playerScrubber.getBoundingClientRect();
    wasHidden = playerEl.classList.contains("controls-hidden");
    isRotated = playerEl.classList.contains("is-css-fullscreen");
    trackSize = (isRotated ? rect.height : rect.width) || 1;
    startCoord = isRotated ? e.clientY : e.clientX;
    startRatio = clampRatio(state.currentSec / state.durationSec);
    lastRatio = startRatio;
    hasDragged = false;
    scrubbing = true;
    scrubPointerId = e.pointerId;

    playerScrubber.classList.add("is-scrubbing");
    playerEl.classList.remove("controls-hidden");
    clearTimeout(controlsHideTimer);
    try {
      playerScrubber.setPointerCapture(scrubPointerId);
    } catch {
      // Bỏ qua
    }
  });

  playerScrubber.addEventListener("pointermove", (e) => {
    if (!scrubbing || e.pointerId !== scrubPointerId) return;
    e.stopPropagation();
    const curCoord = isRotated ? e.clientY : e.clientX;
    const delta = curCoord - startCoord;
    if (!hasDragged && Math.abs(delta) >= DRAG_THRESHOLD_PX) {
      hasDragged = true;
    }
    if (hasDragged) {
      previewRatio(startRatio + delta / trackSize);
    }
  });

  function finishScrub(e) {
    if (!scrubbing || e.pointerId !== scrubPointerId) return;
    e.stopPropagation();
    try {
      playerScrubber.releasePointerCapture(scrubPointerId);
    } catch {
      // Bỏ qua
    }
    const isCancel = e.type === "pointercancel";
    const dragged = hasDragged;
    const prevHidden = wasHidden;
    const savedStart = startRatio;
    const savedLast = lastRatio;

    scrubbing = false;
    scrubPointerId = null;
    hasDragged = false;
    lastScrubEndAt = Date.now();
    playerScrubber.classList.remove("is-scrubbing");

    if (isCancel) {
      previewRatio(savedStart);
    } else if (dragged) {
      commitRatio(savedLast);
    } else if (!prevHidden) {
      commitRatio(calcAbsoluteRatio(e));
    }
    resetControlsAutoHide();
  }

  playerScrubber.addEventListener("pointerup", finishScrub);
  playerScrubber.addEventListener("pointercancel", finishScrub);
})();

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
  syncChannelSubBtn();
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
    showToast("Đang thu nhỏ video ra ngoài màn hình");
    return;
  }
  showToast("Thu nhỏ video ra ngoài màn hình (PiP) chỉ hỗ trợ trên app Android APK");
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

document.getElementById("qualityBtn")?.addEventListener("click", (e) => {
  e.stopPropagation();
  const next1080 = !hd1080Enabled;
  setQualityMode(next1080);
  showToast(next1080 ? "Đã nâng chất lượng tối đa: 1080p" : "Đã chuyển về chất lượng mặc định: 720p");
  resetControlsAutoHide();
});

document.getElementById("fullscreenBtn").addEventListener("click", () => {
  const fsBtn = document.getElementById("fullscreenBtn");
  if (IS_ANDROID) {
    nativeFullscreen = !nativeFullscreen;
    currentWatchMode = nativeFullscreen ? "full" : "open";
    fsBtn.innerHTML = nativeFullscreen ? COLLAPSE_SVG : EXPAND_SVG;
    if (nativeFullscreen) {
      document.documentElement.setAttribute("data-native-video", "full");
    } else {
      setQualityMode(false);
    }
    window.AndroidApp.setOrientationLandscape(nativeFullscreen);
    setTimeout(syncNativePlayerRect, 120);
    return;
  }
  const target = document.getElementById("watchPlayer");
  const isNowFull = target.classList.toggle("is-css-fullscreen");
  if (!isNowFull) {
    setQualityMode(false);
    target.classList.add("fs-exiting");
    setTimeout(() => target.classList.remove("fs-exiting"), 360);
  } else {
    target.classList.remove("fs-exiting");
  }
  fsBtn.innerHTML = isNowFull ? COLLAPSE_SVG : EXPAND_SVG;
  showToast(isNowFull ? "Đã xoay ngang toàn màn hình" : "Đã thoát toàn màn hình");
});

// Cờ khóa trục vuốt chung giữa Pull-to-Refresh ("y") và vuốt chuyển chủ đề ("x")
let homeGestureAxis = null;
let suppressHomeClick = false;

function canSwipeHomeCategory() {
  return (
    state.tab === "home" &&
    !channelState.open &&
    watchSheet.classList.contains("hidden") &&
    searchOverlay.classList.contains("hidden")
  );
}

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
  let startX = 0;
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
          await Promise.all([runAndroidSearch(searchInput.value.trim(), true), minDelay]);
        } else {
          await Promise.all([fetchAndroidFeed(state.category, true, false), minDelay]);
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
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      homeGestureAxis = null;
      if (screenContent.scrollTop <= 0) {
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
      if (homeGestureAxis === "x") {
        pulling = false;
        pullDist = 0;
        resetPullUI();
        return;
      }
      if (screenContent.scrollTop > 0) {
        pulling = false;
        pullDist = 0;
        resetPullUI();
        return;
      }
      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;
      if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.25) {
        homeGestureAxis = "x";
        pulling = false;
        pullDist = 0;
        resetPullUI();
        return;
      }
      if (dy > 6 && homeGestureAxis !== "x") {
        homeGestureAxis = "y";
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
  screenContent.addEventListener("mousedown", (e) => {
    if (e.button !== 0 || refreshing || screenContent.scrollTop > 0) return;
    startX = e.clientX;
    startY = e.clientY;
    homeGestureAxis = null;
    mouseDragging = true;
    pulling = true;
    pullDist = 0;
  });
  window.addEventListener("mousemove", (e) => {
    if (!mouseDragging || !pulling || refreshing) return;
    if (homeGestureAxis === "x") {
      pulling = false;
      pullDist = 0;
      resetPullUI();
      return;
    }
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.25) {
      homeGestureAxis = "x";
      pulling = false;
      pullDist = 0;
      resetPullUI();
      return;
    }
    if (dy > 10) {
      homeGestureAxis = "y";
      pullDist = dy * 0.6;
      updatePullUI(pullDist);
      suppressHomeClick = true;
    } else {
      pullDist = 0;
      resetPullUI();
    }
  });
  window.addEventListener("mouseup", () => {
    if (!mouseDragging) return;
    mouseDragging = false;
    finishPull();
    if (suppressHomeClick) {
      setTimeout(() => {
        suppressHomeClick = false;
      }, 60);
    }
  });
  screenContent.addEventListener(
    "click",
    (e) => {
      if (suppressHomeClick) {
        e.preventDefault();
        e.stopPropagation();
        suppressHomeClick = false;
      }
    },
    true
  );
})();

// ==========================================================================
// Vuốt trái / phải trên Trang chủ để chuyển chủ đề (Tất cả, Âm nhạc, Công nghệ...)
// ==========================================================================
(function attachHomeCategorySwipe() {
  if (!screenContent) return;
  const EDGE_GUARD_PX = 28;
  const SWIPE_THRESHOLD_PX = 52;
  let startX = 0;
  let startY = 0;
  let lastDx = 0;
  let tracking = false;
  let mouseTracking = false;

  function commitSwipe(dx) {
    if (Math.abs(dx) < SWIPE_THRESHOLD_PX || !canSwipeHomeCategory()) return;
    const categories = getHomeCategories();
    const curIdx = categories.indexOf(state.category);
    if (curIdx < 0) return;
    const swipeDir = dx < 0 ? 1 : -1;
    const nextIdx = curIdx + swipeDir;
    if (nextIdx < 0 || nextIdx >= categories.length) return;
    suppressHomeClick = true;
    setTimeout(() => {
      suppressHomeClick = false;
    }, 80);
    selectHomeCategory(categories[nextIdx], { swipeDir, useCache: true });
  }

  screenContent.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches.length !== 1 || !canSwipeHomeCategory()) {
        tracking = false;
        return;
      }
      const rect = phoneFrame.getBoundingClientRect();
      const x = e.touches[0].clientX;
      const localX = x - rect.left;
      if (localX < EDGE_GUARD_PX || localX > rect.width - EDGE_GUARD_PX) {
        tracking = false;
        return;
      }
      startX = x;
      startY = e.touches[0].clientY;
      lastDx = 0;
      tracking = true;
      homeGestureAxis = null;
    },
    { passive: true }
  );

  screenContent.addEventListener(
    "touchmove",
    (e) => {
      if (!tracking || e.touches.length !== 1) return;
      if (!canSwipeHomeCategory() || homeGestureAxis === "y") {
        tracking = false;
        return;
      }
      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;
      lastDx = dx;
      if (homeGestureAxis !== "x") {
        if (Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx)) {
          homeGestureAxis = "y";
          tracking = false;
          return;
        }
        if (Math.abs(dx) > 16 && Math.abs(dx) > Math.abs(dy) * 1.35) {
          homeGestureAxis = "x";
        }
      }
      if (homeGestureAxis === "x" && e.cancelable) {
        e.preventDefault();
      }
    },
    { passive: false }
  );

  function finishTouchSwipe() {
    if (!tracking) return;
    const shouldCommit = homeGestureAxis === "x";
    const dx = lastDx;
    tracking = false;
    lastDx = 0;
    homeGestureAxis = null;
    if (shouldCommit) commitSwipe(dx);
  }

  screenContent.addEventListener("touchend", finishTouchSwipe, { passive: true });
  screenContent.addEventListener("touchcancel", () => {
    tracking = false;
    lastDx = 0;
    homeGestureAxis = null;
  }, { passive: true });

  // Hỗ trợ kéo ngang bằng chuột trên bản xem trước web desktop
  screenContent.addEventListener("mousedown", (e) => {
    if (e.button !== 0 || !canSwipeHomeCategory()) return;
    startX = e.clientX;
    startY = e.clientY;
    lastDx = 0;
    mouseTracking = true;
    homeGestureAxis = null;
  });

  window.addEventListener("mousemove", (e) => {
    if (!mouseTracking) return;
    if (!canSwipeHomeCategory() || homeGestureAxis === "y") {
      mouseTracking = false;
      return;
    }
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    lastDx = dx;
    if (homeGestureAxis !== "x") {
      if (Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx)) {
        homeGestureAxis = "y";
        mouseTracking = false;
        return;
      }
      if (Math.abs(dx) > 16 && Math.abs(dx) > Math.abs(dy) * 1.35) {
        homeGestureAxis = "x";
      }
    }
  });

  window.addEventListener("mouseup", () => {
    if (!mouseTracking) return;
    const shouldCommit = homeGestureAxis === "x";
    const dx = lastDx;
    mouseTracking = false;
    lastDx = 0;
    homeGestureAxis = null;
    if (shouldCommit) commitSwipe(dx);
  });
})();

// Vuốt xuống trực tiếp trên khung video để thu nhỏ mượt về Miniplayer kiểu iOS
(function attachSwipeToMinimize() {
  const playerEl = document.getElementById("watchPlayer");
  if (!playerEl) return;
  let startY = 0;
  let startX = 0;
  let tracking = false;
  let dragging = false;
  let dragDy = 0;
  let snapRestoreTimer = null;

  playerEl.addEventListener(
    "touchstart",
    (e) => {
      tracking = false;
      dragging = false;
      dragDy = 0;
      if (e.touches.length !== 1) return;
      if (playerEl.classList.contains("is-css-fullscreen") || nativeFullscreen) return;
      if (playerScrubber.classList.contains("is-scrubbing")) return;
      if (e.target.closest("#playerScrubber, button")) return;
      const touchY = e.touches[0].clientY;
      const scrubRect = playerScrubber.getBoundingClientRect();
      // Chỉ cho phép vuốt thu nhỏ khi đặt ngón tay hoàn toàn phía trên thanh tua video
      if (scrubRect.height > 0 && touchY >= scrubRect.top - 12) return;
      const rect = playerEl.getBoundingClientRect();
      if (rect.bottom - touchY <= 48) return;
      clearTimeout(snapRestoreTimer);
      startY = touchY;
      startX = e.touches[0].clientX;
      tracking = true;
    },
    { passive: true }
  );

  playerEl.addEventListener(
    "touchmove",
    (e) => {
      if (!tracking || e.touches.length !== 1) return;
      if (playerEl.classList.contains("is-css-fullscreen") || nativeFullscreen) {
        tracking = false;
        return;
      }
      if (playerScrubber.classList.contains("is-scrubbing")) {
        tracking = false;
        dragging = false;
        return;
      }
      const dy = e.touches[0].clientY - startY;
      const dx = Math.abs(e.touches[0].clientX - startX);
      if (!dragging) {
        // Nếu người dùng đang kéo ngang -> hủy theo dõi vuốt thu nhỏ
        if (dx > 14 && dx >= dy) {
          tracking = false;
          return;
        }
        if (dy > 28 && dy > dx * 1.6) {
          dragging = true;
          clearTimeout(snapRestoreTimer);
          phoneFrame.classList.add("is-swipe-minimizing");
          watchSheet.classList.add("is-dragging");
          // Trên Android, PlayerView native không co theo CSS -> tạm ẩn và hiện ảnh bìa sạch (không vòng xoay)
          if (IS_ANDROID && state.activeVideo) {
            showPlayerPoster(state.activeVideo, false);
            window.AndroidApp.setPlayerRect(0, 0, 0, 0, false, false);
          }
        }
      }
      if (dragging && dy > 0) {
        dragDy = dy;
        const frameW = phoneFrame.clientWidth || window.innerWidth;
        const progress = Math.min(1, dy / 280);
        const scale = 1 - progress * 0.52;
        const tx = progress * (frameW * 0.24);
        const ty = dy * 0.75;
        const radius = progress * 18;
        watchSheet.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`;
        watchSheet.style.borderRadius = `${radius.toFixed(1)}px`;
        watchSheet.style.opacity = "1";
        if (e.cancelable) e.preventDefault();
      }
    },
    { passive: false }
  );

  function finishDrag() {
    tracking = false;
    if (!dragging) return;
    dragging = false;
    if (dragDy > 115) {
      const r = playerEl.getBoundingClientRect();
      const frameW = phoneFrame.clientWidth || window.innerWidth;
      const fromRect = {
        left: r.left,
        top: r.top,
        scale: frameW > 0 ? r.width / frameW : 1
      };
      phoneFrame.classList.remove("is-swipe-minimizing");
      minimizeWatch(fromRect);
    } else {
      phoneFrame.classList.remove("is-swipe-minimizing");
      watchSheet.classList.remove("is-dragging");
      watchSheet.classList.add("is-snap-back");
      watchSheet.style.transform = "";
      watchSheet.style.borderRadius = "";
      watchSheet.style.opacity = "";
      setTimeout(() => watchSheet.classList.remove("is-snap-back"), 440);
      if (IS_ANDROID) {
        clearTimeout(snapRestoreTimer);
        snapRestoreTimer = setTimeout(() => {
          if (!dragging && currentWatchMode === "open") {
            syncNativePlayerRect();
            hidePlayerPoster(true);
          }
        }, 420);
      }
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
    if (img instanceof HTMLImageElement && img.classList.contains("avatar-img")) {
      const parent = img.parentElement;
      const initials = img.dataset.fallbackInitials || "YT";
      if (parent) {
        img.remove();
        const dot = parent.querySelector(".sub-dot");
        parent.textContent = initials;
        if (dot) parent.appendChild(dot);
      }
      return;
    }
    if (img instanceof HTMLImageElement && img.classList.contains("yt-thumb-img")) {
      if (advanceThumbFallback(img)) return;
      const box = img.parentElement;
      if (box) {
        img.remove();
        const fallback = document.createElement("div");
        fallback.className = "yt-thumb-art";
        fallback.style.background = img.dataset.fallbackGradient || "linear-gradient(135deg, #b71c1c, #262834)";
        fallback.innerHTML = `<span class="yt-thumb-emoji">▶</span><span class="yt-thumb-tag">NO ADS</span>`;
        box.prepend(fallback);
      }
      return;
    }
    if (img instanceof HTMLImageElement && img.closest("#miniThumb")) {
      if (advanceThumbFallback(img)) return;
      img.remove();
      return;
    }
    if (img instanceof HTMLImageElement && img.classList.contains("channel-banner-img")) {
      img.parentElement?.remove();
      return;
    }
    if (img instanceof HTMLImageElement && img.id === "playerPosterImg") {
      if (advanceThumbFallback(img)) return;
      img.style.display = "none";
    }
  },
  true
);

// Bắt ảnh xám giữ chỗ 120x90 của YouTube (khi load trả về 200 nhưng không phải ảnh HD thật)
document.getElementById("phoneFrame").addEventListener(
  "load",
  (e) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement)) return;
    if (!img.dataset.thumbFallbacks || img.dataset.thumbFallbacks === "[]") return;
    if (img.naturalWidth > 0 && img.naturalWidth <= 120) {
      advanceThumbFallback(img);
    }
  },
  true
);

// Xử lý nút Back / vuốt quay lại trên Android APK
window.handleAndroidBack = function () {
  const playerEl = document.getElementById("watchPlayer");
  if (!watchSheet.classList.contains("hidden")) {
    if (playerScrubber.classList.contains("is-scrubbing") || Date.now() - lastScrubEndAt < 300) {
      return true;
    }
    if (IS_ANDROID && nativeFullscreen) {
      nativeFullscreen = false;
      currentWatchMode = "open";
      document.getElementById("fullscreenBtn").innerHTML = EXPAND_SVG;
      setQualityMode(false);
      window.AndroidApp.setOrientationLandscape(false);
      setTimeout(syncNativePlayerRect, 80);
      return true;
    }
    if (playerEl.classList.contains("is-css-fullscreen")) {
      playerEl.classList.remove("is-css-fullscreen");
      document.getElementById("fullscreenBtn").innerHTML = EXPAND_SVG;
      setQualityMode(false);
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
  if (channelState.open && channelOverlay && !channelOverlay.classList.contains("hidden")) {
    closeChannelPage();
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
if (IS_ANDROID) {
  let hasCachedHome = false;
  try {
    if (typeof window.AndroidApp?.getCachedHomeFeed === "function") {
      const raw = window.AndroidApp.getCachedHomeFeed();
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.ok && Array.isArray(parsed.items) && parsed.items.length > 0) {
          state.liveFeedItems = parsed.items;
          hasCachedHome = true;
        }
      }
    }
  } catch {
    // Bỏ qua nếu cache cũ lỗi
  }
  render();
  fetchAndroidFeed("all", hasCachedHome);
} else {
  render();
}
