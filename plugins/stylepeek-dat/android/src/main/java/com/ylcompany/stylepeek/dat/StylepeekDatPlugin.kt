// Stylepeek DAT 플러그인 (Android)
// · 시착 그림(각도별 JPEG)을 Meta Ray-Ban Display 화면에 띄운다.
// · 그림은 image(bitmap = …) 로 세션에 바로 실어 보냄 — 서버에 올리지 않음.
// · 글래스를 탭하면 다음 각도로 넘어감(정면 → 45° → 옆 → 뒤 → 정면…).
// · 글래스가 없을 때: enableMock() 으로 Meta 의 Mock Device Kit 가짜 Display 글래스를 만들고,
//   그 화면 미리보기를 앱 위에 작게 띄워 확인한다.
package com.ylcompany.stylepeek.dat

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.util.Base64
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.meta.wearable.dat.core.Wearables
import com.meta.wearable.dat.core.selectors.AutoDeviceSelector
import com.meta.wearable.dat.core.session.DeviceSession
import com.meta.wearable.dat.core.session.DeviceSessionState
import com.meta.wearable.dat.display.Display
import com.meta.wearable.dat.display.addDisplay
import com.meta.wearable.dat.display.removeDisplay
import com.meta.wearable.dat.display.types.DisplayState
import com.meta.wearable.dat.display.views.CornerRadius
import com.meta.wearable.dat.display.views.Direction
import com.meta.wearable.dat.display.views.ImageSize
import com.meta.wearable.dat.mockdevice.MockDeviceKit
import com.meta.wearable.dat.mockdevice.api.GlassesModel
import com.meta.wearable.dat.mockdevice.api.MockDeviceKitConfig
import com.meta.wearable.dat.mockdevice.api.MockGlasses
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout

@CapacitorPlugin(name = "StylepeekDat")
class StylepeekDatPlugin : Plugin() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var initialized = false
    private var initError: String? = null
    private var session: DeviceSession? = null
    private var display: Display? = null
    private var sessionState = "idle"
    private var displayState = "none"
    private var lastError: String? = null
    private var images: List<Bitmap> = emptyList()
    private var index = 0
    private val sessionJobs = mutableListOf<Job>()
    private var mockGlasses: MockGlasses? = null
    private var mockPreview: View? = null

    override fun load() {
        Wearables.initialize(context.applicationContext).fold(
            onSuccess = { initialized = true },
            onFailure = { error, _ ->
                // 앱 다른 곳에서 이미 초기화한 경우도 쓸 수 있음
                initialized = error.toString().contains("ALREADY_INITIALIZED")
                if (!initialized) initError = error.description
            },
        )
        if (initialized) {
            scope.launch { Wearables.registrationState.collect { emitStatus() } }
        }
    }

    override fun handleOnDestroy() {
        scope.cancel()
        super.handleOnDestroy()
    }

    // ---- 상태 ----

    private fun statusObject(): JSObject {
        val o = JSObject()
        o.put("sdk", initialized)
        o.put("registration", if (initialized) Wearables.registrationState.value.toString().lowercase() else "unavailable")
        o.put("session", sessionState)
        o.put("display", displayState)
        o.put("ready", displayState == "started")
        o.put("imageCount", images.size)
        o.put("index", index)
        o.put("mock", mockGlasses != null)
        initError?.let { o.put("error", it) }
        lastError?.let { o.put("lastError", it) }
        return o
    }

    private fun emitStatus() = notifyListeners("statusChange", statusObject())

    @PluginMethod
    fun getStatus(call: PluginCall) = call.resolve(statusObject())

    // ---- 등록 (Meta AI 앱으로 넘어갔다 돌아옴) ----

    @PluginMethod
    fun register(call: PluginCall) {
        if (!initialized) return call.reject(initError ?: "DAT SDK 초기화 실패")
        val act = activity ?: return call.reject("화면(Activity)이 없음")
        Wearables.startRegistration(act)
        call.resolve(statusObject())
    }

    @PluginMethod
    fun unregister(call: PluginCall) {
        if (!initialized) return call.reject(initError ?: "DAT SDK 초기화 실패")
        val act = activity ?: return call.reject("화면(Activity)이 없음")
        stopAll()
        Wearables.startUnregistration(act)
        call.resolve(statusObject())
    }

    // ---- 연결 (디스플레이 글래스 세션 → Display 시작) ----

    @PluginMethod
    fun connect(call: PluginCall) {
        if (!initialized) return call.reject(initError ?: "DAT SDK 초기화 실패")
        val timeout = (call.getInt("timeoutMs") ?: 20000).toLong()
        scope.launch {
            try {
                ensureDisplay(timeout)
                call.resolve(statusObject())
            } catch (e: Exception) {
                lastError = e.message
                emitStatus()
                call.reject("글래스 연결 실패: ${e.message}")
            }
        }
    }

    private suspend fun ensureDisplay(timeoutMs: Long) {
        if (display != null && displayState == "started") return
        stopAll()
        lastError = null

        val s = Wearables.createSession(AutoDeviceSelector(filter = { it.isDisplayCapable() })).fold(
            onSuccess = { it },
            onFailure = { error, _ -> throw IllegalStateException(error.description) },
        )
        session = s
        sessionState = "starting"
        emitStatus()
        sessionJobs += scope.launch { s.errors.collect { lastError = it.description; emitStatus() } }
        sessionJobs += scope.launch { s.state.collect { sessionState = it.toString().lowercase(); emitStatus() } }

        s.start() // 실패는 s.errors 로 옴
        withTimeout(timeoutMs) {
            val st = s.state.first { it == DeviceSessionState.STARTED || it == DeviceSessionState.STOPPED }
            if (st != DeviceSessionState.STARTED) throw IllegalStateException("세션이 시작되지 않음")
        }

        val d = s.addDisplay().fold(
            onSuccess = { it },
            onFailure = { error, _ -> throw IllegalStateException(error.description) },
        )
        display = d
        sessionJobs += scope.launch {
            d.state.collect {
                displayState = it.toString().lowercase()
                if (it == DisplayState.STOPPED) display = null
                emitStatus()
            }
        }
        withTimeout(timeoutMs) {
            val st = d.state.first { it == DisplayState.STARTED || it == DisplayState.STOPPED }
            if (st != DisplayState.STARTED) throw IllegalStateException("디스플레이가 시작되지 않음")
        }
    }

    // ---- 그림 보내기 (탭하면 다음 각도) ----

    @PluginMethod
    fun show(call: PluginCall) {
        val arr = call.getArray("images") ?: return call.reject("images 가 비어 있음")
        val decoded = mutableListOf<Bitmap>()
        for (i in 0 until arr.length()) {
            val b64 = arr.getString(i).substringAfter(",") // data:image/jpeg;base64, 접두어 허용
            val bytes = try { Base64.decode(b64, Base64.DEFAULT) } catch (e: IllegalArgumentException) { null }
            val bmp = bytes?.let { BitmapFactory.decodeByteArray(it, 0, it.size) }
                ?: return call.reject("그림을 읽지 못함")
            decoded += bmp
        }
        if (decoded.isEmpty()) return call.reject("images 가 비어 있음")
        val start = call.getInt("index") ?: 0
        val timeout = (call.getInt("timeoutMs") ?: 20000).toLong()
        scope.launch {
            try {
                ensureDisplay(timeout)
                images = decoded
                index = start.coerceIn(0, decoded.size - 1)
                sendCurrent()
                call.resolve(statusObject())
            } catch (e: Exception) {
                lastError = e.message
                emitStatus()
                call.reject("글래스로 보내지 못함: ${e.message}")
            }
        }
    }

    private suspend fun sendCurrent() {
        val d = display ?: return
        if (images.isEmpty()) return
        val bmp = images[index]
        // Meta 샘플처럼 보내기는 메인 스레드 밖(IO)에서
        withContext(Dispatchers.IO) { d.sendContent {
            flexBox(direction = Direction.COLUMN, onClick = { scope.launch { next() } }) {
                image(bitmap = bmp, sizePreset = ImageSize.FILL, cornerRadius = CornerRadius.NONE)
            }
        }.fold(
            onSuccess = {
                val o = JSObject(); o.put("index", index); o.put("count", images.size)
                notifyListeners("shown", o)
            },
            onFailure = { error, _ -> throw IllegalStateException(error.description) },
        ) }
    }

    private suspend fun next() {
        if (images.isEmpty()) return
        index = (index + 1) % images.size
        try { sendCurrent() } catch (e: Exception) { lastError = e.message; emitStatus() }
    }

    @PluginMethod
    fun clear(call: PluginCall) {
        images = emptyList()
        val d = display
        if (d == null) return call.resolve(statusObject())
        scope.launch {
            withContext(Dispatchers.IO) { d.clearDisplay() }
            call.resolve(statusObject())
        }
    }

    @PluginMethod
    fun disconnect(call: PluginCall) {
        stopAll()
        call.resolve(statusObject())
    }

    private fun stopAll() {
        sessionJobs.forEach { it.cancel() }
        sessionJobs.clear()
        session?.let { s ->
            if (display != null) s.removeDisplay()
            s.stop()
        }
        display = null
        session = null
        sessionState = "idle"
        displayState = "none"
        emitStatus()
    }

    // ---- 글래스 없이 시험 — Mock Device Kit 의 가짜 Meta Ray-Ban Display ----

    @PluginMethod
    fun enableMock(call: PluginCall) {
        val showPreview = call.getBoolean("preview", true) ?: true
        val kit = MockDeviceKit.getInstance(context.applicationContext)
        if (!kit.isEnabled) kit.enable(MockDeviceKitConfig(initiallyRegistered = true, initialPermissionsGranted = true))
        if (mockGlasses == null) {
            val g = kit.pairGlasses(GlassesModel.META_RAYBAN_DISPLAY).getOrNull()
                ?: return call.reject("가짜 글래스를 만들지 못함")
            g.powerOn(); g.unfold(); g.don()
            mockGlasses = g
        }
        if (showPreview) {
            activity?.runOnUiThread { attachPreview() }
        }
        call.resolve(statusObject())
    }

    private fun attachPreview() {
        if (mockPreview != null) return
        val g = mockGlasses ?: return
        val act = activity ?: return
        val v = g.services.display?.createPreviewView(act) ?: return
        val size = (180 * act.resources.displayMetrics.density).toInt()
        val margin = (12 * act.resources.displayMetrics.density).toInt()
        val lp = FrameLayout.LayoutParams(size, size, Gravity.BOTTOM or Gravity.END)
        lp.setMargins(margin, margin, margin, margin)
        v.setBackgroundColor(Color.BLACK)
        (act.window.decorView as ViewGroup).addView(v, lp)
        mockPreview = v
    }

    @PluginMethod
    fun disableMock(call: PluginCall) {
        stopAll()
        activity?.runOnUiThread {
            mockPreview?.let { (it.parent as? ViewGroup)?.removeView(it) }
            mockPreview = null
        }
        val kit = MockDeviceKit.getInstance(context.applicationContext)
        mockGlasses?.let { kit.unpairDevice(it) }
        mockGlasses = null
        kit.disable()
        call.resolve(statusObject())
    }
}
