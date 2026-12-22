package com.personal.ytliquid

import android.annotation.SuppressLint
import android.app.PictureInPictureParams
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Outline
import android.graphics.Rect
import android.graphics.drawable.ColorDrawable
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.util.Rational
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewOutlineProvider
import android.view.animation.PathInterpolator
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.ImageButton
import kotlin.math.abs
import kotlin.math.hypot
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import androidx.media3.ui.PlayerView
import androidx.webkit.WebViewAssetLoader
import com.google.common.util.concurrent.ListenableFuture
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.json.JSONObject

class MainActivity : AppCompatActivity() {

    private lateinit var rootContainer: FrameLayout
    private lateinit var playerContainer: FrameLayout
    private lateinit var playerView: PlayerView
    private lateinit var miniControlsOverlay: FrameLayout
    private lateinit var miniPlayBtn: ImageButton
    private lateinit var miniCloseBtn: ImageButton
    private lateinit var webView: WebView
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val uiHandler = Handler(Looper.getMainLooper())
    private var controllerFuture: ListenableFuture<MediaController>? = null
    private var lastBundle: YouTubeRepository.StreamBundle? = null
    private var isPlayerVisible = false
    private var isMiniMode = false
    private var isMiniAnimating = false
    private var isExpandAnimating = false
    private var isEnteringPip = false
    private var transitionSeq = 0
    private var lastTopInsetPx = 0
    private var lastBottomInsetPx = 0
    private var lastImeBottomPx = 0
    private var miniSideRight = true
    private var miniSideBottom = true
    private var webTopChromeDp = 94f
    private var webBottomDockDp = 48f
    private var lastMiniTargetX = Float.NaN
    private var lastMiniTargetY = Float.NaN
    private val miniSpringInterpolator = PathInterpolator(0.28f, 0.9f, 0.2f, 1f)
    private val flipInterpolator = PathInterpolator(0.4f, 0f, 0.2f, 1f)
    private var loadJob: Job? = null
    private var loadMoreJob: Job? = null
    private var channelJob: Job? = null
    private var channelMoreJob: Job? = null
    private var avatarJob: Job? = null
    private var playJob: Job? = null
    private var prefetchJob: Job? = null
    private var playStartMs = 0L

    private val progressRunnable = object : Runnable {
        override fun run() {
            val exo = PlaybackService.currentInstance?.player
            if (exo != null && (isPlayerVisible || isMiniMode)) {
                val posSec = (exo.currentPosition / 1000L).coerceAtLeast(0L)
                val durSec = if (exo.duration > 0) exo.duration / 1000L else (lastBundle?.durationSec ?: 0L)
                val playing = exo.isPlaying
                val buffering = exo.playbackState == Player.STATE_BUFFERING
                if (isMiniMode) {
                    updateMiniPlayIcon(playing)
                }
                evalJs("window.onNativeProgress && window.onNativeProgress($posSec, $durSec, $playing, $buffering);")
            }
            uiHandler.postDelayed(this, 500L)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT)
        )
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        rootContainer = findViewById(R.id.rootContainer)
        playerContainer = findViewById(R.id.playerContainer)
        playerView = findViewById(R.id.playerView)
        miniControlsOverlay = findViewById(R.id.miniControlsOverlay)
        miniPlayBtn = findViewById(R.id.miniPlayBtn)
        miniCloseBtn = findViewById(R.id.miniCloseBtn)
        webView = findViewById(R.id.webView)

        setupMiniPlayerControls()
        YouTubeRepository.initCacheDir(cacheDir)
        startAndBindPlaybackService()

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            useWideViewPort = true
            loadWithOverviewMode = true
            setSupportZoom(false)
            textZoom = 100
        }

        // Transparent WebView lets native ExoPlayer TextureView shine cleanly underneath
        // Dùng LAYER_TYPE_NONE để tránh tạo offscreen GPU buffer giữ lại nền đen cũ đè lên TextureView
        webView.setBackgroundColor(Color.TRANSPARENT)
        webView.setLayerType(View.LAYER_TYPE_NONE, null)
        setLayerOrder(miniOnTop = false)
        webView.overScrollMode = View.OVER_SCROLL_NEVER
        webView.addJavascriptInterface(AndroidBridge(), "AndroidApp")

        webView.addOnLayoutChangeListener { _, l, t, r, b, oldL, oldT, oldR, oldB ->
            if ((r - l) != (oldR - oldL) || (b - t) != (oldB - oldT)) {
                evalJs("window.syncNativePlayerRect && window.syncNativePlayerRect();")
            }
        }

        webView.webChromeClient = WebChromeClient()
        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? {
                return assetLoader.shouldInterceptRequest(request.url)
            }

            override fun onPageFinished(view: WebView, url: String?) {
                super.onPageFinished(view, url)
                ViewCompat.requestApplyInsets(webView)
            }
        }

        ViewCompat.setOnApplyWindowInsetsListener(webView) { _, insets ->
            val sysBars = insets.getInsetsIgnoringVisibility(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            if (sysBars.top > 0) {
                lastTopInsetPx = sysBars.top
            }
            lastBottomInsetPx = sysBars.bottom
            lastImeBottomPx = ime.bottom
            val density = resources.displayMetrics.density
            val topDp = (lastTopInsetPx / density).toInt()
            val bottomDp = (sysBars.bottom / density).toInt()
            evalJs(
                "document.documentElement.setAttribute('data-platform','android');" +
                    "document.documentElement.style.setProperty('--safe-top','${topDp}px');" +
                    "document.documentElement.style.setProperty('--safe-bottom','${bottomDp}px');"
            )
            if (isMiniMode && !isInPictureInPictureMode && !isEnteringPip) {
                positionMini(animate = true)
            }
            insets
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript(
                    "(function(){ return window.handleAndroidBack ? window.handleAndroidBack() : false; })()"
                ) { result ->
                    if (result != "true") {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                        isEnabled = true
                    }
                }
            }
        })

        webView.loadUrl("https://appassets.androidplatform.net/assets/index.html")
        uiHandler.post(progressRunnable)
    }

    private fun startAndBindPlaybackService() {
        val intent = Intent(this, PlaybackService::class.java)
        startService(intent)

        val token = SessionToken(this, ComponentName(this, PlaybackService::class.java))
        controllerFuture = MediaController.Builder(this, token).buildAsync()
        controllerFuture?.addListener({
            attachPlayerIfReady()
        }, ContextCompat.getMainExecutor(this))
    }

    private fun attachPlayerIfReady() {
        val service = PlaybackService.currentInstance ?: return
        val exo = service.player ?: return
        if (playerView.player !== exo) {
            playerView.player = exo
        }
        service.onStreamFallback = { msg ->
            evalJs("window.onNativeStreamFallback && window.onNativeStreamFallback(${JSONObject.quote(msg)});")
        }
        service.onPlaybackError = { msg ->
            evalJs("window.onNativePlaybackError && window.onNativePlaybackError(${JSONObject.quote(msg)});")
        }
        service.onFirstFrameRendered = {
            if (playStartMs > 0L) {
                val firstFrameMs = SystemClock.elapsedRealtime() - playStartMs
                Log.d("LiquidTube", "First frame rendered in ${firstFrameMs}ms")
                playStartMs = 0L
            }
            evalJs("window.onNativeFirstFrame && window.onNativeFirstFrame();")
            scheduleNextVideoPrefetch()
        }
    }

    private fun scheduleNextVideoPrefetch() {
        prefetchJob?.cancel()
        val bundle = lastBundle ?: return
        val related = bundle.json.optJSONArray("related") ?: return
        if (related.length() == 0) return
        val nextItem = related.optJSONObject(0) ?: return
        val nextUrl = nextItem.optString("url").ifBlank { nextItem.optString("ytId") }
        if (nextUrl.isBlank()) return
        prefetchJob = scope.launch {
            delay(2500L)
            if (!isActive) return@launch
            YouTubeRepository.prefetchStream(nextUrl)
        }
    }

    private fun evalJs(script: String) {
        runOnUiThread {
            webView.evaluateJavascript(script, null)
        }
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun setupMiniPlayerControls() {
        val cornerRadiusPx = 14f * resources.displayMetrics.density
        playerContainer.outlineProvider = object : ViewOutlineProvider() {
            override fun getOutline(view: View, outline: Outline) {
                outline.setRoundRect(0, 0, view.width, view.height, cornerRadiusPx)
            }
        }

        miniPlayBtn.setOnClickListener {
            val exo = PlaybackService.currentInstance?.player ?: return@setOnClickListener
            if (exo.playbackState == Player.STATE_ENDED) {
                exo.seekTo(0L)
                exo.playWhenReady = true
                updateMiniPlayIcon(true)
            } else {
                val nextPlay = !exo.playWhenReady
                exo.playWhenReady = nextPlay
                updateMiniPlayIcon(nextPlay)
            }
        }

        miniCloseBtn.setOnClickListener {
            stopNativePlayback()
            evalJs("window.onNativeMiniClosed && window.onNativeMiniClosed();")
        }

        val touchSlop = ViewConfiguration.get(this).scaledTouchSlop
        var downRawX = 0f
        var downRawY = 0f
        var startX = 0f
        var startY = 0f
        var dragging = false

        playerContainer.setOnTouchListener { v, event ->
            if (!isMiniMode || isMiniAnimating) return@setOnTouchListener false
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    v.animate().cancel()
                    downRawX = event.rawX
                    downRawY = event.rawY
                    startX = v.x
                    startY = v.y
                    dragging = false
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = event.rawX - downRawX
                    val dy = event.rawY - downRawY
                    if (!dragging && hypot(dx, dy) >= touchSlop) {
                        dragging = true
                        v.animate().scaleX(1.04f).scaleY(1.04f).setDuration(120L).start()
                    }
                    if (dragging) {
                        val bounds = computeMiniBounds()
                        v.x = (startX + dx).coerceIn(bounds.leftEdge, bounds.rightEdge)
                        v.y = (startY + dy).coerceIn(bounds.minTop, bounds.maxTop)
                    }
                    true
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    if (!dragging) {
                        // Chạm nhẹ -> bung lại màn hình xem video
                        exitMiniModeToOpen()
                        evalJs("window.onNativeMiniExpand && window.onNativeMiniExpand();")
                    } else {
                        dragging = false
                        val bounds = computeMiniBounds()
                        val centerX = v.x + bounds.miniW / 2f
                        val centerY = v.y + bounds.miniH / 2f
                        miniSideRight = centerX >= bounds.rootW / 2f
                        miniSideBottom = centerY >= (bounds.minTop + bounds.maxTop + bounds.miniH) / 2f
                        lastMiniTargetX = Float.NaN
                        lastMiniTargetY = Float.NaN
                        v.animate().scaleX(1f).scaleY(1f).setDuration(180L).start()
                        positionMini(animate = true)
                    }
                    true
                }
                else -> false
            }
        }
    }

    private fun updateMiniPlayIcon(isPlaying: Boolean) {
        miniPlayBtn.setImageResource(if (isPlaying) R.drawable.ic_mini_pause else R.drawable.ic_mini_play)
    }

    private data class MiniBounds(
        val rootW: Float,
        val miniW: Float,
        val miniH: Float,
        val leftEdge: Float,
        val rightEdge: Float,
        val minTop: Float,
        val maxTop: Float
    )

    private fun computeMiniBounds(): MiniBounds {
        val density = resources.displayMetrics.density
        val margin = 10f * density
        val rootW = (if (rootContainer.width > 0) rootContainer.width else resources.displayMetrics.widthPixels).toFloat()
        val rootH = (if (rootContainer.height > 0) rootContainer.height else resources.displayMetrics.heightPixels).toFloat()
        val miniW = 156f * density
        val miniH = miniW * 9f / 16f
        val topReserve = maxOf(lastTopInsetPx.toFloat(), webTopChromeDp * density)
        val bottomReserve = if (lastImeBottomPx > 0) {
            lastImeBottomPx.toFloat()
        } else {
            lastBottomInsetPx.toFloat() + webBottomDockDp * density
        }
        val minTop = topReserve + margin
        val maxTop = (rootH - miniH - bottomReserve - margin).coerceAtLeast(minTop)
        val leftEdge = margin
        val rightEdge = (rootW - miniW - margin).coerceAtLeast(margin)
        return MiniBounds(rootW, miniW, miniH, leftEdge, rightEdge, minTop, maxTop)
    }

    private fun applyRoundedOutline(enabled: Boolean) {
        playerContainer.clipToOutline = enabled
        playerContainer.elevation = if (enabled) 10f * resources.displayMetrics.density else 0f
        playerContainer.invalidateOutline()
    }

    /**
     * Giữ cố định thứ tự con trong FrameLayout (playerContainer dưới, webView trên)
     * và chỉ đổi translationZ để tránh đảo mảng view gây chớp/mất hình TextureView.
     */
    private fun setLayerOrder(miniOnTop: Boolean) {
        val density = resources.displayMetrics.density
        if (miniOnTop) {
            playerContainer.translationZ = 16f * density
            webView.translationZ = 0f
        } else {
            playerContainer.translationZ = 0f
            webView.translationZ = 2f * density
        }
    }

    private fun positionMini(animate: Boolean) {
        if (!isMiniMode || isMiniAnimating || isInPictureInPictureMode || isEnteringPip) return
        val b = computeMiniBounds()
        val targetX = if (miniSideRight) b.rightEdge else b.leftEdge
        val targetY = if (miniSideBottom) b.maxTop else b.minTop
        if (animate &&
            !lastMiniTargetX.isNaN() &&
            !lastMiniTargetY.isNaN() &&
            abs(targetX - lastMiniTargetX) < 0.5f &&
            abs(targetY - lastMiniTargetY) < 0.5f
        ) {
            return
        }
        lastMiniTargetX = targetX
        lastMiniTargetY = targetY
        playerContainer.animate().cancel()
        if (animate) {
            playerContainer.animate()
                .x(targetX)
                .y(targetY)
                .scaleX(1f)
                .scaleY(1f)
                .setDuration(220L)
                .setInterpolator(miniSpringInterpolator)
                .start()
        } else {
            playerContainer.x = targetX
            playerContainer.y = targetY
            playerContainer.scaleX = 1f
            playerContainer.scaleY = 1f
        }
    }

    private fun resetPivotToCenter() {
        if (playerContainer.width > 0 && playerContainer.height > 0) {
            playerContainer.pivotX = playerContainer.width / 2f
            playerContainer.pivotY = playerContainer.height / 2f
        }
    }

    private fun updateScrubberGestureExclusion(enabled: Boolean, playerBottomPx: Int) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
        val w = webView.width
        val h = webView.height
        if (!enabled || playerBottomPx <= 0 || w <= 0 || h <= 0) {
            ViewCompat.setSystemGestureExclusionRects(webView, emptyList())
            return
        }
        val density = resources.displayMetrics.density
        val top = (playerBottomPx - (48f * density).toInt()).coerceAtLeast(0)
        val bottom = (playerBottomPx + (8f * density).toInt()).coerceAtMost(h)
        if (bottom > top) {
            ViewCompat.setSystemGestureExclusionRects(webView, listOf(Rect(0, top, w, bottom)))
        } else {
            ViewCompat.setSystemGestureExclusionRects(webView, emptyList())
        }
    }

    private fun enterMiniMode(
        animate: Boolean = true,
        fromLeftDp: Float? = null,
        fromTopDp: Float? = null,
        fromScale: Float? = null
    ) {
        updateScrubberGestureExclusion(false, 0)
        val wasMini = isMiniMode
        val seq = ++transitionSeq
        isExpandAnimating = false
        isMiniMode = true
        isPlayerVisible = true
        lastMiniTargetX = Float.NaN
        lastMiniTargetY = Float.NaN
        attachPlayerIfReady()
        val exo = PlaybackService.currentInstance?.player
        updateMiniPlayIcon(exo?.isPlaying == true || exo?.playWhenReady == true)

        val b = computeMiniBounds()
        val screenW = (if (webView.width > 0) webView.width else resources.displayMetrics.widthPixels).toFloat()
        val normalH = (screenW * 9f / 16f).toInt().coerceAtLeast(1)
        val targetX = if (miniSideRight) b.rightEdge else b.leftEdge
        val targetY = if (miniSideBottom) b.maxTop else b.minTop
        val hasActiveMedia = playerContainer.visibility == View.VISIBLE || (exo != null && exo.mediaItemCount > 0)
        val canAnimate = animate && !wasMini && hasActiveMedia && screenW > b.miniW * 1.2f

        playerContainer.animate().cancel()
        miniControlsOverlay.animate().cancel()

        if (canAnimate) {
            isMiniAnimating = true
            val density = resources.displayMetrics.density
            val miniScale = b.miniW / screenW
            val fromSwipe = fromLeftDp != null &&
                fromTopDp != null &&
                fromScale != null &&
                fromLeftDp.isFinite() &&
                fromTopDp.isFinite() &&
                fromScale.isFinite()
            val startScale = if (fromSwipe) fromScale.coerceIn(miniScale, 1f) else 1f
            val startTx = if (fromSwipe) (fromLeftDp * density).coerceIn(-screenW * 0.5f, screenW) else 0f
            val startTy = if (fromSwipe) (fromTopDp * density) - lastTopInsetPx else 0f

            val params = playerContainer.layoutParams as FrameLayout.LayoutParams
            params.width = FrameLayout.LayoutParams.MATCH_PARENT
            params.height = normalH
            params.leftMargin = 0
            params.topMargin = lastTopInsetPx
            playerContainer.layoutParams = params
            playerContainer.pivotX = 0f
            playerContainer.pivotY = 0f
            playerContainer.translationX = startTx
            playerContainer.translationY = startTy
            playerContainer.scaleX = startScale
            playerContainer.scaleY = startScale
            playerContainer.alpha = 1f
            playerContainer.visibility = View.VISIBLE
            applyRoundedOutline(true)
            setLayerOrder(miniOnTop = true)

            miniControlsOverlay.alpha = 0f
            miniControlsOverlay.visibility = View.VISIBLE
            miniControlsOverlay.animate()
                .alpha(1f)
                .setStartDelay(if (fromSwipe) 80L else 220L)
                .setDuration(if (fromSwipe) 200L else 260L)
                .start()

            playerContainer.animate()
                .translationX(targetX)
                .translationY(targetY - lastTopInsetPx)
                .scaleX(miniScale)
                .scaleY(miniScale)
                .setDuration(if (fromSwipe) 300L else 480L)
                .setInterpolator(flipInterpolator)
                .withEndAction {
                    if (seq != transitionSeq || !isMiniMode) return@withEndAction
                    isMiniAnimating = false
                    val finalBounds = computeMiniBounds()
                    val finalX = if (miniSideRight) finalBounds.rightEdge else finalBounds.leftEdge
                    val finalY = if (miniSideBottom) finalBounds.maxTop else finalBounds.minTop
                    val p = playerContainer.layoutParams as FrameLayout.LayoutParams
                    p.width = finalBounds.miniW.toInt()
                    p.height = finalBounds.miniH.toInt()
                    p.leftMargin = 0
                    p.topMargin = 0
                    playerContainer.layoutParams = p
                    playerContainer.scaleX = 1f
                    playerContainer.scaleY = 1f
                    playerContainer.pivotX = finalBounds.miniW / 2f
                    playerContainer.pivotY = finalBounds.miniH / 2f
                    playerContainer.x = finalX
                    playerContainer.y = finalY
                    lastMiniTargetX = finalX
                    lastMiniTargetY = finalY
                    playerContainer.invalidateOutline()
                    playerContainer.requestLayout()
                }
                .start()
        } else {
            isMiniAnimating = false
            val params = playerContainer.layoutParams as FrameLayout.LayoutParams
            params.width = b.miniW.toInt()
            params.height = b.miniH.toInt()
            params.leftMargin = 0
            params.topMargin = 0
            playerContainer.layoutParams = params
            playerContainer.pivotX = b.miniW / 2f
            playerContainer.pivotY = b.miniH / 2f
            playerContainer.alpha = 1f
            playerContainer.visibility = View.VISIBLE
            miniControlsOverlay.alpha = 1f
            miniControlsOverlay.visibility = View.VISIBLE
            applyRoundedOutline(true)
            setLayerOrder(miniOnTop = true)
            positionMini(animate = false)
            playerContainer.requestLayout()
        }
    }

    private fun exitMiniModeToOpen(resizeToNormal: Boolean = true, animate: Boolean = true) {
        if (!isMiniMode) return
        val fromX = playerContainer.x
        val fromY = playerContainer.y
        val seq = ++transitionSeq
        isMiniMode = false
        isMiniAnimating = false
        miniControlsOverlay.animate().cancel()
        miniControlsOverlay.visibility = View.GONE
        miniControlsOverlay.alpha = 1f
        playerContainer.animate().cancel()

        val b = computeMiniBounds()
        val screenW = (if (webView.width > 0) webView.width else resources.displayMetrics.widthPixels).toFloat()
        val normalH = (screenW * 9f / 16f).toInt().coerceAtLeast(1)
        val canAnimate = animate && resizeToNormal && screenW > b.miniW * 1.2f

        if (canAnimate) {
            isExpandAnimating = true
            applyRoundedOutline(false)
            // Giữ nổi trên WebView trong suốt lúc đang bay để #watchBody không che ngang video
            setLayerOrder(miniOnTop = true)
            val params = playerContainer.layoutParams as FrameLayout.LayoutParams
            params.width = FrameLayout.LayoutParams.MATCH_PARENT
            params.height = normalH
            params.leftMargin = 0
            params.topMargin = lastTopInsetPx
            playerContainer.layoutParams = params
            val miniScale = b.miniW / screenW
            playerContainer.pivotX = 0f
            playerContainer.pivotY = 0f
            playerContainer.translationX = fromX
            playerContainer.translationY = fromY - lastTopInsetPx
            playerContainer.scaleX = miniScale
            playerContainer.scaleY = miniScale
            playerContainer.alpha = 1f
            playerContainer.visibility = View.VISIBLE
            playerContainer.requestLayout()
            playerContainer.animate()
                .translationX(0f)
                .translationY(0f)
                .scaleX(1f)
                .scaleY(1f)
                .setDuration(460L)
                .setInterpolator(flipInterpolator)
                .withEndAction {
                    if (seq != transitionSeq || isMiniMode) return@withEndAction
                    isExpandAnimating = false
                    resetPivotToCenter()
                    setLayerOrder(miniOnTop = false)
                    updateScrubberGestureExclusion(true, lastTopInsetPx + normalH)
                    playerView.requestLayout()
                    playerContainer.invalidate()
                    webView.invalidate()
                }
                .start()
        } else {
            isExpandAnimating = false
            applyRoundedOutline(false)
            setLayerOrder(miniOnTop = false)
            playerContainer.translationX = 0f
            playerContainer.translationY = 0f
            playerContainer.scaleX = 1f
            playerContainer.scaleY = 1f
            resetPivotToCenter()
            if (resizeToNormal) {
                val params = playerContainer.layoutParams as FrameLayout.LayoutParams
                params.width = FrameLayout.LayoutParams.MATCH_PARENT
                params.height = normalH
                params.leftMargin = 0
                params.topMargin = lastTopInsetPx
                playerContainer.layoutParams = params
                playerContainer.alpha = 1f
                playerContainer.visibility = View.VISIBLE
                updateScrubberGestureExclusion(true, lastTopInsetPx + normalH)
                playerContainer.requestLayout()
                playerView.requestLayout()
            }
            playerContainer.invalidate()
            webView.invalidate()
        }
    }

    private fun stopNativePlayback() {
        updateScrubberGestureExclusion(false, 0)
        playJob?.cancel()
        prefetchJob?.cancel()
        playStartMs = 0L
        transitionSeq++
        isPlayerVisible = false
        isMiniMode = false
        isMiniAnimating = false
        isExpandAnimating = false
        miniControlsOverlay.animate().cancel()
        miniControlsOverlay.alpha = 1f
        miniControlsOverlay.visibility = View.GONE
        applyRoundedOutline(false)
        playerContainer.animate().cancel()
        playerContainer.translationX = 0f
        playerContainer.translationY = 0f
        playerContainer.scaleX = 1f
        playerContainer.scaleY = 1f
        resetPivotToCenter()
        playerContainer.alpha = 1f
        playerContainer.visibility = View.GONE
        setLayerOrder(miniOnTop = false)
        PlaybackService.currentInstance?.let { svc ->
            svc.cancelPendingRecovery()
            svc.player?.let {
                it.stop()
                it.clearMediaItems()
            }
        }
    }

    override fun onResume() {
        super.onResume()
        attachPlayerIfReady()
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !isInPictureInPictureMode) {
            val exo = PlaybackService.currentInstance?.player
            if (exo != null && exo.isPlaying && (isPlayerVisible || isMiniMode)) {
                enterPipNow(showErrorToast = false)
            }
        }
    }

    private fun enterPipNow(showErrorToast: Boolean): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false
        attachPlayerIfReady()
        val exo = PlaybackService.currentInstance?.player ?: return false
        if (exo.mediaItemCount == 0) return false

        val sourceRect = Rect()
        val hasRect = playerContainer.visibility == View.VISIBLE &&
            playerContainer.getGlobalVisibleRect(sourceRect) &&
            !sourceRect.isEmpty

        webView.visibility = View.GONE
        isEnteringPip = true
        transitionSeq++
        isMiniAnimating = false
        isExpandAnimating = false
        miniControlsOverlay.animate().cancel()
        miniControlsOverlay.alpha = 1f
        miniControlsOverlay.visibility = View.GONE
        applyRoundedOutline(false)
        playerContainer.animate().cancel()
        playerContainer.translationX = 0f
        playerContainer.translationY = 0f
        playerContainer.scaleX = 1f
        playerContainer.scaleY = 1f
        resetPivotToCenter()
        val params = playerContainer.layoutParams as FrameLayout.LayoutParams
        params.width = FrameLayout.LayoutParams.MATCH_PARENT
        params.height = FrameLayout.LayoutParams.MATCH_PARENT
        params.leftMargin = 0
        params.topMargin = 0
        playerContainer.layoutParams = params
        playerContainer.alpha = 1f
        playerContainer.visibility = View.VISIBLE
        setLayerOrder(miniOnTop = true)
        playerContainer.requestLayout()

        val pipParamsBuilder = PictureInPictureParams.Builder()
            .setAspectRatio(Rational(16, 9))
        if (hasRect) {
            pipParamsBuilder.setSourceRectHint(sourceRect)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            pipParamsBuilder.setSeamlessResizeEnabled(true)
        }
        val pipParams = pipParamsBuilder.build()
        val entered = try {
            enterPictureInPictureMode(pipParams)
        } catch (e: Exception) {
            Log.d("LiquidTube", "enterPictureInPictureMode failed: ${e.message}")
            false
        }
        if (!entered) {
            isEnteringPip = false
            webView.visibility = View.VISIBLE
            if (isMiniMode) enterMiniMode(animate = false) else setLayerOrder(miniOnTop = false)
            if (showErrorToast) {
                evalJs("window.showToast && window.showToast('Hãy bật quyền Hình trong hình (PiP) cho LiquidTube trong Cài đặt ứng dụng');")
            }
        }
        return entered
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        if (!isInPictureInPictureMode) {
            if (isMiniMode) {
                rootContainer.postDelayed({ positionMini(animate = false) }, 60L)
            } else {
                webView.postDelayed({
                    evalJs("window.syncNativePlayerRect && window.syncNativePlayerRect();")
                }, 60L)
            }
        }
    }

    override fun onPictureInPictureModeChanged(
        isInPictureInPictureMode: Boolean,
        newConfig: Configuration
    ) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        if (isInPictureInPictureMode) {
            updateScrubberGestureExclusion(false, 0)
            isEnteringPip = false
            transitionSeq++
            isMiniAnimating = false
            isExpandAnimating = false
            webView.visibility = View.GONE
            miniControlsOverlay.animate().cancel()
            miniControlsOverlay.alpha = 1f
            miniControlsOverlay.visibility = View.GONE
            applyRoundedOutline(false)
            playerContainer.animate().cancel()
            playerContainer.translationX = 0f
            playerContainer.translationY = 0f
            playerContainer.scaleX = 1f
            playerContainer.scaleY = 1f
            resetPivotToCenter()
            val params = playerContainer.layoutParams as FrameLayout.LayoutParams
            params.width = FrameLayout.LayoutParams.MATCH_PARENT
            params.height = FrameLayout.LayoutParams.MATCH_PARENT
            params.leftMargin = 0
            params.topMargin = 0
            playerContainer.layoutParams = params
            playerContainer.alpha = 1f
            playerContainer.visibility = View.VISIBLE
            setLayerOrder(miniOnTop = true)
            playerContainer.requestLayout()
            playerView.requestLayout()
            playerContainer.invalidate()
        } else {
            isEnteringPip = false
            webView.visibility = View.VISIBLE
            // Người dùng vuốt đóng cửa sổ PiP -> Activity không còn STARTED -> tạm dừng video
            if (!lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.STARTED)) {
                PlaybackService.currentInstance?.player?.pause()
            }
            if (isMiniMode) {
                rootContainer.postDelayed({ enterMiniMode(animate = false) }, 60L)
            } else {
                setLayerOrder(miniOnTop = false)
                webView.postDelayed({
                    evalJs("window.syncNativePlayerRect && window.syncNativePlayerRect();")
                }, 60L)
            }
        }
    }

    override fun onDestroy() {
        uiHandler.removeCallbacksAndMessages(null)
        controllerFuture?.let { MediaController.releaseFuture(it) }
        scope.cancel()
        super.onDestroy()
    }

    inner class AndroidBridge {

        @JavascriptInterface
        fun isAndroidApp(): Boolean = true

        @JavascriptInterface
        fun setAppTheme(theme: String) {
            runOnUiThread {
                val isLight = theme == "light"
                val bgColor = Color.parseColor(if (isLight) "#F3F4F8" else "#07080C")
                rootContainer.setBackgroundColor(bgColor)
                window.setBackgroundDrawable(ColorDrawable(bgColor))
                val insetsController = WindowCompat.getInsetsController(window, window.decorView)
                insetsController.isAppearanceLightStatusBars = isLight
                insetsController.isAppearanceLightNavigationBars = isLight
            }
        }

        @JavascriptInterface
        fun getCachedHomeFeed(): String {
            return YouTubeRepository.getCachedHomeFeed()?.toString() ?: ""
        }

        @JavascriptInterface
        fun loadCategory(category: String, reqId: String) {
            loadJob?.cancel()
            loadMoreJob?.cancel()
            loadJob = scope.launch {
                val res = YouTubeRepository.loadCategory(category)
                if (!isActive) return@launch
                val safeJson = JSONObject.quote(res.toString())
                evalJs("window.onNativeResult && window.onNativeResult(${JSONObject.quote(reqId)}, JSON.parse($safeJson));")
            }
        }

        @JavascriptInterface
        fun loadCategoryCached(category: String, reqId: String) {
            loadJob?.cancel()
            loadMoreJob?.cancel()
            loadJob = scope.launch {
                val res = YouTubeRepository.loadCategoryCached(category)
                if (!isActive) return@launch
                val safeJson = JSONObject.quote(res.toString())
                evalJs("window.onNativeResult && window.onNativeResult(${JSONObject.quote(reqId)}, JSON.parse($safeJson));")
            }
        }

        @JavascriptInterface
        fun searchVideos(query: String, reqId: String) {
            loadJob?.cancel()
            loadMoreJob?.cancel()
            loadJob = scope.launch {
                val res = YouTubeRepository.searchVideos(query)
                if (!isActive) return@launch
                val safeJson = JSONObject.quote(res.toString())
                evalJs("window.onNativeResult && window.onNativeResult(${JSONObject.quote(reqId)}, JSON.parse($safeJson));")
            }
        }

        @JavascriptInterface
        fun loadMoreFeed(unused: String, reqId: String) {
            loadMoreJob?.cancel()
            loadMoreJob = scope.launch {
                val res = YouTubeRepository.loadMoreFeed()
                if (!isActive) return@launch
                val safeJson = JSONObject.quote(res.toString())
                evalJs("window.onNativeResult && window.onNativeResult(${JSONObject.quote(reqId)}, JSON.parse($safeJson));")
            }
        }

        @JavascriptInterface
        fun loadChannel(channelUrl: String, reqId: String) {
            channelJob?.cancel()
            channelMoreJob?.cancel()
            channelJob = scope.launch {
                val res = YouTubeRepository.loadChannel(channelUrl)
                if (!isActive) return@launch
                val safeJson = JSONObject.quote(res.toString())
                evalJs("window.onNativeResult && window.onNativeResult(${JSONObject.quote(reqId)}, JSON.parse($safeJson));")
            }
        }

        @JavascriptInterface
        fun loadMoreChannelVideos(unused: String, reqId: String) {
            channelMoreJob?.cancel()
            channelMoreJob = scope.launch {
                val res = YouTubeRepository.loadMoreChannelVideos()
                if (!isActive) return@launch
                val safeJson = JSONObject.quote(res.toString())
                evalJs("window.onNativeResult && window.onNativeResult(${JSONObject.quote(reqId)}, JSON.parse($safeJson));")
            }
        }

        @JavascriptInterface
        fun cancelChannelLoad() {
            channelJob?.cancel()
            channelMoreJob?.cancel()
        }

        @JavascriptInterface
        fun getSearchSuggestions(query: String, reqId: String) {
            scope.launch {
                val res = YouTubeRepository.getSearchSuggestions(query)
                val safeJson = JSONObject.quote(res.toString())
                evalJs("window.onNativeResult && window.onNativeResult(${JSONObject.quote(reqId)}, JSON.parse($safeJson));")
            }
        }

        @JavascriptInterface
        fun fetchChannelAvatars(urlsJson: String) {
            avatarJob?.cancel()
            avatarJob = scope.launch {
                // Hoãn nhẹ để ưu tiên băng thông tuyệt đối cho tải danh sách & mở video
                delay(300L)
                val urls = mutableListOf<String>()
                try {
                    val arr = org.json.JSONArray(urlsJson)
                    for (i in 0 until arr.length()) {
                        val u = arr.optString(i)
                        if (u.isNotBlank()) urls.add(u)
                    }
                } catch (_: Exception) {
                    return@launch
                }
                if (urls.isEmpty() || !isActive) return@launch
                val mapObj = YouTubeRepository.fetchMissingAvatars(urls)
                if (isActive && mapObj.length() > 0) {
                    val safeJson = JSONObject.quote(mapObj.toString())
                    evalJs("window.onNativeChannelAvatars && window.onNativeChannelAvatars(JSON.parse($safeJson));")
                }
            }
        }

        @JavascriptInterface
        fun playVideo(urlOrId: String, reqId: String) {
            avatarJob?.cancel()
            prefetchJob?.cancel()
            playJob?.cancel()
            playStartMs = SystemClock.elapsedRealtime()
            playJob = scope.launch {
                val result = YouTubeRepository.loadStreamDetail(urlOrId)
                if (!isActive) return@launch
                val extractMs = SystemClock.elapsedRealtime() - playStartMs
                result.onSuccess { bundle ->
                    Log.d("LiquidTube", "Extracted ${bundle.cacheKey} in ${extractMs}ms")
                    lastBundle = bundle
                    attachPlayerIfReady()
                    PlaybackService.currentInstance?.playBundle(bundle, backgroundOnly = false)
                    val safeJson = JSONObject.quote(bundle.json.toString())
                    evalJs("window.onNativeResult && window.onNativeResult(${JSONObject.quote(reqId)}, JSON.parse($safeJson));")
                }.onFailure { err ->
                    Log.d("LiquidTube", "Extract failed in ${extractMs}ms: ${err.message}")
                    val errObj = JSONObject()
                        .put("ok", false)
                        .put("error", err.message ?: "Không tải được luồng phát video")
                    val safeJson = JSONObject.quote(errObj.toString())
                    evalJs("window.onNativeResult && window.onNativeResult(${JSONObject.quote(reqId)}, JSON.parse($safeJson));")
                }
            }
        }

        @JavascriptInterface
        fun togglePlayPause() {
            runOnUiThread {
                val exo = PlaybackService.currentInstance?.player ?: return@runOnUiThread
                if (exo.playbackState == Player.STATE_ENDED) {
                    exo.seekTo(0L)
                    exo.playWhenReady = true
                } else {
                    exo.playWhenReady = !exo.playWhenReady
                }
            }
        }

        @JavascriptInterface
        fun seekBy(deltaSec: Int) {
            runOnUiThread {
                val exo = PlaybackService.currentInstance?.player ?: return@runOnUiThread
                val next = (exo.currentPosition + deltaSec * 1000L).coerceAtLeast(0L)
                val bounded = if (exo.duration > 0) next.coerceAtMost(exo.duration) else next
                exo.seekTo(bounded)
            }
        }

        @JavascriptInterface
        fun seekToRatio(ratio: Double) {
            runOnUiThread {
                val exo = PlaybackService.currentInstance?.player ?: return@runOnUiThread
                if (exo.duration > 0) {
                    val target = (exo.duration * ratio.coerceIn(0.0, 1.0)).toLong()
                    exo.seekTo(target)
                }
            }
        }

        @JavascriptInterface
        fun stopPlayback() {
            runOnUiThread {
                stopNativePlayback()
            }
        }

        @JavascriptInterface
        fun setMiniMode(enabled: Boolean) {
            runOnUiThread {
                if (enabled) {
                    enterMiniMode()
                } else {
                    exitMiniModeToOpen()
                }
            }
        }

        @JavascriptInterface
        fun setMiniModeFrom(leftDp: Float, topDp: Float, scale: Float) {
            runOnUiThread {
                enterMiniMode(
                    animate = true,
                    fromLeftDp = leftDp,
                    fromTopDp = topDp,
                    fromScale = scale
                )
            }
        }

        @JavascriptInterface
        fun updateMiniChrome(topReserveDp: Float, bottomReserveDp: Float) {
            runOnUiThread {
                if (abs(topReserveDp - webTopChromeDp) < 0.5f &&
                    abs(bottomReserveDp - webBottomDockDp) < 0.5f
                ) {
                    return@runOnUiThread
                }
                webTopChromeDp = topReserveDp
                webBottomDockDp = bottomReserveDp
                if (isMiniMode && !isInPictureInPictureMode && !isEnteringPip) {
                    positionMini(animate = true)
                }
            }
        }

        @JavascriptInterface
        fun enableBackgroundAudio() {
            runOnUiThread {
                attachPlayerIfReady()
                val exo = PlaybackService.currentInstance?.player ?: return@runOnUiThread
                if (exo.mediaItemCount == 0) return@runOnUiThread
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    // Không gọi xin quyền thông báo ngay lúc này vì hộp thoại hệ thống sẽ làm enterPictureInPictureMode bị hủy!
                    enterPipNow(showErrorToast = true)
                } else {
                    val bundle = lastBundle ?: return@runOnUiThread
                    val pos = exo.currentPosition
                    if (bundle.audioUrl != null && !bundle.isLive) {
                        PlaybackService.currentInstance?.playBundle(bundle, backgroundOnly = true)
                        exo.seekTo(pos)
                    }
                    moveTaskToBack(true)
                }
            }
        }

        @JavascriptInterface
        fun setPlayerRect(
            xCss: Float,
            yCss: Float,
            wCss: Float,
            hCss: Float,
            visible: Boolean,
            isFullscreen: Boolean
        ) {
            runOnUiThread {
                if (isMiniMode && visible) {
                    return@runOnUiThread
                }
                if (isExpandAnimating && visible && !isFullscreen) {
                    isPlayerVisible = true
                    return@runOnUiThread
                }
                transitionSeq++
                isMiniAnimating = false
                isExpandAnimating = false
                isPlayerVisible = visible
                playerContainer.animate().cancel()
                if (!visible || wCss <= 0f || hCss <= 0f) {
                    updateScrubberGestureExclusion(false, 0)
                    if (!isMiniMode) {
                        playerContainer.visibility = View.GONE
                        playerContainer.alpha = 1f
                    }
                    return@runOnUiThread
                }
                attachPlayerIfReady()
                exitMiniModeToOpen(resizeToNormal = false, animate = false)
                val params = playerContainer.layoutParams as FrameLayout.LayoutParams
                val screenW = if (webView.width > 0) webView.width else resources.displayMetrics.widthPixels
                val targetW = FrameLayout.LayoutParams.MATCH_PARENT
                val targetH = if (isFullscreen) {
                    FrameLayout.LayoutParams.MATCH_PARENT
                } else {
                    (screenW * 9f / 16f).toInt().coerceAtLeast(1)
                }
                val targetLeft = 0
                val targetTop = if (isFullscreen) 0 else lastTopInsetPx
                val exclusionBottom = if (isFullscreen) webView.height else (targetTop + targetH)
                updateScrubberGestureExclusion(true, exclusionBottom)

                params.width = targetW
                params.height = targetH
                params.leftMargin = targetLeft
                params.topMargin = targetTop
                playerContainer.translationX = 0f
                playerContainer.translationY = 0f
                playerContainer.scaleX = 1f
                playerContainer.scaleY = 1f
                resetPivotToCenter()
                playerContainer.layoutParams = params
                playerContainer.alpha = 1f
                playerContainer.visibility = View.VISIBLE
                setLayerOrder(miniOnTop = false)
                playerContainer.requestLayout()
                playerView.requestLayout()
                playerContainer.invalidate()
                webView.invalidate()
            }
        }

        @JavascriptInterface
        fun setMaxVideoHeight(maxHeight: Int) {
            runOnUiThread {
                PlaybackService.currentInstance?.setMaxVideoHeight(maxHeight)
            }
        }

        @JavascriptInterface
        fun setOrientationLandscape(landscape: Boolean) {
            runOnUiThread {
                val insetsController = WindowCompat.getInsetsController(window, window.decorView)
                if (landscape) {
                    requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                    insetsController.systemBarsBehavior =
                        WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                    insetsController.hide(WindowInsetsCompat.Type.systemBars())
                } else {
                    requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                    insetsController.show(WindowInsetsCompat.Type.systemBars())
                }
            }
        }

        @JavascriptInterface
        fun copyText(text: String) {
            runOnUiThread {
                val cb = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                cb.setPrimaryClip(ClipData.newPlainText("YouTube", text))
            }
        }
    }
}
