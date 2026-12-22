package com.personal.ytliquid

import android.content.Intent
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.HttpDataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.hls.HlsMediaSource
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.source.MergingMediaSource
import androidx.media3.exoplayer.source.ProgressiveMediaSource
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

@OptIn(UnstableApi::class)
class PlaybackService : MediaSessionService() {

    var player: ExoPlayer? = null
        private set

    private var mediaSession: MediaSession? = null
    private var trackSelector: DefaultTrackSelector? = null
    private var currentBundle: YouTubeRepository.StreamBundle? = null
    private var fallbackStage = 0 // 0=primary(HLS), 1=progressive 720p, 2=muxed/360p
    private var startedWithHls = false
    private var reExtractedForCurrent = false
    private var currentBackgroundOnly = false
    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var reExtractJob: Job? = null
    private lateinit var dataSourceFactory: OkHttpDataSource.Factory
    private lateinit var chunkedDataSourceFactory: ChunkedYoutubeDataSource.Factory

    var onStreamFallback: ((String) -> Unit)? = null
    var onPlaybackError: ((String) -> Unit)? = null
    var onFirstFrameRendered: (() -> Unit)? = null

    override fun onCreate() {
        super.onCreate()
        dataSourceFactory = OkHttpDataSource.Factory(DownloaderImpl.getInstance().client)
            .setUserAgent(DownloaderImpl.USER_AGENT)
        chunkedDataSourceFactory = ChunkedYoutubeDataSource.Factory(dataSourceFactory)

        val audioAttrs = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
            .build()

        // Cân bằng mở nhanh & ổn định: đệm 1s mới phát, 2.5s sau khi khựng, giữ 30s backBuffer để tua lùi -10s tức thì
        val loadControl = DefaultLoadControl.Builder()
            .setBufferDurationsMs(
                /* minBufferMs = */ 20_000,
                /* maxBufferMs = */ 50_000,
                /* bufferForPlaybackMs = */ 1_000,
                /* bufferForPlaybackAfterRebufferMs = */ 2_500
            )
            .setBackBuffer(/* backBufferDurationMs = */ 30_000, /* retainBackBufferFromKeyframe = */ true)
            .setPrioritizeTimeOverSizeThresholds(true)
            .build()

        // Mặc định 720p + ưu tiên H.264 (avc1) để phát mượt, mát máy & tránh VP9 gây đứng hình trên Android.
        // Khi người dùng xoay ngang toàn màn hình và bật 1080p, setMaxVideoHeight(1080) sẽ nâng lên 1920x1080.
        val selector = DefaultTrackSelector(this).apply {
            setParameters(
                buildUponParameters()
                    .setPreferredVideoMimeTypes(MimeTypes.VIDEO_H264)
                    .setAllowVideoMixedMimeTypeAdaptiveness(false)
                    .setMaxVideoSize(1280, 720)
            )
        }
        trackSelector = selector

        val renderersFactory = DefaultRenderersFactory(this)
            .setEnableDecoderFallback(true)

        val exo = ExoPlayer.Builder(this, renderersFactory)
            .setTrackSelector(selector)
            .setLoadControl(loadControl)
            .setMediaSourceFactory(DefaultMediaSourceFactory(dataSourceFactory))
            .setAudioAttributes(audioAttrs, /* handleAudioFocus = */ true)
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .build()

        exo.addListener(object : Player.Listener {
            override fun onRenderedFirstFrame() {
                onFirstFrameRendered?.invoke()
            }

            override fun onPlayerError(error: PlaybackException) {
                val bundle = currentBundle
                YouTubeRepository.invalidateCache(bundle?.cacheKey)
                if (bundle != null) {
                    val pos = exo.currentPosition.coerceAtLeast(0L)
                    val isExpiredUrl = isExpiredOrForbiddenError(error)
                    // Nếu HTTP 403/410 (URL hết hạn hoặc đổi Wi-Fi <-> 4G), nhảy thẳng sang re-extract
                    // để tránh tốn thêm 2 lần request vô ích bằng bộ URL cũ đã hết hạn.
                    if (isExpiredUrl && !reExtractedForCurrent && bundle.originalUrl.isNotBlank()) {
                        triggerReExtract(bundle, pos, error)
                        return
                    }
                    // Lớp 1: Nếu đang phát HLS mà lỗi -> chuyển sang 720p Progressive (giữ đúng vị trí)
                    if (fallbackStage == 0 && startedWithHls) {
                        fallbackStage = 1
                        if (!bundle.videoUrl.isNullOrBlank() && !bundle.audioUrl.isNullOrBlank()) {
                            playMergedUrls(bundle.videoUrl, bundle.audioUrl, bundle.title, bundle.uploader, pos)
                            onStreamFallback?.invoke("Đã chuyển sang luồng dự phòng 720p")
                            return
                        } else if (!bundle.videoUrl.isNullOrBlank()) {
                            playDirectUrl(bundle.videoUrl, bundle.title, bundle.uploader, pos)
                            onStreamFallback?.invoke("Đã chuyển sang luồng dự phòng")
                            return
                        }
                    }
                    // Lớp 2: Thử luồng muxed hoặc 360p H.264 riêng
                    if (fallbackStage < 2) {
                        fallbackStage = 2
                        val fallbackMuxed = bundle.fallbackUrl
                        val fallbackVideoOnly = bundle.fallbackVideoOnlyUrl
                        val audioUrl = bundle.audioUrl
                        if (!fallbackMuxed.isNullOrBlank() && fallbackMuxed != bundle.videoUrl) {
                            playDirectUrl(fallbackMuxed, bundle.title, bundle.uploader, pos)
                            onStreamFallback?.invoke("Đã chuyển sang luồng dự phòng 360p/720p")
                            return
                        } else if (!fallbackVideoOnly.isNullOrBlank() && !audioUrl.isNullOrBlank() && fallbackVideoOnly != bundle.videoUrl) {
                            playMergedUrls(fallbackVideoOnly, audioUrl, bundle.title, bundle.uploader, pos)
                            onStreamFallback?.invoke("Đã chuyển sang luồng dự phòng 360p")
                            return
                        }
                    }
                    // Lớp 3: Tự động trích xuất lại URL mới tối đa 1 lần
                    if (!reExtractedForCurrent && bundle.originalUrl.isNotBlank()) {
                        triggerReExtract(bundle, pos, error)
                        return
                    }
                }
                onPlaybackError?.invoke(error.localizedMessage ?: "Không phát được luồng video")
            }
        })

        player = exo
        mediaSession = MediaSession.Builder(this, exo).build()
        currentInstance = this
    }

    private fun isExpiredOrForbiddenError(error: PlaybackException): Boolean {
        var cause: Throwable? = error.cause
        var depth = 0
        while (cause != null && depth < 6) {
            if (cause is HttpDataSource.InvalidResponseCodeException) {
                if (cause.responseCode == 403 || cause.responseCode == 410) return true
            }
            cause = cause.cause
            depth++
        }
        return false
    }

    private fun triggerReExtract(
        bundle: YouTubeRepository.StreamBundle,
        posMs: Long,
        error: PlaybackException
    ) {
        reExtractedForCurrent = true
        val targetUrl = bundle.originalUrl
        val bgOnly = currentBackgroundOnly
        reExtractJob?.cancel()
        reExtractJob = serviceScope.launch {
            val refreshed = YouTubeRepository.loadStreamDetail(targetUrl)
            if (!isActive || currentBundle?.cacheKey != bundle.cacheKey) return@launch
            refreshed.onSuccess { freshBundle ->
                onStreamFallback?.invoke("Đã làm mới luồng phát")
                playBundle(freshBundle, backgroundOnly = bgOnly, seekMs = posMs, resetReExtract = false)
            }.onFailure {
                onPlaybackError?.invoke(error.localizedMessage ?: "Không phát được luồng video")
            }
        }
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? {
        return mediaSession
    }

    private fun playDirectUrl(url: String, title: String, uploader: String, seekMs: Long = 0L) {
        val exo = player ?: return
        val metadata = MediaMetadata.Builder()
            .setTitle(title)
            .setArtist(uploader)
            .build()
        val item = MediaItem.Builder()
            .setUri(url)
            .setMediaMetadata(metadata)
            .build()
        val src = ProgressiveMediaSource.Factory(chunkedDataSourceFactory).createMediaSource(item)
        exo.setMediaSource(src)
        exo.prepare()
        if (seekMs > 0L) exo.seekTo(seekMs)
        exo.playWhenReady = true
    }

    private fun playMergedUrls(videoUrl: String, audioUrl: String, title: String, uploader: String, seekMs: Long = 0L) {
        val exo = player ?: return
        val metadata = MediaMetadata.Builder()
            .setTitle(title)
            .setArtist(uploader)
            .build()
        val videoItem = MediaItem.Builder().setUri(videoUrl).setMediaMetadata(metadata).build()
        val audioItem = MediaItem.Builder().setUri(audioUrl).setMediaMetadata(metadata).build()
        val vSrc = ProgressiveMediaSource.Factory(chunkedDataSourceFactory).createMediaSource(videoItem)
        val aSrc = ProgressiveMediaSource.Factory(chunkedDataSourceFactory).createMediaSource(audioItem)
        exo.setMediaSource(MergingMediaSource(vSrc, aSrc))
        exo.prepare()
        if (seekMs > 0L) exo.seekTo(seekMs)
        exo.playWhenReady = true
    }

    fun cancelPendingRecovery() {
        reExtractJob?.cancel()
        reExtractJob = null
    }

    fun setMaxVideoHeight(maxHeight: Int) {
        val selector = trackSelector ?: return
        val is1080 = maxHeight >= 1080
        val targetW = if (is1080) 1920 else 1280
        val targetH = if (is1080) 1080 else 720
        selector.setParameters(
            selector.buildUponParameters()
                .setPreferredVideoMimeTypes(MimeTypes.VIDEO_H264)
                .setAllowVideoMixedMimeTypeAdaptiveness(false)
                .setMaxVideoSize(targetW, targetH)
        )
    }

    fun playBundle(
        bundle: YouTubeRepository.StreamBundle,
        backgroundOnly: Boolean = false,
        seekMs: Long = 0L,
        resetReExtract: Boolean = true
    ) {
        val exo = player ?: return
        reExtractJob?.cancel()
        currentBundle = bundle
        currentBackgroundOnly = backgroundOnly
        if (resetReExtract) {
            reExtractedForCurrent = false
        }
        fallbackStage = if (backgroundOnly) 2 else 0

        val metadata = MediaMetadata.Builder()
            .setTitle(bundle.title)
            .setArtist(bundle.uploader)
            .build()

        // Ưu tiên HLS Adaptive Bitrate cho CẢ video thường lẫn Live (mở nhanh, tự đổi chất lượng, hết giật)
        startedWithHls = !backgroundOnly && !bundle.hlsUrl.isNullOrBlank()
        val source = when {
            startedWithHls -> {
                val item = MediaItem.Builder()
                    .setUri(bundle.hlsUrl!!)
                    .setMediaMetadata(metadata)
                    .build()
                HlsMediaSource.Factory(dataSourceFactory).createMediaSource(item)
            }
            backgroundOnly && bundle.audioUrl != null -> {
                val item = MediaItem.Builder()
                    .setUri(bundle.audioUrl)
                    .setMediaMetadata(metadata)
                    .build()
                ProgressiveMediaSource.Factory(chunkedDataSourceFactory).createMediaSource(item)
            }
            bundle.videoUrl != null && bundle.audioUrl != null -> {
                val videoItem = MediaItem.Builder()
                    .setUri(bundle.videoUrl)
                    .setMediaMetadata(metadata)
                    .build()
                val audioItem = MediaItem.Builder()
                    .setUri(bundle.audioUrl)
                    .setMediaMetadata(metadata)
                    .build()
                val vSrc = ProgressiveMediaSource.Factory(chunkedDataSourceFactory).createMediaSource(videoItem)
                val aSrc = ProgressiveMediaSource.Factory(chunkedDataSourceFactory).createMediaSource(audioItem)
                MergingMediaSource(vSrc, aSrc)
            }
            bundle.videoUrl != null -> {
                val item = MediaItem.Builder()
                    .setUri(bundle.videoUrl)
                    .setMediaMetadata(metadata)
                    .build()
                ProgressiveMediaSource.Factory(chunkedDataSourceFactory).createMediaSource(item)
            }
            bundle.audioUrl != null -> {
                val item = MediaItem.Builder()
                    .setUri(bundle.audioUrl)
                    .setMediaMetadata(metadata)
                    .build()
                ProgressiveMediaSource.Factory(chunkedDataSourceFactory).createMediaSource(item)
            }
            else -> return
        }

        exo.setMediaSource(source)
        exo.prepare()
        if (seekMs > 0L) exo.seekTo(seekMs)
        exo.playWhenReady = true
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        val exo = player
        if (exo == null || !exo.playWhenReady) {
            stopSelf()
        }
    }

    override fun onDestroy() {
        reExtractJob?.cancel()
        serviceScope.cancel()
        currentInstance = null
        mediaSession?.run {
            player.release()
            release()
        }
        mediaSession = null
        player = null
        super.onDestroy()
    }

    companion object {
        @Volatile
        var currentInstance: PlaybackService? = null
    }
}
