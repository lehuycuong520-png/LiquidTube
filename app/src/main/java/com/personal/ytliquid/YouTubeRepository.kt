package com.personal.ytliquid

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import org.schabi.newpipe.extractor.NewPipe
import org.schabi.newpipe.extractor.ServiceList
import org.schabi.newpipe.extractor.localization.Localization
import org.schabi.newpipe.extractor.stream.AudioStream
import org.schabi.newpipe.extractor.stream.StreamInfo
import org.schabi.newpipe.extractor.stream.StreamInfoItem
import org.schabi.newpipe.extractor.stream.StreamType
import org.schabi.newpipe.extractor.stream.VideoStream
import java.util.Locale

object YouTubeRepository {

    @Volatile
    private var initialized = false

    fun ensureInit() {
        if (!initialized) {
            synchronized(this) {
                if (!initialized) {
                    val sysLocale = Locale.getDefault()
                    val lang = sysLocale.language.takeIf { it.isNotBlank() } ?: "en"
                    val country = sysLocale.country.takeIf { it.isNotBlank() } ?: "US"
                    NewPipe.init(DownloaderImpl.getInstance(), Localization(lang, country))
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
        val thumb = item.thumbnails.maxByOrNull { it.width }?.url
            ?: "https://i.ytimg.com/vi/$ytId/hqdefault.jpg"
        val uploaderAvatar = item.uploaderAvatars.maxByOrNull { it.width }?.url ?: ""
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

    suspend fun loadCategory(category: String): JSONObject = withContext(Dispatchers.IO) {
        ensureInit()
        val yt = ServiceList.YouTube
        val result = JSONArray()

        try {
            if (category == "all") {
                val kiosk = yt.kioskList.defaultKioskExtractor
                kiosk.fetchPage()
                kiosk.initialPage.items
                    .filterIsInstance<StreamInfoItem>()
                    .take(25)
                    .forEach { result.put(streamItemToJson(it, "all")) }
            } else {
                val query = when (category) {
                    "music" -> "nhạc việt mới nhất"
                    "tech" -> "công nghệ đánh giá"
                    "gaming" -> "gaming việt nam"
                    "live" -> "lofi radio live 24/7"
                    "podcast" -> "podcast tiếng việt"
                    else -> category
                }
                val extractor = yt.getSearchExtractor(query)
                extractor.fetchPage()
                extractor.initialPage.items
                    .filterIsInstance<StreamInfoItem>()
                    .take(25)
                    .forEach { result.put(streamItemToJson(it, category)) }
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

    data class StreamBundle(
        val json: JSONObject,
        val videoUrl: String?,
        val audioUrl: String?,
        val fallbackUrl: String?,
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

            val info = StreamInfo.getInfo(ServiceList.YouTube, url)
            val isLive = info.streamType == StreamType.LIVE_STREAM || info.streamType == StreamType.AUDIO_LIVE_STREAM
            val hlsUrl = info.hlsUrl?.takeIf { it.isNotBlank() }

            // Chọn audio tốt nhất (ưu tiên m4a/mp4 tương thích rộng nhất, hoặc bitrate cao nhất)
            val bestAudio: AudioStream? = info.audioStreams
                .filter { it.content.isNotBlank() }
                .sortedWith(
                    compareByDescending<AudioStream> { it.format?.name?.contains("M4A", true) == true }
                        .thenByDescending { it.averageBitrate }
                )
                .firstOrNull()

            // Chọn video-only tốt nhất tối đa 1080p (ưu tiên MP4/H264 để decode phần cứng mượt)
            val bestVideoOnly: VideoStream? = info.videoOnlyStreams
                .filter { it.content.isNotBlank() && it.height in 1..1080 }
                .sortedWith(
                    compareByDescending<VideoStream> { it.height }
                        .thenByDescending { it.format?.name?.contains("MPEG_4", true) == true }
                )
                .firstOrNull()

            // Luồng ghép sẵn hình+tiếng làm fallback an toàn (360p/720p)
            val bestMuxed: VideoStream? = info.videoStreams
                .filter { it.content.isNotBlank() }
                .maxByOrNull { it.height }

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
            val thumb = info.thumbnails.maxByOrNull { it.width }?.url
                ?: "https://i.ytimg.com/vi/$ytId/hqdefault.jpg"
            val uploader = info.uploaderName ?: "YouTube"
            val uploaderAvatar = info.uploaderAvatars.maxByOrNull { it.width }?.url ?: ""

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
                    bestVideoOnly != null && bestAudio != null -> "${bestVideoOnly.height}p"
                    bestMuxed != null -> "${bestMuxed.height}p"
                    else -> "Audio"
                })
                put("thumbUrl", thumb)
                put("hasAudioOnly", bestAudio != null)
                put("related", related)
            }

            Result.success(
                StreamBundle(
                    json = detailJson,
                    videoUrl = chosenVideoUrl,
                    audioUrl = chosenAudioUrl,
                    fallbackUrl = bestMuxed?.content,
                    hlsUrl = hlsUrl,
                    isLive = isLive,
                    title = info.name ?: "LiquidTube",
                    uploader = uploader,
                    thumbUrl = thumb,
                    durationSec = if (isLive) 0 else info.duration
                )
            )
        } catch (e: Exception) {
            Result.failure(e)
        }
    }
}
