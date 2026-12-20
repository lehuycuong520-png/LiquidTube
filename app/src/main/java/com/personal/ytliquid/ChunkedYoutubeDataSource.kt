package com.personal.ytliquid

import android.net.Uri
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.TransferListener
import java.io.IOException

/**
 * Cắt request `googlevideo.com` thành từng đoạn HTTP Range nhỏ (2MB đầu, 5MB tiếp theo)
 * để tránh YouTube bóp băng thông (throttling) trên các luồng Progressive dài.
 * Với các host khác hoặc request đã có `length` xác định, chuyển thẳng cho delegate DataSource.
 */
@OptIn(UnstableApi::class)
class ChunkedYoutubeDataSource(
    private val delegate: DataSource
) : DataSource {

    private var baseSpec: DataSpec? = null
    private var chunkingActive = false
    private var currentPos = 0L
    private var totalLength = C.LENGTH_UNSET.toLong()
    private var chunkBytesRemaining = C.LENGTH_UNSET.toLong()
    private var isFirstChunk = true
    private var opened = false

    override fun addTransferListener(transferListener: TransferListener) {
        delegate.addTransferListener(transferListener)
    }

    @Throws(IOException::class)
    override fun open(dataSpec: DataSpec): Long {
        baseSpec = dataSpec
        currentPos = dataSpec.position
        totalLength = C.LENGTH_UNSET.toLong()
        chunkBytesRemaining = C.LENGTH_UNSET.toLong()
        isFirstChunk = true
        opened = true

        val host = dataSpec.uri.host.orEmpty()
        val shouldChunk = host.contains("googlevideo.com", ignoreCase = true) &&
            dataSpec.length == C.LENGTH_UNSET.toLong()

        if (!shouldChunk) {
            chunkingActive = false
            return delegate.open(dataSpec)
        }

        chunkingActive = true
        return try {
            openNextChunk()
            when {
                totalLength != C.LENGTH_UNSET.toLong() -> (totalLength - dataSpec.position).coerceAtLeast(0L)
                !chunkingActive -> chunkBytesRemaining
                else -> C.LENGTH_UNSET.toLong()
            }
        } catch (_: Exception) {
            // An toàn: fallback về request thẳng nếu server không chấp nhận chunk Range
            closeQuietly()
            chunkingActive = false
            opened = true
            delegate.open(dataSpec)
        }
    }

    @Throws(IOException::class)
    private fun openNextChunk(): Boolean {
        val spec = baseSpec ?: return false
        if (totalLength != C.LENGTH_UNSET.toLong() && currentPos >= totalLength) {
            return false
        }

        val desiredSize = if (isFirstChunk) FIRST_CHUNK_BYTES else NEXT_CHUNK_BYTES
        val chunkLen = if (totalLength != C.LENGTH_UNSET.toLong()) {
            minOf(desiredSize, totalLength - currentPos)
        } else {
            desiredSize
        }
        if (chunkLen <= 0L) return false

        val chunkSpec = spec.buildUpon()
            .setPosition(currentPos)
            .setLength(chunkLen)
            .build()

        val reported = delegate.open(chunkSpec)
        isFirstChunk = false

        if (totalLength == C.LENGTH_UNSET.toLong()) {
            val contentRangeTotal = parseContentRangeTotal(delegate.responseHeaders)
            if (contentRangeTotal != null) {
                totalLength = contentRangeTotal
            } else if (reported == C.LENGTH_UNSET.toLong() || reported > chunkLen) {
                // Server không hỗ trợ trả 206 Content-Range -> tắt cắt chunk, đọc tiếp liền mạch
                chunkingActive = false
                chunkBytesRemaining = reported
                return true
            }
        }

        chunkBytesRemaining = if (reported != C.LENGTH_UNSET.toLong()) reported else chunkLen
        return true
    }

    @Throws(IOException::class)
    override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
        if (length == 0) return 0
        if (!chunkingActive) {
            return delegate.read(buffer, offset, length)
        }

        while (true) {
            if (totalLength != C.LENGTH_UNSET.toLong() && currentPos >= totalLength) {
                return C.RESULT_END_OF_INPUT
            }
            if (chunkBytesRemaining == 0L) {
                closeQuietly()
                if (!openNextChunk()) return C.RESULT_END_OF_INPUT
            }

            val toRead = if (chunkBytesRemaining != C.LENGTH_UNSET.toLong()) {
                minOf(length.toLong(), chunkBytesRemaining).toInt()
            } else {
                length
            }

            val read = delegate.read(buffer, offset, toRead)
            if (read == C.RESULT_END_OF_INPUT) {
                if (totalLength != C.LENGTH_UNSET.toLong() && currentPos < totalLength) {
                    closeQuietly()
                    if (!openNextChunk()) return C.RESULT_END_OF_INPUT
                    continue
                }
                return C.RESULT_END_OF_INPUT
            }

            if (read > 0) {
                currentPos += read
                if (chunkBytesRemaining != C.LENGTH_UNSET.toLong()) {
                    chunkBytesRemaining = (chunkBytesRemaining - read).coerceAtLeast(0L)
                }
            }
            return read
        }
    }

    override fun getUri(): Uri? = delegate.uri ?: baseSpec?.uri

    override fun getResponseHeaders(): Map<String, List<String>> = delegate.responseHeaders

    @Throws(IOException::class)
    override fun close() {
        baseSpec = null
        chunkingActive = false
        if (opened) {
            opened = false
            delegate.close()
        }
    }

    private fun closeQuietly() {
        try {
            delegate.close()
        } catch (_: Exception) {
            // Bỏ qua lỗi khi đóng chunk cũ
        }
    }

    private fun parseContentRangeTotal(headers: Map<String, List<String>>): Long? {
        val values = headers.entries.firstOrNull { it.key.equals("Content-Range", ignoreCase = true) }?.value
            ?: return null
        val raw = values.firstOrNull() ?: return null
        val match = CONTENT_RANGE_REGEX.find(raw) ?: return null
        val totalStr = match.groupValues.getOrNull(1) ?: return null
        return if (totalStr == "*") null else totalStr.toLongOrNull()
    }

    class Factory(private val upstreamFactory: DataSource.Factory) : DataSource.Factory {
        override fun createDataSource(): DataSource {
            return ChunkedYoutubeDataSource(upstreamFactory.createDataSource())
        }
    }

    companion object {
        private const val FIRST_CHUNK_BYTES = 1L * 1024L * 1024L // 1MB cân bằng mở nhanh & tránh khựng ngay sau frame đầu
        private const val NEXT_CHUNK_BYTES = 5L * 1024L * 1024L  // 5MB cho các đoạn tiếp theo
        private val CONTENT_RANGE_REGEX = Regex("bytes\\s+\\d+-\\d+/(\\d+|\\*)", RegexOption.IGNORE_CASE)
    }
}
