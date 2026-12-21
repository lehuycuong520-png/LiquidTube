package com.personal.ytliquid

import android.content.Intent
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.hls.HlsMediaSource
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.source.MergingMediaSource
import androidx.media3.exoplayer.source.ProgressiveMediaSource
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService

@OptIn(UnstableApi::class)
class PlaybackService : MediaSessionService() {

    var player: ExoPlayer? = null
        private set

    private var mediaSession: MediaSession? = null
    private var currentBundle: YouTubeRepository.StreamBundle? = null
    private var fallbackStage = 0 // 0=primary(HLS), 1=progressive 720p, 2=muxed/360p
    private var startedWithHls = false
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

        // Cân bằng mở nhanh & ổn định: đệm 1s mới phát, 2.5s sau khi khựng (tránh giật ngắt quãng)
        val loadControl = DefaultLoadControl.Builder()
            .setBufferDurationsMs(
                /* minBufferMs = */ 20_000,
                /* maxBufferMs = */ 50_000,
                /* bufferForPlaybackMs = */ 1_000,
                /* bufferForPlaybackAfterRebufferMs = */ 2_500
            )
            .setPrioritizeTimeOverSizeThresholds(true)
            .build()

        // Giới hạn tối đa 1080p để HLS adaptive không kéo 2K/4K gây nặng máy & tốn băng thông
        val trackSelector = DefaultTrackSelector(this).apply {
            setParameters(buildUponParameters().setMaxVideoSize(1920, 1080))
        }

        val exo = ExoPlayer.Builder(this)
            .setTrackSelector(trackSelector)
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
                }
                onPlaybackError?.invoke(error.localizedMessage ?: "Không phát được luồng video")
            }
        })

        player = exo
        mediaSession = MediaSession.Builder(this, exo).build()
        currentInstance = this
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

    fun playBundle(bundle: YouTubeRepository.StreamBundle, backgroundOnly: Boolean = false) {
        val exo = player ?: return
        currentBundle = bundle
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
        exo.playWhenReady = true
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        val exo = player
        if (exo == null || !exo.playWhenReady) {
            stopSelf()
        }
    }

    override fun onDestroy() {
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
