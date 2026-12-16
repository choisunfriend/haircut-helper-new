// Stylepeek DAT 플러그인 (iOS)
// · 시착 그림(각도별 JPEG)을 Meta Ray-Ban Display 화면에 띄운다.
// · 그림은 Image(image: UIImage) 로 Bluetooth LE 세션에 바로 실어 보냄 — 서버에 올리지 않음.
// · 글래스를 탭하면 다음 각도로 넘어감(정면 → 45° → 옆 → 뒤 → 정면…).
// · 글래스가 없을 때: enableMock() 으로 Meta 의 Mock Device Kit 가짜 Display 글래스를 만들고,
//   그 화면 미리보기를 앱 위에 작게 띄워 확인한다.
//
// 이 파일은 MWDATDisplay 의 Text/Image/Button 이름과 겹치지 않게 SwiftUI 를 import 하지 않는다.

import Foundation
import UIKit
import Capacitor
import MWDATCore
import MWDATDisplay
import MWDATMockDevice

@objc(StylepeekDatPlugin)
public class StylepeekDatPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "StylepeekDatPlugin"
    public let jsName = "StylepeekDat"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "register", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "unregister", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "connect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "show", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "disconnect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "enableMock", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "disableMock", returnType: CAPPluginReturnPromise)
    ]

    private var configured = false
    private var configureError: String?
    private var session: DeviceSession?
    private var display: Display?
    private var displayStateToken: AnyListenerToken?
    private var sessionStateText = "idle"
    private var displayStateText = "none"
    private var lastError: String?
    private var images: [UIImage] = []
    private var index = 0
    private var registrationTask: Task<Void, Never>?
    private var sessionTasks: [Task<Void, Never>] = []
    private var mockGlasses: MockGlasses?
    private var mockPreview: UIView?

    override public func load() {
        do {
            try Wearables.configure()
            configured = true
        } catch {
            configureError = "\(error)"
        }
        // Meta AI 앱이 등록·권한 처리 후 우리 앱 주소(metaWearablesAction)로 돌아올 때
        NotificationCenter.default.addObserver(
            self, selector: #selector(onOpenUrl(_:)), name: .capacitorOpenURL, object: nil)
        if configured {
            registrationTask = Task { @MainActor [weak self] in
                for await _ in Wearables.shared.registrationStateStream() {
                    self?.emitStatus()
                }
            }
        }
    }

    @objc private func onOpenUrl(_ note: Notification) {
        guard let info = note.object as? [String: Any], let url = info["url"] as? URL,
              let comps = URLComponents(url: url, resolvingAgainstBaseURL: false),
              comps.queryItems?.contains(where: { $0.name == "metaWearablesAction" }) == true
        else { return }
        Task { _ = try? await Wearables.shared.handleUrl(url) }
    }

    // MARK: 상태

    @MainActor private func statusObject() -> [String: Any] {
        var o: [String: Any] = [
            "sdk": configured,
            "session": sessionStateText,
            "display": displayStateText,
            "ready": displayStateText == "started",
            "imageCount": images.count,
            "index": index,
            "mock": mockGlasses != nil
        ]
        if configured {
            o["registration"] = "\(Wearables.shared.registrationState)".lowercased()
        } else {
            o["registration"] = "unavailable"
            o["error"] = configureError ?? "not configured"
        }
        if let e = lastError { o["lastError"] = e }
        return o
    }

    @MainActor private func emitStatus() {
        notifyListeners("statusChange", data: statusObject())
    }

    @objc func getStatus(_ call: CAPPluginCall) {
        Task { @MainActor in call.resolve(self.statusObject()) }
    }

    // MARK: 등록 (Meta AI 앱으로 넘어갔다 돌아옴)

    @objc func register(_ call: CAPPluginCall) {
        guard configured else { return call.reject(configureError ?? "DAT SDK 설정 실패") }
        Task { @MainActor in
            do { try await Wearables.shared.startRegistration(); call.resolve(self.statusObject()) }
            catch { call.reject("등록 실패: \(error)") }
        }
    }

    @objc func unregister(_ call: CAPPluginCall) {
        guard configured else { return call.reject(configureError ?? "DAT SDK 설정 실패") }
        Task { @MainActor in
            await self.stopAll()
            do { try await Wearables.shared.startUnregistration(); call.resolve(self.statusObject()) }
            catch { call.reject("등록 해제 실패: \(error)") }
        }
    }

    // MARK: 연결 (디스플레이 글래스 세션 → Display 시작)

    @objc func connect(_ call: CAPPluginCall) {
        guard configured else { return call.reject(configureError ?? "DAT SDK 설정 실패") }
        let timeoutMs = call.getInt("timeoutMs") ?? 20000
        Task { @MainActor in
            do {
                try await self.ensureDisplay(timeoutMs: timeoutMs)
                call.resolve(self.statusObject())
            } catch {
                self.lastError = "\(error)"
                self.emitStatus()
                call.reject("글래스 연결 실패: \(error)")
            }
        }
    }

    private struct TimeoutError: Error, CustomStringConvertible { var description: String }

    @MainActor private func ensureDisplay(timeoutMs: Int) async throws {
        if display != nil && displayStateText == "started" { return }
        await stopAll()
        lastError = nil

        let wearables = Wearables.shared
        let selector = AutoDeviceSelector(wearables: wearables, filter: { $0.supportsDisplay() })
        // AutoDeviceSelector 는 devicesStream 으로 채워지므로 잠깐 기다렸다 만든다
        try await Task.sleep(nanoseconds: 300_000_000)
        let s = try wearables.createSession(deviceSelector: selector)
        session = s
        sessionStateText = "starting"
        emitStatus()

        sessionTasks.append(Task { @MainActor [weak self] in
            for await err in s.errorStream() {
                self?.lastError = "\(err)"
                self?.emitStatus()
            }
        })

        let started = Task { () -> Bool in
            for await st in s.stateStream() {
                await MainActor.run { self.sessionStateText = "\(st)".lowercased(); self.emitStatus() }
                if st == .started { return true }
                if st == .stopped { return false }
            }
            return false
        }
        try s.start()
        let ok = try await withTimeout(ms: timeoutMs) { await started.value }
        guard ok else { throw TimeoutError(description: "세션이 시작되지 않음") }

        let d = try s.addDisplay()
        display = d
        let (states, cont) = AsyncStream.makeStream(of: DisplayState.self)
        displayStateToken = d.statePublisher.listen { st in cont.yield(st) }
        let ready = Task { () -> Bool in
            for await st in states {
                await MainActor.run {
                    self.displayStateText = "\(st)".lowercased()
                    if st == .stopped { self.display = nil }
                    self.emitStatus()
                }
                if st == .started { return true }
                if st == .stopped { return false }
            }
            return false
        }
        d.start()
        let dok = try await withTimeout(ms: timeoutMs) { await ready.value }
        guard dok else { throw TimeoutError(description: "디스플레이가 시작되지 않음") }
    }

    private func withTimeout<T>(ms: Int, _ op: @escaping () async -> T) async throws -> T {
        try await withThrowingTaskGroup(of: T?.self) { g in
            g.addTask { await op() }
            g.addTask { try await Task.sleep(nanoseconds: UInt64(ms) * 1_000_000); return nil }
            let first = try await g.next()!
            g.cancelAll()
            guard let v = first else { throw TimeoutError(description: "시간 초과(\(ms)ms)") }
            return v
        }
    }

    // MARK: 그림 보내기 (탭하면 다음 각도)

    @objc func show(_ call: CAPPluginCall) {
        guard let arr = call.getArray("images", String.self), !arr.isEmpty else {
            return call.reject("images 가 비어 있음")
        }
        var decoded: [UIImage] = []
        for b64 in arr {
            let clean = b64.components(separatedBy: ",").last ?? b64 // data:image/jpeg;base64, 접두어 허용
            guard let data = Data(base64Encoded: clean), let img = UIImage(data: data) else {
                return call.reject("그림을 읽지 못함")
            }
            decoded.append(img)
        }
        let start = call.getInt("index") ?? 0
        Task { @MainActor in
            do {
                try await self.ensureDisplay(timeoutMs: call.getInt("timeoutMs") ?? 20000)
                self.images = decoded
                self.index = max(0, min(start, decoded.count - 1))
                try await self.sendCurrent()
                call.resolve(self.statusObject())
            } catch {
                self.lastError = "\(error)"
                self.emitStatus()
                call.reject("글래스로 보내지 못함: \(error)")
            }
        }
    }

    @MainActor private func sendCurrent() async throws {
        guard let d = display, !images.isEmpty else { return }
        let img = images[index]
        try await d.send(
            FlexBox(direction: .column, spacing: 0) {
                Image(image: img, sizePreset: .fill, cornerRadius: .none)
            }
            .onTap { [weak self] in
                Task { @MainActor in await self?.next() }
            }
        )
        notifyListeners("shown", data: ["index": index, "count": images.count])
    }

    @MainActor private func next() async {
        guard !images.isEmpty else { return }
        index = (index + 1) % images.count
        do { try await sendCurrent() } catch { lastError = "\(error)"; emitStatus() }
    }

    @objc func clear(_ call: CAPPluginCall) {
        Task { @MainActor in
            self.images = []
            self.display?.clearDisplay()
            call.resolve(self.statusObject())
        }
    }

    @objc func disconnect(_ call: CAPPluginCall) {
        Task { @MainActor in
            await self.stopAll()
            call.resolve(self.statusObject())
        }
    }

    @MainActor private func stopAll() async {
        display?.stop()
        session?.stop()
        sessionTasks.forEach { $0.cancel() }
        sessionTasks = []
        displayStateToken = nil
        display = nil
        session = nil
        sessionStateText = "idle"
        displayStateText = "none"
        emitStatus()
    }

    // MARK: 글래스 없이 시험 — Mock Device Kit 의 가짜 Meta Ray-Ban Display

    @objc func enableMock(_ call: CAPPluginCall) {
        let showPreview = call.getBool("preview") ?? true
        Task { @MainActor in
            do {
                let kit = MockDeviceKit.shared
                if !kit.isEnabled { kit.enable() } // 등록·권한이 된 상태로 시작
                if self.mockGlasses == nil {
                    let g = try kit.pairGlasses(model: .metaRayBanDisplay)
                    g.powerOn(); g.unfold(); g.don()
                    self.mockGlasses = g
                }
                if showPreview { self.attachPreview() }
                call.resolve(self.statusObject())
            } catch {
                call.reject("가짜 글래스를 만들지 못함: \(error)")
            }
        }
    }

    @MainActor private func attachPreview() {
        guard mockPreview == nil, let g = mockGlasses, let host = bridge?.viewController?.view else { return }
        let v = g.services.display.createPreviewView()
        // 오른쪽 아래에 작게(글래스 화면 600×600 → 180×180)
        v.translatesAutoresizingMaskIntoConstraints = false
        v.layer.cornerRadius = 12
        v.clipsToBounds = true
        v.backgroundColor = .black
        host.addSubview(v)
        NSLayoutConstraint.activate([
            v.widthAnchor.constraint(equalToConstant: 180),
            v.heightAnchor.constraint(equalToConstant: 180),
            v.trailingAnchor.constraint(equalTo: host.safeAreaLayoutGuide.trailingAnchor, constant: -12),
            v.bottomAnchor.constraint(equalTo: host.safeAreaLayoutGuide.bottomAnchor, constant: -12)
        ])
        mockPreview = v
    }

    @objc func disableMock(_ call: CAPPluginCall) {
        Task { @MainActor in
            await self.stopAll()
            self.mockPreview?.removeFromSuperview()
            self.mockPreview = nil
            if let g = self.mockGlasses { MockDeviceKit.shared.unpairDevice(g) }
            self.mockGlasses = nil
            MockDeviceKit.shared.disable()
            call.resolve(self.statusObject())
        }
    }
}
