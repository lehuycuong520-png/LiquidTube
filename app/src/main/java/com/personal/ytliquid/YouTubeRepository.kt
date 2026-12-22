package com.personal.ytliquid

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import org.schabi.newpipe.extractor.Image
import org.schabi.newpipe.extractor.NewPipe
import org.schabi.newpipe.extractor.Page
import org.schabi.newpipe.extractor.ServiceList
import org.schabi.newpipe.extractor.channel.tabs.ChannelTabs
import org.schabi.newpipe.extractor.kiosk.KioskList
import org.schabi.newpipe.extractor.linkhandler.ListLinkHandler
import org.schabi.newpipe.extractor.localization.ContentCountry
import org.schabi.newpipe.extractor.localization.Localization
import org.schabi.newpipe.extractor.stream.AudioStream
import org.schabi.newpipe.extractor.stream.StreamInfo
import org.schabi.newpipe.extractor.stream.StreamInfoItem
import org.schabi.newpipe.extractor.stream.StreamType
import org.schabi.newpipe.extractor.stream.VideoStream
import java.io.File
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap

object YouTubeRepository {

    private const val MAX_PREFERRED_HEIGHT = 720
    private const val STREAM_CACHE_MAX = 20
    private const val STREAM_CACHE_TTL_MS = 20L * 60L * 1000L
    private const val MAX_FEED_ITEMS = 120
    private const val AVATAR_CACHE_MAX = 200
    private const val AVATAR_CACHE_FILE = "avatar_cache.json"
    private const val HOME_FEED_CACHE_FILE = "home_feed_cache.json"

    @Volatile
    private var cacheDirRef: File? = null
    private val diskLock = Any()

    private data class CachedStream(
        val bundle: StreamBundle,
        val timestampMs: Long
    )

    private val streamCache = object : LinkedHashMap<String, CachedStream>(24, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, CachedStream>?): Boolean {
            return size > STREAM_CACHE_MAX
        }
    }

    private val channelAvatarCache = ConcurrentHashMap<String, String>()

    @Volatile
    private var initialized = false

    @Volatile
    private var activeCountry = "VN"

    @Volatile
    private var homeRefreshIdx = 0

    @Volatile
    private var catRefreshIdx = 0

    private val VN_MUSIC_QUERIES = listOf("MV Vpop mới nhất 2026", "official MV nhạc việt hot 2026", "nhạc trẻ hot hiện nay")
    private val VN_ENT_QUERIES = listOf("vlog ẩm thực du lịch việt nam mới nhất", "giải trí việt nam nổi bật", "phim hài giải trí việt nam mới nhất")
    private val VN_NEWS_QUERIES = listOf("tin tức VTV24 mới nhất hôm nay", "chuyển động 24h mới nhất", "điểm tin nóng hôm nay")
    private val VN_TECH_QUERIES = listOf(
        "review điện thoại công nghệ mới nhất",
        "đánh giá smartphone laptop mới nhất",
        "tin tức công nghệ AI mới nhất"
    )
    private data class FeedCursor(
        val mode: String, // "category" | "search"
        val key: String,  // category name or search query
        var activeQuery: String?,
        var nextPage: Page?,
        var topicIdx: Int,
        val seenIds: MutableSet<String> = HashSet()
    )

    private data class CachedCategory(
        val items: JSONArray,
        val hasMore: Boolean,
        val cursor: FeedCursor
    )

    private val feedLock = Any()
    private var activeCursor: FeedCursor? = null
    private val categoryFeedCache = HashMap<String, CachedCategory>()

    private data class ChannelCursor(
        val url: String,
        val name: String,
        val avatarUrl: String,
        val tab: ListLinkHandler?,
        var nextPage: Page?,
        val seenIds: MutableSet<String> = HashSet()
    )

    private val channelLock = Any()
    private var channelCursor: ChannelCursor? = null

    private val VN_PODCAST_QUERIES = listOf(
        "podcast tiếng việt mới nhất",
        "podcast vietcetera mới nhất",
        "podcast trò chuyện truyền cảm hứng mới nhất"
    )
    private val VN_HOME_INFINITE_QUERIES = listOf(
        "MV Vpop mới nhất 2026",
        "vlog ẩm thực du lịch việt nam mới nhất",
        "tin tức VTV24 mới nhất hôm nay",
        "review điện thoại công nghệ mới nhất",
        "giải trí việt nam nổi bật",
        "podcast tiếng việt mới nhất",
        "gaming việt nam mới nhất",
        "official MV nhạc việt hot 2026"
    )

    private fun scoreHomeItem(item: StreamInfoItem): Double {
        val dateText = item.textualUploadDate.orEmpty().lowercase(Locale.ROOT)
        val recencyBonus = when {
            dateText.contains("phút") || dateText.contains("minute") -> 10.0
            dateText.contains("giờ") || dateText.contains("hour") -> 9.0
            dateText.contains("ngày") || dateText.contains("day") -> {
                val n = Regex("\\d+").find(dateText)?.value?.toIntOrNull() ?: 3
                (8.0 - (n * 0.4)).coerceAtLeast(4.5)
            }
            dateText.contains("tuần") || dateText.contains("week") -> 4.0
            dateText.contains("tháng") || dateText.contains("month") -> {
                val n = Regex("\\d+").find(dateText)?.value?.toIntOrNull() ?: 3
                (3.2 - (n * 0.25)).coerceAtLeast(0.8)
            }
            dateText.contains("năm") || dateText.contains("year") -> -2.0
            else -> 1.0
        }
        val viewsBonus = if (item.viewCount > 0) {
            kotlin.math.log10(item.viewCount.toDouble() + 1.0)
        } else {
            0.0
        }
        return recencyBonus + viewsBonus
    }

    private fun normalizeImageUrl(raw: String?): String {
        val url = raw?.trim().orEmpty()
        if (url.isEmpty()) return ""
        return when {
            url.startsWith("//") -> "https:$url"
            url.startsWith("http://") -> "https://${url.removePrefix("http://")}"
            else -> url
        }
    }

    private fun pickBestImageUrl(images: List<Image>?): String {
        if (images.isNullOrEmpty()) return ""
        val best = images
            .filter { !it.url.isNullOrBlank() }
            .maxByOrNull { it.width }
            ?.url
        return normalizeImageUrl(best)
    }

    private fun resolveCachedAvatar(channelUrl: String?, channelName: String?, extracted: String): String {
        if (extracted.isNotBlank()) {
            if (!channelUrl.isNullOrBlank()) channelAvatarCache[channelUrl] = extracted
            if (!channelName.isNullOrBlank()) channelAvatarCache["name:${channelName.lowercase(Locale.ROOT)}"] = extracted
            return extracted
        }
        if (!channelUrl.isNullOrBlank()) {
            channelAvatarCache[channelUrl]?.let { if (it.isNotBlank()) return it }
        }
        if (!channelName.isNullOrBlank()) {
            channelAvatarCache["name:${channelName.lowercase(Locale.ROOT)}"]?.let { if (it.isNotBlank()) return it }
        }
        return ""
    }

    suspend fun fetchMissingAvatars(channelUrls: List<String>): JSONObject = withContext(Dispatchers.IO) {
        ensureInit()
        val unique = channelUrls
            .map { it.trim() }
            .filter { it.startsWith("http") && channelAvatarCache[it].isNullOrBlank() }
            .distinct()
            .take(10)

        val result = JSONObject()
        // Đưa sẵn các URL đã có trong cache nếu client hỏi lại
        channelUrls.distinct().forEach { u ->
            val cached = channelAvatarCache[u]
            if (!cached.isNullOrBlank()) result.put(u, cached)
        }
        if (unique.isEmpty()) return@withContext result

        val semaphore = Semaphore(2)
        val fetched = coroutineScope {
            unique.map { chUrl ->
                async {
                    semaphore.withPermit {
                        currentCoroutineContext().ensureActive()
                        try {
                            val extractor = ServiceList.YouTube.getChannelExtractor(chUrl)
                            extractor.fetchPage()
                            val avatar = pickBestImageUrl(extractor.avatars)
                            if (avatar.isNotBlank()) {
                                channelAvatarCache[chUrl] = avatar
                                val chName = extractor.name
                                if (!chName.isNullOrBlank()) {
                                    channelAvatarCache["name:${chName.lowercase(Locale.ROOT)}"] = avatar
                                }
                                chUrl to avatar
                            } else {
                                null
                            }
                        } catch (_: Exception) {
                            null
                        }
                    }
                }
            }.awaitAll()
        }

        fetched.filterNotNull().forEach { (chUrl, avatar) ->
            result.put(chUrl, avatar)
        }
        if (fetched.any { it != null }) {
            savePersistedAvatars()
        }
        result
    }

    fun invalidateCache(key: String?) {
        if (key.isNullOrBlank()) return
        synchronized(streamCache) {
            streamCache.remove(key)
        }
    }

    private fun getCachedStream(key: String): StreamBundle? {
        synchronized(streamCache) {
            val entry = streamCache[key] ?: return null
            if (System.currentTimeMillis() - entry.timestampMs > STREAM_CACHE_TTL_MS) {
                streamCache.remove(key)
                return null
            }
            return entry.bundle
        }
    }

    private fun putCachedStream(key: String, bundle: StreamBundle) {
        synchronized(streamCache) {
            streamCache[key] = CachedStream(bundle, System.currentTimeMillis())
        }
    }

    fun initCacheDir(dir: File) {
        if (cacheDirRef != null) return
        cacheDirRef = dir
        loadPersistedAvatars()
    }

    private fun loadPersistedAvatars() {
        val dir = cacheDirRef ?: return
        try {
            val file = File(dir, AVATAR_CACHE_FILE)
            if (!file.exists()) return
            val obj = JSONObject(file.readText())
            val keys = obj.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                val v = obj.optString(k)
                if (k.isNotBlank() && v.isNotBlank()) {
                    channelAvatarCache[k] = v
                }
            }
        } catch (_: Exception) {
            // Bỏ qua nếu file cache cũ bị hỏng
        }
    }

    private fun savePersistedAvatars() {
        val dir = cacheDirRef ?: return
        synchronized(diskLock) {
            try {
                val obj = JSONObject()
                var count = 0
                for ((k, v) in channelAvatarCache) {
                    if (count >= AVATAR_CACHE_MAX) break
                    if (k.isNotBlank() && v.isNotBlank()) {
                        obj.put(k, v)
                        count++
                    }
                }
                File(dir, AVATAR_CACHE_FILE).writeText(obj.toString())
            } catch (_: Exception) {
                // Bỏ qua lỗi ghi cache đĩa
            }
        }
    }

    fun getCachedHomeFeed(): JSONObject? {
        val dir = cacheDirRef ?: return null
        return try {
            val file = File(dir, HOME_FEED_CACHE_FILE)
            if (!file.exists()) return null
            val obj = JSONObject(file.readText())
            val items = obj.optJSONArray("items")
            if (obj.optBoolean("ok") && items != null && items.length() > 0) obj else null
        } catch (_: Exception) {
            null
        }
    }

    private fun saveHomeFeedCache(payload: JSONObject) {
        val dir = cacheDirRef ?: return
        synchronized(diskLock) {
            try {
                File(dir, HOME_FEED_CACHE_FILE).writeText(payload.toString())
            } catch (_: Exception) {
                // Bỏ qua lỗi ghi cache đĩa
            }
        }
    }

    suspend fun prefetchStream(videoUrlOrId: String) = withContext(Dispatchers.IO) {
        if (videoUrlOrId.isBlank()) return@withContext
        val url = if (videoUrlOrId.startsWith("http")) videoUrlOrId else "https://www.youtube.com/watch?v=$videoUrlOrId"
        val key = extractVideoId(url)
        if (getCachedStream(key) != null) return@withContext
        try {
            loadStreamDetail(url)
        } catch (_: Exception) {
            // Prefetch nền: nuốt lỗi an toàn
        }
    }

    fun ensureInit() {
        if (!initialized) {
            synchronized(this) {
                if (!initialized) {
                    val sysLocale = Locale.getDefault()
                    val lang = sysLocale.language.takeIf { it.isNotBlank() } ?: "vi"
                    val country = sysLocale.country.takeIf { it.isNotBlank() } ?: "VN"
                    activeCountry = country.uppercase(Locale.ROOT)
                    NewPipe.init(
                        DownloaderImpl.getInstance(),
                        Localization(lang, country),
                        ContentCountry(country)
                    )
                    initialized = true
                }
            }
        }
    }

    private fun extractVideoId(url: String): String {
        val regex = Regex("(?:youtube\\.com/watch\\?v=|youtu\\.be/|youtube\\.com/embed/|youtube\\.com/shorts/)([a-zA-Z0-9_-]{11})")
        return regex.find(url)?.groupValues?.get(1) ?: url.hashCode().toString()
    }

    private fun formatCount(n: Long): String {
        return when {
            n < 0 -> ""
            n >= 1_000_000_000 -> String.format(Locale.US, "%.1fT", n / 1_000_000_000.0).replace(".0", "")
            n >= 1_000_000 -> String.format(Locale.US, "%.1fTr", n / 1_000_000.0).replace(".0", "")
            n >= 1_000 -> "${n / 1_000}N"
            else -> n.toString()
        }
    }

    private fun formatDuration(sec: Long): String {
        if (sec <= 0) return "TRỰC TIẾP"
        val h = sec / 3600
        val m = (sec % 3600) / 60
        val s = sec % 60
        return if (h > 0) {
            String.format(Locale.US, "%d:%02d:%02d", h, m, s)
        } else {
            String.format(Locale.US, "%02d:%02d", m, s)
        }
    }

    private fun avatarColorFor(name: String): String {
        val palette = listOf("#cc2222", "#5e35b1", "#00897b", "#ef6c00", "#1565c0", "#455a64", "#ad1457", "#2e7d32")
        val idx = (name.hashCode() and 0x7fffffff) % palette.size
        return palette[idx]
    }

    private fun initialsFor(name: String): String {
        val parts = name.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
        return when {
            parts.size >= 2 -> "${parts[0].first()}${parts[1].first()}".uppercase(Locale.getDefault())
            parts.size == 1 -> parts[0].take(2).uppercase(Locale.getDefault())
            else -> "YT"
        }
    }

    private fun streamItemToJson(
        item: StreamInfoItem,
        category: String = "all",
        overrideAvatarUrl: String = "",
        overrideChannel: String = "",
        overrideChannelUrl: String = ""
    ): JSONObject {
        val ytId = extractVideoId(item.url)
        val isLive = item.streamType == StreamType.LIVE_STREAM || item.streamType == StreamType.AUDIO_LIVE_STREAM
        val uploader = overrideChannel.ifBlank { item.uploaderName ?: "YouTube" }
        val uploaderUrl = overrideChannelUrl.ifBlank { item.uploaderUrl ?: "" }
        val thumb = pickBestImageUrl(item.thumbnails)
            .ifBlank { "https://i.ytimg.com/vi/$ytId/hqdefault.jpg" }
        val uploaderAvatar = overrideAvatarUrl.ifBlank {
            resolveCachedAvatar(
                uploaderUrl,
                uploader,
                pickBestImageUrl(item.uploaderAvatars)
            )
        }
        val views = when {
            isLive && item.viewCount >= 0 -> "${formatCount(item.viewCount)} đang xem"
            item.viewCount >= 0 -> "${formatCount(item.viewCount)} lượt xem"
            else -> ""
        }

        return JSONObject().apply {
            put("id", "yt_$ytId")
            put("ytId", ytId)
            put("url", item.url)
            put("title", item.name ?: "")
            put("channel", uploader)
            put("channelUrl", uploaderUrl)
            put("avatar", initialsFor(uploader))
            put("avatarUrl", uploaderAvatar)
            put("avatarColor", avatarColorFor(uploader))
            put("subs", "")
            put("views", views)
            put("date", item.textualUploadDate ?: if (isLive) "Đang phát trực tiếp" else "")
            put("duration", if (isLive) "TRỰC TIẾP" else formatDuration(item.duration))
            put("durationSec", if (isLive) 0 else item.duration)
            put("live", isLive)
            put("progress", 0)
            put("category", category)
            put("thumbUrl", thumb)
            put("gradient", "linear-gradient(135deg, #2b2d38, #14151c)")
            put("emoji", "▶")
            put("tag", if (isLive) "LIVE" else "YT")
            put("isReal", true)
        }
    }

    private fun fetchKioskItems(kioskList: KioskList, kioskId: String, limit: Int = 12): List<StreamInfoItem> {
        return try {
            if (!kioskList.availableKiosks.contains(kioskId)) return emptyList()
            val extractor = kioskList.getExtractorById(kioskId, null)
            extractor.fetchPage()
            extractor.initialPage.items
                .filterIsInstance<StreamInfoItem>()
                .take(limit)
        } catch (_: Exception) {
            emptyList()
        }
    }

    private fun fetchSearchPage(query: String, limit: Int = 18): Pair<List<StreamInfoItem>, Page?> {
        return try {
            val extractor = ServiceList.YouTube.getSearchExtractor(query)
            extractor.fetchPage()
            val page = extractor.initialPage
            val items = page.items.filterIsInstance<StreamInfoItem>().take(limit)
            items to page.nextPage
        } catch (_: Exception) {
            emptyList<StreamInfoItem>() to null
        }
    }

    private fun fetchSearchItems(query: String, limit: Int = 12): List<StreamInfoItem> {
        return fetchSearchPage(query, limit).first
    }

    private fun fetchSearchContinuation(query: String, nextPage: Page, limit: Int = 20): Pair<List<StreamInfoItem>, Page?> {
        return try {
            val extractor = ServiceList.YouTube.getSearchExtractor(query)
            val page = extractor.getPage(nextPage)
            val items = page.items.filterIsInstance<StreamInfoItem>().take(limit)
            items to page.nextPage
        } catch (_: Exception) {
            emptyList<StreamInfoItem>() to null
        }
    }

    suspend fun loadCategoryCached(category: String): JSONObject {
        synchronized(feedLock) {
            val cached = categoryFeedCache[category]
            if (cached != null && cached.items.length() > 0) {
                activeCursor = cached.cursor.copy(seenIds = cached.cursor.seenIds.toMutableSet())
                return JSONObject()
                    .put("ok", true)
                    .put("items", cached.items)
                    .put("hasMore", cached.hasMore)
                    .put("fromCache", true)
            }
        }
        return loadCategory(category)
    }

    suspend fun loadCategory(category: String): JSONObject = withContext(Dispatchers.IO) {
        ensureInit()
        val yt = ServiceList.YouTube
        val result = JSONArray()
        val isVN = activeCountry == "VN"

        try {
            if (category == "all") {
                val kioskList = yt.kioskList
                val buckets = coroutineScope {
                    if (isVN) {
                        // Tại Việt Nam: 4 kiosk Trending/Music/Podcast/Movies đều lỗi hoặc rỗng,
                        // còn kiosk `live` hay dính livestream tạp ít người xem -> chỉ để `live` ở tab Trực tiếp.
                        // Trang chủ trộn MV Vpop hot + Giải trí/Ẩm thực + Tin tức VTV24 + Công nghệ/Game (xếp hạng mới & nhiều view).
                        val rIdx = homeRefreshIdx++
                        val musicQ = VN_MUSIC_QUERIES[rIdx % VN_MUSIC_QUERIES.size]
                        val entQ = VN_ENT_QUERIES[rIdx % VN_ENT_QUERIES.size]
                        val newsQ = VN_NEWS_QUERIES[rIdx % VN_NEWS_QUERIES.size]
                        val techQ = VN_TECH_QUERIES[rIdx % VN_TECH_QUERIES.size]
                        listOf(
                            async { fetchSearchItems(musicQ, limit = 12).sortedByDescending(::scoreHomeItem) },
                            async { fetchSearchItems(entQ, limit = 12).sortedByDescending(::scoreHomeItem) },
                            async { fetchSearchItems(newsQ, limit = 10).sortedByDescending(::scoreHomeItem) },
                            async { fetchSearchItems(techQ, limit = 8).sortedByDescending(::scoreHomeItem) },
                            async { fetchKioskItems(kioskList, "trending_gaming", limit = 5) }
                        ).awaitAll()
                    } else {
                        val kioskIds = listOf(
                            "Trending",
                            "trending_music",
                            "trending_gaming",
                            "trending_podcasts_episodes",
                            "trending_movies_and_shows",
                            "live"
                        )
                        kioskIds.map { id ->
                            async { fetchKioskItems(kioskList, id, limit = 10) }
                        }.awaitAll()
                    }
                }

                // Trộn xen kẽ đa chủ đề, khử trùng theo video ID
                val seenIds = HashSet<String>()
                val merged = mutableListOf<StreamInfoItem>()
                val maxLen = buckets.maxOfOrNull { it.size } ?: 0
                for (idx in 0 until maxLen) {
                    for (bucket in buckets) {
                        val item = bucket.getOrNull(idx) ?: continue
                        val vid = extractVideoId(item.url)
                        if (seenIds.add(vid)) {
                            merged.add(item)
                        }
                    }
                }

                if (merged.isEmpty()) {
                    merged.addAll(fetchSearchItems("nhạc trẻ hay nhất hiện nay", limit = 25))
                }

                val initialList = merged.take(30)
                initialList.forEach { result.put(streamItemToJson(it, "all")) }
                synchronized(feedLock) {
                    activeCursor = FeedCursor(
                        mode = "category",
                        key = "all",
                        activeQuery = null,
                        nextPage = null,
                        topicIdx = homeRefreshIdx,
                        seenIds = initialList.map { extractVideoId(it.url) }.toMutableSet()
                    )
                }
            } else {
                // Tại VN, bỏ qua trending_music & trending_podcasts_episodes để tránh tốn thời gian chờ lỗi
                val kioskId = when (category) {
                    "music" -> if (isVN) null else "trending_music"
                    "gaming" -> "trending_gaming"
                    "live" -> "live"
                    "podcast" -> if (isVN) null else "trending_podcasts_episodes"
                    else -> null
                }
                val items = if (kioskId != null) {
                    fetchKioskItems(yt.kioskList, kioskId, limit = 25)
                } else {
                    emptyList()
                }
                if (items.isNotEmpty()) {
                    items.forEach { result.put(streamItemToJson(it, category)) }
                    synchronized(feedLock) {
                        activeCursor = FeedCursor(
                            mode = "category",
                            key = category,
                            activeQuery = null,
                            nextPage = null,
                            topicIdx = catRefreshIdx,
                            seenIds = items.map { extractVideoId(it.url) }.toMutableSet()
                        )
                    }
                } else {
                    val rIdx = catRefreshIdx++
                    val query = when (category) {
                        "music" -> VN_MUSIC_QUERIES[rIdx % VN_MUSIC_QUERIES.size]
                        "tech" -> VN_TECH_QUERIES[rIdx % VN_TECH_QUERIES.size]
                        "gaming" -> "gaming việt nam mới nhất"
                        "live" -> "lofi radio live 24/7"
                        "podcast" -> VN_PODCAST_QUERIES[rIdx % VN_PODCAST_QUERIES.size]
                        else -> category
                    }
                    val (searchItems, nextPg) = fetchSearchPage(query, limit = 25)
                    searchItems.forEach { result.put(streamItemToJson(it, category)) }
                    synchronized(feedLock) {
                        activeCursor = FeedCursor(
                            mode = "category",
                            key = category,
                            activeQuery = query,
                            nextPage = nextPg,
                            topicIdx = rIdx + 1,
                            seenIds = searchItems.map { extractVideoId(it.url) }.toMutableSet()
                        )
                    }
                }
            }
            val hasMore = synchronized(feedLock) {
                val cur = activeCursor
                val more = (cur?.seenIds?.size ?: 0) < MAX_FEED_ITEMS
                if (cur != null && cur.mode == "category" && result.length() > 0) {
                    categoryFeedCache[category] = CachedCategory(
                        items = result,
                        hasMore = more,
                        cursor = cur.copy(seenIds = cur.seenIds.toMutableSet())
                    )
                }
                more
            }
            val payload = JSONObject().put("ok", true).put("items", result).put("hasMore", hasMore)
            if (category == "all" && result.length() > 0) {
                saveHomeFeedCache(payload)
            }
            payload
        } catch (e: Exception) {
            JSONObject().put("ok", false).put("error", e.message ?: "Lỗi tải danh sách YouTube")
        }
    }

    suspend fun searchVideos(query: String): JSONObject = withContext(Dispatchers.IO) {
        ensureInit()
        val result = JSONArray()
        try {
            val (items, nextPg) = fetchSearchPage(query, limit = 25)
            items.forEach { result.put(streamItemToJson(it, "all")) }
            synchronized(feedLock) {
                activeCursor = FeedCursor(
                    mode = "search",
                    key = query,
                    activeQuery = query,
                    nextPage = nextPg,
                    topicIdx = 0,
                    seenIds = items.map { extractVideoId(it.url) }.toMutableSet()
                )
            }
            val hasMore = nextPg != null && items.size < MAX_FEED_ITEMS
            JSONObject().put("ok", true).put("items", result).put("hasMore", hasMore)
        } catch (e: Exception) {
            JSONObject().put("ok", false).put("error", e.message ?: "Lỗi tìm kiếm YouTube")
        }
    }

    private fun queryForCategory(category: String, idx: Int): String {
        return when (category) {
            "all" -> VN_HOME_INFINITE_QUERIES[idx % VN_HOME_INFINITE_QUERIES.size]
            "music" -> VN_MUSIC_QUERIES[idx % VN_MUSIC_QUERIES.size]
            "tech" -> VN_TECH_QUERIES[idx % VN_TECH_QUERIES.size]
            "gaming" -> "gaming việt nam mới nhất"
            "live" -> "lofi radio live 24/7"
            "podcast" -> VN_PODCAST_QUERIES[idx % VN_PODCAST_QUERIES.size]
            else -> category
        }
    }

    suspend fun loadMoreFeed(): JSONObject = withContext(Dispatchers.IO) {
        ensureInit()
        val snapshot = synchronized(feedLock) { activeCursor?.copy(seenIds = activeCursor!!.seenIds.toMutableSet()) }
            ?: return@withContext JSONObject().put("ok", true).put("items", JSONArray()).put("hasMore", false)

        if (snapshot.seenIds.size >= MAX_FEED_ITEMS) {
            return@withContext JSONObject().put("ok", true).put("items", JSONArray()).put("hasMore", false)
        }

        val collected = mutableListOf<StreamInfoItem>()
        var curQuery = snapshot.activeQuery
        var curNextPage = snapshot.nextPage
        var curTopicIdx = snapshot.topicIdx
        val categoryTag = if (snapshot.mode == "category") snapshot.key else "all"

        // Tối đa 2 lần thử nếu trang đầu toàn video trùng
        var attempts = 0
        while (collected.isEmpty() && attempts < 2) {
            attempts++
            val (fetched, nextPg) = if (curQuery != null && curNextPage != null) {
                fetchSearchContinuation(curQuery, curNextPage, limit = 20)
            } else if (snapshot.mode == "category") {
                val nextQuery = queryForCategory(snapshot.key, curTopicIdx++)
                curQuery = nextQuery
                fetchSearchPage(nextQuery, limit = 20)
            } else {
                emptyList<StreamInfoItem>() to null
            }

            curNextPage = nextPg
            for (item in fetched) {
                val vid = extractVideoId(item.url)
                if (snapshot.seenIds.add(vid)) {
                    collected.add(item)
                    if (snapshot.seenIds.size >= MAX_FEED_ITEMS) break
                }
            }
            if (curNextPage == null && snapshot.mode == "search") break
        }

        val result = JSONArray()
        collected.forEach { result.put(streamItemToJson(it, categoryTag)) }

        val hasMore = snapshot.seenIds.size < MAX_FEED_ITEMS && (
            curNextPage != null || snapshot.mode == "category"
        )
        synchronized(feedLock) {
            activeCursor?.let { live ->
                if (live.mode == snapshot.mode && live.key == snapshot.key) {
                    live.activeQuery = curQuery
                    live.nextPage = curNextPage
                    live.topicIdx = curTopicIdx
                    live.seenIds.addAll(snapshot.seenIds)
                    if (live.mode == "category") {
                        val existing = categoryFeedCache[live.key]?.items
                        val merged = JSONArray()
                        if (existing != null) {
                            for (i in 0 until existing.length()) merged.put(existing.get(i))
                        }
                        for (i in 0 until result.length()) merged.put(result.get(i))
                        categoryFeedCache[live.key] = CachedCategory(
                            items = merged,
                            hasMore = hasMore,
                            cursor = live.copy(seenIds = live.seenIds.toMutableSet())
                        )
                    }
                }
            }
        }
        JSONObject().put("ok", true).put("items", result).put("hasMore", hasMore)
    }

    private fun pickPreferredChannelTab(tabs: List<ListLinkHandler>): ListLinkHandler? {
        val preferredOrder = listOf(
            ChannelTabs.VIDEOS,
            ChannelTabs.LIVESTREAMS,
            ChannelTabs.SHORTS,
            ChannelTabs.PODCASTS
        )
        for (filter in preferredOrder) {
            tabs.firstOrNull { it.contentFilters.contains(filter) }?.let { return it }
        }
        return null
    }

    suspend fun loadChannel(channelUrl: String): JSONObject = withContext(Dispatchers.IO) {
        ensureInit()
        val targetUrl = channelUrl.trim()
        if (targetUrl.isEmpty() || !targetUrl.startsWith("http")) {
            return@withContext JSONObject().put("ok", false).put("error", "Không có đường dẫn kênh hợp lệ")
        }
        try {
            val chEx = ServiceList.YouTube.getChannelExtractor(targetUrl)
            chEx.fetchPage()

            val canonicalUrl = chEx.url?.takeIf { it.isNotBlank() } ?: targetUrl
            val chName = chEx.name?.takeIf { it.isNotBlank() } ?: "Kênh YouTube"
            val avatarUrl = resolveCachedAvatar(canonicalUrl, chName, pickBestImageUrl(chEx.avatars))
            if (avatarUrl.isNotBlank()) {
                channelAvatarCache[targetUrl] = avatarUrl
                savePersistedAvatars()
            }
            val bannerUrl = pickBestImageUrl(chEx.banners)
            val subsText = if (chEx.subscriberCount >= 0) "${formatCount(chEx.subscriberCount)} người đăng ký" else ""
            val verified = chEx.isVerified
            val description = chEx.description?.trim().orEmpty().take(360)

            val selectedTab = pickPreferredChannelTab(chEx.tabs)
            val itemsJson = JSONArray()
            val seenIds = HashSet<String>()
            var nextPg: Page? = null

            if (selectedTab != null) {
                try {
                    val tabEx = ServiceList.YouTube.getChannelTabExtractor(selectedTab)
                    tabEx.fetchPage()
                    val page = tabEx.initialPage
                    nextPg = page.nextPage
                    for (item in page.items.filterIsInstance<StreamInfoItem>()) {
                        val vid = extractVideoId(item.url)
                        if (seenIds.add(vid)) {
                            itemsJson.put(
                                streamItemToJson(
                                    item = item,
                                    category = "all",
                                    overrideAvatarUrl = avatarUrl,
                                    overrideChannel = chName,
                                    overrideChannelUrl = canonicalUrl
                                )
                            )
                            if (seenIds.size >= MAX_FEED_ITEMS) break
                        }
                    }
                } catch (_: Exception) {
                    nextPg = null
                }
            }

            synchronized(channelLock) {
                channelCursor = ChannelCursor(
                    url = canonicalUrl,
                    name = chName,
                    avatarUrl = avatarUrl,
                    tab = selectedTab,
                    nextPage = nextPg,
                    seenIds = seenIds
                )
            }

            val channelObj = JSONObject().apply {
                put("url", canonicalUrl)
                put("name", chName)
                put("avatar", initialsFor(chName))
                put("avatarUrl", avatarUrl)
                put("avatarColor", avatarColorFor(chName))
                put("bannerUrl", bannerUrl)
                put("subs", subsText)
                put("verified", verified)
                put("description", description)
            }
            val hasMore = nextPg != null && seenIds.size < MAX_FEED_ITEMS
            JSONObject()
                .put("ok", true)
                .put("channel", channelObj)
                .put("items", itemsJson)
                .put("hasMore", hasMore)
        } catch (e: Exception) {
            JSONObject().put("ok", false).put("error", e.message ?: "Không tải được thông tin kênh")
        }
    }

    suspend fun loadMoreChannelVideos(): JSONObject = withContext(Dispatchers.IO) {
        ensureInit()
        val snapshot = synchronized(channelLock) {
            channelCursor?.copy(seenIds = channelCursor!!.seenIds.toMutableSet())
        } ?: return@withContext JSONObject().put("ok", true).put("items", JSONArray()).put("hasMore", false)

        val tab = snapshot.tab
        val curNext = snapshot.nextPage
        if (tab == null || curNext == null || snapshot.seenIds.size >= MAX_FEED_ITEMS) {
            return@withContext JSONObject().put("ok", true).put("items", JSONArray()).put("hasMore", false)
        }

        return@withContext try {
            val tabEx = ServiceList.YouTube.getChannelTabExtractor(tab)
            val page = tabEx.getPage(curNext)
            val nextPg = page.nextPage
            val itemsJson = JSONArray()
            for (item in page.items.filterIsInstance<StreamInfoItem>()) {
                val vid = extractVideoId(item.url)
                if (snapshot.seenIds.add(vid)) {
                    itemsJson.put(
                        streamItemToJson(
                            item = item,
                            category = "all",
                            overrideAvatarUrl = snapshot.avatarUrl,
                            overrideChannel = snapshot.name,
                            overrideChannelUrl = snapshot.url
                        )
                    )
                    if (snapshot.seenIds.size >= MAX_FEED_ITEMS) break
                }
            }
            synchronized(channelLock) {
                channelCursor?.let { live ->
                    if (live.url == snapshot.url) {
                        live.nextPage = nextPg
                        live.seenIds.addAll(snapshot.seenIds)
                    }
                }
            }
            val hasMore = nextPg != null && snapshot.seenIds.size < MAX_FEED_ITEMS
            JSONObject().put("ok", true).put("items", itemsJson).put("hasMore", hasMore)
        } catch (_: Exception) {
            JSONObject().put("ok", true).put("items", JSONArray()).put("hasMore", false)
        }
    }

    suspend fun getSearchSuggestions(query: String): JSONObject = withContext(Dispatchers.IO) {
        ensureInit()
        val list = JSONArray()
        try {
            val q = query.trim()
            if (q.isNotEmpty()) {
                ServiceList.YouTube.suggestionExtractor
                    .suggestionList(q)
                    .take(10)
                    .forEach { if (it.isNotBlank()) list.put(it) }
            }
            JSONObject().put("ok", true).put("suggestions", list)
        } catch (_: Exception) {
            JSONObject().put("ok", true).put("suggestions", list)
        }
    }

    data class StreamBundle(
        val cacheKey: String,
        val originalUrl: String,
        val json: JSONObject,
        val videoUrl: String?,
        val audioUrl: String?,
        val fallbackUrl: String?,
        val fallbackVideoOnlyUrl: String?,
        val hlsUrl: String?,
        val isLive: Boolean,
        val title: String,
        val uploader: String,
        val thumbUrl: String,
        val durationSec: Long
    )

    suspend fun loadStreamDetail(videoUrlOrId: String): Result<StreamBundle> = withContext(Dispatchers.IO) {
        ensureInit()
        try {
            val url = if (videoUrlOrId.startsWith("http")) {
                videoUrlOrId
            } else {
                "https://www.youtube.com/watch?v=$videoUrlOrId"
            }
            val cacheKey = extractVideoId(url)
            getCachedStream(cacheKey)?.let { cached ->
                return@withContext Result.success(cached)
            }

            val info = StreamInfo.getInfo(ServiceList.YouTube, url)
            val isLive = info.streamType == StreamType.LIVE_STREAM || info.streamType == StreamType.AUDIO_LIVE_STREAM
            val hlsUrl = info.hlsUrl?.takeIf { it.isNotBlank() }

            // Chọn audio tốt nhất (chỉ lấy URL HTTP hợp lệ, ưu tiên m4a/mp4)
            val bestAudio: AudioStream? = info.audioStreams
                .filter { it.content.startsWith("http") }
                .sortedWith(
                    compareByDescending<AudioStream> { it.format?.name?.contains("M4A", true) == true }
                        .thenByDescending { it.averageBitrate }
                )
                .firstOrNull()

            // Ưu tiên H.264 (avc) thật để giải mã phần cứng nhanh (tránh AV1/VP9 nằm trong container MP4)
            // Mặc định ưu tiên tối đa 720p cho tốc độ mở siêu nhanh; nếu không có thì fallback lên <= 1080p
            val videoOnlyCandidates = info.videoOnlyStreams
                .filter { it.content.startsWith("http") && it.height in 1..1080 }
            val preferredPool = videoOnlyCandidates.filter { it.height <= MAX_PREFERRED_HEIGHT }
                .ifEmpty { videoOnlyCandidates }
            val bestVideoOnly: VideoStream? = preferredPool
                .sortedWith(
                    compareByDescending<VideoStream> { it.codec?.startsWith("avc", ignoreCase = true) == true }
                        .thenByDescending { it.height }
                        .thenByDescending { it.format?.name?.contains("MPEG_4", true) == true }
                )
                .firstOrNull()

            // Luồng ghép sẵn hình+tiếng làm fallback an toàn (360p/720p)
            val bestMuxed: VideoStream? = info.videoStreams
                .filter { it.content.startsWith("http") }
                .maxByOrNull { it.height }

            // Dự phòng 360p H.264 riêng khi YouTube trả muxed=0
            val fallbackVideoOnly: VideoStream? = videoOnlyCandidates
                .filter { it.content != bestVideoOnly?.content }
                .sortedWith(
                    compareByDescending<VideoStream> { it.codec?.startsWith("avc", ignoreCase = true) == true }
                        .thenByDescending { it.height <= 360 }
                        .thenBy { it.height }
                )
                .firstOrNull()

            val chosenVideoUrl: String?
            val chosenAudioUrl: String?
            if (isLive && hlsUrl != null) {
                chosenVideoUrl = null
                chosenAudioUrl = null
            } else if (bestVideoOnly != null && bestAudio != null) {
                chosenVideoUrl = bestVideoOnly.content
                chosenAudioUrl = bestAudio.content
            } else if (bestMuxed != null) {
                chosenVideoUrl = bestMuxed.content
                chosenAudioUrl = null
            } else {
                chosenVideoUrl = null
                chosenAudioUrl = bestAudio?.content
            }

            val related = JSONArray()
            info.relatedItems
                .filterIsInstance<StreamInfoItem>()
                .take(15)
                .forEach { related.put(streamItemToJson(it, "all")) }

            val ytId = extractVideoId(info.url)
            val thumb = pickBestImageUrl(info.thumbnails)
                .ifBlank { "https://i.ytimg.com/vi/$ytId/hqdefault.jpg" }
            val uploader = info.uploaderName ?: "YouTube"
            val uploaderAvatar = resolveCachedAvatar(
                info.uploaderUrl,
                uploader,
                pickBestImageUrl(info.uploaderAvatars)
            )

            val detailJson = JSONObject().apply {
                put("ok", true)
                put("id", "yt_$ytId")
                put("ytId", ytId)
                put("url", info.url)
                put("title", info.name ?: "")
                put("channel", uploader)
                put("channelUrl", info.uploaderUrl ?: "")
                put("avatar", initialsFor(uploader))
                put("avatarUrl", uploaderAvatar)
                put("avatarColor", avatarColorFor(uploader))
                put("subs", if (info.uploaderSubscriberCount >= 0) "${formatCount(info.uploaderSubscriberCount)} người đăng ký" else "")
                put("views", if (info.viewCount >= 0) "${formatCount(info.viewCount)} lượt xem" else "")
                put("date", info.textualUploadDate ?: if (isLive) "Đang phát trực tiếp" else "")
                put("duration", if (isLive) "TRỰC TIẾP" else formatDuration(info.duration))
                put("durationSec", if (isLive) 0 else info.duration)
                put("live", isLive)
                put("quality", when {
                    isLive -> "LIVE"
                    hlsUrl != null -> "Auto"
                    bestVideoOnly != null && bestAudio != null -> "${bestVideoOnly.height}p"
                    bestMuxed != null -> "${bestMuxed.height}p"
                    else -> "Audio"
                })
                put("thumbUrl", thumb)
                put("hasAudioOnly", bestAudio != null)
                put("related", related)
            }

            val bundle = StreamBundle(
                cacheKey = cacheKey,
                originalUrl = info.url ?: url,
                json = detailJson,
                videoUrl = chosenVideoUrl,
                audioUrl = chosenAudioUrl,
                fallbackUrl = bestMuxed?.content,
                fallbackVideoOnlyUrl = fallbackVideoOnly?.content,
                hlsUrl = hlsUrl,
                isLive = isLive,
                title = info.name ?: "LiquidTube",
                uploader = uploader,
                thumbUrl = thumb,
                durationSec = if (isLive) 0 else info.duration
            )
            if (!isLive && (chosenVideoUrl != null || chosenAudioUrl != null)) {
                putCachedStream(cacheKey, bundle)
            }
            Result.success(bundle)
        } catch (e: Exception) {
            Result.failure(e)
        }
    }
}
