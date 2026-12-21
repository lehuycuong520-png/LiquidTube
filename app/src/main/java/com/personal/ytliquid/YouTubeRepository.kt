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
import org.schabi.newpipe.extractor.ServiceList
import org.schabi.newpipe.extractor.kiosk.KioskList
import org.schabi.newpipe.extractor.localization.ContentCountry
import org.schabi.newpipe.extractor.localization.Localization
import org.schabi.newpipe.extractor.stream.AudioStream
import org.schabi.newpipe.extractor.stream.StreamInfo
import org.schabi.newpipe.extractor.stream.StreamInfoItem
import org.schabi.newpipe.extractor.stream.StreamType
import org.schabi.newpipe.extractor.stream.VideoStream
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap

object YouTubeRepository {

    private const val MAX_PREFERRED_HEIGHT = 720
    private const val STREAM_CACHE_MAX = 20
    private const val STREAM_CACHE_TTL_MS = 20L * 60L * 1000L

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

    private val VN_MUSIC_QUERIES = listOf("nhạc việt mới nhất", "nhạc trẻ hot hiện nay", "nhạc ballad việt hay")
    private val VN_ENT_QUERIES = listOf("giải trí việt nam nổi bật", "vlog việt nam mới nhất", "tin tức giải trí việt nam")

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

    private fun streamItemToJson(item: StreamInfoItem, category: String = "all"): JSONObject {
        val ytId = extractVideoId(item.url)
        val isLive = item.streamType == StreamType.LIVE_STREAM || item.streamType == StreamType.AUDIO_LIVE_STREAM
        val uploader = item.uploaderName ?: "YouTube"
        val thumb = pickBestImageUrl(item.thumbnails)
            .ifBlank { "https://i.ytimg.com/vi/$ytId/hqdefault.jpg" }
        val uploaderAvatar = resolveCachedAvatar(
            item.uploaderUrl,
            uploader,
            pickBestImageUrl(item.uploaderAvatars)
        )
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
            put("channelUrl", item.uploaderUrl ?: "")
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

    private fun fetchSearchItems(query: String, limit: Int = 12): List<StreamInfoItem> {
        return try {
            val extractor = ServiceList.YouTube.getSearchExtractor(query)
            extractor.fetchPage()
            extractor.initialPage.items
                .filterIsInstance<StreamInfoItem>()
                .take(limit)
        } catch (_: Exception) {
            emptyList()
        }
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
                        // Tại Việt Nam: 4 kiosk Trending/Music/Podcast/Movies đều lỗi hoặc rỗng
                        // -> dùng song song trending_gaming + live + nhạc Việt + giải trí Việt (xoay vòng khi tải lại)
                        val rIdx = homeRefreshIdx++
                        val musicQ = VN_MUSIC_QUERIES[rIdx % VN_MUSIC_QUERIES.size]
                        val entQ = VN_ENT_QUERIES[rIdx % VN_ENT_QUERIES.size]
                        listOf(
                            async { fetchKioskItems(kioskList, "trending_gaming", limit = 10) },
                            async { fetchSearchItems(musicQ, limit = 12) },
                            async { fetchSearchItems(entQ, limit = 12) },
                            async { fetchKioskItems(kioskList, "live", limit = 8) }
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

                merged.take(30).forEach { result.put(streamItemToJson(it, "all")) }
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
                } else {
                    val query = when (category) {
                        "music" -> "nhạc việt mới nhất"
                        "tech" -> "đánh giá công nghệ mới"
                        "gaming" -> "gaming việt nam"
                        "live" -> "lofi radio live 24/7"
                        "podcast" -> "podcast tiếng việt"
                        else -> category
                    }
                    fetchSearchItems(query, limit = 25)
                        .forEach { result.put(streamItemToJson(it, category)) }
                }
            }
            JSONObject().put("ok", true).put("items", result)
        } catch (e: Exception) {
            JSONObject().put("ok", false).put("error", e.message ?: "Lỗi tải danh sách YouTube")
        }
    }

    suspend fun searchVideos(query: String): JSONObject = withContext(Dispatchers.IO) {
        ensureInit()
        val result = JSONArray()
        try {
            val extractor = ServiceList.YouTube.getSearchExtractor(query)
            extractor.fetchPage()
            extractor.initialPage.items
                .filterIsInstance<StreamInfoItem>()
                .take(25)
                .forEach { result.put(streamItemToJson(it, "all")) }
            JSONObject().put("ok", true).put("items", result)
        } catch (e: Exception) {
            JSONObject().put("ok", false).put("error", e.message ?: "Lỗi tìm kiếm YouTube")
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
