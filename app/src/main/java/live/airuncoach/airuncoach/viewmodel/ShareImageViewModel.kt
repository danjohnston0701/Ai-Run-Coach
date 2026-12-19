package live.airuncoach.airuncoach.viewmodel

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.util.Log
import androidx.core.content.FileProvider
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withContext
import androidx.compose.ui.graphics.asImageBitmap
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import live.airuncoach.airuncoach.network.ApiService
import live.airuncoach.airuncoach.network.model.*
import java.io.ByteArrayOutputStream
import java.io.File
import javax.inject.Inject

/** The server's share canvas is 1080 wide; heights follow the aspect ratio. */
internal const val CANVAS_WIDTH = 1080f
/** Server LOGO_ZONE_H: the brand banner at the bottom that stickers must stay above. */
internal const val BRAND_BANNER_HEIGHT = 185f

internal fun aspectOf(ratio: String): Float = when (ratio) {
    "9:16" -> 9f / 16f
    "4:5" -> 4f / 5f
    else -> 1f
}

data class ShareEditorState(
    val templates: List<ShareTemplate> = emptyList(),
    val stickers: List<StickerWidget> = emptyList(),
    val selectedTemplate: ShareTemplate? = null,
    val selectedAspectRatio: String = "9:16",
    val placedStickers: List<PlacedSticker> = emptyList(),
    val previewImageBase64: String? = null,
    /** The preview, decoded off the main thread (decoding in composition made the editor stutter). */
    val previewBitmap: androidx.compose.ui.graphics.ImageBitmap? = null,
    val isLoadingTemplates: Boolean = false,
    val isLoadingPreview: Boolean = false,
    val isGenerating: Boolean = false,
    val isSaving: Boolean = false,
    val error: String? = null,
    val successMessage: String? = null,
    val runId: String = "",
    /** Set when the editor was opened from My Data → Your year: year cards only, no run. */
    val year: Int? = null,
    /** Opened from the trophy cabinet: badge showcase cards only, no run. */
    val badges: Boolean = false,
    // Custom background
    val customBackgroundBase64: String? = null,
    val backgroundColor: String? = null,
    val backgroundOpacity: Float = 0.4f,
    val backgroundBlur: Int = 8,
    // Custom stickers (user-uploaded images)
    val customStickers: List<CustomSticker> = emptyList(),
    // Ring layout customization (for stats-grid template)
    val ringLayout: Map<String, String> = mapOf(
        "topLeft" to "distance",
        "topRight" to "pace",
        "bottomLeft" to "duration",
        "bottomRight" to "elevationGain"
    ),
    val showRingPicker: Boolean = false,
    val ringPickerPosition: String? = null,
    // Video (templates with video = true, i.e. Session Ring)
    /** Share/Download the animated version instead of the still image. */
    val shareAsVideo: Boolean = false,
    /** The finished video for the selected template + size, on this phone; null while it's being made. */
    val videoPath: String? = null,
    val isMakingVideo: Boolean = false,
) {
    val canShareVideo: Boolean get() = selectedTemplate?.video == true
    val videoMode: Boolean get() = shareAsVideo && canShareVideo
}

@HiltViewModel
class ShareImageViewModel @Inject constructor(
    @ApplicationContext private val context: Context,
    private val apiService: ApiService
) : ViewModel() {

    private val _state = MutableStateFlow(ShareEditorState())
    val state: StateFlow<ShareEditorState> = _state.asStateFlow()

    private var previewJob: Job? = null
    private var videoJob: Job? = null
    /** Completes with the video file (or null on failure) for the render in progress. */
    private var videoResult: CompletableDeferred<String?>? = null
    /** What the current/last video was made from (the request without stickers). */
    private var videoRequest: ShareImageRequest? = null
    /** Videos already on this phone, by what they were made from. */
    private val madeVideos = mutableMapOf<ShareImageRequest, String>()

    fun initialize(runId: String) {
        if (_state.value.runId == runId && _state.value.templates.isNotEmpty()) return
        _state.update { it.copy(runId = runId, year = null, badges = false) }
        loadTemplates()
    }

    /** Profile → Badges & Awards: the badge showcase cards, with no run behind them. */
    fun initializeBadges(templateId: String? = null) {
        if (_state.value.badges && _state.value.templates.isNotEmpty()) return
        _state.update { it.copy(runId = "", year = null, badges = true) }
        loadTemplates(templateId)
    }

    /** My Data → Your year: the year share cards, with no run behind them. */
    fun initializeYear(year: Int, templateId: String? = null) {
        if (_state.value.year == year && _state.value.templates.isNotEmpty()) return
        _state.update { it.copy(runId = "", year = year, badges = false) }
        loadTemplates(templateId)
    }

    private fun loadTemplates(preferredTemplateId: String? = null) {
        viewModelScope.launch {
            _state.update { it.copy(isLoadingTemplates = true, error = null) }
            try {
                val response = apiService.getShareTemplates(_state.value.year, _state.value.runId.ifEmpty { null }, if (_state.value.badges) 1 else null)
                val defaultTemplate = response.templates.firstOrNull { it.id == preferredTemplateId }
                    ?: response.templates.firstOrNull()
                val defaultRatio = if (defaultTemplate?.aspectRatios?.contains("9:16") == true) "9:16"
                                   else defaultTemplate?.aspectRatios?.firstOrNull() ?: "9:16"
                _state.update {
                    it.copy(
                        templates = response.templates,
                        stickers = response.stickers,
                        selectedTemplate = defaultTemplate,
                        selectedAspectRatio = defaultRatio,
                        isLoadingTemplates = false,
                        // A template that animates opens on Video: that's the reason it's first.
                        shareAsVideo = defaultTemplate?.video == true
                    )
                }
                // Load initial preview
                requestPreviewDebounced()
                if (_state.value.videoMode) ensureVideo()
            } catch (e: Exception) {
                Log.e("ShareImageVM", "Failed to load templates", e)
                _state.update {
                    it.copy(
                        isLoadingTemplates = false,
                        error = "Failed to load templates. Please check your connection."
                    )
                }
            }
        }
    }

    fun selectTemplate(template: ShareTemplate) {
        val currentRatio = _state.value.selectedAspectRatio
        val validRatio = if (template.aspectRatios.contains(currentRatio)) currentRatio
                         else template.aspectRatios.firstOrNull() ?: "1:1"
        _state.update {
            it.copy(
                selectedTemplate = template,
                selectedAspectRatio = validRatio,
                error = null,
                shareAsVideo = template.video == true && (it.shareAsVideo || it.selectedTemplate?.video != true),
                videoPath = null
            )
        }
        requestPreviewDebounced()
        if (_state.value.videoMode) ensureVideo() else cancelVideo()
    }

    /** The Image | Video switch. */
    fun setShareAsVideo(on: Boolean) {
        _state.update { it.copy(shareAsVideo = on, error = null) }
        if (_state.value.videoMode) ensureVideo()
    }

    private fun cancelVideo() {
        videoJob?.cancel()
        videoResult?.complete(null)
        videoJob = null
        videoResult = null
        videoRequest = null
        _state.update { it.copy(isMakingVideo = false) }
    }

    /** The request a video is made from: the preview's, without stickers (videos don't draw them). */
    private fun videoRequestNow(): ShareImageRequest? =
        buildRequest()?.copy(stickers = emptyList(), customStickers = null)

    /**
     * Makes (or fetches) the video for the current card, size, background and ring layout. The
     * server renders it once (~10–40 s) and keeps it; we ask every few seconds until it's ready,
     * then download it to the cache. Called again after every edit; does nothing if nothing that
     * shows in the video changed.
     */
    private fun ensureVideo() {
        val s = _state.value
        if (!s.videoMode) return
        val request = videoRequestNow() ?: return
        madeVideos[request]?.let { path ->
            if (File(path).exists()) {
                if (videoRequest != request) cancelVideo()
                videoRequest = request
                _state.update { it.copy(videoPath = path, isMakingVideo = false) }
                return
            }
        }
        if (request == videoRequest && videoResult?.isCompleted == false) return
        cancelVideo()
        val result = CompletableDeferred<String?>()
        videoResult = result
        videoRequest = request
        _state.update { it.copy(isMakingVideo = true, videoPath = null) }
        videoJob = viewModelScope.launch {
            try {
                val started = System.currentTimeMillis()
                var videoId: String? = null
                while (videoId == null) {
                    val status = apiService.requestShareVideo(request)
                    when (status.status) {
                        "ready" -> videoId = status.videoId ?: throw IllegalStateException("no video id")
                        "rendering" -> {
                            if (System.currentTimeMillis() - started > 4 * 60_000) throw IllegalStateException("timed out")
                            delay((status.retryAfterSeconds ?: 3) * 1000L)
                        }
                        else -> throw IllegalStateException(status.error ?: "failed")
                    }
                }
                val file = File(File(context.cacheDir, "share_videos").apply { mkdirs() }, "AiRunCoach_${request.templateId}_$videoId.mp4")
                if (!(file.exists() && file.length() > 0)) withContext(Dispatchers.IO) {
                    val body = apiService.downloadShareVideo(videoId)
                    val tmp = File(file.parentFile, file.name + ".part")
                    body.byteStream().use { input -> tmp.outputStream().use { input.copyTo(it) } }
                    tmp.renameTo(file)
                }
                madeVideos[request] = file.absolutePath
                if (videoRequest == request) {
                    _state.update { it.copy(videoPath = file.absolutePath, isMakingVideo = false) }
                }
                result.complete(file.absolutePath)
            } catch (e: kotlinx.coroutines.CancellationException) {
                result.complete(null)
                throw e
            } catch (e: Exception) {
                Log.e("ShareImageVM", "Video failed", e)
                _state.update { it.copy(isMakingVideo = false, error = "Couldn't make the video. Try again, or share the image.") }
                result.complete(null)
            }
        }
    }

    /** The video file once it's ready, starting the render if nothing is running. */
    private suspend fun awaitVideo(): String? {
        _state.value.videoPath?.let { if (File(it).exists()) return it }
        if (videoResult == null || videoResult?.isCompleted == true) ensureVideo()
        _state.value.videoPath?.let { return it }
        return videoResult?.await()
    }

    fun selectAspectRatio(ratio: String) {
        _state.update { s ->
            val next = s.copy(selectedAspectRatio = ratio, error = null)
            next.copy(placedStickers = next.placedStickers.map { clampSticker(next, it) }, videoPath = null)
        }
        requestPreviewDebounced()
        if (_state.value.videoMode) ensureVideo()
    }

    fun addSticker(widget: StickerWidget) {
        // Check if already placed
        val alreadyPlaced = _state.value.placedStickers.any { it.widgetId == widget.id }
        if (alreadyPlaced) return

        val newSticker = PlacedSticker(
            widgetId = widget.id,
            x = 0.5f,
            y = 0.5f,
            scale = 1.0f
        )
        _state.update {
            it.copy(placedStickers = it.placedStickers + newSticker)
        }
        requestPreviewDebounced()
    }

    fun updateStickerPosition(widgetId: String, x: Float, y: Float) {
        _state.update { state ->
            state.copy(
                placedStickers = state.placedStickers.map {
                    if (it.widgetId == widgetId) clampSticker(state, it.copy(x = x, y = y)) else it
                }
            )
        }
    }

    /**
     * Keeps a sticker wholly on the canvas and above the brand banner, the same rule the
     * server applies, so the drag box never sits somewhere the sticker won't be drawn.
     */
    private fun clampSticker(state: ShareEditorState, sticker: PlacedSticker): PlacedSticker {
        val widget = state.stickers.find { it.id == sticker.widgetId }
        val canvasH = CANVAS_WIDTH / aspectOf(state.selectedAspectRatio)
        val w = (widget?.width ?: 200) * sticker.scale
        val h = (widget?.height ?: 100) * sticker.scale
        val maxX = ((CANVAS_WIDTH - w) / CANVAS_WIDTH).coerceIn(0f, 1f)
        val maxY = ((canvasH - BRAND_BANNER_HEIGHT - h) / canvasH).coerceIn(0f, 1f)
        return sticker.copy(x = sticker.x.coerceIn(0f, maxX), y = sticker.y.coerceIn(0f, maxY))
    }

    fun finalizeStickerPosition(widgetId: String) {
        // Called on drag end - trigger preview refresh
        requestPreviewDebounced()
    }

    fun updateStickerScale(widgetId: String, scale: Float) {
        _state.update { state ->
            state.copy(
                placedStickers = state.placedStickers.map {
                    if (it.widgetId == widgetId) clampSticker(state, it.copy(scale = scale.coerceIn(0.5f, 2.5f)))
                    else it
                }
            )
        }
        requestPreviewDebounced()
    }

    fun removeSticker(widgetId: String) {
        _state.update { state ->
            state.copy(placedStickers = state.placedStickers.filter { it.widgetId != widgetId })
        }
        requestPreviewDebounced()
    }

    fun toggleStickerTransparentBackground(widgetId: String) {
        _state.update { state ->
            state.copy(
                placedStickers = state.placedStickers.map {
                    if (it.widgetId == widgetId) it.copy(transparentBackground = !it.transparentBackground)
                    else it
                }
            )
        }
        requestPreviewDebounced()
    }

    // ═══════════════════ Custom Background ═══════════════════

    fun setCustomBackground(uri: Uri) {
        viewModelScope.launch {
            try {
                // Get the actual file path from URI for better reliability
                val inputStream = if (uri.scheme == "file") {
                    java.io.FileInputStream(java.io.File(uri.path!!))
                } else {
                    context.contentResolver.openInputStream(uri)
                }

                inputStream?.use { stream ->
                    // First pass: decode bitmap
                    val bitmap = BitmapFactory.decodeStream(stream)
                    if (bitmap == null) {
                        _state.update { it.copy(error = "Failed to load image") }
                        return@launch
                    }

                    // Read EXIF orientation and rotate if needed
                    val rotatedBitmap = try {
                        val exifStream = if (uri.scheme == "file") {
                            java.io.FileInputStream(java.io.File(uri.path!!))
                        } else {
                            context.contentResolver.openInputStream(uri)
                        }
                        val rotated = exifStream?.use { exifInputStream ->
                            val exif = android.media.ExifInterface(exifInputStream)
                            val orientation = exif.getAttributeInt(
                                android.media.ExifInterface.TAG_ORIENTATION,
                                android.media.ExifInterface.ORIENTATION_NORMAL
                            )
                            rotateBitmapByOrientation(bitmap, orientation)
                        }
                        rotated ?: bitmap
                    } catch (e: Exception) {
                        // If EXIF fails, use original bitmap
                        bitmap
                    }

                    // Resize to max 1080px on longest side to keep base64 reasonable
                    val maxDim = 1080
                    val scale = maxDim.toFloat() / maxOf(rotatedBitmap.width, rotatedBitmap.height)
                    val resized = if (scale < 1f) {
                        Bitmap.createScaledBitmap(
                            rotatedBitmap,
                            (rotatedBitmap.width * scale).toInt(),
                            (rotatedBitmap.height * scale).toInt(),
                            true
                        )
                    } else rotatedBitmap

                    val outputStream = ByteArrayOutputStream()
                    resized.compress(Bitmap.CompressFormat.JPEG, 80, outputStream)
                    val base64 = "data:image/jpeg;base64," + Base64.encodeToString(
                        outputStream.toByteArray(), Base64.NO_WRAP
                    )

                    _state.update { it.copy(customBackgroundBase64 = base64, backgroundColor = null) }
                    requestPreviewDebounced()
                }
            } catch (e: Exception) {
                Log.e("ShareImageVM", "Failed to process background image", e)
                _state.update { it.copy(error = "Failed to load background image") }
            }
        }
    }

    private fun rotateBitmapByOrientation(bitmap: Bitmap, orientation: Int): Bitmap {
        val matrix = android.graphics.Matrix()
        when (orientation) {
            android.media.ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
            android.media.ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
            android.media.ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
            android.media.ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.preScale(-1f, 1f)
            android.media.ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.preScale(1f, -1f)
            else -> return bitmap
        }
        return try {
            Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
        } catch (e: Exception) {
            bitmap
        }
    }

    fun removeCustomBackground() {
        _state.update { it.copy(customBackgroundBase64 = null, backgroundColor = null) }
        requestPreviewDebounced()
    }

    fun setBackgroundColor(hex: String) {
        val normalized = hex.trim().uppercase()
        if (!Regex("^#[0-9A-F]{6}$").matches(normalized)) {
            _state.update { it.copy(error = "Invalid background colour") }
            return
        }
        _state.update {
            it.copy(
                backgroundColor = normalized,
                customBackgroundBase64 = null,
                error = null
            )
        }
        requestPreviewDebounced()
    }

    fun setBackgroundOpacity(opacity: Float) {
        _state.update { it.copy(backgroundOpacity = opacity.coerceIn(0.1f, 1.0f)) }
        requestPreviewDebounced()
    }

    fun setBackgroundBlur(blur: Int) {
        _state.update { it.copy(backgroundBlur = blur.coerceIn(0, 100)) }
        requestPreviewDebounced()
    }

    // ═══════════════════ Custom Stickers ═══════════════════

    fun addCustomSticker(uri: Uri) {
        viewModelScope.launch {
            try {
                if (_state.value.customStickers.size >= 10) {
                    _state.update { it.copy(error = "Maximum 10 custom stickers allowed") }
                    return@launch
                }

                val inputStream = context.contentResolver.openInputStream(uri) ?: return@launch
                val bitmap = BitmapFactory.decodeStream(inputStream)
                inputStream.close()

                if (bitmap == null) {
                    _state.update { it.copy(error = "Failed to load sticker image") }
                    return@launch
                }

                // Resize stickers to max 512px
                val maxDim = 512
                val scale = maxDim.toFloat() / maxOf(bitmap.width, bitmap.height)
                val resized = if (scale < 1f) {
                    Bitmap.createScaledBitmap(
                        bitmap,
                        (bitmap.width * scale).toInt(),
                        (bitmap.height * scale).toInt(),
                        true
                    )
                } else bitmap

                val outputStream = ByteArrayOutputStream()
                resized.compress(Bitmap.CompressFormat.PNG, 90, outputStream)
                val base64 = "data:image/png;base64," + Base64.encodeToString(
                    outputStream.toByteArray(), Base64.NO_WRAP
                )

                val newSticker = CustomSticker(
                    imageBase64 = base64,
                    x = 0.5f,
                    y = 0.5f,
                    scale = 0.5f,
                    rotation = 0f,
                    opacity = 1.0f
                )
                _state.update { it.copy(customStickers = it.customStickers + newSticker) }
                requestPreviewDebounced()
            } catch (e: Exception) {
                Log.e("ShareImageVM", "Failed to process custom sticker", e)
                _state.update { it.copy(error = "Failed to load sticker image") }
            }
        }
    }

    fun updateCustomStickerPosition(index: Int, x: Float, y: Float) {
        _state.update { state ->
            val updated = state.customStickers.toMutableList()
            if (index in updated.indices) {
                updated[index] = updated[index].copy(
                    x = x.coerceIn(0f, 1f),
                    y = y.coerceIn(0f, 1f)
                )
            }
            state.copy(customStickers = updated)
        }
    }

    fun finalizeCustomStickerPosition(index: Int) {
        requestPreviewDebounced()
    }

    fun updateCustomStickerScale(index: Int, scale: Float) {
        _state.update { state ->
            val updated = state.customStickers.toMutableList()
            if (index in updated.indices) {
                updated[index] = updated[index].copy(scale = scale.coerceIn(0.1f, 3.0f))
            }
            state.copy(customStickers = updated)
        }
        requestPreviewDebounced()
    }

    fun updateCustomStickerRotation(index: Int, rotation: Float) {
        _state.update { state ->
            val updated = state.customStickers.toMutableList()
            if (index in updated.indices) {
                updated[index] = updated[index].copy(rotation = rotation % 360f)
            }
            state.copy(customStickers = updated)
        }
        requestPreviewDebounced()
    }

    fun updateCustomStickerOpacity(index: Int, opacity: Float) {
        _state.update { state ->
            val updated = state.customStickers.toMutableList()
            if (index in updated.indices) {
                updated[index] = updated[index].copy(opacity = opacity.coerceIn(0.1f, 1.0f))
            }
            state.copy(customStickers = updated)
        }
        requestPreviewDebounced()
    }

    fun removeCustomSticker(index: Int) {
        _state.update { state ->
            val updated = state.customStickers.toMutableList()
            if (index in updated.indices) updated.removeAt(index)
            state.copy(customStickers = updated)
        }
        requestPreviewDebounced()
    }

    private fun requestPreviewDebounced() {
        previewJob?.cancel()
        previewJob = viewModelScope.launch {
            delay(400) // Debounce
            // A background or ring change shows in the video too: make the new one.
            if (_state.value.videoMode && videoRequestNow() != videoRequest) ensureVideo()
            loadPreview()
        }
    }

    private fun buildRequest(): ShareImageRequest? {
        val s = _state.value
        val template = s.selectedTemplate ?: return null
        return ShareImageRequest(
            runId = s.runId.ifBlank { null },
            year = s.year,
            badges = if (s.badges) true else null,
            templateId = template.id,
            aspectRatio = s.selectedAspectRatio,
            stickers = s.placedStickers,
            customBackground = s.customBackgroundBase64,
            backgroundColor = s.backgroundColor,
            backgroundOpacity = if (s.customBackgroundBase64 != null) s.backgroundOpacity else null,
            backgroundBlur = if (s.customBackgroundBase64 != null) s.backgroundBlur else null,
            customStickers = s.customStickers.ifEmpty { null },
            ringLayout = if (template.id == "stats-grid") s.ringLayout else null
        )
    }

    private suspend fun loadPreview() {
        val request = buildRequest() ?: return

        _state.update { it.copy(isLoadingPreview = true, error = null) }
        try {
            val response = apiService.getSharePreview(request)
            val bitmap = withContext(Dispatchers.Default) { decodePreview(response.image) }
            _state.update {
                it.copy(previewImageBase64 = response.image, previewBitmap = bitmap ?: it.previewBitmap, isLoadingPreview = false)
            }
        } catch (e: Exception) {
            Log.e("ShareImageVM", "Preview failed", e)
            _state.update {
                it.copy(isLoadingPreview = false, error = "Preview failed. Try again.")
            }
        }
    }

    fun saveToGallery() {
        if (_state.value.videoMode) { saveVideoToGallery(); return }
        viewModelScope.launch {
            _state.update { it.copy(isSaving = true, error = null, successMessage = null) }
            try {
                val imageBytes = generateImage()
                if (imageBytes != null) {
                    saveImageToGallery(imageBytes)
                    _state.update {
                        it.copy(isSaving = false, successMessage = "Saved to gallery!")
                    }
                    // Auto-clear success message
                    delay(3000)
                    _state.update { it.copy(successMessage = null) }
                } else {
                    _state.update { it.copy(isSaving = false, error = "Failed to generate image.") }
                }
            } catch (e: Exception) {
                Log.e("ShareImageVM", "Save failed", e)
                _state.update { it.copy(isSaving = false, error = "Failed to save image.") }
            }
        }
    }

    fun shareImage() {
        if (_state.value.videoMode) { shareVideo(); return }
        viewModelScope.launch {
            _state.update { it.copy(isGenerating = true, error = null) }
            try {
                val imageBytes = generateImage()
                if (imageBytes != null) {
                    shareImageViaIntent(imageBytes)
                    _state.update { it.copy(isGenerating = false) }
                } else {
                    _state.update { it.copy(isGenerating = false, error = "Failed to generate image.") }
                }
            } catch (e: Exception) {
                Log.e("ShareImageVM", "Share failed", e)
                _state.update { it.copy(isGenerating = false, error = "Failed to share image.") }
            }
        }
    }

    private fun saveVideoToGallery() {
        viewModelScope.launch {
            _state.update { it.copy(isSaving = true, error = null, successMessage = null) }
            val path = awaitVideo()
            if (path == null) {
                _state.update { it.copy(isSaving = false, error = it.error ?: "Couldn't make the video.") }
                return@launch
            }
            try {
                withContext(Dispatchers.IO) { writeVideoToGallery(File(path)) }
                _state.update { it.copy(isSaving = false, successMessage = "Video saved to gallery!") }
                delay(3000)
                _state.update { it.copy(successMessage = null) }
            } catch (e: Exception) {
                Log.e("ShareImageVM", "Video save failed", e)
                _state.update { it.copy(isSaving = false, error = "Failed to save the video.") }
            }
        }
    }

    private fun shareVideo() {
        viewModelScope.launch {
            _state.update { it.copy(isGenerating = true, error = null) }
            val path = awaitVideo()
            _state.update { it.copy(isGenerating = false) }
            if (path == null) {
                _state.update { it.copy(error = it.error ?: "Couldn't make the video.") }
                return@launch
            }
            val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", File(path))
            val shareIntent = Intent(Intent.ACTION_SEND).apply {
                type = "video/mp4"
                putExtra(Intent.EXTRA_STREAM, uri)
                putExtra(Intent.EXTRA_TEXT, shareText())
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(Intent.createChooser(shareIntent, shareTitle()).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            })
        }
    }

    private fun writeVideoToGallery(file: File) {
        val filename = "AIRunCoach_${System.currentTimeMillis()}.mp4"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val values = ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, filename)
                put(MediaStore.MediaColumns.MIME_TYPE, "video/mp4")
                put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_MOVIES + "/Ai Run Coach")
            }
            val uri = context.contentResolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values)
                ?: throw IllegalStateException("MediaStore insert failed")
            context.contentResolver.openOutputStream(uri)?.use { os -> file.inputStream().use { it.copyTo(os) } }
        } else {
            @Suppress("DEPRECATION")
            val dir = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MOVIES), "Ai Run Coach")
            if (!dir.exists()) dir.mkdirs()
            file.copyTo(File(dir, filename), overwrite = true)
        }
    }

    private suspend fun generateImage(): ByteArray? {
        val request = buildRequest() ?: return null
        val responseBody = apiService.generateShareImage(request)
        return responseBody.bytes()
    }

    private fun saveImageToGallery(imageBytes: ByteArray) {
        val filename = "AIRunCoach_${System.currentTimeMillis()}.png"

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val contentValues = ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, filename)
                put(MediaStore.MediaColumns.MIME_TYPE, "image/png")
                put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/Ai Run Coach")
            }
            val uri = context.contentResolver.insert(
                MediaStore.Images.Media.EXTERNAL_CONTENT_URI, contentValues
            )
            uri?.let {
                context.contentResolver.openOutputStream(it)?.use { os ->
                    os.write(imageBytes)
                }
            }
        } else {
            @Suppress("DEPRECATION")
            val dir = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), "Ai Run Coach")
            if (!dir.exists()) dir.mkdirs()
            val file = File(dir, filename)
            file.writeBytes(imageBytes)
        }
    }

    private fun shareImageViaIntent(imageBytes: ByteArray) {
        val cacheDir = File(context.cacheDir, "share_images")
        if (!cacheDir.exists()) cacheDir.mkdirs()

        val file = File(cacheDir, "AIRunCoach_share.png")
        file.writeBytes(imageBytes)

        val uri = FileProvider.getUriForFile(
            context,
            "${context.packageName}.fileprovider",
            file
        )

        val shareIntent = Intent(Intent.ACTION_SEND).apply {
            type = "image/png"
            putExtra(Intent.EXTRA_STREAM, uri)
            putExtra(Intent.EXTRA_TEXT, shareText())
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(Intent.createChooser(shareIntent, shareTitle()).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        })
    }

    private fun shareText(): String {
        val s = _state.value
        return when {
            s.badges -> "My badges and awards #AIRunCoach"
            s.year != null -> "My ${s.year} in running #AIRunCoach"
            else -> "Check out my run! #AIRunCoach"
        }
    }

    private fun shareTitle(): String {
        val s = _state.value
        return when { s.badges -> "Share your badges"; s.year != null -> "Share your year"; else -> "Share your run" }
    }

    private fun decodePreview(dataUri: String?): androidx.compose.ui.graphics.ImageBitmap? = try {
        val raw = dataUri?.substringAfter(",", dataUri) ?: return null
        val bytes = Base64.decode(raw, Base64.DEFAULT)
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap()
    } catch (e: Exception) {
        Log.w("ShareImageVM", "Preview decode failed", e)
        null
    }

    fun clearError() {
        _state.update { it.copy(error = null) }
    }

    // ═══════════════════ Ring Layout Customization ═══════════════════

    fun openRingPicker(position: String) {
        _state.update { it.copy(showRingPicker = true, ringPickerPosition = position) }
    }

    fun setRingMetric(position: String, metric: String) {
        _state.update { state ->
            val updated = state.ringLayout.toMutableMap()
            updated[position] = metric
            state.copy(ringLayout = updated, showRingPicker = false, ringPickerPosition = null)
        }
        requestPreviewDebounced()
    }

    fun closeRingPicker() {
        _state.update { it.copy(showRingPicker = false, ringPickerPosition = null) }
    }
}
