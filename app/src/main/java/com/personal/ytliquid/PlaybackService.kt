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
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.hls.HlsMediaSource
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.source.MergingMediaSource
import androidx.media3.exoplayer.source.ProgressiveMediaSource
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService

@OptIn(UnstableApi::class)
class PlaybackService : MediaSessionService() {

    var player: ExoPlayer? = null
        private set

    private var mediaSession: MediaSession? = null
    private var currentBundle: YouTubeRepository.StreamBundle? = null
    private var triedFallback = false

    var onStreamFallback: ((String) -> Unit)? = null
    var onPlaybackError: ((String) -> Unit)? = null

    override fun onCreate() {
        super.onCreate()
        val dataSourceFactory = OkHttpDataSource.Factory(DownloaderImpl.getInstance().client)
            .setUserAgent(DownloaderImpl.USER_AGENT)

        val audioAttrs = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
            .build()

        val exo = ExoPlayer.Builder(this)
            .setMediaSourceFactory(DefaultMediaSourceFactory(dataSourceFactory))
            .setAudioAttributes(audioAttrs, /* handleAudioFocus = */ true)
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .build()

        exo.addListener(object : Player.Listener {
            override fun onPlayerError(error: PlaybackException) {
                val bundle = currentBundle
                val fallback = bundle?.fallbackUrl
                if (!triedFallback && bundle != null && !fallback.isNullOrBlank() && fallback != bundle.videoUrl) {
                    triedFallback = true
                    val pos = exo.currentPosition.coerceAtLeast(0L)
                    playDirectUrl(fallback, bundle.title, bundle.uploader, pos)
                    onStreamFallback?.invoke("Đã chuyển sang luồng dự phòng 360p/720p")
                } else {
                    onPlaybackError?.invoke(error.localizedMessage ?: "Không phát được luồng video")
                }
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
        val dataSourceFactory = OkHttpDataSource.Factory(DownloaderImpl.getInstance().client)
            .setUserAgent(DownloaderImpl.USER_AGENT)
        val metadata = MediaMetadata.Builder()
            .setTitle(title)
            .setArtist(uploader)
            .build()
        val item = MediaItem.Builder()
            .setUri(url)
            .setMediaMetadata(metadata)
            .build()
        val src = ProgressiveMediaSource.Factory(dataSourceFactory).createMediaSource(item)
        exo.setMediaSource(src)
        exo.prepare()
        if (seekMs > 0L) exo.seekTo(seekMs)
        exo.playWhenReady = true
    }

    fun playBundle(bundle: YouTubeRepository.StreamBundle, backgroundOnly: Boolean = false) {
        val exo = player ?: return
        currentBundle = bundle
        triedFallback = backgroundOnly

        val dataSourceFactory = OkHttpDataSource.Factory(DownloaderImpl.getInstance().client)
            .setUserAgent(DownloaderImpl.USER_AGENT)

        val metadata = MediaMetadata.Builder()
            .setTitle(bundle.title)
            .setArtist(bundle.uploader)
            .build()

        val source = when {
            bundle.isLive && bundle.hlsUrl != null -> {
                val item = MediaItem.Builder()
                    .setUri(bundle.hlsUrl)
                    .setMediaMetadata(metadata)
                    .build()
                HlsMediaSource.Factory(dataSourceFactory).createMediaSource(item)
            }
            backgroundOnly && bundle.audioUrl != null -> {
                val item = MediaItem.Builder()
                    .setUri(bundle.audioUrl)
                    .setMediaMetadata(metadata)
                    .build()
                ProgressiveMediaSource.Factory(dataSourceFactory).createMediaSource(item)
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
                val vSrc = ProgressiveMediaSource.Factory(dataSourceFactory).createMediaSource(videoItem)
                val aSrc = ProgressiveMediaSource.Factory(dataSourceFactory).createMediaSource(audioItem)
                MergingMediaSource(vSrc, aSrc)
            }
            bundle.videoUrl != null -> {
                val item = MediaItem.Builder()
                    .setUri(bundle.videoUrl)
                    .setMediaMetadata(metadata)
                    .build()
                ProgressiveMediaSource.Factory(dataSourceFactory).createMediaSource(item)
            }
            bundle.audioUrl != null -> {
                val item = MediaItem.Builder()
                    .setUri(bundle.audioUrl)
                    .setMediaMetadata(metadata)
                    .build()
                ProgressiveMediaSource.Factory(dataSourceFactory).createMediaSource(item)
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
