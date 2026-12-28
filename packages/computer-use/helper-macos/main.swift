// Namzu Computer Use: the macOS accessibility and window-capture helper of @namzu/computer-use.
//
// A small background app (no Dock icon until computer use is opened, see `dock`) that LaunchServices
// starts in the person's own GUI session, so the Accessibility and Screen Recording permissions belong
// to "Namzu Computer Use" and not to a terminal or to sshd. It answers JSON lines over a unix socket
// (mode 0600, owner only):
//
//   permissions, windows, displays, presence, snapshot, seq, wait_change, identity, resolve, act,
//   focus, capture_window, scroll, selfcheck, dock (a place in the Dock while this connection lasts),
//   sound_quiet, sound_restore (the computer's sound, at the latest until this connection ends),
//   quit (ends the connection), shutdown (ends the app)
//
// Every request is {"id": n, "cmd": "...", ...}; every reply is {"id": n, "ok": true, ...} or
// {"id": n, "ok": false, "code": "...", "message": "...", "check"?: "..."}, where "check" is a fixed word for the
// check that refused, when one did. The first line the helper sends on a
// connection is {"ok": true, "hello": true, "version": 1, ...}.
//
// Rectangles are physical pixels of the main display (points times its backing scale), the unit
// the host contract uses; window ids are CGWindowIDs.

import AppKit
import ApplicationServices
import func Carbon.IsSecureEventInputEnabled
import func Carbon.LMGetKbdType
import func Carbon.TISCopyCurrentKeyboardInputSource
import func Carbon.TISCopyCurrentKeyboardLayoutInputSource
import func Carbon.TISGetInputSourceProperty
import var Carbon.kTISPropertyInputSourceType
import var Carbon.kTISPropertyUnicodeKeyLayoutData
import var Carbon.kTISTypeKeyboardLayout
import CoreAudio
import CoreGraphics
import CryptoKit
import Foundation
import ScreenCaptureKit
import Vision

// MARK: - Private SPI (long-standing, used by every accessibility client to map a window)

@_silgen_name("_AXUIElementGetWindow")
func _AXUIElementGetWindow(_ element: AXUIElement, _ identifier: UnsafeMutablePointer<CGWindowID>) -> AXError

// MARK: - Constants

let protocolVersion = 1
let buildId = CommandLine.arguments.firstIndex(of: "--build").flatMap { i in
    i + 1 < CommandLine.arguments.count ? CommandLine.arguments[i + 1] : nil
} ?? "dev"
let socketPath: String = CommandLine.arguments.firstIndex(of: "--socket").flatMap { i in
    i + 1 < CommandLine.arguments.count ? CommandLine.arguments[i + 1] : nil
} ?? ""
let idleExitSeconds: TimeInterval = 15 * 60

typealias Json = [String: Any]

// MARK: - Small helpers

func fnv(_ text: String) -> String {
    var h: UInt64 = 0xcbf29ce484222325
    for b in text.utf8 {
        h ^= UInt64(b)
        h = h &* 0x100000001b3
    }
    return String(h, radix: 16)
}

struct HelperError: Error {
    let code: String
    let message: String
    /// A fixed word for the check that refused, when one did: lower-case letters and underscores, never text,
    /// a name or a value read from a window. The host keeps it only in that form.
    var check: String? = nil

    /// The same refusal, naming the check that made it.
    func because(_ check: String) -> HelperError { HelperError(code: code, message: message, check: check) }
}

func num(_ v: Any?, _ fallback: Double = 0) -> Double {
    if let n = v as? NSNumber { return n.doubleValue }
    return fallback
}

func intOf(_ v: Any?) -> Int? {
    if let n = v as? NSNumber { return n.intValue }
    // A window id may arrive as text, decimal or 0x…
    if let t = (v as? String)?.trimmingCharacters(in: .whitespaces).lowercased(), !t.isEmpty {
        if t.hasPrefix("0x") { return Int(t.dropFirst(2), radix: 16) }
        return Int(t)
    }
    return nil
}

/// Runs on the main thread (AppKit's screens and workspace are read there), without waiting on itself.
func onMain<T>(_ body: () throws -> T) rethrows -> T {
    try Thread.isMainThread ? body() : DispatchQueue.main.sync(execute: body)
}

/// Window ids of windows this helper draws itself (the self-test's demo window).
/// AppKit answers an accessibility call about its own windows on the calling thread, so a call made from a
/// request thread would touch AppKit views off the main thread and can lock up the main thread behind it.
/// Anything that reads or acts on such a window runs on the main thread.
let ownWindows = OwnWindows()
final class OwnWindows {
    private let lock = NSLock()
    private var ids = Set<Int>()
    func add(_ id: Int) { lock.lock(); ids.insert(id); lock.unlock() }
    func remove(_ id: Int) { lock.lock(); ids.remove(id); lock.unlock() }
    func contains(_ id: Int?) -> Bool {
        guard let id = id else { return false }
        lock.lock(); defer { lock.unlock() }
        return ids.contains(id)
    }
}

/// Pixels per point of the main display, as a capture sees it.
func mainScale() -> Double {
    onMain { Double(NSScreen.screens.first?.backingScaleFactor ?? 1) }
}

func nowMs() -> Double { Date().timeIntervalSince1970 * 1000 }

// MARK: - Permissions

func accessibilityTrusted(prompt: Bool) -> Bool {
    if prompt {
        let key = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
        return AXIsProcessTrustedWithOptions([key: true] as CFDictionary)
    }
    return AXIsProcessTrusted()
}

func screenCaptureAllowed(prompt: Bool) -> Bool {
    if prompt { return CGRequestScreenCaptureAccess() }
    return CGPreflightScreenCaptureAccess()
}

/// macOS 27 renamed the Accessibility switch "Device Control and Data Access".
func accessibilityPaneName() -> String {
    ProcessInfo.processInfo.operatingSystemVersion.majorVersion >= 27 ? "Device Control and Data Access" : "Accessibility"
}

func permissionsReply(prompt: Bool) -> Json {
    let ax = accessibilityTrusted(prompt: prompt)
    let sc = screenCaptureAllowed(prompt: prompt)
    let appName = (Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as? String) ?? "Namzu Computer Use"
    var steps: [String] = []
    let axPane = accessibilityPaneName()
    let remove = " If an older \"\(appName)\" row is already in the list, remove it first with the minus button, then add this one."
    if !ax {
        steps.append("System Settings > Privacy & Security > \(axPane): turn on \"\(appName)\".\(remove)")
    }
    if !sc {
        steps.append("System Settings > Privacy & Security > Screen & System Audio Recording: turn on \"\(appName)\".\(remove)")
    }
    return [
        "accessibility": ax,
        "screenCapture": sc,
        "app": appName,
        "bundleId": Bundle.main.bundleIdentifier ?? "",
        "path": Bundle.main.bundlePath,
        "steps": steps,
    ]
}

// MARK: - Process info

final class ProcessInfoCache {
    private let lock = NSLock()
    private var chromium: [pid_t: Bool] = [:]
    private var activated: Set<pid_t> = []

    func start(_ pid: pid_t) -> Double {
        guard let date = NSRunningApplication(processIdentifier: pid)?.launchDate else { return 0 }
        return (date.timeIntervalSince1970 * 1000).rounded()
    }

    func isChromium(_ pid: pid_t) -> Bool {
        lock.lock(); defer { lock.unlock() }
        if let c = chromium[pid] { return c }
        var result = false
        if let app = NSRunningApplication(processIdentifier: pid) {
            let id = app.bundleIdentifier ?? ""
            let prefixes = [
                "com.google.Chrome", "org.chromium", "com.microsoft.edgemac", "com.brave.Browser",
                "company.thebrowser", "com.operasoftware", "com.vivaldi", "com.github.Electron",
            ]
            if prefixes.contains(where: { id.hasPrefix($0) }) { result = true }
            if let url = app.bundleURL {
                let fm = FileManager.default
                let frameworks = url.appendingPathComponent("Contents/Frameworks")
                for name in ["Electron Framework.framework", "Chromium Embedded Framework.framework"] {
                    if fm.fileExists(atPath: frameworks.appendingPathComponent(name).path) { result = true }
                }
            }
        }
        chromium[pid] = result
        return result
    }

    /// Chromium and Electron build their accessibility tree only when asked; this asks, once per process.
    func activateChromium(_ pid: pid_t, app: AXUIElement) {
        lock.lock()
        let already = activated.contains(pid)
        lock.unlock()
        // One that the gate kept back is asked again by the next request.
        if already || (try? change(app, "AXManualAccessibility", kCFBooleanTrue)) == nil { return }
        _ = try? change(app, "AXEnhancedUserInterface", kCFBooleanTrue)
        lock.lock()
        activated.insert(pid)
        lock.unlock()
    }
}

let procInfo = ProcessInfoCache()

// MARK: - Windows

struct WindowEntry {
    let id: Int
    let pid: pid_t
    let owner: String
    let title: String
    let bounds: CGRect  // points
    let layer: Int
    let z: Int
}

/// Whether a window is in a listing. The windows people work in have some size. A picture's listing
/// (`surfaces`), for leaving applications out of it, holds every surface down to a one-line tooltip: left out
/// are only a status item in the menu bar, which stays on screen for as long as its program runs, and a dot
/// of a pixel. A status item is one that sits in the menu bar: at its level and at the top of a display. A
/// window of that level elsewhere, such as a floating palette, is a surface like any other.
func isScreenSurface(layer: Int, bounds: CGRect, surfaces: Bool, displayTops: [CGFloat]) -> Bool {
    if !surfaces { return bounds.width >= 24 && bounds.height >= 24 }
    if layer == Int(CGWindowLevelForKey(.statusWindow)), bounds.height < 40,
       displayTops.contains(bounds.minY) { return false }
    return bounds.width > 1 && bounds.height > 1
}

/// Where each display begins from the top, on the window list's grid: a menu bar lies there.
private func displayTops() -> [CGFloat] {
    var count: UInt32 = 0
    var ids = [CGDirectDisplayID](repeating: 0, count: 16)
    guard CGGetActiveDisplayList(UInt32(ids.count), &ids, &count) == .success else { return [] }
    return ids.prefix(Int(count)).map { CGDisplayBounds($0).minY }
}

/// The windows on screen, front to back: those people work in, or with `surfaces` every one that takes up room.
func listWindowEntries(surfaces: Bool = false) -> [WindowEntry] {
    readWindowEntries(surfaces: surfaces) ?? []
}

/// As `listWindowEntries`, or nil where macOS did not list them, which is not a screen without windows.
private func readWindowEntries(surfaces: Bool) -> [WindowEntry]? {
    let opts: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
    guard let raw = CGWindowListCopyWindowInfo(opts, kCGNullWindowID) as? [[String: Any]] else { return nil }
    var out: [WindowEntry] = []
    var z = 0
    let tops = surfaces ? displayTops() : []
    for w in raw {
        let layer = (w[kCGWindowLayer as String] as? Int) ?? 0
        guard surfaces || layer == 0 else { continue }
        let alpha = (w[kCGWindowAlpha as String] as? Double) ?? 1
        if alpha <= 0.01 { continue }
        guard let id = w[kCGWindowNumber as String] as? Int,
              let pid = w[kCGWindowOwnerPID as String] as? Int,
              let bd = w[kCGWindowBounds as String] as? [String: Any] else { continue }
        let rect = CGRect(
            x: num(bd["X"]), y: num(bd["Y"]), width: num(bd["Width"]), height: num(bd["Height"]))
        if !isScreenSurface(layer: layer, bounds: rect, surfaces: surfaces, displayTops: tops) { continue }
        out.append(WindowEntry(
            id: id, pid: pid_t(pid), owner: (w[kCGWindowOwnerName as String] as? String) ?? "",
            title: (w[kCGWindowName as String] as? String) ?? "", bounds: rect, layer: layer, z: z))
        z += 1
    }
    return out
}

/// The front window at `point`, in global points, that would take a press there, or that is behind window `below`.
/// The window server answers, for every layer at once, and it skips a window that lets the pointer through.
private func windowServerHit(_ point: CGPoint, below: Int) -> Int {
    onMain {
        let flipped = CGPoint(x: point.x, y: CGDisplayBounds(CGMainDisplayID()).height - point.y)
        return NSWindow.windowNumber(at: flipped, belowWindowWithWindowNumber: below)
    }
}

/// One window as the window list describes it, and whether it is drawn and in pictures.
private func describeWindow(_ id: Int) -> (entry: WindowEntry, shown: Bool)? {
    guard id > 0, let window = (CGWindowListCopyWindowInfo([.optionIncludingWindow], CGWindowID(id)) as? [[String: Any]])?.first,
          let pid = window[kCGWindowOwnerPID as String] as? Int,
          let b = window[kCGWindowBounds as String] as? [String: Any] else { return nil }
    let shown = (window[kCGWindowAlpha as String] as? Double ?? 1) > 0.01 &&
        window[kCGWindowSharingState as String] as? Int != 0
    let bounds = CGRect(x: num(b["X"]), y: num(b["Y"]), width: num(b["Width"]), height: num(b["Height"]))
    return (WindowEntry(id: id, pid: pid_t(pid), owner: window[kCGWindowOwnerName as String] as? String ?? "",
                        title: window[kCGWindowName as String] as? String ?? "", bounds: bounds,
                        layer: window[kCGWindowLayer as String] as? Int ?? 0, z: 0), shown)
}

/// The window that a real click at `point` would go to. A click posted to the
/// session is given by the window server to the front window there. This asks the window server the same
/// question, so a menu bar item, the Dock, an open menu, a panel or a notification is found like any other window.
/// `listWindowEntries` has only the windows people work in, on layer 0. A window left out of every picture is
/// passed, as nobody pointed at it, and so is a floating window of a process in `passing`.
func pressWindow(at point: CGPoint, passing: [pid_t] = [],
                 hit: (CGPoint, Int) -> Int = { windowServerHit($0, below: $1) },
                 describe: (Int) -> (entry: WindowEntry, shown: Bool)? = { describeWindow($0) }) -> WindowEntry? {
    var below = 0
    for _ in 0..<32 {
        let id = hit(point, below)
        guard id > 0, id != below, let (entry, shown) = describe(id) else { return nil }
        if shown, entry.layer == 0 || !passing.contains(entry.pid) {
            return onOwnDockTile(point, entry) ? nil : entry
        }
        below = id
    }
    return nil
}

private let ownBundlePath = Bundle.main.bundleURL.resolvingSymlinksInPath().standardizedFileURL.path

/// Whether a press at `point` would go to this helper's own tile in the Dock. It is never its own target.
private func onOwnDockTile(_ point: CGPoint, _ entry: WindowEntry) -> Bool {
    guard bundleOf(entry.pid) == "com.apple.dock" else { return false }
    let desktop = AXUIElementCreateSystemWide()
    AXUIElementSetMessagingTimeout(desktop, 0.2)
    var hit: AXUIElement?
    guard AXUIElementCopyElementAtPosition(desktop, Float(point.x), Float(point.y), &hit) == .success, let hit,
          let url = attr(hit, "AXURL") as? URL else { return false }
    return url.standardizedFileURL.path == ownBundlePath
}

func appElement(_ pid: pid_t) -> AXUIElement {
    let el = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(el, 2.0)
    return el
}

func attr(_ el: AXUIElement, _ name: String) -> CFTypeRef? {
    var v: CFTypeRef?
    let err = AXUIElementCopyAttributeValue(el, name as CFString, &v)
    return err == .success ? v : nil
}

func frontmostPid() -> pid_t? {
    onMain { NSWorkspace.shared.frontmostApplication?.processIdentifier }
}

func focusedWindowId(pid: pid_t, timeout: Float? = nil) -> Int? {
    let app = appElement(pid)
    if let timeout { AXUIElementSetMessagingTimeout(app, timeout) }
    guard let w = attr(app, kAXFocusedWindowAttribute as String) else { return nil }
    var id: CGWindowID = 0
    if _AXUIElementGetWindow(w as! AXUIElement, &id) == .success, id != 0 { return Int(id) }
    return nil
}

// MARK: - Windows that are not on screen

/// Whether a window has been placed on a desktop at all. A window a program keeps without showing
/// it is on none; one on another desktop is on that one. The window server answers through a call
/// that is not public, so it is looked up and, where it is missing, nothing is taken to be elsewhere.
private func isOnADesktop(_ id: Int) -> Bool {
    typealias Connection = @convention(c) () -> Int32
    typealias SpacesOf = @convention(c) (Int32, Int32, CFArray) -> Unmanaged<CFArray>?
    let here = UnsafeMutableRawPointer(bitPattern: -2)
    guard let main = dlsym(here, "CGSMainConnectionID"), let spaces = dlsym(here, "CGSCopySpacesForWindows") else {
        return false
    }
    let everySpace: Int32 = 7
    let found = unsafeBitCast(spaces, to: SpacesOf.self)(
        unsafeBitCast(main, to: Connection.self)(), everySpace, [NSNumber(value: id)] as CFArray)
    guard let found else { return false }
    return CFArrayGetCount(found.takeRetainedValue()) > 0
}

/// The AX windows of an application that sit in the Dock, by their window ids.
private func windowsInDock(_ pid: pid_t) -> [Int: AXUIElement] {
    let app = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(app, 0.1)
    var out: [Int: AXUIElement] = [:]
    for window in (attr(app, kAXWindowsAttribute as String) as? [AXUIElement]) ?? [] {
        guard cfBool(attr(window, kAXMinimizedAttribute as String)) == true else { continue }
        var id: CGWindowID = 0
        if _AXUIElementGetWindow(window, &id) == .success, id != 0 { out[Int(id)] = window }
    }
    return out
}

/// The windows the person has that are not on screen: in the Dock, or on another desktop. Only those
/// of applications that have a Dock icon and are not hidden. Reading them brings nothing forward.
/// With `only`, the one window asked about: no other application is read for it.
private func awayWindowEntries(shown: Set<Int>, only: Int? = nil) -> [(entry: WindowEntry, minimized: Bool)] {
    guard let raw = CGWindowListCopyWindowInfo(
        [.optionAll, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return [] }
    let me = ProcessInfo.processInfo.processIdentifier
    var ordinary: [pid_t: Bool] = [:]
    var candidates: [WindowEntry] = []
    for w in raw {
        guard (w[kCGWindowLayer as String] as? Int) == 0,
              (w[kCGWindowAlpha as String] as? Double ?? 1) > 0.01,
              let id = w[kCGWindowNumber as String] as? Int, !shown.contains(id), only == nil || id == only,
              let pid = (w[kCGWindowOwnerPID as String] as? Int).map({ pid_t($0) }), pid != me,
              let bd = w[kCGWindowBounds as String] as? [String: Any] else { continue }
        let rect = CGRect(
            x: num(bd["X"]), y: num(bd["Y"]), width: num(bd["Width"]), height: num(bd["Height"]))
        // Smaller than any window a person works in: parts an application keeps out of sight.
        guard rect.width >= 100, rect.height >= 60 else { continue }
        let regular = ordinary[pid] ?? NSRunningApplication(processIdentifier: pid).map {
            $0.activationPolicy == .regular && !$0.isHidden
        } ?? false
        ordinary[pid] = regular
        guard regular else { continue }
        candidates.append(WindowEntry(
            id: id, pid: pid, owner: (w[kCGWindowOwnerName as String] as? String) ?? "",
            title: (w[kCGWindowName as String] as? String) ?? "", bounds: rect, layer: 0, z: 0))
    }
    var docked: Set<Int> = []
    if AXIsProcessTrusted() {
        // One application that does not answer must not hold the list back for the others.
        let deadline = Date().addingTimeInterval(0.25)
        for pid in Set(candidates.map(\.pid)) where Date() < deadline {
            docked.formUnion(windowsInDock(pid).keys)
        }
    }
    return candidates.compactMap { entry in
        if docked.contains(entry.id) { return (entry, true) }
        // Elsewhere is a desktop's window with a name; a nameless one is an application's own.
        return !entry.title.isEmpty && isOnADesktop(entry.id) ? (entry, false) : nil
    }
}

private func windowJson(_ e: WindowEntry, scale: CGFloat) -> Json {
    var window: Json = [
        "hwnd": e.id, "pid": Int(e.pid), "process": e.owner, "title": e.title,
        "x": Int((e.bounds.origin.x * scale).rounded()), "y": Int((e.bounds.origin.y * scale).rounded()),
        "width": Int((e.bounds.width * scale).rounded()), "height": Int((e.bounds.height * scale).rounded()),
    ]
    if let bundle = fileName(of: e.pid, besides: e.owner) { window["bundle"] = bundle }
    return window
}

func windowsReply(surfaces: Bool = false, away: Bool = false) throws -> Json {
    let scale = mainScale()
    let front = frontmostPid()
    var frontId: Int?
    if let f = front { frontId = focusedWindowId(pid: f) }
    let me = ProcessInfo.processInfo.processIdentifier
    var list: [Json] = []
    var firstOfFront: Int?
    let listed = readWindowEntries(surfaces: surfaces)
    // `surfaces` asks what a picture would show: unread is said, so that no picture is taken for clear.
    if listed == nil && surfaces { throw HelperError(code: "error", message: "macOS did not list the windows") }
    let entries = (listed ?? []).filter { $0.pid != me }
    for e in entries where e.pid == front && firstOfFront == nil { firstOfFront = e.id }
    let focusedId = frontId ?? firstOfFront
    for e in entries {
        var window = windowJson(e, scale: scale)
        window["minimized"] = false
        window["focused"] = e.id == focusedId
        window["z"] = e.z
        list.append(window)
    }
    var reply: Json = ["windows": list]
    // Kept apart from `windows`, which every check of what is on screen reads.
    if away {
        reply["away"] = awayWindowEntries(shown: Set(entries.map(\.id))).enumerated().map { z, found -> Json in
            var window = windowJson(found.entry, scale: scale)
            window["minimized"] = found.minimized
            window["otherDesktop"] = !found.minimized
            window["focused"] = false
            window["z"] = entries.count + z
            return window
        }
    }
    return reply
}

// MARK: - The person's own use (idle time, Escape, the window in front)

/// Counts presses of Escape by reading the keyboard's state every 20 ms. It installs no event tap, so
/// it needs no Input Monitoring permission, and it sees only the person's keys: input posted to one
/// process by this helper never reaches the session's key state.
final class EscapeWatcher {
    private let lock = NSLock()
    private var presses = 0
    private var keyboardPresses = 0
    private var lastPress = -TimeInterval.infinity
    private var started = false

    /// The Escape key itself went down in the last `seconds`. One that Namzu posts to a panel is not the person's.
    func pressedWithin(_ seconds: TimeInterval) -> Bool {
        lock.lock(); defer { lock.unlock() }
        return ProcessInfo.processInfo.systemUptime - lastPress < seconds
    }
    var count: Int { lock.lock(); defer { lock.unlock() }; return presses }
    /// Presses of the Escape key itself. An Escape that Namzu or any other program posts never counts.
    var keyboardCount: Int { lock.lock(); defer { lock.unlock() }; return keyboardPresses }

    func start() {
        lock.lock()
        if started { lock.unlock(); return }
        started = true
        lock.unlock()
        let thread = Thread { [self] in
            var wasDown = false, wasPressed = false
            while true {
                let down = CGEventSource.keyState(.combinedSessionState, key: CGKeyCode(53))
                let pressed = CGEventSource.keyState(.hidSystemState, key: CGKeyCode(53))
                if down && !wasDown {
                    lock.lock(); presses += 1; lock.unlock()
                }
                if pressed && !wasPressed {
                    lock.lock(); keyboardPresses += 1; lastPress = ProcessInfo.processInfo.systemUptime; lock.unlock()
                }
                wasDown = down
                wasPressed = pressed
                Thread.sleep(forTimeInterval: 0.02)
            }
        }
        thread.name = "namzu-escape-watch"
        thread.qualityOfService = .utility
        thread.start()
    }
}

let escapeWatcher = EscapeWatcher()

let personInputKinds: [CGEventType] = [
    .keyDown, .flagsChanged, .mouseMoved, .leftMouseDown, .rightMouseDown, .otherMouseDown,
    .leftMouseDragged, .rightMouseDragged, .otherMouseDragged, .scrollWheel,
]

/// Seconds since the person last used the keyboard, the mouse or a trackpad, from the HID counters.
func secondsSincePersonInput() -> Double {
    var least = Double.greatestFiniteMagnitude
    for kind in personInputKinds {
        let seconds = CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: kind)
        if seconds >= 0 && seconds < least { least = seconds }
    }
    return least
}

/// Hardware input only. Synthetic pointer events must not acknowledge user activity.
func physicalInputRevision() -> UInt64 {
    personInputKinds.reduce(UInt64(0)) { total, kind in
        total + UInt64(CGEventSource.counterForEventType(.hidSystemState, eventType: kind))
    }
}

/// The person's keys, buttons and wheel: their input without pointer movement.
private let personActionKinds = personInputKinds.filter { $0 != .mouseMoved }

// MARK: - Whose keys those were

/// The totals that say when the person used the computer have no source, so a key or modifier this helper posts for
/// the whole system reads there as theirs. In a live session buttons and the wheel go to one app only.
private let liveKeyKinds: [CGEventType] = [.keyDown, .flagsChanged]
/// How long a post of the helper's own to the whole system may take to be counted and seen.
private let liveHoldOwnPostSeconds = 0.12

// Key count: begin
/// The person's keys and modifier changes while a live voice session listens, so that what this helper posts for the
/// whole system is not taken for theirs. Each one is seen with the process that posted it: one of the helper's own is
/// left out, any other is the person's at once. What a total gained and nothing saw is theirs too, as with secure
/// input, beyond one for each post of the helper's own of that kind that may still be on its way: so a later post
/// puts off no earlier key. One counted from the total and seen only shortly afterwards is not counted again. A post
/// that macOS did not count is written off once it is seen, or is no longer on its way, so that it hides no later key.
/// Each post carries a mark, so that seeing a later one writes off none before it. What was left out stays out when
/// listening ends, so that a count never jumps under a session that goes on reading it.
/// Its lock is its own: nothing is called under it but the clock and the system's counters.
final class KeyCount {
    /// What the person's keys were seen as, for diagnostics, and how long after a post of the helper's the last of
    /// them came. The counts only grow.
    struct Seen {
        var foreign: UInt64 = 0, unmarked: UInt64 = 0, unseen: UInt64 = 0
        var sinceOwn: Double?
    }

    private struct Kind {
        /// The total when listening began.
        let start: UInt64
        /// How much of the total is accounted for.
        var known: UInt64
        var person: UInt64 = 0
        /// When the last of the person's came.
        var personAt: Double
        /// Each post of the helper's own that nothing has seen yet: its mark and when it was made.
        var onTheWay: [(mark: Int64, at: Double)] = []
        /// When each was counted as the person's from the total: the listener may still show it for a little.
        var early: [Double] = []
    }

    /// How long after a key was counted from the total the listener may still show that one.
    private static let late = 1.0

    private let lock = NSLock()
    private var kinds: [CGEventType: Kind] = [:]
    private var seen = Seen()
    private var postedAt: Double?
    private var posts: Int64 = 0
    /// What each total held of the helper's own posts when listening ended.
    private var excluded: [CGEventType: UInt64] = [:]
    private let own: Int64
    private let quiet: Double
    private let now: () -> Double
    private let total: (CGEventType) -> UInt64
    /// Seconds since the system's last event of a kind, negative when there was none.
    private let age: (CGEventType) -> Double

    init(own: Int64, quiet: Double, now: @escaping () -> Double, total: @escaping (CGEventType) -> UInt64,
         age: @escaping (CGEventType) -> Double) {
        (self.own, self.quiet, self.now, self.total, self.age) = (own, quiet, now, total, age)
    }

    private func locked<T>(_ body: () -> T) -> T {
        lock.lock(); defer { lock.unlock() }
        return body()
    }

    private func lastAt(_ type: CGEventType) -> Double {
        let since = age(type)
        return since < 0 ? -Double.greatestFiniteMagnitude : now() - since
    }

    func start(_ listened: [CGEventType]) {
        locked {
            for type in listened {
                let count = total(type)
                kinds[type] = Kind(start: count - min(excluded[type] ?? 0, count), known: count, personAt: lastAt(type))
            }
        }
    }

    func stop() {
        locked {
            for type in Array(kinds.keys) {
                guard let kind = settleLocked(type) else { continue }
                let count = total(type)
                excluded[type] = count - min(kind.start &+ kind.person, count)
            }
            kinds = [:]
            postedAt = nil
        }
    }

    /// Said before the helper posts one for the whole system. Gives the mark the event is to carry, 0 while nothing
    /// listens.
    func posting(_ type: CGEventType) -> Int64 {
        locked {
            guard kinds[type] != nil else { return 0 }
            let time = now()
            posts += 1
            kinds[type]?.onTheWay.append((posts, time))
            postedAt = time
            return posts
        }
    }

    /// An event the listener saw, from the process `pid`, 0 for the hardware. `mark` is what one of the helper's own
    /// carries, 0 where it did not come through.
    func saw(_ type: CGEventType, from pid: Int64, mark: Int64 = 0) {
        locked {
            guard var kind = kinds[type] else { return }
            defer { kinds[type] = kind }
            let time = now()
            kind.early.removeAll { time - $0 >= Self.late }
            if pid != own, !kind.early.isEmpty {
                // Already the person's, from the total. Were this a new one, the total would still show it.
                kind.early.removeFirst()
                return
            }
            // Never more than the total: an event that macOS did not count stands for no later one.
            kind.known = min(kind.known &+ 1, total(type))
            if pid == own {
                if mark != 0 {
                    kind.onTheWay.removeAll { $0.mark == mark }
                } else if !kind.onTheWay.isEmpty {
                    kind.onTheWay.removeFirst()
                }
                return
            }
            kind.person &+= 1
            kind.personAt = time
            if pid == 0 { seen.unmarked &+= 1 } else { seen.foreign &+= 1 }
            seen.sinceOwn = postedAt.map { max(0, time - $0) }
        }
    }

    private func settleLocked(_ type: CGEventType) -> Kind? {
        guard var kind = kinds[type] else { return nil }
        let count = total(type), time = now()
        kind.onTheWay.removeAll { time - $0.at >= quiet }
        let posts = UInt64(kind.onTheWay.count)
        if count < kind.known {
            kind.known = count
        } else if count - kind.known > posts {
            let gained = count - kind.known - posts, at = lastAt(type)
            kind.known &+= gained
            kind.person &+= gained
            kind.personAt = max(kind.personAt, at)
            // A few are enough to know again: what a long gap gained is not shown late.
            kind.early.append(contentsOf: repeatElement(time, count: Int(min(gained, 32))))
            seen.unseen &+= gained
            seen.sinceOwn = postedAt.map { max(0, at - $0) }
        }
        kinds[type] = kind
        return kind
    }

    /// The person's total of this kind, which only grows. Nil where nothing ever listened.
    func count(_ type: CGEventType) -> UInt64? {
        locked {
            if let kind = settleLocked(type) { return kind.start &+ kind.person }
            return excluded[type].map { gone in
                let count = total(type)
                return count - min(gone, count)
            }
        }
    }

    /// Seconds since the person's last of this kind. Nil while nothing listens.
    func secondsSince(_ type: CGEventType) -> Double? {
        locked { settleLocked(type).map { max(0, now() - $0.personAt) } }
    }

    /// The person's total of each listened kind and the seconds since the last, with what they were seen as, all of
    /// one moment: a key counted in the one is named in the other.
    func reading() -> (kinds: [CGEventType: (count: UInt64, age: Double)], seen: Seen) {
        locked {
            var out: [CGEventType: (count: UInt64, age: Double)] = [:]
            for type in Array(kinds.keys) {
                guard let kind = settleLocked(type) else { continue }
                out[type] = (kind.start &+ kind.person, max(0, now() - kind.personAt))
            }
            return (out, seen)
        }
    }
}
// Key count: end

private let keyCount = KeyCount(
    own: Int64(getpid()), quiet: liveHoldOwnPostSeconds, now: { ProcessInfo.processInfo.systemUptime },
    total: { UInt64(CGEventSource.counterForEventType(.hidSystemState, eventType: $0)) },
    age: { CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: $0) })

// BEGIN hold key rules
/// A key that can be held to talk: its code and its bits among a modifier change's flags.
struct HoldKey {
    let name: String
    let code: Int64
    /// The modifier it is, of `holdModifiers`.
    let generic: UInt64
    /// The bit of this key of the two that are that modifier, and of its twin on the other side.
    let own: UInt64
    let twin: UInt64
}

let holdKeys = [
    HoldKey(name: "right-command", code: 54, generic: 0x100000, own: 0x10, twin: 0x8),
    HoldKey(name: "right-option", code: 61, generic: 0x80000, own: 0x40, twin: 0x20),
    HoldKey(name: "right-control", code: 62, generic: 0x40000, own: 0x2000, twin: 0x1),
    HoldKey(name: "right-shift", code: 60, generic: 0x20000, own: 0x4, twin: 0x2),
    HoldKey(name: "fn", code: 63, generic: 0x800000, own: 0x800000, twin: 0),
]

/// Shift, Control, Option, Command and Fn. Caps Lock is a state the keyboard is in, not a key being held.
let holdModifiers: UInt64 = 0x20000 | 0x40000 | 0x80000 | 0x100000 | 0x800000

/// What the person's events say of the one watched key: "down", "up", "other" where another key came while it was
/// held, or nil for nothing.
struct HoldKeyState {
    let key: HoldKey
    private(set) var held = false
    private var missed = 0

    init(key: HoldKey) { self.key = key }

    /// `code` and `flags` are read of a modifier change only; of a key-down no more than that it happened.
    mutating func saw(keyDown: Bool, code: Int64, flags: UInt64, secure: Bool) -> String? {
        if !keyDown, code == key.code {
            guard flags & key.own != 0 else { return end("up") }
            // Pressed beside another modifier, or its twin, it is part of something else.
            guard !held, !secure, flags & holdModifiers == key.generic, flags & key.twin == 0 else { return nil }
            held = true
            missed = 0
            return "down"
        }
        return end("other")
    }

    /// The key's state as the system reads it, for a release that no event told: two readings in a row. Where macOS
    /// began to hide keys, as at a password field, what comes next cannot be seen, and the hold is off.
    mutating func polled(pressed: Bool, secure: Bool) -> String? {
        guard held else { return nil }
        if secure { return end("other") }
        missed = pressed ? 0 : missed + 1
        return missed < 2 ? nil : end("up")
    }

    private mutating func end(_ said: String) -> String? {
        guard held else { return nil }
        held = false
        return said
    }
}

/// Who asked to watch a key, the newest last: that one is told, and once it has gone the one before it again.
struct HoldClients {
    private struct Entry {
        weak var client: AnyObject?
        let key: HoldKey
    }
    private var entries: [Entry] = []

    mutating func join(_ client: AnyObject, _ key: HoldKey) {
        leave(client)
        entries.append(Entry(client: client, key: key))
    }

    mutating func leave(_ client: AnyObject) {
        entries.removeAll { $0.client == nil || $0.client === client }
    }

    var newest: (client: AnyObject, key: HoldKey)? {
        for entry in entries.reversed() {
            if let client = entry.client { return (client, entry.key) }
        }
        return nil
    }
}
// END hold key rules

/// How long after the last live voice request the listener is taken away, for a client that never said the end.
private let liveListenSeconds = 10.0
private let liveVoiceCommands: Set<String> = [
    "live_escapes", "live_key", "live_hotkey", "live_text", "live_click", "live_drag", "live_scroll", "live_hold",
    "live_move",
]

/// Of one of the helper's own events its mark is read too; of any other only who posted it, and, while a key is
/// watched, which modifier changed.
private func keySeen(_ type: CGEventType, _ event: CGEvent) {
    let pid = event.getIntegerValueField(.eventSourceUnixProcessID)
    let mark = pid == Int64(getpid()) ? event.getIntegerValueField(.eventSourceUserData) : 0
    keyCount.saw(type, from: pid, mark: mark)
    guard pid != Int64(getpid()), holdWatch.watching else { return }
    // Of a key-down only that there was one: which key is never read.
    let down = type == .keyDown
    let code = down ? 0 : event.getIntegerValueField(.keyboardEventKeycode)
    let flags = event.flags.rawValue
    DispatchQueue.main.async { holdWatch.saw(keyDown: down, code: code, flags: flags) }
}

private func liveKeyTapped(_: CGEventTapProxy, type: CGEventType, event: CGEvent,
                           _: UnsafeMutableRawPointer?) -> Unmanaged<CGEvent>? {
    if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
        keyListener.resume()
    } else {
        keySeen(type, event)
    }
    return Unmanaged.passUnretained(event)
}

/// Sees each key-down and modifier change while a live voice session runs or a client watches a key to hold, and
/// reads of it only its kind and the process that posted it, and the mark of one the helper posted itself, never a
/// character. While a key is watched it also reads which modifier changed, never which other key went down. A
/// listen-only event tap where macOS lets the helper have one without asking for anything, as it also sees the keys
/// that macOS takes for itself; otherwise AppKit's global monitor. Never both, and neither delays, changes or
/// swallows an event.
private final class KeyListener {
    private let lock = NSLock()
    private var kind = "none"
    private var lastLive = 0.0
    private var watched = false
    // Set up and taken down on the main thread only.
    private var port: CFMachPort?
    private var loop: CFRunLoop?
    private var monitor: Any?
    private var timer: DispatchSourceTimer?

    /// "tap", "monitor", or "none" while nothing listens.
    var name: String {
        lock.lock(); defer { lock.unlock() }
        return kind
    }

    /// A request of a live voice session came in.
    func live() {
        lock.lock()
        lastLive = ProcessInfo.processInfo.systemUptime
        let listening = kind != "none"
        lock.unlock()
        if !listening { onMain { start() } }
    }

    /// A client watches a key to hold, or none does any more.
    func watch(_ on: Bool) {
        lock.lock()
        watched = on
        lock.unlock()
        onMain { if on { start() } else { stopIfIdle() } }
    }

    /// The live voice session is over: nothing listens from now on, or from when what it holds has come up.
    func end() {
        lock.lock()
        lastLive = -Double.greatestFiniteMagnitude
        lock.unlock()
        onMain { stopIfIdle() }
    }

    /// macOS turned the tap off, as after a slow callback.
    func resume() { if let port { CGEvent.tapEnable(tap: port, enable: true) } }

    private func start() {
        guard name == "none", AXIsProcessTrusted() else { return }
        let started: String
        // Only asked, never requested: no question and no new entry appears for the person.
        if CGPreflightListenEventAccess(), startTap() {
            started = "tap"
        } else if startMonitor() {
            started = "monitor"
        } else {
            return
        }
        keyCount.start(liveKeyKinds)
        lock.lock()
        kind = started
        lock.unlock()
        let idle = DispatchSource.makeTimerSource(queue: .main)
        idle.schedule(deadline: .now() + 1, repeating: 1)
        idle.setEventHandler { [weak self] in self?.stopIfIdle() }
        idle.resume()
        timer = idle
    }

    private func startTap() -> Bool {
        let mask = liveKeyKinds.reduce(CGEventMask(0)) { $0 | (CGEventMask(1) << $1.rawValue) }
        guard let tap = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .listenOnly,
                                          eventsOfInterest: mask, callback: liveKeyTapped, userInfo: nil),
              let source = CFMachPortCreateRunLoopSource(nil, tap, 0) else { return false }
        port = tap
        // A thread of its own, so that a busy main thread does not keep its events waiting.
        let ready = DispatchSemaphore(value: 0)
        var running: CFRunLoop?
        let thread = Thread {
            running = CFRunLoopGetCurrent()
            CFRunLoopAddSource(running, source, .commonModes)
            ready.signal()
            CFRunLoopRun()
        }
        thread.name = "namzu-key-listener"
        thread.qualityOfService = .userInteractive
        thread.start()
        ready.wait()
        loop = running
        return true
    }

    private func startMonitor() -> Bool {
        monitor = NSEvent.addGlobalMonitorForEvents(matching: [.keyDown, .flagsChanged]) { event in
            guard let event = event.cgEvent else { return }
            keySeen(event.type, event)
        }
        return monitor != nil
    }

    private func stopIfIdle() {
        guard !inputOwner.holding, !inputOwner.buttonDown else { return }
        lock.lock()
        let idle = !watched && ProcessInfo.processInfo.systemUptime - lastLive > liveListenSeconds
        if idle { kind = "none" }
        lock.unlock()
        guard idle else { return }
        if let port {
            CGEvent.tapEnable(tap: port, enable: false)
            CFMachPortInvalidate(port)
        }
        if let loop { CFRunLoopStop(loop) }
        if let monitor { NSEvent.removeMonitor(monitor) }
        timer?.cancel()
        (port, loop, monitor, timer) = (nil, nil, nil, nil)
        keyCount.stop()
    }
}

private let keyListener = KeyListener()

/// The one key a client asked to be told of, for as long as its connection is held. All of it on the main thread,
/// but for `watching`.
private final class HoldWatch {
    private let lock = NSLock()
    private var on = false
    private var clients = HoldClients()
    private weak var owner: Connection?
    private var state: HoldKeyState?
    private var poll: DispatchSourceTimer?
    private var retry: DispatchSourceTimer?
    /// A client that reads no more must not hold up the main thread.
    private let queue = DispatchQueue(label: "namzu.holdkey")

    var watching: Bool {
        lock.lock(); defer { lock.unlock() }
        return on
    }

    private func set(_ value: Bool) {
        lock.lock()
        on = value
        lock.unlock()
        keyListener.watch(value)
    }

    /// The latest client to ask is the one told. False for a key that cannot be held; no key ends this client's watch.
    func watch(_ connection: Connection, _ name: String?) -> Bool {
        guard let name else {
            ended(connection)
            return true
        }
        guard let key = holdKeys.first(where: { $0.name == name }) else { return false }
        clients.join(connection, key)
        follow()
        return true
    }

    func ended(_ connection: Connection) {
        let told = owner === connection
        clients.leave(connection)
        if told { follow() }
    }

    /// The newest client still there is told of its key; with none left nothing is watched.
    private func follow() {
        stopPolling()
        guard let next = clients.newest, let connection = next.client as? Connection else {
            owner = nil
            state = nil
            retry?.cancel()
            retry = nil
            set(false)
            return
        }
        owner = connection
        state = HoldKeyState(key: next.key)
        set(true)
        // Without Accessibility nothing can listen yet: it is tried again, and nothing is asked of the person.
        if retry == nil {
            retry = every(2) { if keyListener.name == "none" { keyListener.watch(true) } }
        }
    }

    func saw(keyDown: Bool, code: Int64, flags: UInt64) {
        guard var current = state else { return }
        let said = current.saw(keyDown: keyDown, code: code, flags: flags, secure: IsSecureEventInputEnabled())
        state = current
        tell(said)
    }

    /// A release can go unseen, as under another user's session: the key's own state is read while it is held.
    private func read() {
        guard var current = state, current.held else { return stopPolling() }
        let key = current.key
        let pressed = CGEventSource.keyState(.hidSystemState, key: CGKeyCode(key.code))
            || CGEventSource.flagsState(.hidSystemState).rawValue & key.generic != 0
        let said = current.polled(pressed: pressed, secure: IsSecureEventInputEnabled())
        state = current
        tell(said)
    }

    private func tell(_ said: String?) {
        guard let said, let owner else { return }
        if said == "down" {
            poll = every(0.1) { [weak self] in self?.read() }
        } else {
            stopPolling()
        }
        queue.async { owner.send(["event": "hold_key", "state": said]) }
    }

    private func stopPolling() {
        poll?.cancel()
        poll = nil
    }

    private func every(_ seconds: Double, _ run: @escaping () -> Void) -> DispatchSourceTimer {
        let timer = DispatchSource.makeTimerSource(queue: .main)
        timer.schedule(deadline: .now() + seconds, repeating: seconds)
        timer.setEventHandler(handler: run)
        timer.resume()
        return timer
    }
}

private let holdWatch = HoldWatch()

/// The system's total of one kind of the person's input, and the seconds since the last. While a live voice session
/// listens, the keys and modifiers this helper posted are in neither.
private func personCount(_ kind: CGEventType) -> UInt64 {
    keyCount.count(kind) ?? UInt64(CGEventSource.counterForEventType(.hidSystemState, eventType: kind))
}

private func secondsSincePerson(_ kind: CGEventType) -> Double {
    keyCount.secondsSince(kind) ?? CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: kind)
}

/// `personActionRevision` and `physicalInputRevision` as a live input compares them with its own earlier reading.
private func liveActionRevision() -> UInt64 {
    personActionKinds.reduce(UInt64(0)) { $0 + personCount($1) }
}

private func livePhysicalRevision() -> UInt64 {
    personInputKinds.reduce(UInt64(0)) { $0 + personCount($1) }
}

// MARK: - The answer to one of Namzu's own cards

/// How many of what the person did a hand that answers one of Namzu's own cards accounts for: one left press,
/// with whatever it dragged, or one key. Nil for anything else, as a second press, a modifier or the wheel.
func cardAnswerPress(_ gained: [CGEventType: UInt64]) -> UInt64? {
    let total = gained.values.reduce(0, +)
    if gained[.keyDown] == 1, total == 1 { return 1 }
    if gained[.leftMouseDown] == 1, total == 1 + (gained[.leftMouseDragged] ?? 0) { return total }
    return nil
}

/// The card of Namzu's own that is up now, and the presses that answered earlier ones, which
/// `personActionRevision` leaves out. Nothing is left out unless the host asks, which it does only for an answer
/// that a person gave.
private final class CardAnswers {
    private let lock = NSLock()
    private var cards = 0
    private var card: (token: Int, escapes: Int, counts: [CGEventType: UInt64])?
    private var left: UInt64 = 0

    var excused: UInt64 {
        lock.lock(); defer { lock.unlock() }
        return left
    }

    private func counts() -> [CGEventType: UInt64] {
        Dictionary(uniqueKeysWithValues: personActionKinds.map { ($0, personCount($0)) })
    }

    /// A card goes up. A later one takes the place of one still open.
    func open() -> Int {
        let now = counts(), escapes = escapeWatcher.keyboardCount
        lock.lock(); defer { lock.unlock() }
        cards += 1
        card = (cards, escapes, now)
        return cards
    }

    /// A person answered that card. False when what they did since it went up is more than the one press.
    func answer(_ token: Int) -> Bool {
        let now = counts(), escapes = escapeWatcher.keyboardCount
        lock.lock(); defer { lock.unlock() }
        guard let open = card, open.token == token else { return false }
        card = nil
        var gained: [CGEventType: UInt64] = [:]
        for (kind, count) in now {
            if let was = open.counts[kind], count > was { gained[kind] = count - was }
        }
        guard escapes == open.escapes, let press = cardAnswerPress(gained) else { return false }
        left &+= press
        return true
    }
}

private let cardAnswers = CardAnswers()

/// Keys, buttons and scrolling, without pointer movement and without the presses that answered Namzu's own
/// cards. A window event never uses the person's pointer, so moving it does not change the target.
func personActionRevision() -> UInt64 {
    personActionKinds.reduce(UInt64(0)) { total, kind in
        total + UInt64(CGEventSource.counterForEventType(.hidSystemState, eventType: kind))
    } &- cardAnswers.excused
}


/// What an input compares between its picture and its delivery. `actionsOnly` is set for input that never
/// uses the person's pointer, which moving the mouse therefore does not put off.
func inputRevision(actionsOnly: Bool) -> UInt64 {
    actionsOnly ? personActionRevision() : physicalInputRevision()
}

func actionsOnly(_ req: Json) -> Bool { intOf(req["actionsOnly"]) == 1 }

/// The kinds of the person's input that are told apart: the pointer moved, keys and modifiers, and what has a
/// button or the wheel, which is called `all`.
private let personScopeKinds: [String: [CGEventType]] = [
    "pointer": [.mouseMoved],
    "keyboard": [.keyDown, .flagsChanged],
    // The wheel alone, which `all` counts too: it is no part of a press on one of the engine's own controls.
    "wheel": [.scrollWheel],
    // The button presses alone, which `all` counts too: one of them is a press on such a control.
    "press": [.leftMouseDown, .rightMouseDown, .otherMouseDown],
    "all": personActionKinds.filter { $0 != .keyDown && $0 != .flagsChanged },
]

private func milliseconds(_ age: Double) -> Int {
    age >= Double(Int32.max) / 1000 ? Int(Int32.max) : Int((age * 1000).rounded())
}

/// The count of some kinds of the person's input, which only grows, and how long ago the last one was.
private func personTotal(_ kinds: [CGEventType],
                         _ read: [CGEventType: (count: UInt64, age: Double)]) -> (count: UInt64, ageMs: Int) {
    var count = UInt64(0)
    var age = Double.greatestFiniteMagnitude
    for kind in kinds {
        count += read[kind]?.count ?? 0
        let seconds = read[kind]?.age ?? -1
        if seconds >= 0 && seconds < age { age = seconds }
    }
    return (count, milliseconds(age))
}

/// How many times the person pressed Escape on the keyboard since the first call, for a live session that
/// stops on two quick presses, and its use of the computer: a count of keys, buttons and wheel steps, how long
/// ago the last one was and whether one is still under way. No key is named, and nothing is sent.
/// `keys` says what the person's keys were seen as, and `sent` what kind of keys this helper sent, both for
/// diagnostics alone. No app is asked for anything, so that none can put this reply off.
/// With `renew`, the session also renews the lease of what it holds, and is told whether that is still held.
/// With `escapesOnly`, for a session whose screen is gone, only the Escapes are counted and nothing listens.
func liveEscapesReply(_ req: Json = [:]) -> Json {
    escapeWatcher.start()
    if req["escapesOnly"] as? Bool == true { return ["escapes": escapeWatcher.keyboardCount] }
    var reply: Json = [:]
    if let lease = liveDragToken(req["renew"]) { reply["held"] = inputOwner.renew(lease) }
    // Read before the keys: an Escape counted here then has its key press in the reading below, or in the next.
    let escapes = escapeWatcher.keyboardCount
    // The keys of one moment, for the counts and for what they were seen as.
    var (read, seen) = keyCount.reading()
    // Every other counter is read once too: the total and the kinds then agree about a press that lands meanwhile.
    for kind in Set(personActionKinds + personScopeKinds.values.flatMap { $0 }) where read[kind] == nil {
        read[kind] = (personCount(kind), secondsSincePerson(kind))
    }
    let actions = personTotal(personActionKinds, read)
    reply.merge([
        "escapes": escapes, "actions": actions.count, "actionAgeMs": actions.ageMs,
        "acting": personActedWithin(personSettle) || personHoldsInput() || personHoldsKey(),
        "scopes": personScopeKinds.mapValues { kinds -> Json in
            let total = personTotal(kinds, read)
            return ["count": total.count, "ageMs": total.ageMs]
        },
    ]) { $1 }
    var keys: Json = ["listener": keyListener.name, "foreign": seen.foreign, "unmarked": seen.unmarked,
                      "unseen": seen.unseen]
    if let since = seen.sinceOwn { keys["sinceOwnMs"] = milliseconds(since) }
    reply["keys"] = keys
    let sent = keysSent.take()
    if !sent.isEmpty { reply["sent"] = sent }
    return reply
}

/// How long the person's own key, button or wheel input has to be over before a live input goes out.
/// It covers the gaps inside one scroll.
private let personSettle = 0.1

/// Whether the person presses, types or scrolls right now, so that the host can wait for the end of it and then send
/// the live input that it held up. `escaped` says that Escape went down a moment ago, which ends such a wait. Nothing
/// is read of any window, and no key is named.
func livePersonReply() -> Json {
    escapeWatcher.start()
    return ["acting": personActedWithin(personSettle) || personHoldsInput() || personHoldsKey(),
            "escaped": escapeWatcher.pressedWithin(1)]
}

/// With `open`, a card of Namzu's own is going up: what the person has done is remembered under a token, and
/// their action revision is told, so that the host can see that nothing happened since its last look. With
/// `token`, a person answered that card: if all they did since is the one press of the answer, it is left out of
/// their actions from now on, and the reply waits briefly for that press to be over, so that the action it allowed
/// is not held up by it.
func answerCardReply(_ req: Json) -> Json {
    if req["open"] as? Bool == true {
        escapeWatcher.start()
        let token = cardAnswers.open()
        return ["token": token, "actionRevision": personActionRevision()]
    }
    guard let token = intOf(req["token"]), cardAnswers.answer(token) else { return ["excused": false] }
    let end = ProcessInfo.processInfo.systemUptime + 0.3
    while personActedWithin(personSettle) || personHoldsInput() || personHoldsKey(),
          ProcessInfo.processInfo.systemUptime < end {
        usleep(20_000)
    }
    return ["excused": true]
}

/// What the host needs to tell whether the person is working in a window: idle milliseconds, Escape
/// presses since the first call, the window in front or the app there that has none, the panel that has the keyboard
/// when that is not the app in front, and the pointer (physical pixels). Nothing is sent to any window.
func presenceReply() -> Json {
    escapeWatcher.start()
    let idle = secondsSincePersonInput()
    var out: Json = [
        "idleMs": idle >= Double(Int.max) / 1000 ? Int(Int32.max) : Int((idle * 1000).rounded()),
        "escapes": escapeWatcher.count,
        "inputRevision": physicalInputRevision(), "actionRevision": personActionRevision(),
    ]
    let front = frontmostPid()
    func named(_ pid: pid_t, window: Int?) -> Json {
        let name = appNames(of: pid).shown
        var app: Json = ["pid": Int(pid), "app": name]
        if let window { app["windowId"] = window }
        if let bundle = fileName(of: pid, besides: name) { app["bundle"] = bundle }
        return app
    }
    if let pid = front {
        if let id = focusedWindowId(pid: pid) {
            out["front"] = named(pid, window: id)
        } else {
            out["windowless"] = named(pid, window: nil)
        }
    }
    if let pid = keyboardPid(), pid != front, front.map({ runsPart(of: $0, pid) }) != true, let id = panelWindowIds(pid).first {
        out["keyboard"] = named(pid, window: id)
    }
    if let here = CGEvent(source: nil)?.location {
        let scale = mainScale()
        out["cursor"] = ["x": Int((here.x * scale).rounded()), "y": Int((here.y * scale).rounded())] as Json
    }
    return out
}

func displaysReply() -> Json {
    var out: [Json] = []
    onMain {
        let screens = NSScreen.screens
        let main = screens.first
        let scale = Double(main?.backingScaleFactor ?? 1)
        let mainHeight = main?.frame.height ?? 0
        for (i, s) in screens.enumerated() {
            let did = (s.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.intValue ?? i
            // Cocoa has a bottom-left origin; the host uses a top-left one, as CGWindowList does.
            let f = s.frame
            let v = s.visibleFrame
            let top = mainHeight - f.maxY
            let vtop = mainHeight - v.maxY
            out.append([
                "id": String(did), "x": Int((f.origin.x * scale).rounded()), "y": Int((top * scale).rounded()),
                "width": Int((f.width * scale).rounded()), "height": Int((f.height * scale).rounded()),
                "workX": Int((v.origin.x * scale).rounded()), "workY": Int((vtop * scale).rounded()),
                "workWidth": Int((v.width * scale).rounded()), "workHeight": Int((v.height * scale).rounded()),
                "scale": Double(s.backingScaleFactor), "primary": i == 0, "name": s.localizedName,
            ])
        }
    }
    return ["displays": out]
}

// MARK: - Element registry (a ref names the control, not one reading of it)

final class ElementRegistry {
    private let lock = NSLock()
    struct Entry {
        let element: AXUIElement
        let title: String
    }

    private var byRuntime: [String: Entry] = [:]
    private var order: [String] = []
    private let cap = 30_000

    func put(_ id: String, _ el: AXUIElement, window: WindowEntry) {
        let id = "\(window.id):\(id)"
        lock.lock(); defer { lock.unlock() }
        if byRuntime[id] == nil { order.append(id) }
        byRuntime[id] = Entry(element: el, title: window.title)
        if order.count > cap {
            let drop = order.prefix(order.count - cap)
            for k in drop { byRuntime.removeValue(forKey: k) }
            order.removeFirst(order.count - cap)
        }
    }

    func get(_ id: String, windowId: Int) -> Entry? {
        let id = "\(windowId):\(id)"
        lock.lock(); defer { lock.unlock() }
        return byRuntime[id]
    }
}

let registry = ElementRegistry()

func runtimeId(_ el: AXUIElement, pid: pid_t) -> String { "\(pid):\(CFHash(el))" }

// MARK: - Reading the tree

struct Fingerprint {
    var runtimeId: String
    var automationId: String
    var role: String
    var nameHash: String
    var parentPath: String
    var ordinal: Int
    var processStart: Double

    var json: Json {
        [
            "runtimeId": runtimeId, "automationId": automationId, "role": role, "nameHash": nameHash,
            "parentPath": parentPath, "ordinal": ordinal, "processStart": processStart,
        ]
    }

    static func from(_ j: Json) -> Fingerprint {
        Fingerprint(
            runtimeId: (j["runtimeId"] as? String) ?? "", automationId: (j["automationId"] as? String) ?? "",
            role: (j["role"] as? String) ?? "", nameHash: (j["nameHash"] as? String) ?? "",
            parentPath: (j["parentPath"] as? String) ?? "", ordinal: intOf(j["ordinal"]) ?? 0,
            processStart: num(j["processStart"]))
    }
}

final class ReadNode {
    var element: AXUIElement
    var parent: Int
    var depth: Int
    var role = ""
    var subrole = ""
    var name = ""
    var identifier = ""
    var rect = CGRect.zero  // points
    var enabled = true
    var focused = false
    var selected: Bool?
    var value: String?
    var toggle: String?
    var expand: String?
    var actions: [String] = []
    var canReveal = false  // offers AXScrollToVisible
    var label: String?  // the text the app says titles an unnamed field
    var childCount: Int?
    var children: [Int] = []
    var fingerprint: Fingerprint?

    init(_ e: AXUIElement, parent: Int, depth: Int) {
        element = e
        self.parent = parent
        self.depth = depth
    }
}

struct Snapshot {
    var revision: Int
    var windowId: Int
    var pid: pid_t
    var nodes: [ReadNode]  // depth-first order
    var total: Int
    var truncated: Bool
    var readMs: Int
    var axRequests: Int // AX reads in the initial window lookup and tree traversal.
    var selectedText: String?
    var app: String
    var title: String
}

func cfString(_ v: CFTypeRef?) -> String? {
    guard let v = v else { return nil }
    if CFGetTypeID(v) == CFStringGetTypeID() { return (v as! String) }
    return nil
}

func cfBool(_ v: CFTypeRef?) -> Bool? {
    guard let v = v else { return nil }
    if CFGetTypeID(v) == CFBooleanGetTypeID() { return CFBooleanGetValue((v as! CFBoolean)) }
    return nil
}

func axPoint(_ v: CFTypeRef?) -> CGPoint? {
    guard let v = v, CFGetTypeID(v) == AXValueGetTypeID() else { return nil }
    var p = CGPoint.zero
    return AXValueGetValue(v as! AXValue, .cgPoint, &p) ? p : nil
}

func axSize(_ v: CFTypeRef?) -> CGSize? {
    guard let v = v, CFGetTypeID(v) == AXValueGetTypeID() else { return nil }
    var s = CGSize.zero
    return AXValueGetValue(v as! AXValue, .cgSize, &s) ? s : nil
}

let batchNames: [String] = [
    kAXRoleAttribute, kAXSubroleAttribute, kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute,
    "AXIdentifier", kAXPositionAttribute, kAXSizeAttribute, kAXEnabledAttribute, kAXFocusedAttribute,
    kAXSelectedAttribute, kAXChildrenAttribute, kAXExpandedAttribute, "AXDisclosing", kAXPlaceholderValueAttribute,
]

let noActionRoles: Set<String> = ["AXStaticText", "AXImage", "AXSplitter", "AXLayoutArea", "AXLayoutItem", "AXUnknown"]
let toggleRoles: Set<String> = ["AXCheckBox", "AXSwitch", "AXToggle", "AXMenuItem", "AXRadioButton"]
let lazyRoles: Set<String> = ["AXMenuBarItem", "AXMenuItem"]

func isSettable(_ el: AXUIElement, _ name: String) -> Bool {
    var s: DarwinBoolean = false
    return AXUIElementIsAttributeSettable(el, name as CFString, &s) == .success && s.boolValue
}

struct AXRead {
    private(set) var requests = 0

    mutating func attribute(_ el: AXUIElement, _ name: String) -> CFTypeRef? {
        requests += 1
        return attr(el, name)
    }

    mutating func attributes(_ el: AXUIElement, _ names: [String], fallback: Bool = false) -> [CFTypeRef?] {
        requests += 1
        var raw: CFArray?
        let error = AXUIElementCopyMultipleAttributeValues(
            el, names as CFArray, AXCopyMultipleAttributeOptions(rawValue: 0), &raw)
        if fallback, error != .success || raw == nil {
            return names.map { attribute(el, $0) }
        }
        var values: [CFTypeRef?] = Array(repeating: nil, count: names.count)
        if error == .success, let arr = raw as? [AnyObject] {
            for (i, v) in arr.enumerated() where i < values.count {
                let ref = v as CFTypeRef
                // A missing attribute comes back as an AXValue of type .axError.
                if CFGetTypeID(ref) == AXValueGetTypeID(), AXValueGetType(ref as! AXValue) == .axError { continue }
                values[i] = ref
            }
        }
        return values
    }

    mutating func windowId(_ el: CFTypeRef) -> Int? {
        requests += 1
        return nativeWindowId(el)
    }

    mutating func actions(_ el: AXUIElement) -> [String] {
        requests += 1
        var names: CFArray?
        guard AXUIElementCopyActionNames(el, &names) == .success else { return [] }
        return (names as? [String]) ?? []
    }

    mutating func settable(_ el: AXUIElement, _ name: String) -> Bool {
        requests += 1
        return isSettable(el, name)
    }
}

let valueActionRolesWithoutSettable: Set<String> = ["AXCheckBox", "AXRadioButton", "AXSwitch"]

func needsValueProbe(role: String, actions: [String]) -> Bool {
    !actions.contains("value") && !valueActionRolesWithoutSettable.contains(role)
}

func offersSelection(role: String, selected: Bool?, probe: () -> Bool) -> Bool {
    role == "AXRadioButton" || role == "AXTab" ||
        (selected != nil && (role == "AXRow" || probe()))
}

func nodeValue(_ value: CFTypeRef?) -> String? {
    guard let value = value else { return nil }
    if let text = cfString(value) { return text }
    if CFGetTypeID(value) == CFNumberGetTypeID() { return (value as! NSNumber).stringValue }
    if let on = cfBool(value) { return on ? "1" : "0" }
    return nil
}

func nodeName(role: String, title: String, desc: String, placeholder: String, value: String?) -> String {
    if !title.isEmpty { return title }
    if !desc.isEmpty { return desc }
    if role == "AXStaticText" { return value ?? "" }
    return placeholder
}

func readNode(_ node: ReadNode, expandChildren: Bool, ax: inout AXRead) -> [AXUIElement] {
    let el = node.element
    let values = ax.attributes(el, batchNames)
    node.role = cfString(values[0]) ?? ""
    node.subrole = cfString(values[1]) ?? ""
    let title = cfString(values[2]) ?? ""
    let desc = cfString(values[3]) ?? ""
    let placeholder = cfString(values[14]) ?? ""
    node.identifier = cfString(values[5]) ?? ""
    let valueText = nodeValue(values[4])
    node.name = nodeName(role: node.role, title: title, desc: desc, placeholder: placeholder, value: valueText)
    if let p = axPoint(values[6]), let s = axSize(values[7]) { node.rect = CGRect(origin: p, size: s) }
    // An unnamed field can still say which text titles it.
    if node.name.isEmpty, ["AXTextField", "AXTextArea", "AXComboBox"].contains(node.role),
       let titled = ax.attribute(el, "AXTitleUIElement"), CFGetTypeID(titled) == AXUIElementGetTypeID() {
        let text = titled as! AXUIElement
        let said = cfString(ax.attribute(text, kAXValueAttribute as String))
            ?? cfString(ax.attribute(text, kAXTitleAttribute as String))
        if let said = said?.trimmingCharacters(in: .whitespacesAndNewlines), !said.isEmpty { node.label = said }
    }
    node.enabled = cfBool(values[8]) ?? true
    node.focused = cfBool(values[9]) ?? false
    node.selected = cfBool(values[10])
    if toggleRoles.contains(node.role), node.role != "AXMenuItem" || node.subrole == "AXMenuItemMarkChar" {
        if let v = values[4] {
            let n = (v as? NSNumber)?.intValue ?? -1
            node.toggle = n == 0 ? "off" : (n == 1 ? "on" : (n == 2 ? "mixed" : nil))
        }
    } else if node.role == "AXCheckBox" {
        node.toggle = nil
    }
    if node.toggle == nil, let v = valueText, node.role != "AXStaticText" {
        node.value = String(v.prefix(2000))
    }
    if let e = cfBool(values[12]) ?? cfBool(values[13]) { node.expand = e ? "expanded" : "collapsed" }

    if !noActionRoles.contains(node.role) {
        let list = ax.actions(el)
        if list.contains("AXPress") || list.contains("AXOpen") || list.contains("AXConfirm") || list.contains("AXPick") {
            node.actions.append("invoke")
        }
        if list.contains("AXIncrement") || list.contains("AXDecrement") { node.actions.append("value") }
        if needsValueProbe(role: node.role, actions: node.actions), ax.settable(el, kAXValueAttribute as String) {
            node.actions.append("value")
        }
        if node.toggle != nil, !node.actions.contains("toggle") { node.actions.append("toggle") }
        if node.expand != nil || node.role == "AXDisclosureTriangle" {
            if !node.actions.contains("expandCollapse") { node.actions.append("expandCollapse") }
        }
        if offersSelection(role: node.role, selected: node.selected, probe: { ax.settable(el, kAXSelectedAttribute as String) }) {
            node.actions.append("selectionItem")
        }
        if node.role == "AXScrollArea" || node.role == "AXScrollBar" { node.actions.append("scroll") }
        node.canReveal = list.contains("AXScrollToVisible")
    }

    var kids: [AXUIElement] = []
    if let arr = values[11], CFGetTypeID(arr) == CFArrayGetTypeID() {
        kids = (arr as! [AnyObject]).map { $0 as! AXUIElement }
    }
    node.childCount = kids.count
    if node.role == "AXMenuBar" || node.role == "AXMenu" || node.role == "AXMenuBarItem" || node.role == "AXMenuItem" {
        // Menus have their children listed when asked for, as a window's do.
    }
    if lazyRoles.contains(node.role) && !expandChildren { return [] }
    return kids
}

/// Form sibling ordinals in one pass so wide tables and long lists do not rehash each preceding sibling.
func fingerprintsFor(_ nodes: [ReadNode], pid: pid_t, processStart: Double) -> [Fingerprint] {
    let nameHashes = nodes.map { fnv($0.name) }
    let pathParts = nodes.indices.map { "\(nodes[$0].role)|\(nameHashes[$0])" }
    var siblings: [Int: [String: Int]] = [:]
    return nodes.indices.map { i in
        let n = nodes[i]
        var chain: [String] = []
        var p = n.parent
        while p >= 0 && chain.count < 8 {
            chain.append(pathParts[p])
            p = nodes[p].parent
        }
        let ordinal = n.parent >= 0 ? siblings[n.parent]?[pathParts[i]] ?? 0 : 0
        if n.parent >= 0 { siblings[n.parent, default: [:]][pathParts[i]] = ordinal + 1 }
        return Fingerprint(
            runtimeId: runtimeId(n.element, pid: pid), automationId: n.identifier, role: n.role,
            nameHash: nameHashes[i], parentPath: chain.reversed().joined(separator: "/"),
            ordinal: ordinal, processStart: processStart)
    }
}

// Indexes exist to resolve old node numbers. Every snapshot reads the live AX tree.
struct SnapshotIndex {
    let revision: Int
    let pid: pid_t
    let title: String
    let fingerprints: [Fingerprint?]

    init(_ snapshot: Snapshot) {
        revision = snapshot.revision
        pid = snapshot.pid
        title = snapshot.title
        fingerprints = snapshot.nodes.map { $0.fingerprint }
    }
}

final class SnapshotCache {
    private let lock = NSLock()
    private var byWindow: [Int: SnapshotIndex] = [:]
    private var invalidatedThrough: [Int: Int] = [:]
    private var revision = 0

    func nextRevision() -> Int {
        lock.lock(); defer { lock.unlock() }
        revision += 1
        return revision
    }

    func put(_ s: Snapshot) {
        let index = SnapshotIndex(s)
        lock.lock(); defer { lock.unlock() }
        let latest = max(byWindow[s.windowId]?.revision ?? 0, invalidatedThrough[s.windowId] ?? 0)
        guard latest < s.revision else { return }
        byWindow[s.windowId] = index
        invalidatedThrough.removeValue(forKey: s.windowId)
    }

    func invalidate(_ windowId: Int) {
        lock.lock(); defer { lock.unlock() }
        byWindow.removeValue(forKey: windowId)
        invalidatedThrough[windowId] = revision
    }

    func get(_ w: Int) -> SnapshotIndex? {
        lock.lock(); defer { lock.unlock() }
        return byWindow[w]
    }
}

let snapshots = SnapshotCache()

func nativeWindowId(_ value: CFTypeRef?) -> Int? {
    guard let value = value, CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
    var id: CGWindowID = 0
    return _AXUIElementGetWindow(value as! AXUIElement, &id) == .success && id != 0 ? Int(id) : nil
}

func findAXWindow(_ entry: WindowEntry, app: AXUIElement, ax: inout AXRead, preferFocused: Bool)
    -> (element: AXUIElement?, count: Int)
{
    if preferFocused, let focused = ax.attribute(app, kAXFocusedWindowAttribute as String),
       ax.windowId(focused) == entry.id {
        return ((focused as! AXUIElement), -1)
    }
    guard let list = ax.attribute(app, kAXWindowsAttribute as String), CFGetTypeID(list) == CFArrayGetTypeID() else {
        return (nil, -1)
    }
    let all = (list as! [AnyObject]).compactMap { value -> AXUIElement? in
        guard CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
        return (value as! AXUIElement)
    }
    var unidentified: [AXUIElement] = []
    for el in all {
        if let id = ax.windowId(el) {
            if id == entry.id { return (el, all.count) }
        } else {
            unidentified.append(el)
        }
    }

    // Geometry is a fallback only when AX did not provide an ID. Read title in the same request.
    var matches: [(AXUIElement, String)] = []
    for el in unidentified {
        let values = ax.attributes(el, [kAXPositionAttribute, kAXSizeAttribute, kAXTitleAttribute], fallback: true)
        guard let p = axPoint(values[0]), let s = axSize(values[1]) else { continue }
        if abs(p.x - entry.bounds.origin.x) < 2 && abs(p.y - entry.bounds.origin.y) < 2 &&
            abs(s.width - entry.bounds.width) < 2 && abs(s.height - entry.bounds.height) < 2 {
            matches.append((el, cfString(values[2]) ?? ""))
        }
    }
    if matches.count == 1 { return (matches[0].0, all.count) }
    if !entry.title.isEmpty {
        let titled = matches.filter { $0.1 == entry.title }
        if titled.count == 1 { return (titled[0].0, all.count) }
    }
    return (nil, all.count)
}

func axWindowElement(_ entry: WindowEntry) -> AXUIElement? {
    var ax = AXRead()
    return findAXWindow(entry, app: appElement(entry.pid), ax: &ax, preferFocused: false).element
}

func entryFor(windowId: Int) throws -> WindowEntry {
    if let e = listWindowEntries().first(where: { $0.id == windowId }) { return e }
    throw HelperError(code: "window_gone", message: "that window is not on screen any more; list the windows again (a minimized window, or one on another desktop, is brought back with focus_window)")
}

/// Accessibility is needed for any other app's windows; reading this helper's own windows needs none,
/// which is what lets the helper test itself before the person has granted anything.
func requireAccessibility(pid: pid_t? = nil) throws {
    if let p = pid, p == ProcessInfo.processInfo.processIdentifier { return }
    if !AXIsProcessTrusted() {
        let name = (Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as? String) ?? "Namzu Computer Use"
        throw HelperError(
            code: "accessibility_denied",
            message: "\(accessibilityPaneName()) is off for \(name). Open System Settings > Privacy & Security > \(accessibilityPaneName()) and turn on \"\(name)\", then try again.")
    }
}

// MARK: - Controls scrolled out of sight

/// Whether a control at `rect` shows nowhere and there is a way to bring it: it misses the window or a scrolling area
/// it lies in (`views`), and it lies in one or offers to be scrolled to (`offers`). One with no size is out of sight
/// only where both hold, as web pages give what they have scrolled past.
func scrolledAway(_ rect: CGRect, window: CGRect, views: [CGRect], offers: Bool) -> Bool {
    if rect.width <= 0 || rect.height <= 0 { return offers && !views.isEmpty }
    return (offers || !views.isEmpty) && (!rect.intersects(window) || views.contains { !rect.intersects($0) })
}

/// Where a scroll bar stands, from 0 to 1, to put `target` in the middle of `view`, whose whole content is `content`.
/// Nil along an axis where the target shows in full or nothing can scroll.
func scrollValues(target: CGRect, view: CGRect, content: CGRect) -> (x: Double?, y: Double?) {
    func value(_ low: CGFloat, _ high: CGFloat, _ from: CGFloat, _ to: CGFloat, _ start: CGFloat, _ length: CGFloat)
        -> Double? {
        let room = length - (to - from)
        if low >= from && high <= to { return nil }
        guard room >= 1 else { return nil }
        return Double(min(1, max(0, (from - start + (low + high) / 2 - (from + to) / 2) / room)))
    }
    return (value(target.minX, target.maxX, view.minX, view.maxX, content.minX, content.width),
            value(target.minY, target.maxY, view.minY, view.maxY, content.minY, content.height))
}

/// `above`: the scrolling areas around the first node, where the read starts below the window.
private func markScrolledAway(_ nodes: [ReadNode], window: CGRect, above: [CGRect]) {
    // Depth-first order: a parent's areas are known before its children ask.
    var views = [[CGRect]](repeating: above, count: nodes.count)
    for (i, node) in nodes.enumerated() {
        if node.parent >= 0, node.parent < i {
            let parent = nodes[node.parent]
            views[i] = views[node.parent]
            if parent.role == "AXScrollArea", parent.rect.width > 0, parent.rect.height > 0 { views[i].append(parent.rect) }
        }
        // A text field can be focused even where it offers no action of its own.
        guard node.actions.contains(where: { $0 != "scroll" }) ||
                  ["AXTextField", "AXTextArea", "AXComboBox"].contains(node.role),
              scrolledAway(node.rect, window: window, views: views[i], offers: node.canReveal) else { continue }
        node.actions.append("scrollIntoView")
    }
}

private func axFrame(_ el: AXUIElement) -> CGRect? {
    guard let point = axPoint(attr(el, kAXPositionAttribute as String)),
          let size = axSize(attr(el, kAXSizeAttribute as String)) else { return nil }
    return CGRect(origin: point, size: size)
}

/// The scrolling areas a control lies in, the nearest first.
private func scrollAreas(of el: AXUIElement) -> [AXUIElement] {
    var node = el, areas: [AXUIElement] = []
    for _ in 0..<40 {
        guard let parent = attr(node, kAXParentAttribute as String), CFGetTypeID(parent) == AXUIElementGetTypeID()
        else { break }
        node = parent as! AXUIElement
        let role = cfString(attr(node, kAXRoleAttribute as String))
        if role == "AXScrollArea" { areas.append(node) }
        if role == "AXWindow" || role == "AXApplication" { break }
    }
    return areas
}

/// Whether the control shows in the window and in every scrolling area it lies in; nil where it says no place.
private func inSight(_ el: AXUIElement, window: CGRect) -> Bool? {
    guard let rect = axFrame(el) else { return nil }
    guard rect.width > 0, rect.height > 0 else { return false }
    if !rect.intersects(window) { return false }
    for area in scrollAreas(of: el) {
        guard let view = axFrame(area) else { return nil }
        if !rect.intersects(view) { return false }
    }
    return true
}

/// Brings a control that is scrolled out of sight into view: by the app's own action where it offers one, else by
/// setting the bars of the areas it lies in. Nothing moves the pointer.
private func reveal(_ el: AXUIElement, window: CGRect) throws -> AXError {
    let asked = try perform(el, "AXScrollToVisible")
    if outcomeUnknown(asked) || (asked == .success && inSight(el, window: window) != false) { return asked }
    var moved = false
    for area in scrollAreas(of: el) {
        guard let target = axFrame(el), let view = axFrame(area), let held = attr(area, "AXContents") as? [AnyObject]
        else { continue }
        // Usually one document; an area that lists its rows themselves is as large as they and the target reach.
        let content = (held.prefix(32) + held.suffix(1))
            .compactMap { CFGetTypeID($0) == AXUIElementGetTypeID() ? axFrame($0 as! AXUIElement) : nil }
            .reduce(target.union(view)) { $0.union($1) }
        let values = scrollValues(target: target, view: view, content: content)
        for (name, value) in [(kAXHorizontalScrollBarAttribute, values.x), (kAXVerticalScrollBarAttribute, values.y)] {
            guard let value, let bar = attr(area, name as String), CFGetTypeID(bar) == AXUIElementGetTypeID()
            else { continue }
            let set = try change(bar as! AXUIElement, kAXValueAttribute, NSNumber(value: value))
            if set == .success { moved = true } else if outcomeUnknown(set) { return set }
        }
    }
    return moved ? .success : asked
}

func readTree(
    rootElement: AXUIElement, windowRoot: AXUIElement, entry: WindowEntry, app: AXUIElement, ax: inout AXRead,
    maxNodes: Int, maxDepth: Int, deadline: Date, includeMenuBar: Bool, drillRoot: Bool
) -> Snapshot {
    let started = Date()
    let revision = snapshots.nextRevision()
    let processStart = procInfo.start(entry.pid)
    var nodes: [ReadNode] = []
    let root = ReadNode(rootElement, parent: -1, depth: 0)
    nodes.append(root)
    var queue: [Int] = [0]
    var head = 0
    var truncated = false
    var expandedRoot = false
    while head < queue.count {
        let i = queue[head]; head += 1
        if Date() > deadline { truncated = true; break }
        let node = nodes[i]
        let kids = readNode(node, expandChildren: drillRoot && !expandedRoot, ax: &ax)
        if i == 0 { expandedRoot = true }
        if node.depth >= maxDepth { if !kids.isEmpty { truncated = true }; continue }
        for k in kids {
            if nodes.count >= maxNodes { truncated = true; break }
            let child = ReadNode(k, parent: i, depth: node.depth + 1)
            nodes.append(child)
            node.children.append(nodes.count - 1)
            queue.append(nodes.count - 1)
        }
    }
    // The nodes that were queued but never read (a cut) still need their own facts.
    if head < queue.count {
        for j in head..<queue.count where nodes[j].role.isEmpty {
            if Date() > deadline.addingTimeInterval(1.5) { break }
            _ = readNode(nodes[j], expandChildren: false, ax: &ax)
        }
    }
    if includeMenuBar, !truncated || nodes.count < maxNodes {
        if let mb = ax.attribute(app, kAXMenuBarAttribute as String) {
            let bar = ReadNode(mb as! AXUIElement, parent: 0, depth: 1)
            let kids = readNode(bar, expandChildren: true, ax: &ax)
            nodes.append(bar)
            nodes[0].children.append(nodes.count - 1)
            let barIndex = nodes.count - 1
            for k in kids {
                if nodes.count >= maxNodes + 40 { break }
                let item = ReadNode(k, parent: barIndex, depth: 2)
                _ = readNode(item, expandChildren: false, ax: &ax)
                nodes.append(item)
                nodes[barIndex].children.append(nodes.count - 1)
            }
        }
    }
    // Depth-first order, so a node's index is its place in reading order.
    var order: [Int] = []
    func walk(_ i: Int) {
        order.append(i)
        for c in nodes[i].children { walk(c) }
    }
    walk(0)
    var remap = [Int: Int]()
    for (n, old) in order.enumerated() { remap[old] = n }
    var sorted: [ReadNode] = []
    for old in order {
        let n = nodes[old]
        n.parent = n.parent < 0 ? -1 : (remap[n.parent] ?? -1)
        n.children = n.children.compactMap { remap[$0] }
        sorted.append(n)
    }
    markScrolledAway(sorted, window: entry.bounds,
                     above: CFEqual(rootElement, windowRoot) ? [] : scrollAreas(of: rootElement).compactMap(axFrame))
    for (i, fp) in fingerprintsFor(sorted, pid: entry.pid, processStart: processStart).enumerated() {
        sorted[i].fingerprint = fp
        registry.put(fp.runtimeId, sorted[i].element, window: entry)
    }
    var hidden = 0
    for n in sorted where n.children.isEmpty { hidden += n.childCount ?? 0 }
    var selectedText: String?
    if let focused = ax.attribute(app, kAXFocusedUIElementAttribute as String),
       CFGetTypeID(focused) == AXUIElementGetTypeID() {
        let focusedEl = focused as! AXUIElement
        if let window = ax.attribute(focusedEl, kAXWindowAttribute as String),
           CFGetTypeID(window) == AXUIElementGetTypeID(),
           ax.windowId(window).map({ $0 == entry.id }) ?? CFEqual(window, windowRoot),
           let text = cfString(ax.attribute(focusedEl, kAXSelectedTextAttribute as String)), !text.isEmpty {
            selectedText = String(text.prefix(2000))
        }
    }
    return Snapshot(
        revision: revision, windowId: entry.id, pid: entry.pid, nodes: sorted,
        total: sorted.count + hidden, truncated: truncated,
        readMs: Int(Date().timeIntervalSince(started) * 1000), axRequests: ax.requests,
        selectedText: selectedText, app: entry.owner, title: entry.title)
}

func nodeJson(_ n: ReadNode, index: Int, scale: Double, window: CGRect) -> Json {
    var j: Json = [
        "index": index, "parent": n.parent, "depth": n.depth, "role": n.role,
        "rect": [
            Int((n.rect.origin.x * scale).rounded()), Int((n.rect.origin.y * scale).rounded()),
            Int((n.rect.width * scale).rounded()), Int((n.rect.height * scale).rounded()),
        ],
        "enabled": n.enabled,
        "offscreen": n.rect.width <= 0 || n.rect.height <= 0 || !n.rect.intersects(window),
        "focused": n.focused, "actions": n.actions,
    ]
    if !n.name.isEmpty { j["name"] = String(n.name.prefix(400)) }
    if let l = n.label { j["label"] = String(l.prefix(400)) }
    if !n.identifier.isEmpty { j["automationId"] = n.identifier }
    if !n.subrole.isEmpty { j["className"] = n.subrole }
    if let v = n.value { j["value"] = v }
    if let t = n.toggle { j["toggle"] = t }
    if let e = n.expand { j["expand"] = e }
    if let s = n.selected { j["selected"] = s }
    if n.children.isEmpty, let c = n.childCount, c > 0 { j["childCount"] = c }
    return j
}

func snapshotReply(_ req: Json) throws -> Json {
    guard let windowId = intOf(req["hwnd"]) else { throw HelperError(code: "bad_request", message: "hwnd is required") }
    let entry = try entryFor(windowId: windowId)
    try requireAccessibility(pid: entry.pid)
    let allowChromium = (req["allowChromium"] as? Bool) == true
    let app = appElement(entry.pid)
    if procInfo.isChromium(entry.pid) {
        if !allowChromium {
            throw HelperError(
                code: "chromium_not_activated",
                message: "\(entry.owner) is a Chromium or Electron app; reading it switches its accessibility on for the rest of the session. Ask again with allowChromium.")
        }
        procInfo.activateChromium(entry.pid, app: app)
    }
    var ax = AXRead()
    let found = findAXWindow(entry, app: app, ax: &ax, preferFocused: frontmostPid() == entry.pid)
    guard let windowElement = found.element else {
        throw HelperError(
            code: "no_ax_window",
            message: "\(entry.owner) did not expose that window to accessibility (\(found.count) windows)")
    }
    let maxNodes = max(1, intOf(req["maxNodes"]) ?? 400)
    let maxDepth = max(1, intOf(req["maxDepth"]) ?? 12)
    let timeoutMs = max(200, intOf(req["timeoutMs"]) ?? 8000)
    let deadline = Date().addingTimeInterval(Double(timeoutMs) / 1000.0 * 0.85)
    let skeleton = (req["skeleton"] as? Bool) == true
    var rootEl = windowElement
    var drill = false
    var includeMenu = !skeleton
    if let rootFp = req["root"] as? Json {
        let fp = Fingerprint.from(rootFp)
        guard let el = try locate(fp, entry: entry, allowFresh: false).element else {
            throw HelperError(code: "not_found", message: "the region is no longer in the window")
        }
        rootEl = el
        drill = true
        includeMenu = false
    }
    let snap = readTree(
        rootElement: rootEl, windowRoot: windowElement, entry: entry, app: app, ax: &ax,
        maxNodes: skeleton ? min(maxNodes, 60) : maxNodes, maxDepth: skeleton ? 2 : maxDepth, deadline: deadline,
        includeMenuBar: includeMenu, drillRoot: drill)
    if !drill { snapshots.put(snap) }
    let scale = mainScale()
    var nodes: [Json] = []
    for (i, n) in snap.nodes.enumerated() {
        var j = nodeJson(n, index: i, scale: scale, window: entry.bounds)
        if let fp = n.fingerprint { j["fp"] = fp.json }
        nodes.append(j)
    }
    var reply: Json = [
        "rev": snap.revision, "nodes": nodes, "total": snap.total, "truncated": snap.truncated,
        "skeleton": skeleton, "readMs": snap.readMs, "axRequests": snap.axRequests, "app": snap.app, "title": snap.title, "pid": Int(snap.pid),
    ]
    if let t = snap.selectedText { reply["selectedText"] = t }
    if let bundle = fileName(of: snap.pid, besides: snap.app) { reply["bundle"] = bundle }
    return reply
}

// MARK: - Finding a control again

struct Located {
    var element: AXUIElement?
    var via: String
    var code: String?
    var candidates: Int?
    var index: Int?
    var revision: Int?
}

func matchesLiveReference(_ el: AXUIElement, fp: Fingerprint, entry: WindowEntry, allowAppMenu: Bool) -> Bool {
    var ax = AXRead()
    let values = ax.attributes(el, [
        kAXRoleAttribute, kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute,
        kAXPlaceholderValueAttribute, "AXIdentifier", kAXWindowAttribute,
    ], fallback: true)
    guard let role = cfString(values[0]), !role.isEmpty, role == fp.role else { return false }
    let title = cfString(values[1]) ?? ""
    let desc = cfString(values[2]) ?? ""
    let placeholder = cfString(values[4]) ?? ""
    let name = nodeName(role: role, title: title, desc: desc, placeholder: placeholder, value: nodeValue(values[3]))
    guard fnv(name) == fp.nameHash, (cfString(values[5]) ?? "") == fp.automationId else { return false }
    if let id = nativeWindowId(values[6]) ?? nativeWindowId(el) { return id == entry.id }
    // App menus are deliberately attached to a window snapshot even though they have no AXWindow.
    // Reading a menu subtree is harmless, but acting through an app's menu requires that window in front.
    if role.hasPrefix("AXMenu") { return allowAppMenu || isVerifiedKeyboardWindow(entry.id, entry.pid) }
    // Some AX responders do not return a CGWindowID. Check the live AXWindow against
    // the uniquely resolved root, rather than trusting the runtime ID of the control.
    guard let window = values[6], CFGetTypeID(window) == AXUIElementGetTypeID(),
          let expected = axWindowElement(entry) else { return false }
    return CFEqual(window, expected)
}

func locate(_ fp: Fingerprint, entry: WindowEntry, allowFresh: Bool) throws -> Located {
    if fp.processStart != 0, procInfo.start(entry.pid) != fp.processStart {
        return Located(element: nil, via: "", code: "not_found", candidates: nil, index: nil, revision: nil)
    }
    if let cached = registry.get(fp.runtimeId, windowId: entry.id) {
        guard cached.title == entry.title else {
            return Located(element: nil, via: "", code: "not_found", candidates: nil, index: nil, revision: nil)
        }
        if matchesLiveReference(cached.element, fp: fp, entry: entry, allowAppMenu: !allowFresh) {
            return Located(element: cached.element, via: "runtimeId", code: nil, candidates: nil, index: nil, revision: nil)
        }
    }
    guard allowFresh else {
        return Located(element: nil, via: "", code: "not_found", candidates: nil, index: nil, revision: nil)
    }
    let app = appElement(entry.pid)
    var ax = AXRead()
    guard let win = findAXWindow(entry, app: app, ax: &ax, preferFocused: frontmostPid() == entry.pid).element else {
        return Located(element: nil, via: "", code: "not_found", candidates: nil, index: nil, revision: nil)
    }
    let snap = readTree(
        rootElement: win, windowRoot: win, entry: entry, app: app, ax: &ax,
        maxNodes: 3000, maxDepth: 16, deadline: Date().addingTimeInterval(6), includeMenuBar: true, drillRoot: false)
    snapshots.put(snap)
    func result(_ idx: [Int], _ via: String) -> Located? {
        if idx.count == 1 {
            return Located(
                element: snap.nodes[idx[0]].element, via: via, code: nil, candidates: nil, index: idx[0], revision: snap.revision)
        }
        return nil
    }
    if !fp.automationId.isEmpty {
        let c = snap.nodes.indices.filter { snap.nodes[$0].fingerprint?.automationId == fp.automationId && snap.nodes[$0].role == fp.role }
        if let r = result(c, "automationId") { return r }
        if c.count > 1 {
            let byName = c.filter { snap.nodes[$0].fingerprint?.nameHash == fp.nameHash }
            if let r = result(byName, "automationId") { return r }
            return Located(element: nil, via: "", code: "ambiguous", candidates: c.count, index: nil, revision: snap.revision)
        }
    }
    var c = snap.nodes.indices.filter { snap.nodes[$0].role == fp.role && snap.nodes[$0].fingerprint?.nameHash == fp.nameHash }
    if let r = result(c, "name") { return r }
    if c.count > 1 {
        let byPath = c.filter { snap.nodes[$0].fingerprint?.parentPath == fp.parentPath }
        if let r = result(byPath, "name") { return r }
        if !byPath.isEmpty { c = byPath }
        let byOrd = c.filter { snap.nodes[$0].fingerprint?.ordinal == fp.ordinal && snap.nodes[$0].fingerprint?.parentPath == fp.parentPath }
        if let r = result(byOrd, "name") { return r }
        return Located(element: nil, via: "", code: "ambiguous", candidates: c.count, index: nil, revision: snap.revision)
    }
    return Located(element: nil, via: "", code: "not_found", candidates: nil, index: nil, revision: snap.revision)
}

func fingerprintFromRequest(_ req: Json) throws -> (Fingerprint, WindowEntry) {
    guard let windowId = intOf(req["hwnd"]) else { throw HelperError(code: "bad_request", message: "hwnd is required") }
    let entry = try entryFor(windowId: windowId)
    if let f = req["fingerprint"] as? Json { return (Fingerprint.from(f), entry) }
    if let index = intOf(req["index"]) {
        guard let snap = snapshots.get(windowId), snap.pid == entry.pid, snap.title == entry.title,
              index >= 0, index < snap.fingerprints.count,
              let fp = snap.fingerprints[index] else {
            throw HelperError(code: "stale_snapshot", message: "that read of the window is gone; take a new snapshot")
        }
        if let rev = intOf(req["rev"]), rev != snap.revision {
            throw HelperError(code: "stale_snapshot", message: "the window was read again since that snapshot")
        }
        return (fp, entry)
    }
    throw HelperError(code: "bad_request", message: "index or fingerprint is required")
}

func identityReply(_ req: Json) throws -> Json {
    let (fp, _) = try fingerprintFromRequest(req)
    return ["fingerprint": fp.json]
}

func resolveReply(_ req: Json) throws -> Json {
    guard let windowId = intOf(req["hwnd"]), let fpj = req["fingerprint"] as? Json else {
        throw HelperError(code: "bad_request", message: "hwnd and fingerprint are required")
    }
    let entry = try entryFor(windowId: windowId)
    try requireAccessibility(pid: entry.pid)
    let loc = try locate(Fingerprint.from(fpj), entry: entry, allowFresh: true)
    if loc.element != nil {
        // A runtime-id hit did not read the window; the index is in the latest read when there is one.
        var idx = loc.index
        var rev = loc.revision
        if idx == nil, let snap = snapshots.get(windowId), snap.pid == entry.pid, snap.title == entry.title {
            let rid = Fingerprint.from(fpj).runtimeId
            idx = snap.fingerprints.firstIndex { $0?.runtimeId == rid }
            rev = snap.revision
        }
        return ["found": true, "index": idx ?? -1, "via": loc.via, "rev": rev ?? 0]
    }
    var r: Json = ["found": false, "code": loc.code ?? "not_found"]
    if let c = loc.candidates { r["candidates"] = c }
    return r
}

// MARK: - Acting

/// A press or another action of a control. With `change` and `bringForward` below and the owner's posts, all the
/// helper does to the Mac and to another app; each passes the owner's gate, and throws what the gate refuses.
func perform(_ el: AXUIElement, _ action: String) throws -> AXError {
    try inputOwner.act { AXUIElementPerformAction(el, action as CFString) }
}

/// A change of one attribute of an app or a control: text put into a field, a selection, the focus.
func change(_ el: AXUIElement, _ attribute: String, _ value: CFTypeRef) throws -> AXError {
    try inputOwner.act { AXUIElementSetAttributeValue(el, attribute as CFString, value) }
}

/// Brings an app to the front. The gate is asked on the main thread, right before, so that a wait for that
/// thread is never acted on late. False where the request was not sent.
@discardableResult
private func bringForward(_ pid: pid_t, _ options: NSApplication.ActivationOptions = []) throws -> Bool {
    let ticket = inputOwner.current
    return try onMain {
        try inputOwner.with(ticket) {
            guard let app = NSRunningApplication(processIdentifier: pid) else { return false }
            return try inputOwner.act { app.activate(options: options) }
        }
    }
}

func readState(_ el: AXUIElement) -> String {
    if let v = attr(el, kAXValueAttribute as String) {
        if let s = cfString(v) { return s }
        if let n = v as? NSNumber { return n.stringValue }
    }
    if let e = cfBool(attr(el, kAXExpandedAttribute as String)) { return e ? "expanded" : "collapsed" }
    if let s = cfBool(attr(el, kAXSelectedAttribute as String)) { return s ? "selected" : "not selected" }
    return ""
}

func axErrorText(_ e: AXError) -> String {
    switch e {
    case .success: return "ok"
    case .apiDisabled: return "\(accessibilityPaneName()) is off for this helper"
    case .actionUnsupported: return "the control does not offer that action"
    case .attributeUnsupported: return "the control does not have that property"
    case .cannotComplete: return "the app did not answer in time"
    case .invalidUIElement: return "the control is gone"
    case .notImplemented: return "the app does not implement accessibility for this control"
    case .noValue: return "the control has no value"
    default: return "accessibility error \(e.rawValue)"
    }
}

/// Whether an action or a change the app answered with `error` may still have taken effect. Only an answer that says
/// the app did not do it is proof: a late one (it can be busy with the dialog the press opened) or an unclear one is not.
func outcomeUnknown(_ error: AXError) -> Bool {
    switch error {
    case .success, .actionUnsupported, .attributeUnsupported, .invalidUIElement, .notImplemented, .illegalArgument,
         .apiDisabled, .noValue: return false
    default: return true
    }
}

/// "Press" a control that is not a button: AXPress, else the action it offers instead (AXOpen, AXConfirm, AXPick),
/// else select it (the items of a file panel's columns take only that). A press the app may have taken is followed by
/// none of these.
func pressLike(_ el: AXUIElement) throws -> AXError {
    // Asked before the press, which can change what the control offers.
    var names: CFArray?
    let offered = AXUIElementCopyActionNames(el, &names) == .success ? (names as? [String]) : nil
    var err = try perform(el, "AXPress")
    if err == .success || err == .cannotComplete { return err }
    // An unclear answer of a control that offers no press at all is no press.
    if outcomeUnknown(err), offered?.contains("AXPress") != false { return err }
    for alt in ["AXOpen", "AXConfirm", "AXPick"] where offered?.contains(alt) == true {
        err = try perform(el, alt)
        if err == .success || outcomeUnknown(err) { return err }
    }
    if isSettable(el, kAXSelectedAttribute as String) {
        return try change(el, kAXSelectedAttribute, kCFBooleanTrue)
    }
    // A list or column takes its selection as a whole: the items it lists are the "selected children".
    if let parentRef = attr(el, kAXParentAttribute as String), CFGetTypeID(parentRef) == AXUIElementGetTypeID() {
        let parent = parentRef as! AXUIElement
        if isSettable(parent, "AXSelectedChildren") {
            return try change(parent, "AXSelectedChildren", [el] as CFArray)
        }
    }
    return err
}

/// A control can move or be rebuilt after a snapshot. Read its current center
/// in global screen points before pressing it, since the press can remove it.
/// Missing or obscured geometry only suppresses the visual cue.
func foregroundControlPoint(_ el: AXUIElement, in entry: WindowEntry) -> CGPoint? {
    var ax = AXRead()
    let values = ax.attributes(el, [kAXPositionAttribute, kAXSizeAttribute])
    guard let position = axPoint(values[0]), let size = axSize(values[1]),
          size.width > 0, size.height > 0 else { return nil }
    let point = CGPoint(x: position.x + size.width / 2, y: position.y + size.height / 2)
    guard point.x.isFinite, point.y.isFinite, entry.bounds.contains(point),
          pointerOwner(point, inWindow: entry.id) == entry.pid,
          isVerifiedKeyboardWindow(entry.id, entry.pid) else { return nil }
    return point
}

/// Strictly admit the exact element or a bounded chain of its hit descendants.
func hitsControl(_ point: CGPoint, element: AXUIElement, window: WindowEntry) -> Bool {
    let desktop = AXUIElementCreateSystemWide()
    var hit: AXUIElement?
    guard AXUIElementCopyElementAtPosition(desktop, Float(point.x), Float(point.y), &hit) == .success,
          var node = hit else { return false }

    for _ in 0..<16 {
        var pid: pid_t = 0
        guard AXUIElementGetPid(node, &pid) == .success, pid == window.pid else { return false }
        if let id = nativeWindowId(attr(node, kAXWindowAttribute as String)) ?? nativeWindowId(node),
           id != window.id { return false }
        if CFEqual(node, element) { return true }
        guard let parent = attr(node, kAXParentAttribute as String),
              CFGetTypeID(parent) == AXUIElementGetTypeID(), !CFEqual(node, parent) else { return false }
        node = parent as! AXUIElement
    }
    return false
}

/// The system hit can be a label or icon inside the button. Walk only its
/// ancestors, never a sibling under the same rectangle or a different window.
private struct PointControl {
    let element: AXUIElement
    let bounds: CGRect
    let role: String
    let name: String
    let identifier: String
}

private func pressableAt(_ point: CGPoint, window: WindowEntry) -> PointControl? {
    let desktop = AXUIElementCreateSystemWide()
    AXUIElementSetMessagingTimeout(desktop, 0.2)
    var hit: AXUIElement?
    guard AXUIElementCopyElementAtPosition(desktop, Float(point.x), Float(point.y), &hit) == .success,
          var node = hit else { return nil }
    var ax = AXRead()
    for _ in 0..<16 {
        var pid: pid_t = 0
        guard AXUIElementGetPid(node, &pid) == .success, pid == window.pid else { return nil }
        let v = ax.attributes(node, [
            kAXRoleAttribute, kAXEnabledAttribute, kAXWindowAttribute, kAXParentAttribute,
            kAXPositionAttribute, kAXSizeAttribute, kAXTitleAttribute, kAXDescriptionAttribute, "AXIdentifier",
        ], fallback: true)
        guard let role = cfString(v[0]), !role.isEmpty,
              !["AXWindow", "AXApplication", "AXWebArea"].contains(role),
              cfBool(v[1]) != false else { return nil }
        let owner = nativeWindowId(v[2]) ?? nativeWindowId(node)
        if let owner, owner != window.id { return nil }
        var raw: CFArray?
        let status = AXUIElementCopyActionNames(node, &raw)
        let actions: [String]
        if status == .success, let names = raw as? [String] { actions = names }
        else if status == .noValue { actions = [] }
        else { return nil }
        if actions.contains(kAXPressAction) {
            guard cfBool(v[1]) == true, owner == window.id,
                  let origin = axPoint(v[4]), let size = axSize(v[5]),
                  size.width > 0, size.height > 0 else { return nil }
            let rect = CGRect(origin: origin, size: size)
            guard rect.contains(point), rect.minX.isFinite, rect.minY.isFinite,
                  rect.maxX.isFinite, rect.maxY.isFinite else { return nil }
            return PointControl(element: node, bounds: rect, role: role,
                                name: cfString(v[6]) ?? cfString(v[7]) ?? "", identifier: cfString(v[8]) ?? "")
        }
        // An interactive child without AXPress must never turn into a press
        // of its container. Only transparent layout and label nodes pass.
        guard ["AXStaticText", "AXImage", "AXGroup", "AXLayoutArea", "AXLayoutItem"].contains(role),
              actions.allSatisfy({ $0 == "AXShowMenu" || $0 == "AXScrollToVisible" }),
              let parent = v[3], CFGetTypeID(parent) == AXUIElementGetTypeID(),
              !CFEqual(node, parent) else { return nil }
        node = parent as! AXUIElement
    }
    return nil
}

// MARK: - Single-use visual clicks from the live panel

/// The socket never accepts an image, a PID alone, or an unbound screen coordinate as authority.
/// Retain only the latest window capture, in memory, briefly. A later sample invalidates the old one.
private struct VisualFrame {
    let token = UUID().uuidString
    let expires = ProcessInfo.processInfo.systemUptime + 5
    let entry: WindowEntry
    let image: CGImage
    let revision: UInt64
    let actions = personActionRevision()
}

private final class VisualFrames {
    private let lock = NSLock()
    private var latest: VisualFrame?

    func remember(_ frame: VisualFrame) {
        lock.lock()
        latest = frame
        lock.unlock()
        let token = frame.token
        DispatchQueue.global().asyncAfter(deadline: .now() + 5) { [weak self] in
            _ = self?.consume(token)
        }
    }

    func consume(_ token: String) -> VisualFrame? {
        lock.lock(); defer { lock.unlock() }
        guard let frame = latest, frame.token == token else { return nil }
        latest = nil
        return frame.expires > ProcessInfo.processInfo.systemUptime ? frame : nil
    }
}

private let visualFrames = VisualFrames()
private let visualRefusal = HelperError(code: "pointer_target_unverified",
    message: "The displayed label, window or input changed. Nothing was clicked.")

private func valueFor(_ node: AXUIElement, _ key: String, _ arg: CFTypeRef) -> CFTypeRef? {
    var result: CFTypeRef?
    return AXUIElementCopyParameterizedAttributeValue(node, key as CFString, arg, &result) == .success ? result : nil
}

private func textRange(_ value: CFTypeRef?) -> CFRange? {
    var range = CFRange()
    guard let value, CFGetTypeID(value) == AXValueGetTypeID(),
          AXValueGetValue(value as! AXValue, .cfRange, &range),
          range.location >= 0, range.length > 0, range.length <= 4096,
          range.location <= Int.max - range.length else { return nil }
    return range
}

/// Only a complete choice under the point, never an arbitrary substring of a longer action.
/// A TUI may arrange several choices on a single line, separated by padding.
private func labelSpan(in line: String, at index: Int, name: String) -> NSRange? {
    let text = line as NSString
    guard index >= 0, index < text.length, !name.isEmpty, text.length <= 4096 else { return nil }
    let span = text.range(of: name, options: [.literal])
    guard span.location != NSNotFound, NSLocationInRange(index, span),
          span == text.range(of: name, options: [.literal, .backwards]) else { return nil }
    let before = text.substring(to: span.location)
    let after = text.substring(from: NSMaxRange(span))
    func padding(_ s: String) -> Bool { s.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    // A text menu can put a selection indicator just before the actual label.
    let marker = before.trimmingCharacters(in: .whitespaces)
    let selected = ["›", "❯", "▶", "▸", "○", "●"].contains(marker) && before.last?.isWhitespace == true
    guard padding(before) || selected || before.hasSuffix("  ") || before.hasSuffix("\t"),
          padding(after) || after.hasPrefix("  ") || after.hasPrefix("\t") else { return nil }
    return span
}

/// The text view itself need not offer AXPress. Read just the line under the point.
private func rangeLabel(_ node: AXUIElement, point: CGPoint, name: String) throws -> CGRect? {
    var p = point
    guard let pos = AXValueCreate(.cgPoint, &p),
          let hit = textRange(valueFor(node, "AXRangeForPosition", pos)) else { return nil }
    guard let n = valueFor(node, "AXLineForIndex", NSNumber(value: hit.location)),
          let line = textRange(valueFor(node, "AXRangeForLine", n)) else { return nil }
    var row = line
    guard let key = AXValueCreate(.cfRange, &row),
          let text = cfString(valueFor(node, "AXStringForRange", key)),
          let span = labelSpan(in: text, at: hit.location - row.location, name: name),
          NSMaxRange(span) <= row.length else { throw visualRefusal }
    var r = CFRange(location: row.location + span.location, length: span.length)
    var bounds = CGRect.zero
    guard let key = AXValueCreate(.cfRange, &r), let value = valueFor(node, "AXBoundsForRange", key),
          CFGetTypeID(value) == AXValueGetTypeID(),
          AXValueGetValue(value as! AXValue, .cgRect, &bounds), bounds.contains(point) else { throw visualRefusal }
    return bounds
}

private func visualSurface(at point: CGPoint, in entry: WindowEntry) throws -> AXUIElement {
    let system = AXUIElementCreateSystemWide()
    AXUIElementSetMessagingTimeout(system, 0.2)
    var hit: AXUIElement?
    var pid: pid_t = 0
    guard AXUIElementCopyElementAtPosition(system, Float(point.x), Float(point.y), &hit) == .success,
          let node = hit, AXUIElementGetPid(node, &pid) == .success, pid == entry.pid,
          nativeWindowId(node) == entry.id,
          let role = cfString(attr(node, "AXRole")),
          ["AXStaticText", "AXTextArea", "AXGroup", "AXImage", "AXLayoutArea", "AXLayoutItem",
           "AXWebArea", "AXScrollArea", "AXCanvas"].contains(role),
          cfBool(attr(node, "AXEnabled")) != false,
          cfString(attr(node, "AXSubrole")) != "AXSecureTextField",
          pressableAt(point, window: entry) == nil else { throw visualRefusal }
    var actions: CFArray?
    let status = AXUIElementCopyActionNames(node, &actions)
    guard status == .noValue || (status == .success && (actions as? [String])?.contains(kAXPressAction) == false)
    else { throw visualRefusal }
    return node
}

/// For custom-drawn surfaces without a text range, check only the region around the proposed
/// point locally. Never choose another occurrence, a close spelling or the nearest word.
private func labelPatch(_ frame: VisualFrame, point: CGPoint, name: String) throws -> CGRect {
    let image = frame.image, b = frame.entry.bounds
    let sx = CGFloat(image.width) / b.width, sy = CGFloat(image.height) / b.height
    let x = (point.x - b.minX) * sx, y = (point.y - b.minY) * sy
    let area = CGRect(x: 0, y: 0, width: image.width, height: image.height)
    let crop = CGRect(x: x - 420 * sx, y: y - 50 * sy, width: 840 * sx, height: 100 * sy)
        .integral.intersection(area)
    guard let region = image.cropping(to: crop) else { throw visualRefusal }
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = false
    request.automaticallyDetectsLanguage = true
    do { try VNImageRequestHandler(cgImage: region, options: [:]).perform([request]) }
    catch { throw visualRefusal }
    let matches = (request.results ?? []).compactMap { observation -> CGRect? in
        guard let best = observation.topCandidates(1).first, best.confidence >= 0.8,
              best.string == name else { return nil }
        let r = observation.boundingBox
        let rect = CGRect(x: crop.minX + r.minX * crop.width, y: crop.minY + (1 - r.maxY) * crop.height,
                          width: r.width * crop.width, height: r.height * crop.height)
        return rect.contains(CGPoint(x: x, y: y)) ? rect.integral : nil
    }
    guard matches.count == 1 else { throw visualRefusal }
    return matches[0]
}

private func patchBytes(_ image: CGImage, _ box: CGRect) -> Data? {
    guard let crop = image.cropping(to: box), crop.width <= 4096, crop.height <= 512,
          let ctx = CGContext(data: nil, width: crop.width, height: crop.height,
                              bitsPerComponent: 8, bytesPerRow: 4 * crop.width,
                              space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
    else { return nil }
    ctx.draw(crop, in: CGRect(origin: .zero, size: box.size))
    guard let data = ctx.data else { return nil }
    return Data(bytes: data, count: crop.height * ctx.bytesPerRow)
}

/// AX reports screen points. Compare the same rectangle in the retained and
/// current window images, including when the display scales differ.
private func labelImageRect(_ frame: VisualFrame, label: CGRect) throws -> CGRect {
    let bounds = frame.entry.bounds
    guard bounds.contains(label), !label.isEmpty, !label.isInfinite else { throw visualRefusal }
    let sx = CGFloat(frame.image.width) / bounds.width, sy = CGFloat(frame.image.height) / bounds.height
    return CGRect(x: (label.minX - bounds.minX) * sx, y: (label.minY - bounds.minY) * sy,
                  width: label.width * sx, height: label.height * sy).integral
}

/// A change at the proposed point is useful feedback, not a semantic success.
/// The press goes to the window itself, so it needs neither focus nor the front. It has to be the
/// window that is visible at the point, where it was. Its title can change while it stays the same.
private func visibleAt(_ point: CGPoint, _ entry: WindowEntry) -> Bool {
    guard let top = listWindowEntries().first(where: { $0.bounds.contains(point) }) else { return false }
    return top.id == entry.id && top.pid == entry.pid && top.owner == entry.owner && top.bounds == entry.bounds
}

/// A button held at `point` is still over `entry`: unmoved, at this scale, and nothing of another app takes the
/// pointer in front of it there, at any layer. Where a window covers it and macOS names nobody at the point, it
/// cannot be told, and counts as covered.
private func stillTakes(_ point: CGPoint, _ entry: WindowEntry, scale: Double) -> Bool {
    guard visibleAt(point, entry), mainScale() == scale,
          let covers = liveDragCovers([point], in: entry, windows: screenWindows()) else { return false }
    return covers.isEmpty || (pointerOwner(point) != nil && !coveredByAnotherApp(point, entry))
}

/// `entry` still takes a press at `point`, unmoved, whatever its layer.
private func takesPress(_ point: CGPoint, _ entry: WindowEntry, passing: [pid_t]) -> Bool {
    guard let top = pressWindow(at: point, passing: passing) else { return false }
    return top.id == entry.id && top.pid == entry.pid && top.owner == entry.owner && top.bounds == entry.bounds &&
        top.layer == entry.layer
}

/// Never recapture a newly focused window or retry an unconfirmed click.
private func observeVisualPress(_ frame: VisualFrame, point: CGPoint, scale: Double) -> String {
    let w = frame.entry, image = frame.image
    let sx = CGFloat(image.width) / w.bounds.width, sy = CGFloat(image.height) / w.bounds.height
    let region = CGRect(x: (point.x - w.bounds.minX - 16) * sx,
                        y: (point.y - w.bounds.minY - 6) * sy, width: 32 * sx, height: 12 * sy)
        .integral.intersection(CGRect(x: 0, y: 0, width: image.width, height: image.height))
    func sameWindow() -> Bool {
        guard personActionRevision() == frame.actions, isVerifiedKeyboardWindow(w.id, w.pid),
              let current = listWindowEntries().first(where: { $0.bounds.contains(point) }) else { return false }
        return current.id == w.id && current.pid == w.pid && current.bounds == w.bounds &&
               current.title == w.title && mainScale() == scale
    }
    guard let before = patchBytes(image, region), sameWindow(),
          let after = captureWithScreenCaptureKit(windowId: w.id, scale: scale, rect: w.bounds,
                                                 verifiedPid: w.pid).0,
          after.width == image.width, after.height == image.height, sameWindow(),
          let now = patchBytes(after, region) else { return "unknown" }
    return before == now ? "unchanged" : "changed"
}

/// AppKit's destination window and the two Quartz hit-test fields are distinct.
/// A PID-directed event also needs the window-local, top-left offset. This SPI is
/// optional. Do not fall back to a global pointer or a second delivery mechanism.
/// The button, the modifier flags and the click count default to one plain left click.
private func windowEvents(_ point: CGPoint, in entry: WindowEntry, button: LiveButton = .left,
                          flags: CGEventFlags = [], clickCount: Int = 1) throws -> [CGEvent] {
    try [button.down, button.up].map { type in
        try windowEvent(type, at: point, in: entry, button: button, flags: flags, clickCount: clickCount,
                        pressure: type == button.down ? 1 : 0)
    }
}

/// One of the window's own mouse events, made as `windowEvents` describes. A step of a drag also carries
/// `delta`, how far it moved from the last one in whole points, for an app that reads that instead of the location.
private func windowEvent(_ type: NSEvent.EventType, at point: CGPoint, in entry: WindowEntry, button: LiveButton,
                         flags: CGEventFlags, clickCount: Int, pressure: Float,
                         delta: (x: Int64, y: Int64)? = nil) throws -> CGEvent {
    typealias SetLocation = @convention(c) (CGEvent, CGPoint) -> Void
    typealias GetLocation = @convention(c) (CGEvent) -> CGPoint
    guard let set = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "CGEventSetWindowLocation"),
          let get = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "CGEventGetWindowLocation") else {
        throw visualRefusal
    }
    let local = CGPoint(x: point.x - entry.bounds.minX, y: point.y - entry.bounds.minY)
    let appKit = CGPoint(x: local.x, y: entry.bounds.height - local.y)
    // The device-independent modifier bits are the same in AppKit and in Quartz.
    let modifiers = NSEvent.ModifierFlags(rawValue: UInt(flags.rawValue))
    return try onMain {
        guard let mouse = NSEvent.mouseEvent(with: type, location: appKit, modifierFlags: modifiers,
            timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: entry.id, context: nil,
            eventNumber: 1, clickCount: clickCount, pressure: pressure),
            let event = mouse.cgEvent else { throw visualRefusal }
        event.location = point
        event.flags = flags
        event.setIntegerValueField(.mouseEventButtonNumber, value: button.number)
        event.setIntegerValueField(.mouseEventClickState, value: Int64(clickCount))
        event.setIntegerValueField(.mouseEventWindowUnderMousePointer, value: Int64(entry.id))
        event.setIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent, value: Int64(entry.id))
        if let delta {
            event.setIntegerValueField(.mouseEventDeltaX, value: delta.x)
            event.setIntegerValueField(.mouseEventDeltaY, value: delta.y)
            // The unaccelerated movement, as a pointing device reports it beside the delta.
            for (field, value) in [(170, delta.x), (171, delta.y)] {
                if let field = CGEventField(rawValue: UInt32(field)) { event.setIntegerValueField(field, value: value) }
            }
        }
        unsafeBitCast(set, to: SetLocation.self)(event, local)
        let back = unsafeBitCast(get, to: GetLocation.self)(event)
        guard abs(back.x - local.x) < 0.01, abs(back.y - local.y) < 0.01,
              NSEvent(cgEvent: event)?.windowNumber == entry.id else { throw visualRefusal }
        return event
    }
}

// MARK: - Exact point mode for a trusted live selection

private func visualFailure(_ code: String) -> HelperError {
    HelperError(code: code, message: visualRefusal.message)
}

/// Absent means ordinary mode. Nil means a malformed flag: 1, "true" and null are not booleans.
private func pointModeFlag(_ raw: Any?) -> Bool? {
    guard let raw else { return false }
    guard let flag = raw as? NSNumber, CFGetTypeID(flag) == CFBooleanGetTypeID() else { return nil }
    return flag.boolValue
}

/// An element drawn in the pressed window is that window's, whatever contains it: a popover has a window of its
/// own and names the one that opened it as its top-level element. Otherwise: web content can live in another
/// process or report no window, and an app can draw it in a hidden window of its own, whose ID the control then
/// reports. The top-level element is the window a person sees. For a sheet's controls that is the sheet, although
/// they also name the window it is attached to.
private func ownsPoint(direct: Int?, top: Int?, window: Int?, expected: Int, samePid: Bool) -> Bool {
    if direct == expected { return true }
    guard let id = top ?? direct ?? window else { return samePid }
    return id == expected
}

/// Ignores case, outer padding and repeated spacing. Swift compares canonical equivalents as equal.
private func sameLabel(_ a: String, _ b: String) -> Bool {
    func key(_ s: String) -> String { s.lowercased().split(whereSeparator: \.isWhitespace).joined(separator: " ") }
    return !key(a).isEmpty && key(a) == key(b)
}

/// Pressing a text input only moves the caret there.
private let pointInputRoles: Set<String> = ["AXTextField", "AXTextArea", "AXComboBox"]
private let pointControlRoles: Set<String> = ["AXButton", "AXLink", "AXCheckBox", "AXRadioButton", "AXPopUpButton",
                                              "AXMenuButton", "AXMenuItem", "AXComboBox", "AXDisclosureTriangle",
                                              "AXSwitch", "AXToggle", "AXTab", "AXCell", "AXRow"]
/// Never pressed for a person, in any app.
private let protectedPointKinds: Set<String> = ["AXSecureTextField", "AXSystemDialog", "AXSystemFloatingWindow"]
/// What Control Center, Notification Center and macOS's own prompts all call their windows. On a system surface
/// the process that owns it (`protectedPointOwners`) tells a prompt from a panel, so the kind alone refuses nothing.
private let systemWindowKinds: Set<String> = ["AXSystemDialog", "AXSystemFloatingWindow"]
/// A press here can confirm or close something, so the control's own name must fit the request.
private let carefulPointKinds: Set<String> = ["AXSheet", "AXDialog", "AXApplicationDialog", "AXApplicationAlertDialog",
    "AXCloseButton", "AXMinimizeButton", "AXZoomButton", "AXFullScreenButton"]
/// macOS's own authentication and consent prompts, never ordinary apps.
private let protectedPointOwners: Set<String> = ["com.apple.loginwindow", "com.apple.SecurityAgent",
    "com.apple.UserNotificationCenter", "com.apple.LocalAuthentication.UIAgent",
    "com.apple.LocalAuthenticationRemoteService", "com.apple.coreservices.uiagent"]

private func labelWords(_ text: String) -> [String] {
    text.precomposedStringWithCompatibilityMapping.lowercased().replacingOccurrences(of: "i\u{307}", with: "i")
        .split { !$0.isLetter && !$0.isNumber }.map(String.init)
}

/// One of the names holds the whole other one, as in “Sign in” and “Sign in to your account”.
private func labelFits(_ name: String, _ label: String) -> Bool {
    let a = labelWords(name), b = labelWords(label)
    let (long, short) = a.count >= b.count ? (a, b) : (b, a)
    guard !short.isEmpty else { return false }
    return (0...(long.count - short.count)).contains { Array(long[$0..<($0 + short.count)]) == short }
}

private struct PointNode: Equatable {
    var role: String
    var subrole = ""
    var name = ""
    /// What a pop-up button shows, beside its own caption.
    var shown = ""
    var identifier = ""
    var enabled: Bool? = nil
    var hidden: Bool? = nil
    var protected: Bool? = nil
    var modal: Bool? = nil
    var popup: Bool? = nil
    /// Nil when the actions could not be read.
    var actions: [String]? = []
    var bounds: CGRect? = nil
    var owned = true
    /// Which way it is not the window's own, as a fixed word. Nil where it is.
    var foreign: String? = nil

    /// The window's default button can confirm something other than the visible label.
    var isDefault = false

    /// On a menu, the menu bar, the Dock or a floating panel, not in an ordinary window.
    var onSurface = false

    /// Required of every node from the hit to its window.
    var safe: Bool {
        enabled != false && hidden != true && protected != true &&
            !protectedPointKinds.contains(role) &&
            (!protectedPointKinds.contains(subrole) || (onSurface && systemWindowKinds.contains(subrole)))
    }

    var isPassword: Bool { protected == true || [role, subrole].contains("AXSecureTextField") }

    var careful: Bool {
        modal == true || isDefault || carefulPointKinds.contains(role) || carefulPointKinds.contains(subrole)
    }

    var isControl: Bool { actions?.contains(kAXPressAction) == true || pointControlRoles.contains(role) }

    var isInput: Bool { pointInputRoles.contains(role) }

    /// Nothing above it belongs to the same surface.
    var isTop: Bool { role == "AXWindow" || role == "AXSheet" || role == "AXDrawer" }

    var isNamed: Bool { !labelWords(name).isEmpty || !labelWords(shown).isEmpty }

    func fits(_ label: String) -> Bool { labelFits(name, label) || labelFits(shown, label) }
}

/// The chain runs from the hit towards its window. The point chooses the control, as it would for
/// a person. A name can only stop a press in a dialog, or when `strict` says that the picture behind the
/// request is old. There it has to fit. No list of words can judge a control in every language, so that
/// judgment belongs to whoever sees the screen.
/// Returns the index of the control, or nil for a surface without one.
private func choosePointTarget(_ chain: [PointNode], name: String, strict: Bool = false) throws -> Int? {
    if let stranger = chain.first(where: { !$0.owned }) {
        throw visualFailure("visual_owner").because(stranger.foreign ?? "element_other_window")
    }
    guard chain.allSatisfy(\.safe) else { throw visualFailure("visual_surface").because("element_protected") }
    let index = chain.firstIndex(where: \.isControl)
    guard strict || chain.contains(where: \.careful) else { return index }
    if let index {
        if chain[index].isInput && !strict { return index }
        // Text inside a control can name it when the control itself does not.
        guard chain[...index].contains(where: { $0.fits(name) }) else { throw visualFailure("visual_label") }
    } else if let leaf = chain.first, strict || (leaf.role == "AXStaticText" && leaf.isNamed), !leaf.fits(name) {
        // Text alone can be a button that the page never described as one.
        throw visualFailure("visual_label")
    }
    return index
}

private struct PointTarget {
    /// Nil when the app exposes nothing at the point.
    let element: AXUIElement?
    let node: PointNode?
    let control: Bool

    /// Two reads of one target. For a spoken click the same element of the same kind is enough: its text and its
    /// bounds may change while it is read, as a clock or a moving row does.
    func matches(_ other: PointTarget, spoken: Bool = false) -> Bool {
        guard control == other.control else { return false }
        guard spoken ? node?.role == other.node?.role && node?.subrole == other.node?.subrole : node == other.node
        else { return false }
        guard let element, let same = other.element else { return element == nil && other.element == nil }
        return CFEqual(element, same)
    }
}

/// An app that does not answer in time may be hiding a password field or a dialog here.
private func answered(_ element: AXUIElement, _ name: String) -> Bool {
    var raw: CFTypeRef?
    switch AXUIElementCopyAttributeValue(element, name as CFString, &raw) {
    case .success, .noValue, .attributeUnsupported, .notImplemented: return true
    default: return false
    }
}

private func readPointNode(_ element: AXUIElement, in entry: WindowEntry) throws -> (node: PointNode, parent: AXUIElement?) {
    var ax = AXRead()
    let v = ax.attributes(element, ["AXRole", "AXSubrole", "AXTitle", "AXDescription", "AXIdentifier", "AXEnabled",
                                    "AXHidden", "AXProtectedContent", "AXModal", "AXHasPopup", "AXPosition", "AXSize",
                                    "AXWindow", "AXParent", "AXTopLevelUIElement"], fallback: true)
    let role = cfString(v[0]) ?? ""
    guard !role.isEmpty || answered(element, "AXRole"), v[13] != nil || answered(element, "AXParent") else {
        throw visualFailure("visual_surface").because("no_answer")
    }
    var raw: CFArray?
    let status = AXUIElementCopyActionNames(element, &raw)
    var bounds: CGRect?
    if let origin = axPoint(v[10]), let size = axSize(v[11]) { bounds = CGRect(origin: origin, size: size) }
    var pid: pid_t = 0
    let read = AXUIElementGetPid(element, &pid) == .success
    let direct = nativeWindowId(element), top = nativeWindowId(v[14]), window = nativeWindowId(v[12])
    let owned = read &&
        ownsPoint(direct: direct, top: top, window: window, expected: entry.id, samePid: pid == entry.pid)
    // "Other window" is another window of the same program, or no window at all.
    let foreign = owned ? nil : !read ? "element_unreadable"
        : pid != entry.pid && (direct ?? top ?? window) != nil ? "element_other_process" : "element_other_window"
    let node = PointNode(
        role: role, subrole: cfString(v[1]) ?? "",
        // Read a value only from static text, never from an editable field.
        name: nodeName(role: role, title: cfString(v[2]) ?? "", desc: cfString(v[3]) ?? "", placeholder: "",
                       value: role == "AXStaticText" ? cfString(attr(element, "AXValue")) : nil),
        shown: ["AXPopUpButton", "AXMenuButton"].contains(role) ? cfString(attr(element, "AXValue")) ?? "" : "",
        identifier: cfString(v[4]) ?? "", enabled: cfBool(v[5]), hidden: cfBool(v[6]), protected: cfBool(v[7]),
        modal: cfBool(v[8]), popup: cfBool(v[9]),
        actions: status == .success ? raw as? [String] : (status == .noValue ? [] : nil),
        bounds: bounds, owned: owned, foreign: foreign)
    guard let parent = v[13], CFGetTypeID(parent) == AXUIElementGetTypeID() else { return (node, nil) }
    return (node, (parent as! AXUIElement))
}

/// Another app's floating window, menu or notification can cover the point without an entry in
/// `listWindowEntries`. The app below would still answer for its own control. The system-wide test
/// passes through click-through overlays, and web content has a process but no window of its own.
private func coveredByAnotherApp(_ point: CGPoint, _ entry: WindowEntry) -> Bool {
    guard let owner = pointerOwner(point), owner != entry.pid,
          let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements],
                                                   kCGNullWindowID) as? [[String: Any]] else { return false }
    for window in windows {
        if window[kCGWindowNumber as String] as? Int == entry.id { return false }
        guard window[kCGWindowOwnerPID as String] as? Int == Int(owner),
              (window[kCGWindowAlpha as String] as? Double ?? 1) > 0.01,
              // Left out of every picture, so nobody pointed at it.
              window[kCGWindowSharingState as String] as? Int != 0,
              let b = window[kCGWindowBounds as String] as? [String: Any] else { continue }
        if CGRect(x: num(b["X"]), y: num(b["Y"]), width: num(b["Width"]), height: num(b["Height"])).contains(point) {
            return true
        }
    }
    return false
}

/// The control is the one its window presses for Return.
private func isDefaultButton(_ element: AXUIElement) -> Bool {
    guard let window = attr(element, "AXWindow"), CFGetTypeID(window) == AXUIElementGetTypeID(),
          let button = attr(window as! AXUIElement, "AXDefaultButton") else { return false }
    return CFEqual(button, element)
}

/// Ask the app itself, so that an overlay above its window is not the answer. `spoken` is a press of a live voice
/// session, for the window that the window server named. Where the app answers it with an element that is not the
/// window's own, the system is asked once more, and its answer counts only if all of it is the window's own. An
/// answer about another window of the program, or about none, is then no reason to refuse: nothing is described
/// there. A password field that either answer holds stays one.
private func pointTarget(at point: CGPoint, in entry: WindowEntry, name: String, strict: Bool,
                         deadline: TimeInterval, spoken: Bool = false) throws -> PointTarget {
    // Set on the system-wide element, the limit covers every element that this process reads.
    AXUIElementSetMessagingTimeout(AXUIElementCreateSystemWide(), 0.2)
    let app = AXUIElementCreateApplication(entry.pid)
    AXUIElementSetMessagingTimeout(app, 0.2)
    var hit: AXUIElement?
    var status = AXError.cannotComplete
    // A web view can be busy building its tree. Nothing was sent yet, so asking again is safe.
    while status == .cannotComplete {
        guard ProcessInfo.processInfo.systemUptime < deadline else {
            throw visualFailure("visual_surface").because("no_answer")
        }
        status = AXUIElementCopyElementAtPosition(app, Float(point.x), Float(point.y), &hit)
    }
    guard status == .success, let element = hit else {
        guard [.success, .noValue, .notImplemented, .attributeUnsupported].contains(status) else {
            throw visualFailure("visual_surface").because("no_answer")
        }
        // Without any name an old picture cannot be checked against the screen.
        if strict { throw visualFailure("visual_label") }
        return PointTarget(element: nil, node: nil, control: false)
    }
    var password = false
    /// The element and its parents, up to its window or popover, or the first one that is not the window's own.
    func walk(from start: AXUIElement) throws -> [(element: AXUIElement, node: PointNode)] {
        var element = start, chain: [(element: AXUIElement, node: PointNode)] = []
        for _ in 0..<128 {
            guard ProcessInfo.processInfo.systemUptime < deadline else { throw visualFailure("visual_frame") }
            let (node, parent) = try readPointNode(element, in: entry)
            chain.append((element, node))
            if node.isPassword { password = true }
            // A popover is a window of its own, and its parent is in the window that opened it.
            guard node.owned, !node.isTop, node.role != "AXPopover", let parent, !CFEqual(parent, element)
            else { break }
            element = parent
        }
        return chain
    }
    /// What the system's hit test finds, where that is the window's process and every element is the window's own.
    func ownedBySystemTest() -> [(element: AXUIElement, node: PointNode)]? {
        var other: AXUIElement?
        var pid: pid_t = 0
        guard ProcessInfo.processInfo.systemUptime < deadline,
              AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(), Float(point.x), Float(point.y),
                                               &other) == .success,
              let other, AXUIElementGetPid(other, &pid) == .success, pid == entry.pid,
              let chain = try? walk(from: other), chain.allSatisfy({ $0.node.owned }) else { return nil }
        return chain
    }
    var chain = try walk(from: element)
    // What stands around an element that is not the window's own is not read, and can be a password field: nothing
    // is pressed into one, whether that element is left off below or the system's answer takes its place.
    if spoken, let last = chain.last, !last.node.owned, takesPassword(last.element) {
        throw visualFailure("visual_surface").because("element_protected")
    }
    if spoken, !chain.allSatisfy({ $0.node.owned }) {
        let owned = ownedBySystemTest()
        // A password field that either answer met stays one, also where the system's answer replaces the app's.
        if password { throw visualFailure("visual_surface").because("element_protected") }
        if let owned { chain = owned }
    }
    // The walk ends at the first element that is not the window's own, so what is left is the window's. A password
    // field is never taken for nothing.
    if spoken, let last = chain.last?.node, last.foreign == "element_other_window", !last.isPassword {
        chain.removeLast()
    }
    guard !chain.isEmpty else {
        if strict { throw visualFailure("visual_label") }
        return PointTarget(element: nil, node: nil, control: false)
    }
    if let index = chain.firstIndex(where: { $0.node.isControl }) {
        chain[index].node.isDefault = isDefaultButton(chain[index].element)
    }
    let index = try choosePointTarget(chain.map { $0.node }, name: name, strict: strict)
    let chosen = chain[index ?? 0]
    return PointTarget(element: chosen.element, node: chosen.node, control: index != nil)
}

/// Window points around the exact point, clipped to the window.
private func pointPatch(in bounds: CGRect, point: CGPoint) -> CGRect? {
    guard bounds.contains(point) else { return nil }
    let box = CGRect(x: point.x - bounds.minX - 32, y: point.y - bounds.minY - 16, width: 64, height: 32)
        .integral.intersection(CGRect(origin: .zero, size: bounds.size))
    return box.isEmpty ? nil : box
}

/// One flat color is no evidence that anything is drawn at the point.
private func patchHasDetail(_ rgba: Data) -> Bool {
    zip(rgba, rgba.dropFirst(4)).contains { $0 != $1 }
}

/// Makes the window its app's main one and waits until the app calls it focused. A window that cannot be focused
/// this way is pressed as it is.
func focusWindowForPress(_ id: Int, focused: () -> Int?, makeMain: () -> Bool, limit: TimeInterval = 0.15,
                         now: () -> TimeInterval = { ProcessInfo.processInfo.systemUptime },
                         pause: () -> Void = { usleep(3_000) }) {
    guard focused() != id, makeMain() else { return }
    let until = now() + limit
    while focused() != id, now() < until { pause() }
}

/// What a press in `entry` needs before its control is read: Chromium's tree built. No window is touched.
private func prepareWindowForPress(_ entry: WindowEntry) {
    if procInfo.isChromium(entry.pid) { procInfo.activateChromium(entry.pid, app: appElement(entry.pid)) }
}

/// Brings the window of an app behind to where a person's click in it leaves it: its app the active one, that window
/// on top. `activate` asks for the app, and once it is in front `raise` asks for the window. Both are waited for,
/// together at most `limit`, and only while `going`. Nothing is refused: what did not happen leaves the press to go
/// out as it is.
func bringWindowForPress(activate: () -> Bool, front: () -> Bool, raise: () -> Void, arrived: () -> Bool,
                         going: () -> Bool, limit: TimeInterval = 0.6,
                         now: () -> TimeInterval = { ProcessInfo.processInfo.systemUptime },
                         pause: () -> Void = { usleep(5_000) }) {
    let until = now() + limit
    guard going(), activate() else { return }
    while !front() {
        guard going(), now() < until else { return }
        pause()
    }
    raise()
    while going(), now() < until, !arrived() { pause() }
}

/// What a person's click does to a window before the window gets it, done for a press that goes to its app alone.
/// In the app in front, a view that does not take the first click gets it only in the focused window, so there the
/// window is made that one. An app behind comes to the front with the window on top, except with command held and for
/// a right or control click, which leave the windows where they are. It is done once the point was read and checked,
/// so a press refused there changes nothing. It takes time, in which the app can put something else at the point, so
/// the point is read and checked again afterwards, before the button goes down. True where an app behind was asked to
/// the front: the time that took does not count against the checks that follow. `elsewhere` is then told the window
/// of that app which has its focus, where that is not this one.
private func readyWindowForPress(_ entry: WindowEntry, point: CGPoint, button: LiveButton, flags: CGEventFlags,
                                 passing: [pid_t], elsewhere: (Int) -> Void = { _ in }) -> Bool {
    func window() -> AXUIElement? {
        guard let window = axWindowElement(entry) else { return nil }
        var id: CGWindowID = 0
        guard _AXUIElementGetWindow(window, &id) == .success, Int(id) == entry.id else { return nil }
        return window
    }
    if frontmostPid() == entry.pid {
        focusWindowForPress(entry.id, focused: { focusedWindowId(pid: entry.pid) }, makeMain: {
            guard let window = window() else { return false }
            return (try? change(window, kAXMainAttribute, kCFBooleanTrue)) == .success
        })
        return false
    }
    let secondary = button == .right || (button == .left && flags.contains(.maskControl))
    guard !flags.contains(.maskCommand), !secondary else { return false }
    // A popover or a sheet is not among its app's windows: there the app alone comes forward.
    let target = window()
    // The lookup can take a while. A window that is not at the point any more brings nothing forward.
    guard visibleAt(point, entry) || takesPress(point, entry, passing: passing) else { return false }
    // The app is given a short while for each answer here, so that a busy one does not stretch the wait.
    let app = appElement(entry.pid), answer: Float = 0.2
    AXUIElementSetMessagingTimeout(app, answer)
    if let target { AXUIElementSetMessagingTimeout(target, answer) }
    // An app brings its main window forward, so the window is made that one first, and no other comes along. Behind
    // another app that moves it just under the front app's front window: up, for a window under that one. A window
    // above it would move down, under what may lie at the point, so it is made main only once its app is in front.
    // Where the front app has no window, there is none to move under.
    let windows = listWindowEntries(), front = frontmostPid()
    let frontAt = windows.firstIndex(where: { $0.pid == front })
    let under = windows.firstIndex(where: { $0.id == entry.id }).map { at in frontAt.map { $0 < at } ?? true }
    bringWindowForPress(activate: {
        if under == true, let target { _ = try? change(target, kAXMainAttribute, kCFBooleanTrue) }
        let asked = (try? bringForward(entry.pid)) == true
        let set = (try? change(app, kAXFrontmostAttribute, kCFBooleanTrue)) == .success
        return asked || set
    }, front: { frontmostPid() == entry.pid }, raise: {
        guard let target else { return }
        _ = try? perform(target, "AXRaise")
        _ = try? change(target, kAXMainAttribute, kCFBooleanTrue)
    }, arrived: {
        // The window server moves the window a moment after the app answers for it.
        (target == nil || focusedWindowId(pid: entry.pid, timeout: answer) == entry.id) &&
            takesPress(point, entry, passing: passing)
    }, going: { (try? inputOwner.requireGoing()) != nil })
    if target != nil, let other = focusedWindowId(pid: entry.pid, timeout: answer), other != entry.id {
        elsewhere(other)
    }
    return true
}

/// Deliver one click as the window's own mouse events, whatever the control is. A web view can
/// answer AXPress with success and do nothing, so AX only finds reasons not to click.
/// `check` throws if the window, input or deadline no longer holds. Returns the uptime of the button's release.
@discardableResult
private func pressExactPoint(in entry: WindowEntry, point: CGPoint, name: String, strict: Bool, scale: Double,
                             deadline: TimeInterval, button: LiveButton = .left, flags: CGEventFlags = [],
                             clickCount: Int = 1, needsDetail: Bool = true, spoken: Bool = false,
                             passing: [pid_t] = [], elsewhere: (Int) -> Void = { _ in }, check: () throws -> Void,
                             renewed: () throws -> TimeInterval) throws -> TimeInterval {
    var deadline = deadline
    let owner = onMain({ NSRunningApplication(processIdentifier: entry.pid)?.bundleIdentifier })
    guard !protectedPointOwners.contains(owner ?? "") else {
        throw visualFailure("visual_surface").because("app_protected")
    }
    prepareWindowForPress(entry)
    func read() throws -> PointTarget {
        try pointTarget(at: point, in: entry, name: name, strict: strict, deadline: deadline, spoken: spoken)
    }
    var target = try read()
    try check()
    // Where the app describes no control, only pixels show that something is drawn at the point. A live click
    // needs no such proof: an empty text area or canvas is one flat color.
    func unproved() -> Bool { needsDetail && !(target.control || target.node?.isInput == true) }
    func drawn() -> Bool {
        guard let box = pointPatch(in: entry.bounds, point: point),
              let image = captureWithScreenCaptureKit(windowId: entry.id, scale: scale, rect: entry.bounds,
                                                      part: box, deadline: deadline).0,
              let pixels = patchBytes(image, CGRect(x: 0, y: 0, width: image.width, height: image.height))
        else { return false }
        return patchHasDetail(pixels)
    }
    // A window that already has its app's focus is pressed at once, without a wait, so a second click of a
    // double-click lands while the first still counts. A press the pixels will refuse brings no app forward.
    if !unproved() || frontmostPid() == entry.pid || drawn(),
       readyWindowForPress(entry, point: point, button: button, flags: flags, passing: passing,
                           elsewhere: elsewhere) {
        deadline = try renewed()
    }
    // AX can expose a control late. Reading it again is safe: nothing was sent yet.
    for _ in 0..<3 {
        let events: [CGEvent]
        do { events = try windowEvents(point, in: entry, button: button, flags: flags, clickCount: clickCount) }
        catch { throw visualFailure("visual_event") }
        if unproved(), !drawn() { try check(); throw visualFailure("visual_patch") }
        let latest = try read()
        try check()
        guard latest.matches(target, spoken: spoken) else { target = latest; continue }
        snapshots.invalidate(entry.id)
        guard inputOwner.down(events[0], release: events[1], to: entry.pid) else { throw visualFailure("visual_event") }
        usleep(28_000)
        // Never leave the button down, whatever changed in the meantime.
        inputOwner.up(events[1])
        return ProcessInfo.processInfo.systemUptime
    }
    throw visualFailure("visual_surface").because("element_changing")
}

// MARK: - Menus, the menu bar, the Dock and floating panels

/// These follow the person's real pointer while they are open or under it, not the events their window gets: a row
/// of an open menu, a title in the menu bar and an icon in the Dock. The control itself is pressed instead, so the
/// person's pointer stays where it is. A menu bar item of its own (`AXMenuExtra`) is an ordinary window.
private let pointerFollowingRoles: Set<String> = ["AXMenuItem", "AXMenuBarItem", "AXDockItem"]

/// Which control of the chain, hit first, has to be pressed itself, or nil when the window's own events do. Inside a
/// menu row it is the nearest control that can be pressed, as a row can hold controls of its own.
private func pointerFollowingControl(_ chain: [PointNode]) -> Int? {
    guard let follower = chain.firstIndex(where: {
        pointerFollowingRoles.contains($0.role) && $0.subrole != "AXMenuExtra"
    }) else { return nil }
    return chain[...follower].firstIndex(where: { $0.actions?.contains(kAXPressAction) == true }) ?? follower
}

/// The action that stands for a click with `button` on such a control. A held modifier or the middle button has none.
private func pointerFollowingAction(_ button: LiveButton, flags: CGEventFlags, actions: [String]) -> String? {
    guard flags.isEmpty else { return nil }
    switch button {
    case .left: return [kAXPressAction, kAXPickAction].first(where: actions.contains)
    case .right: return actions.contains(kAXShowMenuAction) ? kAXShowMenuAction : nil
    case .middle: return nil
    }
}

/// What the system's hit test finds on a system surface. The app that answers can be another one than the window's
/// owner: Control Center holds the menu bar items of every app, and the window server the menu bar itself.
private struct SurfaceTarget {
    let elements: [AXUIElement]
    let nodes: [PointNode]
    /// Nil when nothing answers at the point.
    let pid: pid_t?

    func matches(_ other: SurfaceTarget) -> Bool {
        pid == other.pid && nodes == other.nodes && elements.count == other.elements.count &&
            zip(elements, other.elements).allSatisfy { CFEqual($0, $1) }
    }
}

private func surfaceTarget(at point: CGPoint, in entry: WindowEntry, deadline: TimeInterval) throws -> SurfaceTarget {
    let desktop = AXUIElementCreateSystemWide()
    AXUIElementSetMessagingTimeout(desktop, 0.2)
    var hit: AXUIElement?
    var status = AXError.cannotComplete
    // Nothing was sent yet, so asking a busy app again is safe.
    while status == .cannotComplete {
        guard ProcessInfo.processInfo.systemUptime < deadline else {
            throw visualFailure("visual_surface").because("no_answer")
        }
        status = AXUIElementCopyElementAtPosition(desktop, Float(point.x), Float(point.y), &hit)
    }
    guard status == .success, var element = hit else { return SurfaceTarget(elements: [], nodes: [], pid: nil) }
    var pid: pid_t = 0
    guard AXUIElementGetPid(element, &pid) == .success, pid > 0 else {
        throw visualFailure("visual_surface").because("no_answer")
    }
    var elements: [AXUIElement] = [], nodes: [PointNode] = []
    for _ in 0..<128 {
        guard ProcessInfo.processInfo.systemUptime < deadline else { throw visualFailure("visual_frame") }
        var (node, parent) = try readPointNode(element, in: entry)
        // The window server already said which window this is.
        node.owned = true
        node.foreign = nil
        node.onSurface = true
        elements.append(element)
        nodes.append(node)
        guard !node.isTop, let parent, !CFEqual(parent, element) else { break }
        element = parent
    }
    if let index = nodes.firstIndex(where: \.isControl) { nodes[index].isDefault = isDefaultButton(elements[index]) }
    return SurfaceTarget(elements: elements, nodes: nodes, pid: pid)
}

/// The names of the apps a press at `point` would reach: the window's owner, the app that answers there, and the app
/// that a Dock icon opens. A rule about any of them applies.
private func surfaceApps(at point: CGPoint, in entry: WindowEntry) throws -> (names: [String], pid: pid_t?) {
    let target = try surfaceTarget(at: point, in: entry, deadline: ProcessInfo.processInfo.systemUptime + 0.5)
    var names = [entry.owner]
    if let pid = target.pid, pid != entry.pid,
       let app = onMain({ NSRunningApplication(processIdentifier: pid)?.localizedName }) { names.append(app) }
    for (element, node) in zip(target.elements, target.nodes) where node.role == "AXDockItem" {
        guard let raw = attr(element, kAXURLAttribute as String), CFGetTypeID(raw) == CFURLGetTypeID(),
              let url = raw as? URL, url.isFileURL else { continue }
        names.append(FileManager.default.displayName(atPath: url.path))
        names.append(url.deletingPathExtension().lastPathComponent)
    }
    return (names.filter { !$0.isEmpty }, target.pid)
}

/// One press on a system surface: a menu bar item, the menu bar, the Dock, an open menu, a panel or a notification.
/// A window that an app draws gets the press as its own mouse events, like any window. A control that follows the
/// real pointer is pressed itself, once. Its app may answer only after the menu it opened closes, so an answer that
/// does not come in time is a press that went out, and it is never sent again.
/// `check` throws if the window, input or deadline no longer holds. Returns the uptime of the button's release.
private func pressSurfacePoint(in entry: WindowEntry, point: CGPoint, name: String, deadline: TimeInterval,
                               button: LiveButton, flags: CGEventFlags, clickCount: Int, excluded: [pid_t],
                               check: () throws -> Void) throws -> TimeInterval {
    var target = try surfaceTarget(at: point, in: entry, deadline: deadline)
    for _ in 0..<3 {
        let latest = try surfaceTarget(at: point, in: entry, deadline: deadline)
        try check()
        guard latest.matches(target) else { target = latest; continue }
        if let pid = latest.pid {
            guard pid != getpid(), !excluded.contains(pid) else {
                throw visualFailure("visual_owner").because("surface_own_process")
            }
            guard !protectedPointOwners.contains(bundleOf(pid) ?? "") else {
                throw visualFailure("visual_surface").because("surface_protected_app")
            }
        }
        _ = try choosePointTarget(latest.nodes, name: name)
        if let index = pointerFollowingControl(latest.nodes) {
            guard let action = pointerFollowingAction(button, flags: flags, actions: latest.nodes[index].actions ?? [])
            else { throw visualFailure("visual_surface").because("surface_press") }
            let control = latest.elements[index]
            AXUIElementSetMessagingTimeout(control, 0.5)
            snapshots.invalidate(entry.id)
            switch try perform(control, action) {
            case .success, .cannotComplete: return ProcessInfo.processInfo.systemUptime
            case .actionUnsupported, .invalidUIElement, .notImplemented, .illegalArgument, .apiDisabled:
                throw visualFailure("visual_surface").because("surface_press")
            default: throw HelperError(code: "pointer_delivery_unknown", message: "The press may have gone out.")
            }
        }
        // The window server draws the menu bar itself and takes no events posted to it.
        guard onMain({ NSRunningApplication(processIdentifier: entry.pid) }) != nil else {
            throw visualFailure("visual_surface").because("surface_press")
        }
        let events: [CGEvent]
        do { events = try windowEvents(point, in: entry, button: button, flags: flags, clickCount: clickCount) }
        catch { throw visualFailure("visual_event") }
        try check()
        snapshots.invalidate(entry.id)
        guard inputOwner.down(events[0], release: events[1], to: entry.pid) else { throw visualFailure("visual_event") }
        usleep(28_000)
        // Never leave the button down, whatever changed in the meantime.
        inputOwner.up(events[1])
        return ProcessInfo.processInfo.systemUptime
    }
    throw visualFailure("visual_surface").because("surface_changing")
}

/// Which window a press at a point would go to, in physical pixels like every live point, and whose it is. Only
/// asked: nothing is sent, and no title, name of a control or value is in the answer. `surface` is true for anything
/// but an ordinary window. `window` is null where nothing takes a press.
private func liveTargetReply(_ req: Json) throws -> Json {
    func number(_ value: Any?) -> Double? {
        guard let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(), n.doubleValue.isFinite else { return nil }
        return n.doubleValue
    }
    guard number(req["version"]) == 1, let x = number(req["x"]), let y = number(req["y"]), abs(x) <= 131_072,
          abs(y) <= 131_072, let scale = number(req["scale"]), scale > 0,
          let exclude = (req["exclude"] as? [NSNumber])?.compactMap({ number($0).flatMap { pid_t(exactly: $0) } }),
          exclude.count <= 8, exclude.allSatisfy({ $0 > 0 }) else {
        throw HelperError(code: "bad_request", message: "A point is required.")
    }
    let point = CGPoint(x: x / scale, y: y / scale)
    guard let entry = pressWindow(at: point, passing: exclude) else { return ["window": NSNull()] }
    var window: Json = ["hwnd": entry.id, "pid": Int(entry.pid), "surface": entry.layer != 0]
    var apps = [entry.owner]
    if entry.layer != 0 {
        try requireAccessibility()
        let (names, pid) = try surfaceApps(at: point, in: entry)
        apps = names
        if let pid { window["appPid"] = Int(pid) }
    }
    if let bundle = fileName(of: entry.pid, besides: entry.owner) { apps.append(bundle) }
    window["apps"] = apps
    return ["window": window]
}

/// The most of a dialog that is read for a question: elements looked at and characters kept.
private let describedNodes = 160, describedCharacters = 400

/// The name a control or a window gives itself. Never a value of something that can be written in.
private func describedName(_ element: AXUIElement) -> String? {
    for key in ["AXTitle", "AXDescription"] {
        if let name = cfString(attr(element, key))?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty {
            return name
        }
    }
    return nil
}

private func describedChildren(_ element: AXUIElement) -> [AXUIElement] {
    attr(element, "AXChildren") as? [AXUIElement] ?? []
}

private func isDialog(_ element: AXUIElement) -> Bool {
    let dialogs: Set<String> = ["AXSheet", "AXDialog", "AXSystemDialog", "AXApplicationDialog", "AXApplicationAlertDialog"]
    return dialogs.contains(cfString(attr(element, "AXRole")) ?? "") ||
        dialogs.contains(cfString(attr(element, "AXSubrole")) ?? "") || cfBool(attr(element, "AXModal")) == true
}

/// What the dialog's own static texts say, in reading order. No field is read.
private func describedDialog(_ dialog: AXUIElement, until: TimeInterval) -> String? {
    var queue = [dialog], said: [String] = [], seen = 0, length = 0
    while !queue.isEmpty, seen < describedNodes, length < describedCharacters,
          ProcessInfo.processInfo.systemUptime < until {
        let element = queue.removeFirst()
        seen += 1
        let role = cfString(attr(element, "AXRole")) ?? ""
        if cfBool(attr(element, "AXProtectedContent")) == true || role == "AXSecureTextField" { continue }
        if role == "AXStaticText" {
            let text = (cfString(attr(element, "AXValue")) ?? describedName(element) ?? "")
                .trimmingCharacters(in: .whitespacesAndNewlines)
            if !text.isEmpty {
                said.append(String(text.prefix(describedCharacters)))
                length += text.count
            }
        }
        queue.append(contentsOf: describedChildren(element))
    }
    return said.isEmpty ? nil : String(said.joined(separator: " ").prefix(describedCharacters))
}

/// What a press at a point would reach, or a key where the keyboard is, for the question a live session asks the
/// person first: the app, the window's title, the name of the control at the point, and where there is a dialog,
/// what it says and the name of its default button. Read only: nothing is sent, and no field's value is read.
private func liveDescribeReply(_ req: Json) throws -> Json {
    func number(_ value: Any?) -> Double? {
        guard let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(), n.doubleValue.isFinite else { return nil }
        return n.doubleValue
    }
    guard number(req["version"]) == 1,
          let exclude = (req["exclude"] as? [NSNumber])?.compactMap({ number($0).flatMap { pid_t(exactly: $0) } }),
          exclude.count <= 8, exclude.allSatisfy({ $0 > 0 }) else {
        throw HelperError(code: "bad_request", message: "A target is required.")
    }
    try requireAccessibility()
    let until = ProcessInfo.processInfo.systemUptime + 1.2
    AXUIElementSetMessagingTimeout(AXUIElementCreateSystemWide(), 0.2)
    var out: Json = [:]
    var owner: pid_t?
    var window: AXUIElement?
    var hit: AXUIElement?
    if let x = number(req["x"]), let y = number(req["y"]), let scale = number(req["scale"]), scale > 0,
       abs(x) <= 131_072, abs(y) <= 131_072 {
        let point = CGPoint(x: x / scale, y: y / scale)
        guard let entry = pressWindow(at: point, passing: exclude) else { return out }
        owner = entry.pid
        out["hwnd"] = entry.id
        let app = appElement(entry.pid)
        AXUIElementSetMessagingTimeout(app, 0.2)
        _ = AXUIElementCopyElementAtPosition(app, Float(point.x), Float(point.y), &hit)
        if let element = hit, let found = attr(element, "AXWindow"), CFGetTypeID(found) == AXUIElementGetTypeID() {
            window = (found as! AXUIElement)
        }
    } else {
        // The caller names the window it would send the key to, where that is not simply the one in front.
        let named = number(req["pid"]).flatMap { pid_t(exactly: $0) }
        let asked = number(req["window"]).flatMap { Int(exactly: $0) }
        var pid = named ?? keyboardPid() ?? frontmostPid()
        // The session's own bar can have the keyboard: the key goes to the app in front then.
        if let has = pid, exclude.contains(has) { pid = frontmostPid() }
        guard let pid, pid > 0, !exclude.contains(pid) else { return out }
        owner = pid
        let app = appElement(pid)
        AXUIElementSetMessagingTimeout(app, 0.2)
        if let asked {
            out["hwnd"] = asked
            window = (attr(app, "AXWindows") as? [AXUIElement])?.first {
                var id: CGWindowID = 0
                return _AXUIElementGetWindow($0, &id) == .success && Int(id) == asked
            }
        } else {
            if let id = focusedWindowId(pid: pid, timeout: 0.2) { out["hwnd"] = id }
            if let found = attr(app, "AXFocusedWindow"), CFGetTypeID(found) == AXUIElementGetTypeID() {
                window = (found as! AXUIElement)
            }
        }
        // The control a key would act on, where one of that window has the keyboard.
        if let found = attr(app, "AXFocusedUIElement"), CFGetTypeID(found) == AXUIElementGetTypeID(),
           let window, let own = attr(found as! AXUIElement, "AXWindow"), CFEqual(own, window) {
            hit = (found as! AXUIElement)
        }
    }
    guard let pid = owner, !exclude.contains(pid), !protectedPointOwners.contains(bundleOf(pid) ?? "") else { return [:] }
    out["app"] = appNames(of: pid).shown
    // The control at the point, or the one its text stands in.
    var element = hit, dialog: AXUIElement?, steps = 0
    while let current = element, steps < 12, ProcessInfo.processInfo.systemUptime < until {
        let role = cfString(attr(current, "AXRole")) ?? ""
        if out["control"] == nil, pointControlRoles.contains(role), let name = describedName(current) {
            out["control"] = String(name.prefix(160))
        }
        if dialog == nil, isDialog(current) { dialog = current }
        if role == "AXWindow" || role == "AXApplication" { break }
        guard let parent = attr(current, "AXParent"), CFGetTypeID(parent) == AXUIElementGetTypeID() else { break }
        element = (parent as! AXUIElement)
        steps += 1
    }
    if out["control"] == nil, let start = hit, cfString(attr(start, "AXRole")) == "AXStaticText",
       let text = cfString(attr(start, "AXValue")) {
        out["control"] = String(text.prefix(160))
    }
    if let window {
        if let title = cfString(attr(window, "AXTitle")), !title.isEmpty { out["window"] = String(title.prefix(200)) }
        if dialog == nil {
            dialog = isDialog(window) ? window
                : describedChildren(window).first { cfString(attr($0, "AXRole")) == "AXSheet" }
        }
    }
    if let dialog, let says = describedDialog(dialog, until: until) { out["dialog"] = says }
    if let from = dialog ?? window, let button = attr(from, "AXDefaultButton"),
       CFGetTypeID(button) == AXUIElementGetTypeID(), let name = describedName(button as! AXUIElement) {
        out["button"] = String(name.prefix(160))
    }
    return out
}

/// One click at a point that a person's live session chose. It needs no picture of its own: the window
/// and the control are read here, right before the events go out, and the reply does not wait for an
/// effect. `done` means that both events were posted, nothing more.
private func pressPointReply(_ req: Json) throws -> Json {
    func number(_ value: Any?) -> Double? {
        guard let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(), n.doubleValue.isFinite else { return nil }
        return n.doubleValue
    }
    guard number(req["version"]) == 1, let name = req["label"] as? String, !name.isEmpty, name.utf16.count <= 160,
          name.trimmingCharacters(in: .whitespacesAndNewlines) == name,
          name.rangeOfCharacter(from: .controlCharacters.union(.newlines)) == nil,
          let expires = number(req["expiresAt"]), expires.rounded() == expires,
          let hwnd = number(req["hwnd"]), let id = Int(exactly: hwnd), id > 0, let pid = number(req["pid"]), pid > 0,
          let app = req["app"] as? String, let x = number(req["x"]), let y = number(req["y"]),
          let scale = number(req["scale"]), scale > 0, let b = req["bounds"] as? Json,
          let strict = pointModeFlag(req["named"]) else {
        throw HelperError(code: "bad_request", message: "A window, a point and a label are required.")
    }
    // Any key, button or scroll from here on is the person's own and stops the press.
    let actions = personActionRevision()
    let remaining = expires / 1000 - Date().timeIntervalSince1970
    guard remaining > 0, remaining <= 5 else { throw visualFailure("visual_frame") }
    var deadline = ProcessInfo.processInfo.systemUptime + min(remaining, 2)
    let point = CGPoint(x: x, y: y)
    guard let entry = listWindowEntries().first(where: { $0.id == id }), Double(entry.pid) == pid, entry.pid != getpid(),
          entry.owner == app, mainScale() == scale, entry.bounds.contains(point),
          number(b["x"]) == (entry.bounds.minX * scale).rounded(), number(b["y"]) == (entry.bounds.minY * scale).rounded(),
          number(b["width"]) == (entry.bounds.width * scale).rounded(),
          number(b["height"]) == (entry.bounds.height * scale).rounded() else { throw visualFailure("visual_owner") }
    try requireAccessibility()
    escapeWatcher.start()
    let escapes = escapeWatcher.count
    func check() throws {
        guard visibleAt(point, entry), mainScale() == scale else { throw visualFailure("visual_owner") }
        guard personActionRevision() == actions, escapes == escapeWatcher.count, inputClearForPress()
        else { throw visualFailure("visual_input") }
        guard ProcessInfo.processInfo.systemUptime < deadline else { throw visualFailure("visual_frame") }
    }
    try check()
    inputOwner.accepted {
        personActionRevision() == actions && escapes == escapeWatcher.count
            && ProcessInfo.processInfo.systemUptime < deadline
    }
    // A window, notification or floating panel can be what the person saw at the point. The name then decides.
    try pressExactPoint(in: entry, point: point, name: name, strict: strict || coveredByAnotherApp(point, entry),
                        scale: scale, deadline: deadline, spoken: true, check: check, renewed: {
        deadline = ProcessInfo.processInfo.systemUptime + min(max(expires / 1000 - Date().timeIntervalSince1970, 0), 2)
        return deadline
    })
    return ["done": true, "hwnd": id]
}

/// A key, button or wheel input from the person in the last `seconds`. Pointer movement alone does not count.
func personActedWithin(_ seconds: Double) -> Bool {
    personInputKinds.filter { $0 != .mouseMoved }.contains { kind in
        let since = secondsSincePerson(kind)
        return since >= 0 && since < seconds
    }
}

// MARK: - Live input parts that read nothing from the screen

/// The mouse button of a live click.
enum LiveButton: String {
    case left, right, middle

    var down: NSEvent.EventType {
        switch self {
        case .left: return .leftMouseDown
        case .right: return .rightMouseDown
        case .middle: return .otherMouseDown
        }
    }

    var up: NSEvent.EventType {
        switch self {
        case .left: return .leftMouseUp
        case .right: return .rightMouseUp
        case .middle: return .otherMouseUp
        }
    }

    /// A move while this button is down.
    var dragged: NSEvent.EventType {
        switch self {
        case .left: return .leftMouseDragged
        case .right: return .rightMouseDragged
        case .middle: return .otherMouseDragged
        }
    }

    /// Quartz numbers the buttons from 0, and every button past the second is an "other" one.
    var number: Int64 {
        switch self {
        case .left: return 0
        case .right: return 1
        case .middle: return 2
        }
    }
}

/// Absent means a left click. Nil means a malformed button.
func liveButton(_ raw: Any?) -> LiveButton? {
    guard let raw else { return .left }
    return (raw as? String).flatMap(LiveButton.init(rawValue:))
}

/// A modifier key's own virtual key code and the flags it sets while it is down, the side-specific
/// device bit included, as the keyboard itself reports them. Pressed on its own, such a key goes out as
/// a flags-changed pair, never as a key down and up.
let modifierKeyFlags: [Int: CGEventFlags] = [
    55: CGEventFlags(rawValue: 0x100008), 54: CGEventFlags(rawValue: 0x100010),
    56: CGEventFlags(rawValue: 0x20002), 60: CGEventFlags(rawValue: 0x20004),
    58: CGEventFlags(rawValue: 0x80020), 61: CGEventFlags(rawValue: 0x80040),
    59: CGEventFlags(rawValue: 0x40001), 62: CGEventFlags(rawValue: 0x42000),
    63: .maskSecondaryFn,
]

/// The device-independent part of modifier flags, which a held modifier name sets.
let deviceIndependentModifiers: CGEventFlags = [.maskShift, .maskControl, .maskAlternate, .maskCommand, .maskSecondaryFn]

/// The down and up of a modifier key pressed on its own, with whatever else is held, or nil for a key
/// that is no modifier. A modifier that is already held cannot be pressed again: that is a malformed request. Where
/// what is held says that only the other side's key of it is down, this side's is free.
func modifierTapFlags(code: Int, held: CGEventFlags) throws -> (down: CGEventFlags, up: CGEventFlags)? {
    guard let own = modifierKeyFlags[code] else { return nil }
    let name = own.intersection(deviceIndependentModifiers)
    let other = modifierKeyFlags.values.filter { $0 != own && $0.contains(name) }
        .reduce(into: CGEventFlags()) { $0.formUnion($1.subtracting(deviceIndependentModifiers)) }
    guard held.isDisjoint(with: name) ||
        (held.isDisjoint(with: own.subtracting(name)) && !held.isDisjoint(with: other)) else {
        throw HelperError(code: "bad_request", message: "That modifier is already held.")
    }
    return (held.union(own), held)
}

/// One live click that went out, so that the next one at the same place can count as its second.
struct LiveClick: Equatable {
    let window: Int
    let pid: pid_t
    let bounds: CGRect
    let point: CGPoint
    let button: LiveButton
    /// System uptime when the button went up.
    let up: TimeInterval
    let count: Int
    /// The person's key, button and wheel input, and their Escape presses, when the click arrived.
    let actions: UInt64
    let escapes: Int
}

/// The click count for a live click that arrived at `arrival`, counted when it has the same window,
/// where it was, the same process, button and point, no input of the person's in between, and at most the
/// system's double-click interval from the last release. Then it is one more than the last count, with no
/// upper limit, as a mouse on macOS counts. Anything else is a single click.
func liveClickCount(after last: LiveClick?, window: Int, pid: pid_t, bounds: CGRect, point: CGPoint,
                    button: LiveButton, arrival: TimeInterval, interval: TimeInterval,
                    actions: UInt64, escapes: Int) -> Int {
    guard let last, last.window == window, last.pid == pid, last.bounds == bounds, last.point == point,
          last.button == button, last.actions == actions, last.escapes == escapes,
          arrival >= last.up, arrival - last.up <= interval, last.count < Int.max else { return 1 }
    return last.count + 1
}

/// The last live click. Any helper command that can act, a refused click, a window change or the person's
/// own input ends the run of clicks. An input the host refuses never reaches the helper and sends nothing,
/// so the run goes on across it.
final class LiveClicks {
    private let lock = NSLock()
    private var last: LiveClick?
    private var generation: UInt64 = 0

    func reset() {
        lock.lock(); defer { lock.unlock() }
        last = nil
        generation &+= 1
    }

    /// Taken when a click arrives. Whatever resets the record from then on keeps that click from counting.
    func begin() -> UInt64 {
        lock.lock(); defer { lock.unlock() }
        return generation
    }

    func count(since turn: UInt64, _ decide: (LiveClick?) -> Int) -> Int {
        lock.lock(); defer { lock.unlock() }
        return generation == turn ? decide(last) : 1
    }

    func record(_ click: LiveClick, since turn: UInt64) {
        lock.lock(); defer { lock.unlock() }
        guard generation == turn else { return }
        last = click
    }
}

let liveClicks = LiveClicks()

/// Commands that neither send input nor change a window, so a run of live clicks goes on across them.
let liveClickNeutralCommands: Set<String> = [
    "permissions", "windows", "displays", "presence", "snapshot", "seq", "wait_change", "identity", "resolve",
    "capture_window", "sample_focused_window", "selfcheck", "locate_app_icon", "draft_boundary", "live_click",
    "live_escapes", "live_drag_stop", "live_target", "live_person", "shortcuts_taken",
    "live_hold", "live_move", "live_release", "live_end", "answer_card", "live_describe", "password_at",
]

/// The key for one character on a keyboard layout, with the shift and option it needs.
struct LayoutKey: Equatable {
    let code: Int
    let shift: Bool
    let option: Bool

    var flags: [String] { (shift ? ["shift"] : []) + (option ? ["option"] : []) }
}

/// The keypad's keys. They often type what other keys type, and apps tell the two apart, so a keypad key
/// is only the fallback for a character that no other key types.
let keypadKeyCodes: Set<Int> = [65, 67, 69, 71, 75, 76, 78, 81, 82, 83, 84, 85, 86, 87, 88, 89, 91, 92, 95]

/// Which key types each character, from what `translate` says a key types under Carbon's modifier bits
/// (command 1, shift 2, option 8, as UCKeyTranslate takes them). `translate` answers nil for a key that types
/// nothing at once. Among the keys off the keypad fewest modifiers win, then the lowest code, so a character
/// with a key of its own never needs shift or option. A keypad key counts only for a character that no other
/// key types in any of the four states: any such key replaces it, and it never replaces anything.
/// Only single characters count, and no control character: keys such as Return or an arrow keep their names.
func layoutKeyMap(command: Bool, translate: (Int, UInt32) -> String?) -> [String: LayoutKey] {
    var map: [String: LayoutKey] = [:]
    for (shift, option) in [(false, false), (true, false), (false, true), (true, true)] {
        let bits: UInt32 = (command ? 1 : 0) | (shift ? 2 : 0) | (option ? 8 : 0)
        for code in 0..<128 {
            guard let typed = translate(code, bits)?.precomposedStringWithCanonicalMapping, typed.count == 1,
                  !typed.unicodeScalars.contains(where: { $0.properties.generalCategory == .control }) else { continue }
            if let kept = map[typed],
               keypadKeyCodes.contains(code) || !keypadKeyCodes.contains(kept.code) { continue }
            map[typed] = LayoutKey(code: code, shift: shift, option: option)
        }
    }
    return map
}

/// What one key types on `layout`. Without command a dead key types nothing until the next key, so it stands
/// for no character there. With command a key is a shortcut, and its dead-key state does not matter.
private func translateKey(_ layout: UnsafePointer<UCKeyboardLayout>, kind: UInt32, code: Int, bits: UInt32) -> String? {
    var dead: UInt32 = 0, length = 0
    var units = [UniChar](repeating: 0, count: 8)
    let options = bits & 1 == 0 ? OptionBits(0) : OptionBits(kUCKeyTranslateNoDeadKeysMask)
    guard UCKeyTranslate(layout, UInt16(code), UInt16(kUCKeyActionDown), bits, kind, options, &dead,
                         units.count, &length, &units) == noErr, length > 0, dead == 0 else { return nil }
    return String(utf16CodeUnits: units, count: length)
}

/// The keys of the keyboard layout selected now: one map without command and one with
/// it, kept until another layout or keyboard type is selected. Nothing about a language is written down here.
final class LayoutKeys {
    private let lock = NSLock()
    private var layout: Data?
    private var kind: UInt32 = 0
    private var plain: [String: LayoutKey] = [:]
    private var command: [String: LayoutKey] = [:]

    /// Nil when the selected layout has no key for the character.
    func key(for character: String, command held: Bool) -> LayoutKey? {
        keys(command: held)[character.precomposedStringWithCanonicalMapping]
    }

    /// The whole map, by each character as `precomposedStringWithCanonicalMapping` writes it.
    func keys(command held: Bool) -> [String: LayoutKey] {
        // The text input source APIs belong to the main thread.
        let current = onMain { () -> (Data, UInt32)? in
            guard let source = TISCopyCurrentKeyboardLayoutInputSource()?.takeRetainedValue(),
                  let raw = TISGetInputSourceProperty(source, kTISPropertyUnicodeKeyLayoutData) else { return nil }
            return (Unmanaged<CFData>.fromOpaque(raw).takeUnretainedValue() as Data, UInt32(LMGetKbdType()))
        }
        guard let current, current.0.count >= MemoryLayout<UCKeyboardLayout>.size else { return [:] }
        let (data, kind) = current
        lock.lock(); defer { lock.unlock() }
        if data != layout || kind != self.kind {
            data.withUnsafeBytes { bytes in
                guard let layout = bytes.baseAddress?.assumingMemoryBound(to: UCKeyboardLayout.self) else { return }
                plain = layoutKeyMap(command: false) { translateKey(layout, kind: kind, code: $0, bits: $1) }
                command = layoutKeyMap(command: true) { translateKey(layout, kind: kind, code: $0, bits: $1) }
            }
            layout = data
            self.kind = kind
        }
        return held ? command : plain
    }
}

let layoutKeys = LayoutKeys()

/// Whether a plain keyboard layout is selected. An input method composes text of its own from the keys it gets.
private func plainLayoutSelected() -> Bool {
    onMain {
        guard let source = TISCopyCurrentKeyboardInputSource()?.takeRetainedValue(),
              let raw = TISGetInputSourceProperty(source, kTISPropertyInputSourceType) else { return false }
        return CFEqual(Unmanaged<CFString>.fromOpaque(raw).takeUnretainedValue(), kTISTypeKeyboardLayout)
    }
}

/// One character for a live key: a single grapheme, at most 16 UTF-16 units, without control characters
/// or line and paragraph separators. Nil otherwise.
func liveCharacter(_ raw: Any?) -> String? {
    guard let text = (raw as? String)?.precomposedStringWithCanonicalMapping, text.count == 1, text.utf16.count <= 16,
          !text.unicodeScalars.contains(where: {
              [.control, .lineSeparator, .paragraphSeparator].contains($0.properties.generalCategory)
          }) else { return nil }
    return text
}

/// What a live key or wheel request carries, checked before anything is read from the screen.
struct LiveInputRequest: Equatable {
    let expires: Double
    let flags: [String]
    let code: Int?
    let dy: Int32, dx: Int32
    let point: CGPoint?
    var scale: Double? = nil
    let hwnd: Int?, pid: pid_t?
    let exclude: [pid_t]
    /// A key named by the character it types, instead of `code`.
    var character: String? = nil
    var button: LiveButton = .left
    /// The visible name of what a click is meant for, where the session gave one.
    var label: String? = nil
    /// The person's actions as of when the host chose the window of a key or text, where it did so from an earlier
    /// click: once they act, nothing of it is done.
    var chosen: UInt64? = nil
    /// For a click on an ordinary window without a name: its process. The window is then looked at again where it
    /// moved before anything was posted.
    var owner: pid_t? = nil
}

/// The visible name of a control as a live session gives it: one line, not blank, without padding.
private func visibleName(_ name: String) -> Bool {
    !name.isEmpty && name.utf16.count <= 160 && name.trimmingCharacters(in: .whitespacesAndNewlines) == name &&
        name.rangeOfCharacter(from: .controlCharacters.union(.newlines)) == nil
}

/// The version of a live key, text or system shortcut that goes to the process and window it names, or nowhere. An older
/// helper refuses it before anything goes out. A host from before it sends version 1, whose key and text go to that app
/// only, as they did.
private let liveKeyboardVersion = 3

func liveInputRequest(_ req: Json, wheel: Bool, click: Bool = false) -> LiveInputRequest? {
    var request = liveInputShape(req, wheel: wheel, click: click)
    request?.chosen = (req["actionRevision"] as? NSNumber)?.uint64Value
    return request
}

private func liveInputShape(_ req: Json, wheel: Bool, click: Bool) -> LiveInputRequest? {
    func number(_ value: Any?) -> Double? {
        guard let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(), n.doubleValue.isFinite else { return nil }
        return n.doubleValue
    }
    func integer(_ value: Any?) -> Int? { number(value).flatMap { Int(exactly: $0) } }
    let modifiers = ["command", "control", "option", "shift", "fn"]
    guard let version = integer(req["version"]), version == 1 || (!wheel && version == liveKeyboardVersion),
          let expires = number(req["expiresAt"]), expires.rounded() == expires,
          let flags = req["flags"] as? [String], flags.count <= modifiers.count, Set(flags).count == flags.count,
          flags.allSatisfy(modifiers.contains),
          let exclude = (req["exclude"] as? [NSNumber])?.compactMap({ integer($0).map { pid_t($0) } }),
          exclude.count <= 8, exclude.allSatisfy({ $0 > 0 }) else { return nil }
    // Only a click names a button, and only a key a character.
    guard click || (req["button"] == nil && req["label"] == nil), !wheel || req["character"] == nil else { return nil }
    if wheel {
        // Physical pixels of the global window list, as a live session reports them.
        guard let x = number(req["x"]), let y = number(req["y"]), let scale = number(req["scale"]), scale > 0,
              abs(x) <= 131_072, abs(y) <= 131_072, let hwnd = integer(req["hwnd"]), hwnd > 0,
              req["code"] == nil, req["pid"] == nil else { return nil }
        if click {
            // A click carries no wheel distance. Held modifiers go on both of its events.
            guard req["dy"] == nil, req["dx"] == nil, let button = liveButton(req["button"]) else { return nil }
            var label: String?
            if let raw = req["label"] {
                guard let name = raw as? String, visibleName(name) else { return nil }
                label = name
            }
            var owner: pid_t?
            if let raw = req["owner"] {
                guard let pid = integer(raw).flatMap({ pid_t(exactly: $0) }), pid > 0 else { return nil }
                owner = pid
            }
            return LiveInputRequest(expires: expires, flags: flags, code: nil, dy: 0, dx: 0,
                                    point: CGPoint(x: x / scale, y: y / scale), scale: scale, hwnd: hwnd, pid: nil,
                                    exclude: exclude, button: button, label: label, owner: owner)
        }
        guard let dy = integer(req["dy"]), let dx = integer(req["dx"]), abs(dy) <= 10_000, abs(dx) <= 10_000,
              dy != 0 || dx != 0 else { return nil }
        return LiveInputRequest(expires: expires, flags: flags, code: nil, dy: Int32(dy), dx: Int32(dx),
                                point: CGPoint(x: x / scale, y: y / scale), scale: scale, hwnd: hwnd, pid: nil,
                                exclude: exclude)
    }
    // A key names no window when the app in front has none.
    let hwnd = integer(req["hwnd"])
    guard req["hwnd"] == nil || (hwnd ?? 0) > 0, let pid = integer(req["pid"]), pid > 0, req["x"] == nil,
          req["dy"] == nil else { return nil }
    // A key is named by its code or by the one character it types, never both.
    if req["character"] != nil {
        guard req["code"] == nil, let character = liveCharacter(req["character"]) else { return nil }
        return LiveInputRequest(expires: expires, flags: flags, code: nil, dy: 0, dx: 0, point: nil,
                                hwnd: hwnd, pid: pid_t(pid), exclude: exclude, character: character)
    }
    guard let code = integer(req["code"]), (0...127).contains(code) else { return nil }
    return LiveInputRequest(expires: expires, flags: flags, code: code, dy: 0, dx: 0, point: nil,
                            hwnd: hwnd, pid: pid_t(pid), exclude: exclude)
}

/// The bounds of a live drag: points in its path, milliseconds for one leg and for all of them.
let liveDragMaxPoints = 32, liveDragMaxLegMs = 5_000, liveDragMaxTotalMs = 10_000
/// The pace of a leg that names no time, in points per second: a balanced cursor speed.
let liveDragPointsPerSecond = 5_200.0
/// Seconds between two steps of a drag.
let liveDragStepSeconds = 0.008
/// How long the drag pasteboard is watched after the button came up: an app can begin a drag-and-drop session
/// while it handles the last steps, after the helper's last look.
let liveDragSettleSeconds = 0.3
/// The largest token a drag may carry: every whole number up to it is exact in JSON's doubles.
let liveDragMaxToken = 9_007_199_254_740_991

/// What a live drag carries, checked before anything is read from the screen.
struct LiveDragRequest: Equatable {
    let expires: Double
    let flags: [String]
    let hwnd: Int
    let scale: Double
    let exclude: [pid_t]
    let button: LiveButton
    /// Global points: where the button goes down, each waypoint, and where it comes up.
    let path: [CGPoint]
    /// Milliseconds for each leg between two points, 0 for the helper's own pace.
    let durations: [Int]
    /// The host's name for this drag, which a `live_drag_stop` names to stop it.
    let token: Int

    /// What the checks of a live input see: the button goes down at the first point.
    var guarded: LiveInputRequest {
        LiveInputRequest(expires: expires, flags: flags, code: nil, dy: 0, dx: 0, point: path.first, scale: scale,
                         hwnd: hwnd, pid: nil, exclude: exclude, button: button)
    }
}

/// A live drag request, read whole, or nil. The path is in physical pixels of the window list, like a live
/// click's point: 2 to 32 points, finite and at most 131072 either way. Each leg has a whole number of
/// milliseconds from 0 to 5000, and all of them together at most 10000. The token is a whole number from 1.
func liveDragRequest(_ req: Json) -> LiveDragRequest? {
    func number(_ value: Any?) -> Double? {
        guard let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(), n.doubleValue.isFinite else { return nil }
        return n.doubleValue
    }
    func integer(_ value: Any?) -> Int? { number(value).flatMap { Int(exactly: $0) } }
    let modifiers = ["command", "control", "option", "shift", "fn"]
    guard integer(req["version"]) == 1, let expires = number(req["expiresAt"]), expires.rounded() == expires,
          let flags = req["flags"] as? [String], flags.count <= modifiers.count, Set(flags).count == flags.count,
          flags.allSatisfy(modifiers.contains),
          let exclude = (req["exclude"] as? [NSNumber])?.compactMap({ integer($0).map { pid_t($0) } }),
          exclude.count <= 8, exclude.allSatisfy({ $0 > 0 }),
          let hwnd = integer(req["hwnd"]), hwnd > 0, let scale = number(req["scale"]), scale > 0,
          let button = liveButton(req["button"]),
          // The points are in the path: nothing of a single point, a key or a wheel.
          ["x", "y", "to", "dy", "dx", "code", "character", "pid", "count"].allSatisfy({ req[$0] == nil }),
          let rawPath = req["path"] as? [Any], (2...liveDragMaxPoints).contains(rawPath.count),
          let rawDurations = req["durations"] as? [Any], rawDurations.count == rawPath.count - 1,
          let token = liveDragToken(req["token"]) else { return nil }
    var path: [CGPoint] = []
    for raw in rawPath {
        guard let point = raw as? Json, let x = number(point["x"]), let y = number(point["y"]),
              abs(x) <= 131_072, abs(y) <= 131_072 else { return nil }
        path.append(CGPoint(x: x / scale, y: y / scale))
    }
    var durations: [Int] = []
    for raw in rawDurations {
        guard let ms = integer(raw), (0...liveDragMaxLegMs).contains(ms) else { return nil }
        durations.append(ms)
    }
    guard durations.reduce(0, +) <= liveDragMaxTotalMs else { return nil }
    return LiveDragRequest(expires: expires, flags: flags, hwnd: hwnd, scale: scale, exclude: exclude, button: button,
                           path: path, durations: durations, token: token)
}

/// A drag's token, or nil: a whole number from 1, never a boolean or text.
func liveDragToken(_ value: Any?) -> Int? {
    guard let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(), n.doubleValue.isFinite,
          let token = Int(exactly: n.doubleValue), (1...liveDragMaxToken).contains(token) else { return nil }
    return token
}

/// The token of a well-formed `live_drag_stop`.
private func liveStopToken(_ req: Json) -> Int? {
    guard let version = req["version"] as? NSNumber, CFGetTypeID(version) != CFBooleanGetTypeID(),
          version.intValue == 1, version.doubleValue == 1,
          Set(req.keys).isSubset(of: ["id", "cmd", "version", "token"]) else { return nil }
    return liveDragToken(req["token"])
}

/// Answers a stop. The connection's own thread marked what it names, and let go of what that had down, as it read
/// the request: a drag's button came up where it went down.
private func liveDragStopReply(_ req: Json) throws -> Json {
    guard liveStopToken(req) != nil else {
        throw HelperError(code: "bad_request", message: "A drag's token is required.")
    }
    return ["done": true]
}

/// Seconds for each leg of a drag. A leg that names its time keeps it. One that does not moves at the helper's
/// own pace, in a time that grows with its length. If those legs would take the
/// drag past its 10 seconds, only they are made faster, all by the same factor.
func liveDragLegTimes(_ path: [CGPoint], durations: [Int]) -> [Double] {
    let paced = zip(path, path.dropFirst()).map { Double(hypot($1.x - $0.x, $1.y - $0.y)) / liveDragPointsPerSecond }
    let timed = durations.reduce(0, +)
    let own = zip(durations, paced).reduce(0.0) { $0 + ($1.0 == 0 ? $1.1 : 0) }
    let room = Double(max(liveDragMaxTotalMs - timed, 0)) / 1000
    let factor = own > room ? room / own : 1
    return zip(durations, paced).map { $0 > 0 ? Double($0) / 1000 : $1 * factor }
}

/// Smoothstep: a drag starts and ends gently.
func liveDragEase(_ progress: Double) -> Double {
    let p = min(max(progress, 0), 1)
    return p * p * (3 - 2 * p)
}

/// One step of a drag: where it goes, and how far it moved from the last step of its leg in whole points.
struct LiveDragStep: Equatable {
    let point: CGPoint
    let dx: Int64, dy: Int64
}

/// Walks a drag's legs on a monotonic clock: a step every `interval`, placed by smoothstep, the last one of each
/// leg exactly on its end. The first step of the first leg is where the button went down; a later leg skips its
/// first step, which would only repeat the point before. A leg with no time is one step to its end. A leg of no
/// length that has time holds still for it, and posts nothing. `check` runs before every step, and every
/// `interval` while the drag holds still, with the point it is for. Whatever it throws stops the walk there.
func walkLiveDrag(_ path: [CGPoint], legs: [Double], interval: Double = liveDragStepSeconds,
                  now: () -> TimeInterval, sleep: (TimeInterval) -> Void,
                  check: (CGPoint) throws -> Void, step: (LiveDragStep) throws -> Void) throws {
    for (index, duration) in legs.enumerated() where index + 1 < path.count {
        let from = path[index], to = path[index + 1]
        let dx = Double(to.x - from.x), dy = Double(to.y - from.y)
        let still = dx == 0 && dy == 0
        var offset: (x: Int64, y: Int64) = (0, 0)
        func post(_ progress: Double) throws {
            let eased = progress >= 1 ? 1 : liveDragEase(progress)
            let point = progress >= 1 ? to : CGPoint(x: Double(from.x) + eased * dx, y: Double(from.y) + eased * dy)
            try check(point)
            let next = (x: Int64((eased * dx).rounded()), y: Int64((eased * dy).rounded()))
            try step(LiveDragStep(point: point, dx: next.x - offset.x, dy: next.y - offset.y))
            offset = next
        }
        guard duration > 0 else {
            if !still { try post(1) }
            continue
        }
        let start = now(), end = start + duration
        var first = true
        while true {
            let current = now()
            let progress = current >= end ? 1 : (current - start) / duration
            if still {
                try check(to)
            } else if !(first && index > 0 && progress < 1) {
                try post(progress)
            }
            first = false
            if progress >= 1 { break }
            let after = now()
            sleep(max(min(after + interval, end) - after, 0))
        }
    }
}

/// Every place along the path, at most `spacing` points apart, lies in `entry` and in no window in front of it.
/// `windows` runs front to back, as the window list does.
func liveDragPathVisible(_ path: [CGPoint], in entry: WindowEntry, windows: [WindowEntry], spacing: Double = 4) -> Bool {
    func ours(_ point: CGPoint) -> Bool {
        guard entry.bounds.contains(point), let top = windows.first(where: { $0.bounds.contains(point) }) else { return false }
        return top.id == entry.id && top.pid == entry.pid && top.owner == entry.owner && top.bounds == entry.bounds
    }
    let samples = liveDragSamples(path, spacing: spacing)
    return !samples.isEmpty && samples.allSatisfy(ours)
}

/// Places along the path, at most `spacing` points apart: its first point, then each leg's in-between places
/// and its end.
func liveDragSamples(_ path: [CGPoint], spacing: Double = 4) -> [CGPoint] {
    guard let start = path.first else { return [] }
    var samples = [start]
    for (a, b) in zip(path, path.dropFirst()) {
        let length = Double(hypot(b.x - a.x, b.y - a.y))
        let count = max(1, Int((length / spacing).rounded(.up)))
        for i in 1...count {
            let t = CGFloat(i) / CGFloat(count)
            samples.append(CGPoint(x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t))
        }
    }
    return samples
}

/// A window on screen at any layer, as the window list gives them front to back. Floating windows, panels, menus
/// and notifications are here too, which the windows a person works in (`listWindowEntries`) leave out.
struct ScreenWindow: Equatable {
    let id: Int
    let pid: pid_t
    let bounds: CGRect
    /// Drawn, and in pictures. A window left out of every picture, as Namzu's own pointer is, covers nothing that
    /// anybody pointed at.
    let shown: Bool
}

func screenWindows() -> [ScreenWindow] {
    guard let raw = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
        as? [[String: Any]] else { return [] }
    return raw.compactMap { window in
        guard let id = window[kCGWindowNumber as String] as? Int, let pid = window[kCGWindowOwnerPID as String] as? Int,
              let b = window[kCGWindowBounds as String] as? [String: Any] else { return nil }
        let shown = (window[kCGWindowAlpha as String] as? Double ?? 1) > 0.01 &&
            window[kCGWindowSharingState as String] as? Int != 0
        let bounds = CGRect(x: num(b["X"]), y: num(b["Y"]), width: num(b["Width"]), height: num(b["Height"]))
        return ScreenWindow(id: id, pid: pid_t(pid), bounds: bounds, shown: shown)
    }
}

/// The shown windows of other apps in front of `entry` that contain any of `points`, front to back, each with the
/// first of those points it contains. Nil when `entry` is not on screen. Only the system's hit test can say whether
/// one takes the pointer there or lets it through, as a click-through overlay does.
func liveDragCovers(_ points: [CGPoint], in entry: WindowEntry,
                    windows: [ScreenWindow]) -> [(window: ScreenWindow, point: CGPoint)]? {
    guard let index = windows.firstIndex(where: { $0.id == entry.id }) else { return nil }
    return windows[..<index].compactMap { window in
        guard window.pid != entry.pid, window.shown,
              let point = points.first(where: { window.bounds.contains($0) }) else { return nil }
        return (window, point)
    }
}

private func bundleOf(_ pid: pid_t) -> String? {
    onMain { NSRunningApplication(processIdentifier: pid)?.bundleIdentifier }
}

private let appNamesLock = NSLock()
private var appNamesKept: [pid_t: (app: NSRunningApplication, shown: String, file: String?)] = [:]

/// The name the system shows for an application and its file name. They are kept until macOS says that the
/// application ended, so that a listing or a press does not wait for the main thread to be told them again.
private func appNames(of pid: pid_t) -> (shown: String, file: String?) {
    appNamesLock.lock()
    let kept = appNamesKept[pid]
    appNamesLock.unlock()
    if let kept, !kept.app.isTerminated { return (kept.shown, kept.file) }
    let found = onMain { () -> (app: NSRunningApplication, shown: String, file: String?)? in
        guard let app = NSRunningApplication(processIdentifier: pid) else { return nil }
        return (app, app.localizedName ?? "", app.bundleURL?.deletingPathExtension().lastPathComponent)
    }
    guard let found else { return ("", nil) }
    // One still starting may not have a name yet: only both are kept.
    guard !found.shown.isEmpty, found.file != nil else { return (found.shown, found.file) }
    appNamesLock.lock()
    appNamesKept = appNamesKept.filter { !$0.value.app.isTerminated }
    appNamesKept[pid] = found
    appNamesLock.unlock()
    return (found.shown, found.file)
}

/// The application's file name where `shown`, the name the system gives it, is another one: a system set to
/// another language translates the names of its own apps, and a rule about an app may name either.
private func fileName(of pid: pid_t, besides shown: String) -> String? {
    appNames(of: pid).file.flatMap { $0.isEmpty || $0 == shown ? nil : $0 }
}

/// The process that holds macOS's secure keyboard input, as an app does while a password field has the keyboard.
/// Nil when macOS names none.
private func secureInputHolder() -> pid_t? {
    let root = IORegistryGetRootEntry(kIOMainPortDefault)
    defer { IOObjectRelease(root) }
    let users = IORegistryEntryCreateCFProperty(root, "IOConsoleUsers" as CFString, kCFAllocatorDefault, 0)?
        .takeRetainedValue() as? [[String: Any]]
    return users?.lazy.compactMap { ($0["kCGSSessionSecureInputPID"] as? NSNumber)?.int32Value }.first
}

/// Whether secure input keeps keys and text from `pid`: the app itself holds it, or macOS does not name another app
/// that does. Any app in the background can hold it for as long as it likes, which says nothing about this one.
func secureInputBlocks(_ pid: pid_t, enabled: Bool, holder: () -> pid_t?, isApp: (pid_t) -> Bool) -> Bool {
    guard enabled else { return false }
    guard let other = holder(), other != pid else { return true }
    return !isApp(other)
}

/// What the person had done when a live input was accepted.
private struct PersonMark {
    let actions: UInt64
    let escapes: Int
}

private func personMarkNow() -> PersonMark {
    escapeWatcher.start()
    return PersonMark(actions: liveActionRevision(), escapes: escapeWatcher.count)
}

/// A password field of `keyboard`, or of the process that has the keyboard for it, keeps keys and text out.
private func requireNoSecureInput(_ keyboard: pid_t, exclude: [pid_t]) throws {
    guard onMain({ IsSecureEventInputEnabled() }) else { return }
    // The field can be in another process than the window, as in a dialog of the system.
    let owner = keyboardPid().flatMap { exclude.contains($0) ? nil : $0 } ?? keyboard
    let isApp = { (pid: pid_t) in onMain { NSRunningApplication(processIdentifier: pid) != nil } }
    for pid in Set([keyboard, owner]) where secureInputBlocks(pid, enabled: true, holder: secureInputHolder, isApp: isApp) {
        throw visualFailure("visual_secure")
    }
}

/// The checks that follow the lookup of the target, which an app can be slow to answer: what can have changed while
/// it did, read from the system only. The request's own deadline counts, so that a slow app is not refused, until
/// the input is `underWay`. While this input's modifiers are down (`holding`) they are not read as the person's.
private func liveInputStill(_ request: LiveInputRequest, keyboard: pid_t, since mark: PersonMark,
                            underWay: @escaping () -> Bool = { false }) -> (_ holding: Bool) throws -> Void {
    return { holding in
        try inputOwner.requireGoing()
        try requireNoSecureInput(keyboard, exclude: request.exclude)
        guard mark.escapes == escapeWatcher.count, liveActionRevision() == mark.actions else {
            throw visualFailure("visual_input")
        }
        guard holding || (inputClearForPress() && !personHoldsKey()) else {
            throw visualFailure(sessionOnConsole() ? "visual_input" : "visual_locked")
        }
        guard underWay() || Date().timeIntervalSince1970 * 1000 < request.expires else {
            throw visualFailure("visual_frame")
        }
    }
}

/// Checks shared by the live inputs. The person's own key, button or wheel input, now or a moment ago, an Escape
/// or a held key stops one. The deadline is short, and it is one for starting: an input that is `underWay`, as a
/// text whose first character is out, is not cut by time, which would leave it half done. `keyboard` is the process
/// that a key or text goes to: a secure field there, such as a password, stops it with a cause of its own, so that
/// nobody is told the person is typing. Secure input guards the keyboard alone, so a click, drag or wheel input does
/// not ask about it.
private func liveInputGuard(_ request: LiveInputRequest, keyboard: pid_t? = nil, since: PersonMark? = nil,
                            underWay: @escaping () -> Bool = { false }) throws -> () throws -> Void {
    let remaining = request.expires / 1000 - Date().timeIntervalSince1970
    guard remaining > 0, remaining <= 5 else { throw visualFailure("visual_frame") }
    try requireAccessibility()
    let mark = since ?? personMarkNow()
    let actions = mark.actions, escapes = mark.escapes
    let deadline = ProcessInfo.processInfo.systemUptime + min(remaining, 1)
    let untouched = { mark.escapes == escapeWatcher.count && liveActionRevision() == mark.actions }
    let inTime = { underWay() || Date().timeIntervalSince1970 * 1000 < request.expires }
    // The same baseline is asked again under the owner's lock, after whatever a check waited for.
    inputOwner.accepted { untouched() && inTime() }
    return {
        // Out of time and nothing else: said as that, since the owner's gate knows one word for both.
        guard inTime() || !untouched() else { throw visualFailure("visual_frame") }
        try inputOwner.requireGoing()
        if let keyboard { try requireNoSecureInput(keyboard, exclude: request.exclude) }
        guard liveActionRevision() == actions, escapes == escapeWatcher.count, !personActedWithin(personSettle) else {
            throw visualFailure("visual_input")
        }
        // A locked screen, or a session that left the console, is not the person's input.
        guard inputClearForPress(), !personHoldsKey() else {
            throw visualFailure(sessionOnConsole() ? "visual_input" : "visual_locked")
        }
        guard underWay() || ProcessInfo.processInfo.systemUptime < deadline else { throw visualFailure("visual_frame") }
    }
}

/// Gives the window a live click went to the keyboard, as a person's click there does: the click itself goes to the
/// window's app only and leaves another app in front. Its app comes to the front with that window on top, and the
/// person's pointer stays where it is. Only that window will do: when another one has the keyboard afterwards, nothing
/// goes out. An app of `passing`, whose bar the person clicked to start the session, gives the keyboard back to the app
/// in front. If it does not, that app is still the one that gets the events, and only it. Nothing is typed or pressed here.
private func takeKeyboard(_ id: Int, _ pid: pid_t, passing: [pid_t], legacy: Bool, limit: TimeInterval = 0.6,
                          unchanged: () throws -> Void) throws {
    // While macOS does not say who has the keyboard, no window comes forward for input that would be refused anyway.
    guard legacy || keyboardPid() != nil else { throw visualFailure("visual_owner") }
    func ready() -> Bool { legacy ? isVerifiedKeyboardWindow(id, pid) : liveKeyRoute(id, pid, passing: passing) != nil }
    func arrived() -> Bool { ready() && keyboardPid().map(passing.contains) != true }
    if arrived() { return }
    // The list has no floating window. One that its app already calls focused needs no raise.
    let entry = try? entryFor(windowId: id)
    guard entry.map({ $0.pid == pid }) ?? ready(), !protectedPointOwners.contains(bundleOf(pid) ?? "")
    else { throw visualFailure("visual_owner") }
    // The lookups above can take a while, and the person can have acted during them.
    try unchanged()
    try bringForward(pid)
    _ = try change(appElement(pid), kAXFrontmostAttribute, kCFBooleanTrue)
    if let entry, let window = axWindowElement(entry) {
        try unchanged()
        _ = try perform(window, "AXRaise")
        _ = try change(window, kAXMainAttribute, kCFBooleanTrue)
    }
    let until = ProcessInfo.processInfo.systemUptime + (ready() ? min(limit, 0.15) : limit)
    while ProcessInfo.processInfo.systemUptime < until {
        if arrived() { return }
        usleep(5_000)
    }
    guard ready() else { throw visualFailure("visual_owner") }
}

/// Where a key or text goes out: the way, the process that has the keyboard and the app in front. Every later key of
/// the same input has to find all three as they were.
private struct KeyTarget: Equatable {
    let route: KeyboardRoute
    let owner: pid_t
    /// Nil for a host of version 1, whose keys go to the app whoever has the keyboard.
    let front: pid_t?

    /// Whether the keyboard is still where it was, asked of the system alone, so that no app can hold it up.
    func stands() -> Bool {
        guard let front else { return true }
        return keyboardPid() == owner && frontmostPid() == front
    }

    func require() throws {
        guard stands() else { throw visualFailure("visual_owner") }
    }
}

/// What has to hold right before a key of a live input goes down, and which way it goes then: the keyboard is in the
/// window it was meant for, in an app that takes input. `id` is nil for the app in front when it has no window.
/// `editor`: the app can hold a terminal, which must not be what has the keyboard. Throws when it would not.
private func keyTarget(_ id: Int?, _ pid: pid_t, passing: [pid_t], editor: Bool, legacy: Bool) throws -> KeyTarget {
    guard pid != getpid(), !passing.contains(pid) else { throw visualFailure("visual_owner") }
    guard !protectedPointOwners.contains(bundleOf(pid) ?? "") else { throw visualFailure("visual_surface") }
    guard !editor || editorTerminalFocused(pid) == false else { throw visualFailure("visual_terminal") }
    if legacy {
        guard let id, isVerifiedKeyboardWindow(id, pid) else { throw visualFailure("visual_owner") }
        return KeyTarget(route: .app, owner: pid, front: nil)
    }
    // Read last, so that nothing slow lies between it and the key.
    guard let (route, owner, front) = liveKeyRoute(id, pid, passing: passing) else { throw visualFailure("visual_owner") }
    guard owner == pid || !protectedPointOwners.contains(bundleOf(owner) ?? "") else { throw visualFailure("visual_surface") }
    return KeyTarget(route: route, owner: owner, front: front)
}

/// Which way input for the window that was just checked goes out.
enum KeyboardRoute {
    /// To its app only. An app of `passing` has the keyboard, and would get whatever goes out for the whole system.
    case app
    /// To its app, except for what macOS or another app could want.
    case front
    /// As a keyboard sends it. Another process than the app in front has the keyboard: a panel, or a part of that
    /// app's window that a process of the system runs, such as an open or save dialog.
    case system
}

/// Whether the request asks for the keyboard first (`take`), or nil when it is not a plain yes or no.
private func takesKeyboard(_ req: Json) -> Bool? { plainFlag(req, "take") }

/// Whether the app is an editor that can hold a terminal (`editor`), or nil when it is not a plain yes or no.
private func isEditor(_ req: Json) -> Bool? { plainFlag(req, "editor") }

/// The reply for a shortcut that opens the search: done only when the search has the keyboard, and which it is.
private func searchReply(_ search: (pid: pid_t, window: Int)?) -> Json {
    guard let search else { return ["done": false] }
    return ["done": true, "search": ["pid": Int(search.pid), "hwnd": search.window] as Json]
}

private func plainFlag(_ req: Json, _ name: String) -> Bool? {
    guard let value = req[name] else { return false }
    guard let flag = value as? NSNumber, CFGetTypeID(flag) == CFBooleanGetTypeID() else { return nil }
    return flag.boolValue
}

/// One of the system shortcuts a live session can name. Its key comes from the person's own keyboard settings. The host
/// names what it saw have the keyboard, as for a key, and the same checks run: nothing goes out if that changed.
private func liveHotKeyReply(_ req: Json) throws -> Json {
    func integer(_ value: Any?) -> Int? {
        guard let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(), n.doubleValue.isFinite else { return nil }
        return Int(exactly: n.doubleValue)
    }
    let window = integer(req["hwnd"])
    guard integer(req["version"]) == liveKeyboardVersion, let expires = integer(req["expiresAt"]).map(Double.init),
          let id = (req["name"] as? String).flatMap({ liveHotKeys[$0] }),
          req["hwnd"] == nil || (window ?? 0) > 0, let pid = integer(req["pid"]).map({ pid_t($0) }), pid > 0,
          let exclude = (req["exclude"] as? [NSNumber])?.compactMap({ integer($0).map { pid_t($0) } }),
          exclude.count <= 8, exclude.allSatisfy({ $0 > 0 }) else {
        throw HelperError(code: "bad_request", message: "A system shortcut, what has the keyboard and a deadline are required.")
    }
    let request = LiveInputRequest(expires: expires, flags: [], code: nil, dy: 0, dx: 0, point: nil,
                                   hwnd: window, pid: pid, exclude: exclude)
    let mark = personMarkNow()
    let inputs = try liveInputGuard(request, keyboard: pid, since: mark)
    let still = liveInputStill(request, keyboard: pid, since: mark)
    func target() throws -> KeyTarget { try keyTarget(window, pid, passing: exclude, editor: false, legacy: false) }
    guard let key = symbolicHotKey(id) else {
        throw HelperError(code: "key_unavailable", message: "That system shortcut is turned off in the keyboard settings.")
    }
    try inputs()
    let aim = try target()
    func ready() throws {
        guard try target() == aim else { throw visualFailure("visual_owner") }
        try still(false)
    }
    func holding() throws { try still(true); try aim.require() }
    if id == spotlightHotKey {
        return searchReply(try openSearch(code: key.code, flags: key.flags, ready: ready, holding: holding))
    }
    switch try switchDesktop(code: key.code, flags: key.flags, ready: ready, holding: holding) {
    case .changed: return ["done": true, "desktop": true]
    // Nothing moved, as past the last desktop: trying again moves nothing twice.
    case .unchanged: return ["done": false, "unchanged": true]
    // It may have moved, or may still be on its way.
    case .unknown: return ["done": false]
    }
}

/// The modifiers an input goes with: those it asked for and those its session holds under the lease it names or
/// adds to. A key held with `command` is a shortcut, whoever asked for the command.
private func inputModifiers(_ asked: [String]) -> CGEventFlags { flagsOf(asked).union(inputOwner.sessionFlags) }

/// The kind of a key by what it does. Which key it was is not kept.
func liveKeyKind(code: Int, asked: CGEventFlags, character: String?) -> String {
    if code == 51 || code == 117 { return "deletion" }
    // The arrows, home, end and the page keys.
    if [115, 116, 119, 121, 123, 124, 125, 126].contains(code) {
        return asked.contains(.maskShift) ? "selection" : "movement"
    }
    if asked.contains(.maskCommand), character?.lowercased() == "a" { return "selection" }
    return asked.isDisjoint(with: [.maskCommand, .maskControl, .maskAlternate, .maskSecondaryFn]) ? "other" : "shortcut"
}

/// The kind of each key a live input sent that no `live_escapes` has told of yet, for diagnostics. Nothing is read of
/// the app it went to.
private final class KeysSent {
    private let lock = NSLock()
    private var waiting: [(kind: String, at: Double)] = []

    /// The key went out.
    func sent(_ kind: String) {
        lock.lock(); defer { lock.unlock() }
        waiting.append((kind, ProcessInfo.processInfo.systemUptime))
        if waiting.count > 16 { waiting.removeFirst() }
    }

    func take() -> [Json] {
        let now = ProcessInfo.processInfo.systemUptime
        lock.lock(); defer { lock.unlock() }
        // One left from an earlier session says nothing now.
        let out = waiting.filter { now - $0.at < 5 }.map { ["kind": $0.kind] as Json }
        waiting = []
        return out
    }
}

private let keysSent = KeysSent()

/// One key, with modifiers, for the window that has the keyboard. The host names the app and window it
/// saw there, or only the app when it has no window. Nothing goes out unless the keyboard is still there right before
/// the key goes down. A plain key goes to that app only, also one that needs option on the person's layout: that is
/// text. A shortcut, a function key and a modifier on its own can belong to macOS or to another app, so they go out as a
/// keyboard sends them, and so does every key for a panel, which is not the app in front.
/// A key named by its character is looked up on the keyboard layout selected at this moment,
/// with the shift or option that it needs there. With command held, the layout's command keys decide.
/// A modifier key on its own goes out as the flags-changed pair a keyboard sends for it.
/// From a host of version 1 every key goes to the app only.
private func liveKeyReply(_ req: Json) throws -> Json {
    guard let request = liveInputRequest(req, wheel: false), let pid = request.pid,
          request.code != nil || request.character != nil, let take = takesKeyboard(req), let editor = isEditor(req) else {
        throw HelperError(code: "bad_request", message: "A key, the window in front and a deadline are required.")
    }
    let id = request.hwnd, legacy = intOf(req["version"]) != liveKeyboardVersion
    // A key such as tab or return moves the keyboard on purpose: a text after it takes a new note of where it is.
    liveTypingMemory.keep(nil)
    let mark = personMarkNow()
    // The host read these from `presence`, which has the plain totals.
    if let chosen = request.chosen, chosen != personActionRevision() { throw visualFailure("visual_input") }
    var inputs = try liveInputGuard(request, keyboard: pid, since: mark)
    let still = liveInputStill(request, keyboard: pid, since: mark)
    if take, let id, pid != getpid(), !request.exclude.contains(pid) {
        try inputs()
        try takeKeyboard(id, pid, passing: request.exclude, legacy: legacy, unchanged: inputs)
        // Nothing from the person since the request came in, also while the window came forward. A slow app may use
        // up the first deadline: what goes out now has a deadline of its own, within the request's.
        inputs = try liveInputGuard(request, keyboard: pid, since: mark)
        try inputs()
    }
    func target() throws -> KeyTarget {
        try keyTarget(id, pid, passing: request.exclude, editor: editor, legacy: legacy)
    }
    if editor { readEditor(pid) }
    try inputs()
    let asked = inputModifiers(request.flags)
    var mask = asked
    let code: Int
    if let character = request.character {
        guard let key = layoutKeys.key(for: character, command: asked.contains(.maskCommand)) else {
            throw HelperError(code: "key_unavailable", message: "The keyboard layout has no key for that.")
        }
        code = key.code
        mask.formUnion(flagsOf(key.flags))
    } else {
        code = request.code ?? 0
    }
    // A shortcut by what was asked for: a shift or option that the layout needs for a character makes none.
    let tap = try modifierTapFlags(code: code, held: mask)
    let shared = !legacy && (tap != nil || functionKeyCodes.contains(code) ||
        !asked.isDisjoint(with: [.maskCommand, .maskControl, .maskAlternate, .maskSecondaryFn]))
    // Without a window there is nothing to type in, but a shortcut still works, as one that opens a window.
    guard id != nil || shared else { throw visualFailure("visual_owner") }
    let opens = shared && isHotKey(spotlightHotKey, code, mask)
    let leaves = shared && desktopHotKeys.contains { isHotKey($0, code, mask) }
    var reply: Json = ["done": true]
    reply["hwnd"] = id
    try inputs()
    let aim = try target()
    let word = liveKeyKind(code: code, asked: asked, character: request.character)
    // A removal after a selection goes only to the window and control the selection was made in.
    if word == "deletion", let chosen = liveSelection.target(), chosen.pid != pid || !chosen.stands() {
        throw visualFailure("visual_owner")
    }
    // Any other key ends the selection's say, except a removal, whose replacement follows, and a modifier on its own.
    if tap == nil, word != "deletion" { liveSelection.keep(word == "selection" ? TypingTarget(pid) : nil) }
    // While the session's own bar has the keyboard, only what macOS itself takes can go out for the whole system.
    // All of the system's shortcuts are read only there.
    if aim.route == .system ||
        (shared && (aim.route == .front || systemHotKeys.contains { isHotKey($0, code, mask) })) {
        // A shortcut that macOS itself takes reaches no field.
        let systems = opens || leaves || systemHotKeys.contains { isHotKey($0, code, mask) }
        func ready() throws {
            let secret = !systems && !writesNothing(code: code, flags: mask) && passwordHasKeyboard(aim.owner)
            guard try target() == aim else { throw visualFailure("visual_owner") }
            try still(false)
            if secret { throw visualFailure("visual_secure") }
        }
        func holding() throws { try still(true); try aim.require() }
        if let id { snapshots.invalidate(id) }
        if opens {
            reply.merge(searchReply(try openSearch(code: code, flags: mask, ready: ready, holding: holding))) { $1 }
        } else if leaves {
            // The key went out either way. Unless it is sure that nothing moved, what was seen is outdated.
            reply["desktop"] = try switchDesktop(code: code, flags: mask, ready: ready, holding: holding) != .unchanged
        } else {
            try postChord(code: code, flags: mask, ready: ready, holding: holding)
        }
        keysSent.sent(word)
        return reply
    }
    let events = [true, false].compactMap { CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(code), keyDown: $0) }
    guard events.count == 2 else { throw visualFailure("visual_event") }
    if let tap {
        for event in events { event.type = .flagsChanged }
        events[0].flags = tap.down
        events[1].flags = tap.up
    } else {
        for event in events { event.flags = mask }
    }
    if let id { snapshots.invalidate(id) }
    // The key goes to the app, so its field is the one asked about, whoever has the keyboard.
    let secret = !writesNothing(code: code, flags: mask) && passwordHasKeyboard(pid)
    // The lookup above can have taken a while.
    try still(false)
    try aim.require()
    if secret { throw visualFailure("visual_secure") }
    guard inputOwner.down(events[0], release: events[1], to: pid, code: code) else {
        try inputOwner.requireGoing()
        throw visualFailure(inputOwner.codes.contains(code) ? "visual_held" : "visual_event")
    }
    usleep(8_000)
    // Never leave the key down, whatever changed in the meantime.
    inputOwner.up(events[1])
    keysSent.sent(word)
    return reply
}

/// A wheel input in pixels at a point, for the window a person sees there, which the host named. It goes to that window's
/// app only, so the person's pointer stays where it is.
private func liveScrollReply(_ req: Json) throws -> Json {
    guard let request = liveInputRequest(req, wheel: true), let point = request.point, let id = request.hwnd else {
        throw HelperError(code: "bad_request", message: "A point, its window, a wheel distance and a deadline are required.")
    }
    let inputs = try liveInputGuard(request)
    // The window the host named must still be the one that takes the wheel at the point.
    guard let entry = pressWindow(at: point, passing: request.exclude), entry.id == id else {
        throw visualFailure("visual_owner")
    }
    func check() throws {
        guard entry.pid != getpid(), !request.exclude.contains(entry.pid), mainScale() == request.scale,
              takesPress(point, entry, passing: request.exclude) else { throw visualFailure("visual_owner") }
        guard !protectedPointOwners.contains(bundleOf(entry.pid) ?? "") else { throw visualFailure("visual_surface") }
        try inputs()
    }
    try check()
    guard let event = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2,
                              wheel1: request.dy, wheel2: request.dx, wheel3: 0) else { throw visualFailure("visual_event") }
    event.location = point
    event.flags = inputModifiers(request.flags)
    try check()
    snapshots.invalidate(entry.id)
    try inputOwner.send(event, to: entry.pid)
    return ["done": true, "hwnd": entry.id, "pid": Int(entry.pid)]
}

/// Text for the window that has the keyboard, for `computer.text`: one key for each character, which
/// carries the character itself, so that every layout and language types the same. Where the selected layout has a
/// key for it, the event names that key and the shift or option it needs, which go down before it and come up after
/// it, so that an app that reads keys gets them too. Any other character goes with key code 0. The checks of a live key run
/// before each character, and a secure field, such as a password, refuses it. Once the first character is out,
/// typing follows the active field of the same window and has no time limit of its own. The reply counts the UTF-16
/// units that went out, so a stop partway is never reported as nothing sent, and names in `stopped` the check that
/// made it. With `app`, the window must also belong to the app of that name, compared as a draft compares it, or
/// nothing is typed.
private func liveTextReply(_ req: Json) throws -> Json {
    func integer(_ value: Any?) -> Int? {
        guard let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(), n.doubleValue.isFinite else { return nil }
        return Int(exactly: n.doubleValue)
    }
    guard let version = integer(req["version"]), version == 1 || version == liveKeyboardVersion,
          let text = req["text"] as? String, !text.isEmpty, text.utf16.count <= 2000,
          // Return, Tab and other controls would submit or move focus: they are keys, never text.
          text.rangeOfCharacter(from: .controlCharacters.union(.newlines)) == nil,
          let expires = integer(req["expiresAt"]).map(Double.init), let id = integer(req["hwnd"]), id > 0,
          let rawPid = integer(req["pid"]), rawPid > 0,
          let exclude = (req["exclude"] as? [NSNumber])?.compactMap({ integer($0).map { pid_t($0) } }),
          exclude.count <= 8, exclude.allSatisfy({ $0 > 0 }) else {
        throw HelperError(code: "bad_request", message: "Text, the window in front and a deadline are required.")
    }
    let app = req["app"]
    guard app == nil || (app as? String).map(validAppName) == true, let take = takesKeyboard(req), let editor = isEditor(req) else {
        throw HelperError(code: "bad_request", message: "An app name must be a plain name.")
    }
    let pid = pid_t(rawPid)
    var request = LiveInputRequest(expires: expires, flags: [], code: nil, dy: 0, dx: 0, point: nil,
                                   hwnd: id, pid: pid, exclude: exclude)
    request.chosen = (req["actionRevision"] as? NSNumber)?.uint64Value
    let legacy = version != liveKeyboardVersion
    let mark = personMarkNow()
    if let chosen = request.chosen, chosen != personActionRevision() { throw visualFailure("visual_input") }
    var sent = 0
    let underWay = { sent > 0 }
    var inputs = try liveInputGuard(request, keyboard: pid, since: mark, underWay: underWay)
    let still = liveInputStill(request, keyboard: pid, since: mark, underWay: underWay)
    if take, pid != getpid(), !exclude.contains(pid) {
        try inputs()
        try takeKeyboard(id, pid, passing: exclude, legacy: legacy, unchanged: inputs)
        // Nothing from the person since the request came in, also while the window came forward. A slow app may use
        // up the first deadline: what goes out now has a deadline of its own, within the request's.
        inputs = try liveInputGuard(request, keyboard: pid, since: mark, underWay: underWay)
        try inputs()
    }
    /// The person first, then the target, and then what can have changed while the app answered for it.
    var held: TypingTarget?
    var replaces = false
    // Before the first character, whether any of them is a space; then whether the next one is.
    var space = text.contains(" ")
    func check() throws -> KeyTarget {
        try inputs()
        // Never into a password field, whichever control has the keyboard by now.
        let control = held?.now
        if control?.secure == true { throw visualFailure("visual_secure") }
        // Text that takes the place of a selection starts only in the control it was made in. Otherwise it follows
        // the active field of the same window.
        if let held, !(replaces && sent == 0 ? held.stands() : held.follows()) { throw visualFailure("visual_owner") }
        let target = try keyTarget(id, pid, passing: exclude, editor: editor, legacy: legacy)
        // A sheet that another process runs has its own control, which takes the keys that go out as a keyboard
        // sends them: no password field there either, nor a space onto a button, which it would press.
        let other = target.owner != pid && target.route == .system ? TypingTarget(target.owner).now : nil
        if other?.secure == true { throw visualFailure("visual_secure") }
        if space, (target.owner == pid ? control : other ?? TypingTarget(target.owner).now)?.pressable == true {
            throw visualFailure("visual_surface")
        }
        try still(false)
        try target.require()
        return target
    }
    if editor { readEditor(pid) }
    // The rest of a text is held to what its first part was held to.
    let continues = (req["continues"] as? NSNumber)?.boolValue == true
    // Words that were spoken for a control start only while it still has the keyboard.
    var spoken: TypingTarget?
    if let raw = req["dictation"] {
        guard let token = integer(raw), let kept = dictationPlaces.find(token), kept.target.pid == pid else {
            throw visualFailure("visual_owner")
        }
        spoken = kept.target
    }
    // Text that takes the place of a selection goes only where it was made.
    let chosen = continues || spoken != nil ? nil : liveSelection.target()
    if let chosen, chosen.pid != pid { throw visualFailure("visual_owner") }
    replaces = chosen != nil || (spoken != nil && !continues)
    held = spoken ?? (continues ? liveTypingMemory.target(for: pid) : chosen) ?? TypingTarget(pid)
    let aim = try check()
    // A window's app never changes, so once before the first character is enough.
    if let app = app as? String {
        guard let owner = windowOwnerName(id), sameAppName(owner, app) else { throw visualFailure("visual_owner") }
    }
    // For a panel a key goes out to the whole system, where option or a system shortcut would make something else
    // of it than its character.
    func keyFor(_ character: String) -> LayoutKey? {
        guard plainLayoutSelected(), let key = layoutKeys.key(for: character, command: false) else { return nil }
        guard aim.route == .system else { return key }
        let mask = flagsOf(key.flags)
        return key.option || systemHotKeys.contains { isHotKey($0, key.code, mask) } ? nil : key
    }
    /// Why a key could not go down: what the checks say now, else the event itself.
    func refusal() -> String {
        do { _ = try check() } catch { return (error as? HelperError)?.code ?? "visual_event" }
        return "visual_event"
    }
    var stopped: String?
    for character in text {
        space = character == " "
        let units = Array(String(character).utf16)
        let key = keyFor(String(character))
        let code = key?.code ?? 0
        let events = [true, false].compactMap { CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(code), keyDown: $0) }
        // A modifier the session holds that this character needs is down already, and stays the session's.
        let needed = flagsOf(key?.flags ?? [])
        guard events.count == 2, let chord = modifierKeys(needed, held: inputOwner.sessionFlags.intersection(needed)) else {
            if sent == 0 { throw visualFailure("visual_event") }
            stopped = "visual_event"
            break
        }
        // A keypad key carries flags of its own.
        let own = key == nil ? [] : events[0].flags.intersection([.maskSecondaryFn, .maskNumericPad])
        for event in events {
            event.flags = chord.held.union(own)
            event.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
        }
        if sent == 0 { snapshots.invalidate(id) }
        // Everything again for each one: a panel can close, and an editor can open its terminal a moment after a key
        // asked for it.
        // The way and the keyboard's owner stay those of the first character: a sheet that another process runs can
        // take the keyboard while the window stays the focused one.
        do { guard try check() == aim else { throw visualFailure("visual_owner") } } catch {
            if sent == 0 { throw error }
            stopped = (error as? HelperError)?.code
            break
        }
        var pressed: [CGEvent] = []
        var whole = true
        let strokes = chord.keys.map { (code: Int?($0.code), down: $0.down, up: $0.up) }
        for stroke in strokes + [(code: key?.code, down: events[0], up: events[1])] {
            guard inputOwner.down(stroke.down, release: stroke.up, to: aim.route == .system ? nil : pid,
                                  code: stroke.code) else {
                whole = false
                break
            }
            pressed.append(stroke.up)
            // A short gap after each event.
            usleep(250)
        }
        // Never leave a key down, whatever changed in the meantime.
        for release in pressed.reversed() {
            inputOwner.up(release)
            usleep(250)
        }
        if aim.route == .system, !chord.keys.isEmpty { awaitReleased(code) }
        guard whole else {
            let why = refusal()
            if sent == 0 { throw visualFailure(why) }
            stopped = why
            break
        }
        sent += units.count
    }
    liveTypingMemory.keep(held)
    liveSelection.keep(nil)
    var reply: Json = ["done": sent == text.utf16.count, "typed": sent, "hwnd": id]
    if let stopped { reply["stopped"] = stopped }
    return reply
}

// MARK: - Words spoken into another app

/// What had the keyboard when a person began to speak: their words go back there and nowhere else.
private struct DictationPlace {
    let front: pid_t
    let keyboard: pid_t
    let target: TypingTarget
    let field: AXUIElement?
}

/// The place of the latest dictation, under the number it was given. Requests run side by side.
private final class DictationPlaces {
    private let lock = NSLock()
    private var number = 0
    private var last: DictationPlace?

    func keep(_ place: DictationPlace) -> Int {
        lock.lock(); defer { lock.unlock() }
        number += 1
        last = place
        return number
    }

    func find(_ token: Int) -> DictationPlace? {
        lock.lock(); defer { lock.unlock() }
        return token == number ? last : nil
    }
}

private let dictationPlaces = DictationPlaces()

/// Chromium and Electron name the field that has their keyboard only once they are asked to, which takes a moment.
private func nameFocus(_ pid: pid_t) {
    guard procInfo.isChromium(pid) else { return }
    procInfo.activateChromium(pid, app: appElement(pid))
    func named() -> Bool {
        guard let focused = TypingTarget.focused(pid) else { return false }
        return editableRoles.contains(cfString(attr(focused, "AXRole")) ?? "") || attr(focused, "AXDOMClassList") != nil
    }
    let until = ProcessInfo.processInfo.systemUptime + 0.4
    while !named(), ProcessInfo.processInfo.systemUptime < until { usleep(10_000) }
}

/// The kind of a focused field. Secure input that keeps keys from this process stands for a password field.
private func dictationKind(_ field: AXUIElement?, keyboard: pid_t) -> String {
    var kind = "none"
    if let field {
        var ax = AXRead()
        let v = ax.attributes(field, ["AXRole", "AXSubrole", "AXProtectedContent"], fallback: true)
        kind = dictationField(role: cfString(v[0]), subrole: cfString(v[1]), protected: cfBool(v[2]))
    }
    if onMain({ IsSecureEventInputEnabled() }) {
        let isApp = { (other: pid_t) in onMain { NSRunningApplication(processIdentifier: other) != nil } }
        if secureInputBlocks(keyboard, enabled: true, holder: secureInputHolder, isApp: isApp) { kind = "password" }
    }
    return kind
}

/// Which app, window and field have the keyboard as a person begins to speak. Nothing is typed, pressed or read
/// of what a field holds. Without Accessibility only the app and macOS's secure input are known.
private func dictationTargetReply() -> Json {
    let trusted = AXIsProcessTrusted()
    var reply: Json = ["accessibility": trusted, "field": "none", "terminal": false, "token": 0]
    guard let front = frontmostPid() else { return reply }
    let keyboard = keyboardPid() ?? front
    // The app whose rules count: the one in front where another process only runs a part of its window.
    let pid = keyboard == front || runsPart(of: front, keyboard) ? front : keyboard
    var field: AXUIElement?
    if trusted {
        nameFocus(keyboard)
        field = TypingTarget.focused(keyboard)
        reply["terminal"] = editorTerminalFocused(keyboard) == true
        if let window = focusedWindowId(pid: pid) ?? (pid != front ? panelWindowIds(pid).first : nil) {
            reply["hwnd"] = window
        }
    }
    reply["field"] = dictationKind(field, keyboard: keyboard)
    reply["pid"] = Int(pid)
    let names = appNames(of: pid)
    reply["app"] = names.shown
    if let file = fileName(of: pid, besides: names.shown) { reply["file"] = file }
    reply["token"] = dictationPlaces.keep(DictationPlace(front: front, keyboard: keyboard, target: TypingTarget(pid),
                                                         field: field))
    return reply
}

/// The two characters before the caret of a text field. Nil when the field does not say.
private func charactersBeforeCaret(_ field: AXUIElement) -> String? {
    guard let raw = attr(field, "AXSelectedTextRange"), CFGetTypeID(raw) == AXValueGetTypeID() else { return nil }
    var selected = CFRange()
    guard AXValueGetValue(raw as! AXValue, .cfRange, &selected), selected.location >= 0 else { return nil }
    if selected.location == 0 { return "" }
    var wanted = CFRange(location: max(0, selected.location - 2), length: min(2, selected.location))
    if let asked = AXValueCreate(.cfRange, &wanted) {
        var found: CFTypeRef?
        if AXUIElementCopyParameterizedAttributeValue(field, "AXStringForRange" as CFString, asked, &found) == .success,
           let text = found as? String { return text }
    }
    // A very long value is not copied out for two characters.
    guard let count = attr(field, "AXNumberOfCharacters") as? NSNumber, count.intValue <= readBackLimit,
          let value = cfString(attr(field, kAXValueAttribute as String)) else { return nil }
    return textBeforeCaret(value, caret: selected.location)
}

/// Whether the place a dictation began in still has the keyboard, asked as the person has finished speaking, with
/// what stands before the caret and the person's actions as of now.
private func dictationPlaceReply(_ req: Json) -> Json {
    let trusted = AXIsProcessTrusted()
    var reply: Json = ["accessibility": trusted, "same": false, "field": "none",
                       "actionRevision": personActionRevision()]
    guard trusted, let token = (req["token"] as? NSNumber)?.intValue, let kept = dictationPlaces.find(token),
          let front = frontmostPid(), front == kept.front, (keyboardPid() ?? front) == kept.keyboard,
          kept.target.stands() else { return reply }
    let field = TypingTarget.focused(kept.keyboard)
    // The same control, where the app names one both times.
    if let was = kept.field, let field, !CFEqual(was, field) { return reply }
    let kind = dictationKind(field, keyboard: kept.keyboard)
    reply["same"] = true
    reply["field"] = kind
    // Password fields are never read.
    if kind == "text", let field, let before = charactersBeforeCaret(field) { reply["before"] = before }
    return reply
}

/// One click at a point for the window a person sees there, for `computer.click`: no control name
/// is needed. The checks of a live press run right before the events go out. Where a control would itself
/// send, delete or pay, no name says what it is, so the press is refused. The person's pointer stays put.
/// The left, right or middle button, with the modifiers held. A click at the same place as the last one, soon
/// enough after it, counts on from it (a double click, a triple click and so on): the interval runs to the moment
/// this request arrived, so the checks here never turn a double-click into two single ones. Still one press and
/// one release, never sent again.
private func liveClickReply(_ req: Json) throws -> Json {
    let arrival = ProcessInfo.processInfo.systemUptime, turn = liveClicks.begin()
    escapeWatcher.start()
    let actions = liveActionRevision(), escapes = escapeWatcher.count
    do {
        guard let request = liveInputRequest(req, wheel: true, click: true), let point = request.point,
              let scale = request.scale, let id = request.hwnd else {
            throw HelperError(code: "bad_request", message: "A point, its window and a deadline are required.")
        }
        let mark = PersonMark(actions: actions, escapes: escapes)
        var inputs = try liveInputGuard(request, since: mark)
        // As long as `inputs` allows.
        var deadline = ProcessInfo.processInfo.systemUptime + min(max(request.expires / 1000 - Date().timeIntervalSince1970, 0), 1)
        // A window that moved before anything was posted is looked at again. Only for a click that names the
        // window's process.
        var looks = request.owner == nil ? 1 : 3
        // The window that kept its app's focus, where bringing the app forward did not give it to the clicked one.
        var focused: Int?
        while true {
            // The person comes first: what they did may be what moved the window.
            try inputs()
            // The window the host named must take a press at the point: another one, of the same app too, is not
            // what was looked at. Where its process is named, it is still that process's ordinary window.
            guard let entry = pressWindow(at: point, passing: request.exclude) else {
                throw visualFailure("visual_owner").because("no_window")
            }
            guard entry.id == id, request.owner.map({ entry.pid == $0 && entry.layer == 0 }) ?? true else {
                throw visualFailure("visual_owner").because("window_differs")
            }
            func check() throws {
                guard entry.pid != getpid(), !request.exclude.contains(entry.pid) else {
                    throw visualFailure("visual_owner").because("own_process")
                }
                // Another display scale makes the point's picture an old one.
                guard mainScale() == scale else { throw visualFailure("visual_frame") }
                guard takesPress(point, entry, passing: request.exclude) else {
                    throw visualFailure("visual_owner").because("window_moved")
                }
                guard !protectedPointOwners.contains(bundleOf(entry.pid) ?? "") else {
                    throw visualFailure("visual_surface").because("app_protected")
                }
                // Last: the lookups above can wait, past the request's time too.
                try inputs()
            }
            do {
                try check()
                let interval = onMain { NSEvent.doubleClickInterval }
                let count = liveClicks.count(since: turn) { last in
                    liveClickCount(after: last, window: entry.id, pid: entry.pid, bounds: entry.bounds, point: point,
                                   button: request.button, arrival: arrival, interval: interval, actions: actions,
                                   escapes: escapes)
                }
                let flags = inputModifiers(request.flags), name = request.label ?? ""
                let up = entry.layer == 0
                    ? try pressExactPoint(in: entry, point: point, name: name, strict: false, scale: scale,
                                          deadline: deadline, button: request.button, flags: flags, clickCount: count,
                                          needsDetail: false, spoken: true, passing: request.exclude,
                                          elsewhere: { focused = $0 }, check: check, renewed: {
                        inputs = try liveInputGuard(request, since: mark)
                        deadline = ProcessInfo.processInfo.systemUptime +
                            min(max(request.expires / 1000 - Date().timeIntervalSince1970, 0), 1)
                        return deadline
                    })
                    : try pressSurfacePoint(in: entry, point: point, name: name, deadline: deadline,
                                            button: request.button, flags: flags, clickCount: count,
                                            excluded: request.exclude, check: check)
                liveClicks.record(LiveClick(window: entry.id, pid: entry.pid, bounds: entry.bounds, point: point,
                                            button: request.button, up: up, count: count, actions: actions,
                                            escapes: escapes), since: turn)
                // Text can be meant for an ordinary window that was clicked. A menu or a panel passes the keyboard
                // on by its own rules, so its click names no process.
                guard entry.layer == 0 else { return ["done": true, "hwnd": entry.id] }
                var reply: Json = ["done": true, "hwnd": entry.id, "pid": Int(entry.pid)]
                if let focused { reply["focused"] = focused }
                return reply
            } catch let error as HelperError where error.check == "window_moved" && looks > 1 {
                // Only `check` says this, and it runs before anything goes out.
                looks -= 1
                usleep(60_000)
            }
        }
    } catch {
        // Nothing went out, and the next click starts a new run.
        liveClicks.reset()
        throw error
    }
}

/// The person's pointer has not moved for `seconds`, from the HID counters. Events posted to one app never count.
private func pointerStill(for seconds: Double) -> Bool {
    let since = CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: .mouseMoved)
    return since < 0 || since >= seconds
}

/// The drag pasteboard's change count. A drag-and-drop session of the system writes that pasteboard when it
/// starts. Only the count is read, never what is on it.
private func dragPasteboardCount() -> Int {
    onMain { NSPasteboard(name: .drag).changeCount }
}

/// The session is on the console and its screen is not locked.
private func sessionOnConsole() -> Bool {
    guard let session = CGSessionCopyCurrentDictionary() as? [String: Any] else { return false }
    return session["kCGSSessionOnConsoleKey"] as? Bool == true && session["CGSSessionScreenIsLocked"] as? Bool != true
}

/// Whether the app answered a question after the events posted to it before: the nearest thing there is to its word
/// that it handled them. Nothing of the answer is read.
private func askProcessed(_ pid: pid_t) -> Bool {
    let app = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(app, 0.2)
    var value: CFTypeRef?
    return AXUIElementCopyAttributeValue(app, kAXRoleAttribute as CFString, &value) == .success
}

/// Why a drag ended partway, as the host reads it. Its button came up where it went down.
private func dragError(_ why: String) -> HelperError {
    switch why {
    case "input", "pointer":
        return HelperError(code: "drag_input", message: "The person's own input stopped the drag. Its button was lifted where it went down.")
    case "stopped", "closed":
        return HelperError(code: "drag_stopped", message: "The drag was stopped partway. Its button was lifted where it went down.")
    case "drag_system":
        return HelperError(code: "drag_system", message: "The drag began a drag-and-drop session. Its button was lifted where it went down.")
    default:
        return HelperError(code: "drag_cut", message: "The drag stopped partway. Its button was lifted where it went down.")
    }
}

/// The reason a step's own check gave.
private func dragReason(_ error: Error) -> String {
    switch (error as? HelperError)?.code {
    case "drag_input", "visual_input": return "input"
    case "drag_stopped", "visual_stopped", "visual_released": return "stopped"
    case "drag_system": return "drag_system"
    default: return "drag_cut"
    }
}

/// One drag inside one window, with its drag, moves and release in a single request: the button goes down at
/// the first point, moves through the others and comes up at the last, so no button waits between requests for a
/// command that may never come. The checks of a live click run before the button goes down, at every point of the
/// path, and nothing of another app, floating windows included, may cover any place along it. Every step goes to
/// the window's app only, so the person's pointer stays where it is.
///
/// Once the button is down it always comes up, here, before the answer, and nothing is sent again. It drops at the
/// last point only after the app answered a question there and no drag-and-drop session of the system began: such a
/// session follows the real pointer, which posting to one app cannot move. Everything else lifts it where it went
/// down and says its code: the person's own input (pointer movement included, which their app sees while the button
/// is down) or Escape, `drag_input`; a stop naming the drag's token, its time limit or the end of its connection,
/// `drag_stopped`; the screen locking, or a change to the window or to what covers the path, `drag_cut`; a
/// drag-and-drop session, `drag_system`. Every refusal before the button went down has a `visual_` code,
/// `visual_path` for a place of the path that is not over the window seen at the first point, or is `aborted` for a
/// stop that came first. A drag ends a run of live clicks.
private func liveDragReply(_ req: Json) throws -> Json {
    guard let request = liveDragRequest(req), let first = request.path.first, let last = request.path.last else {
        throw HelperError(code: "bad_request", message: "A path in one window, its timing, a token and a deadline are required.")
    }
    let path = request.path, scale = request.scale, button = request.button, flags = inputModifiers(request.flags)
    let aborted = HelperError(code: "aborted", message: "The drag was stopped before its button went down.")
    guard !inputOwner.over else { throw aborted }
    let mark = personMarkNow()
    var inputs = try liveInputGuard(request.guarded, since: mark)
    // The window the host named must still be the one a person sees where the button goes down.
    guard let entry = listWindowEntries().first(where: { $0.bounds.contains(first) }), entry.id == request.hwnd else {
        throw visualFailure("visual_owner")
    }
    // The checks before the button goes down have the live input checks' own second.
    var deadline = ProcessInfo.processInfo.systemUptime + min(max(request.expires / 1000 - Date().timeIntervalSince1970, 0), 1)
    func check() throws {
        guard !inputOwner.over else { throw aborted }
        guard entry.pid != getpid(), !request.exclude.contains(entry.pid), mainScale() == scale,
              visibleAt(first, entry) else { throw visualFailure("visual_owner") }
        guard liveDragPathVisible(path, in: entry, windows: listWindowEntries()) else { throw visualFailure("visual_path") }
        guard !protectedPointOwners.contains(bundleOf(entry.pid) ?? "") else { throw visualFailure("visual_surface") }
        try inputs()
        // Pointer movement stops a drag once its button is down, so a pointer the person is moving refuses it first.
        guard pointerStill(for: 0.25) else { throw visualFailure("visual_input") }
    }
    try check()
    // Another app's floating window, panel, menu or notification at a point of the path, as the system's hit test
    // finds it there.
    var seen: [CGPoint] = []
    for point in path where !seen.contains(point) {
        seen.append(point)
        guard ProcessInfo.processInfo.systemUptime < deadline else { throw visualFailure("visual_frame") }
        if coveredByAnotherApp(point, entry) { throw visualFailure("visual_path") }
    }
    // And anywhere between them. The window list, at every layer, finds what is in front of a place along the path;
    // the hit test, at the first such place, says whether it takes the pointer there or lets it through, as a
    // click-through overlay does. One that spans the whole window was asked about at the points above already.
    // `passing` keeps those found to let it through, so that a step looks only at what is new.
    guard let covers = liveDragCovers(liveDragSamples(path), in: entry, windows: screenWindows()) else {
        throw visualFailure("visual_owner")
    }
    var passing = Set<Int>()
    for (window, point) in covers {
        if !window.bounds.contains(entry.bounds) {
            guard ProcessInfo.processInfo.systemUptime < deadline else { throw visualFailure("visual_frame") }
            if coveredByAnotherApp(point, entry) { throw visualFailure("visual_path") }
        }
        passing.insert(window.id)
    }
    prepareWindowForPress(entry)
    // Where the button goes down, a live click's rules hold: never a protected field, and in a dialog a control
    // needs its name, which a drag does not carry. Unlike a click, a plain surface needs nothing drawn under the
    // point: a drag can start on an empty canvas. AX can expose a control late, so it is read until two readings
    // agree. Nothing was sent yet, so reading again is safe.
    func read() throws -> PointTarget {
        try pointTarget(at: first, in: entry, name: "", strict: false, deadline: deadline, spoken: true)
    }
    var target = try read(), settled = false
    try check()
    if readyWindowForPress(entry, point: first, button: button, flags: flags, passing: request.exclude) {
        inputs = try liveInputGuard(request.guarded, since: mark)
        deadline = ProcessInfo.processInfo.systemUptime +
            min(max(request.expires / 1000 - Date().timeIntervalSince1970, 0), 1)
    }
    for _ in 0..<3 {
        let latest = try read()
        try check()
        if latest.matches(target) { settled = true; break }
        target = latest
    }
    guard settled else { throw visualFailure("visual_surface") }
    // Nor does a drag let go on a password field. Where its button goes down was read above.
    if passwordAt(last, pid: entry.pid) { throw visualFailure("visual_surface").because("element_protected") }
    let down: CGEvent, lift: CGEvent
    do {
        down = try windowEvent(button.down, at: first, in: entry, button: button, flags: flags, clickCount: 1, pressure: 1)
        lift = try windowEvent(button.up, at: first, in: entry, button: button, flags: flags, clickCount: 1, pressure: 0)
    } catch { throw visualFailure("visual_event") }
    let moves = livePhysicalRevision(), escapes = escapeWatcher.count, pointer = inputOwner.pointer
    try check()
    let pasteboard = dragPasteboardCount()
    snapshots.invalidate(entry.id)
    try inputOwner.grab(InputOwner.Button(kind: button, entry: entry, at: first, up: lift, startUp: lift,
                                          pasteboard: pasteboard,
                                          stands: { stillTakes($0, entry, scale: scale) }),
                        down: down, lease: nil, pointer: pointer)
    // What each step and the drop ask under the owner's lock from here on. The path can outlast the request's own
    // deadline, which was for putting the button down.
    inputOwner.accepted { livePhysicalRevision() == moves && escapeWatcher.count == escapes }
    func during(_ point: CGPoint) throws {
        guard dragPasteboardCount() == pasteboard else { throw dragError("drag_system") }
        try inputOwner.requireGoing()
        guard sessionOnConsole() else { throw dragError("drag_cut") }
        // With the session on the console, a key, a button or a modifier held is the person's.
        guard inputClearForPress(), !personHoldsKey() else { throw dragError("input") }
        guard visibleAt(point, entry), mainScale() == scale else { throw dragError("drag_cut") }
        // Something of another app that came in front of the path since the button went down.
        guard let covers = liveDragCovers([point], in: entry, windows: screenWindows()) else { throw dragError("drag_cut") }
        for (window, _) in covers where !passing.contains(window.id) {
            if coveredByAnotherApp(point, entry) { throw dragError("drag_cut") }
            passing.insert(window.id)
        }
    }
    do {
        // One step's pause after the press and one before the release.
        usleep(useconds_t(liveDragStepSeconds * 1_000_000))
        try walkLiveDrag(path, legs: liveDragLegTimes(path, durations: request.durations),
                         now: { ProcessInfo.processInfo.systemUptime },
                         sleep: { if $0 > 0 { usleep(useconds_t(min($0, 1) * 1_000_000)) } },
                         check: during) { step in
            guard let event = try? windowEvent(button.dragged, at: step.point, in: entry, button: button, flags: flags,
                                               clickCount: 1, pressure: 1, delta: (step.dx, step.dy)),
                  let up = try? windowEvent(button.up, at: step.point, in: entry, button: button, flags: flags,
                                            clickCount: 1, pressure: 0) else { throw dragError("drag_cut") }
            try inputOwner.step(event, at: step.point, up: up)
        }
        usleep(useconds_t(liveDragStepSeconds * 1_000_000))
        try during(last)
        if let why = inputOwner.drop(processed: askProcessed) { throw dragError(why) }
    } catch {
        throw dragError(inputOwner.abandon(dragReason(error)))
    }
    return ["done": true, "hwnd": entry.id, "pid": Int(entry.pid)]
}

/// Puts a key, a modifier or a mouse button down for a live session and leaves it down. The checks of a pressed key
/// or a click run before it goes down, and `InputOwner` says when it comes up. `lease` names the session's holds,
/// which it renews with `live_escapes`; `opens` says that this is the first of them, so that one added to holds
/// that are gone does not start them again.
private func liveHoldReply(_ req: Json) throws -> Json {
    guard let lease = liveDragToken(req["lease"]), let opens = plainFlag(req, "opens") else {
        throw HelperError(code: "bad_request", message: "A lease is required.")
    }
    try inputOwner.claim(lease, opens: opens)
    return req["button"] == nil ? try holdKey(req, lease: lease, opens: opens)
        : try holdButton(req, lease: lease, opens: opens)
}

/// The key is named, and checked, as for `live_key`. A modifier and a key that macOS or another app could want go
/// out as a keyboard sends them, for the whole system. While the session's own bar has the keyboard they go to the
/// app alone.
private func holdKey(_ req: Json, lease: Int, opens: Bool) throws -> Json {
    guard let request = liveInputRequest(req, wheel: false), let pid = request.pid,
          request.code != nil || request.character != nil, let take = takesKeyboard(req), let editor = isEditor(req),
          intOf(req["version"]) == liveKeyboardVersion else {
        throw HelperError(code: "bad_request", message: "A key, the window in front and a deadline are required.")
    }
    let id = request.hwnd
    let mark = personMarkNow()
    if let chosen = request.chosen, chosen != personActionRevision() { throw visualFailure("visual_input") }
    var inputs = try liveInputGuard(request, keyboard: pid, since: mark)
    let still = liveInputStill(request, keyboard: pid, since: mark)
    if take, let id, pid != getpid(), !request.exclude.contains(pid) {
        try inputs()
        try takeKeyboard(id, pid, passing: request.exclude, legacy: false, unchanged: inputs)
        inputs = try liveInputGuard(request, keyboard: pid, since: mark)
        try inputs()
    }
    func target() throws -> KeyTarget {
        try keyTarget(id, pid, passing: request.exclude, editor: editor, legacy: false)
    }
    if editor { readEditor(pid) }
    try inputs()
    // The modifiers of the holds this adds to, and of no others: nothing is inherited by the first of a lease.
    let held = inputOwner.sessionFlags
    var mask = inputModifiers(request.flags)
    let code: Int
    if let character = request.character {
        guard let key = layoutKeys.key(for: character, command: mask.contains(.maskCommand)) else {
            throw HelperError(code: "key_unavailable", message: "The keyboard layout has no key for that.")
        }
        code = key.code
        mask.formUnion(flagsOf(key.flags))
    } else {
        code = request.code ?? 0
    }
    // Escape stops the session and Caps Lock changes a setting: neither is held.
    guard code != 53, code != 57 else {
        throw HelperError(code: "key_unavailable", message: "That key cannot be held.")
    }
    var reply: Json = ["done": true]
    reply["hwnd"] = id
    if !opens, inputOwner.has(lease, code: code) { return reply }
    // Without a window there is nothing to hold a key in, but a modifier still works.
    let flag = modifierKeyFlags[code] ?? []
    guard id != nil || !flag.isEmpty else { throw visualFailure("visual_owner") }
    try inputs()
    let aim = try target()
    guard let down = CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(code), keyDown: true),
          let up = CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(code), keyDown: false)
    else { throw visualFailure("visual_event") }
    if !flag.isEmpty {
        down.type = .flagsChanged
        up.type = .flagsChanged
        down.flags = held.union(flag)
    } else {
        down.flags = mask.union(down.flags.intersection([.maskSecondaryFn, .maskNumericPad]))
    }
    let toApp = aim.route == .app
    let exclude = request.exclude
    let writes = !writesNothing(code: code, flags: mask)
    // A modifier stays as the keyboard moves, as its own presses move it. Any other key stays only in the window it
    // went down in. A password field or a macOS prompt that takes the keyboard lets either go.
    let stands: () -> Bool = {
        let owner = keyboardPid().flatMap { exclude.contains($0) ? nil : $0 } ?? pid
        guard !protectedPointOwners.contains(bundleOf(owner) ?? ""),
              (try? requireNoSecureInput(pid, exclude: exclude)) != nil else { return false }
        guard flag.isEmpty else { return true }
        guard aim.stands(), let now = liveKeyRoute(id, pid, passing: exclude) else { return false }
        return now.owner == aim.owner && !(writes && passwordHasKeyboard(toApp ? pid : now.owner))
    }
    if let id { snapshots.invalidate(id) }
    // The lookup above can have taken a while.
    let secret = writes && passwordHasKeyboard(toApp ? pid : aim.owner)
    try still(false)
    try aim.require()
    if secret { throw visualFailure("visual_secure") }
    try inputOwner.press(code: code, flag: flag, down: down, up: up, to: toApp ? pid : nil, lease: lease,
                         opens: opens, stands: stands)
    // A held modifier is no key of its own.
    if flag.isEmpty { keysSent.sent(liveKeyKind(code: code, asked: mask, character: request.character)) }
    // Answered once the system has read it, so that it is older than what the next input asks of the person.
    if !toApp { usleep(120_000) }
    return reply
}

/// The button goes down where a live drag's would, after the same checks, and to the window's app alone.
private func holdButton(_ req: Json, lease: Int, opens: Bool) throws -> Json {
    guard let request = liveInputRequest(req, wheel: true, click: true), let point = request.point,
          let scale = request.scale, let id = request.hwnd else {
        throw HelperError(code: "bad_request", message: "A point, its window and a deadline are required.")
    }
    try inputOwner.requireGoing()
    guard !inputOwner.buttonDown else { throw visualFailure("visual_held") }
    let button = request.button, flags = inputModifiers(request.flags)
    let mark = personMarkNow()
    var inputs = try liveInputGuard(request, since: mark)
    guard let entry = listWindowEntries().first(where: { $0.bounds.contains(point) }), entry.id == id else {
        throw visualFailure("visual_owner")
    }
    var deadline = ProcessInfo.processInfo.systemUptime + min(max(request.expires / 1000 - Date().timeIntervalSince1970, 0), 1)
    func check() throws {
        try inputOwner.requireGoing()
        guard entry.pid != getpid(), !request.exclude.contains(entry.pid), mainScale() == scale,
              visibleAt(point, entry) else { throw visualFailure("visual_owner") }
        guard !protectedPointOwners.contains(bundleOf(entry.pid) ?? "") else { throw visualFailure("visual_surface") }
        try inputs()
        guard pointerStill(for: 0.25) else { throw visualFailure("visual_input") }
    }
    try check()
    if coveredByAnotherApp(point, entry) { throw visualFailure("visual_path") }
    prepareWindowForPress(entry)
    func read() throws -> PointTarget {
        try pointTarget(at: point, in: entry, name: "", strict: false, deadline: deadline, spoken: true)
    }
    var target = try read(), settled = false
    try check()
    if readyWindowForPress(entry, point: point, button: button, flags: flags, passing: request.exclude) {
        inputs = try liveInputGuard(request, since: mark)
        deadline = ProcessInfo.processInfo.systemUptime +
            min(max(request.expires / 1000 - Date().timeIntervalSince1970, 0), 1)
    }
    for _ in 0..<3 {
        let latest = try read()
        try check()
        if latest.matches(target) { settled = true; break }
        target = latest
    }
    guard settled else { throw visualFailure("visual_surface") }
    let down: CGEvent, up: CGEvent
    do {
        down = try windowEvent(button.down, at: point, in: entry, button: button, flags: flags, clickCount: 1, pressure: 1)
        up = try windowEvent(button.up, at: point, in: entry, button: button, flags: flags, clickCount: 1, pressure: 0)
    } catch { throw visualFailure("visual_event") }
    // Their pointer is found still from here on, also while the clipboard of the drag is waited for.
    let pointer = inputOwner.pointer
    try check()
    let pasteboard = dragPasteboardCount()
    snapshots.invalidate(entry.id)
    try inputOwner.grab(InputOwner.Button(kind: button, entry: entry, at: point, up: up, startUp: up,
                                          pasteboard: pasteboard,
                                          stands: { stillTakes($0, entry, scale: scale) }),
                        down: down, lease: lease, opens: opens, pointer: pointer)
    return ["done": true, "hwnd": entry.id, "pid": Int(entry.pid)]
}

/// The pointer of a live session goes to a point of one window. With `lease`, the button held under it moves there
/// as it is told, in `ms` or at the helper's own pace. Without one, the window's app is told that a pointer is over
/// that point, so that it can show what it shows on hover. The person's pointer never moves.
private func liveMoveReply(_ req: Json) throws -> Json {
    let ms = req["ms"] == nil ? 0 : intOf(req["ms"]) ?? -1
    guard let request = liveInputRequest(req, wheel: true, click: true), let point = request.point,
          let scale = request.scale, let id = request.hwnd, (0...liveDragMaxLegMs).contains(ms) else {
        throw HelperError(code: "bad_request", message: "A point, its window and a deadline are required.")
    }
    try inputOwner.requireGoing()
    if let raw = req["lease"] {
        guard let lease = liveDragToken(raw) else {
            throw HelperError(code: "bad_request", message: "A lease is a whole number.")
        }
        return try moveHeldButton(request, to: point, lease: lease, ms: ms)
    }
    guard !inputOwner.buttonDown else { throw visualFailure("visual_held") }
    let inputs = try liveInputGuard(request)
    guard let entry = pressWindow(at: point, passing: request.exclude), entry.id == id else {
        throw visualFailure("visual_owner")
    }
    func check() throws {
        try inputOwner.requireGoing()
        guard entry.pid != getpid(), !request.exclude.contains(entry.pid), mainScale() == scale,
              takesPress(point, entry, passing: request.exclude) else { throw visualFailure("visual_owner") }
        guard !protectedPointOwners.contains(bundleOf(entry.pid) ?? "") else { throw visualFailure("visual_surface") }
        try inputs()
        // Their own pointer, while it moves, says where the pointer is.
        guard pointerStill(for: 0.25) else { throw visualFailure("visual_input") }
    }
    try check()
    let event: CGEvent
    do {
        event = try windowEvent(.mouseMoved, at: point, in: entry, button: .left, flags: inputModifiers(request.flags),
                                clickCount: 0, pressure: 0)
    } catch { throw visualFailure("visual_event") }
    try check()
    try inputOwner.send(event, to: entry.pid)
    return ["done": true, "hwnd": entry.id, "pid": Int(entry.pid)]
}

/// One leg of a held button, inside its window, with a live drag's checks before it starts and before each step.
/// What stops it partway lifts the button where it went down and answers as a live drag does.
private func moveHeldButton(_ request: LiveInputRequest, to point: CGPoint, lease: Int, ms: Int) throws -> Json {
    guard let held = inputOwner.startMove(lease) else { throw visualFailure("visual_released") }
    let entry = held.entry, button = held.kind, path = [held.at, point]
    let flags = inputModifiers(request.flags)
    let inputs = try liveInputGuard(request)
    func covered(_ points: [CGPoint], passing: inout Set<Int>) -> Bool {
        guard let covers = liveDragCovers(points, in: entry, windows: screenWindows()) else { return true }
        for (window, at) in covers where !passing.contains(window.id) {
            if !window.bounds.contains(entry.bounds), coveredByAnotherApp(at, entry) { return true }
            passing.insert(window.id)
        }
        return false
    }
    var passing = Set<Int>()
    guard entry.id == request.hwnd, visibleAt(held.at, entry), mainScale() == request.scale else {
        throw visualFailure("visual_owner")
    }
    guard liveDragPathVisible(path, in: entry, windows: listWindowEntries()),
          !covered(liveDragSamples(path), passing: &passing) else { throw visualFailure("visual_path") }
    guard !protectedPointOwners.contains(bundleOf(entry.pid) ?? "") else { throw visualFailure("visual_surface") }
    try inputs()
    guard pointerStill(for: 0.25) else { throw visualFailure("visual_input") }
    let moves = livePhysicalRevision(), escapes = escapeWatcher.count
    // What each step asks under the owner's lock from here on. A leg can outlast the request's own deadline.
    inputOwner.accepted { livePhysicalRevision() == moves && escapeWatcher.count == escapes }
    func during(_ at: CGPoint) throws {
        guard dragPasteboardCount() == held.pasteboard else { throw dragError("drag_system") }
        try inputOwner.requireGoing()
        guard sessionOnConsole() else { throw dragError("drag_cut") }
        guard inputClearForPress(), !personHoldsKey() else { throw dragError("input") }
        guard visibleAt(at, entry), mainScale() == request.scale, !covered([at], passing: &passing) else {
            throw dragError("drag_cut")
        }
    }
    do {
        try walkLiveDrag(path, legs: liveDragLegTimes(path, durations: [ms]),
                         now: { ProcessInfo.processInfo.systemUptime },
                         sleep: { if $0 > 0 { usleep(useconds_t(min($0, 1) * 1_000_000)) } },
                         check: during) { step in
            guard let event = try? windowEvent(button.dragged, at: step.point, in: entry, button: button, flags: flags,
                                               clickCount: 1, pressure: 1, delta: (step.dx, step.dy)),
                  let up = try? windowEvent(button.up, at: step.point, in: entry, button: button, flags: flags,
                                            clickCount: 1, pressure: 0) else { throw dragError("drag_cut") }
            try inputOwner.step(event, at: step.point, up: up)
        }
        _ = askProcessed(entry.pid)
        try during(point)
        guard inputOwner.moved() else { throw dragError("stopped") }
    } catch {
        throw dragError(inputOwner.abandon(dragReason(error)))
    }
    return ["done": true, "hwnd": entry.id, "pid": Int(entry.pid)]
}

/// Lets go of what a lease holds, the button first. Nothing is checked before the keys come up: letting go is always
/// right. With `drop`, which only the session's own release says, a dragged button drops where it is once the app
/// has answered and no drag-and-drop session began; otherwise it comes up where it went down. `lost` says why
/// something was not let go of as asked.
private func liveReleaseReply(_ req: Json) throws -> Json {
    guard intOf(req["version"]) == 1, let lease = liveDragToken(req["lease"]), let drop = plainFlag(req, "drop") else {
        throw HelperError(code: "bad_request", message: "A release has a version and a lease.")
    }
    let system = inputOwner.systemHeld
    let reply = inputOwner.release(lease, drop: drop, processed: askProcessed)
    // Read by the system before the next input asks what the person did.
    if system { usleep(120_000) }
    return reply
}

private func pressVisualPointReply(_ req: Json) throws -> Json {
    func number(_ value: Any?) -> Double? {
        guard let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(), n.doubleValue.isFinite else { return nil }
        return n.doubleValue
    }
    guard number(req["version"]) == 1, let token = req["token"] as? String, UUID(uuidString: token) != nil,
          let name = req["label"] as? String, !name.isEmpty, name.utf16.count <= 160,
          name.trimmingCharacters(in: .whitespacesAndNewlines) == name,
          name.rangeOfCharacter(from: .controlCharacters.union(.newlines)) == nil,
          let expires = number(req["expiresAt"]), expires.rounded() == expires,
          let x = number(req["x"]), let y = number(req["y"]), let scale = number(req["scale"]), scale > 0,
          let raw = number(req["revision"]), let revision = UInt64(exactly: raw),
          let b = req["bounds"] as? Json else {
        throw HelperError(code: "bad_request", message: "A recent window frame and visible label are required.")
    }
    guard let frame = visualFrames.consume(token), frame.revision == revision else { throw visualRefusal }
    let entry = frame.entry, id = entry.id, bounds = entry.bounds, point = CGPoint(x: x, y: y)
    let remaining = expires / 1000 - Date().timeIntervalSince1970
    guard remaining > 0, remaining <= 5 else { throw visualRefusal }
    guard number(req["hwnd"]) == Double(id), number(req["pid"]) == Double(entry.pid),
          entry.pid != getpid(), req["app"] as? String == entry.owner, req["title"] as? String == entry.title,
          number(b["x"]) == (bounds.minX * scale).rounded(), number(b["y"]) == (bounds.minY * scale).rounded(),
          number(b["width"]) == (bounds.width * scale).rounded(), number(b["height"]) == (bounds.height * scale).rounded(),
          bounds.contains(point) else { throw visualRefusal }
    let deadline = min(frame.expires, ProcessInfo.processInfo.systemUptime + min(remaining, 2))
    try requireAccessibility()
    escapeWatcher.start()
    let escapes = escapeWatcher.count
    func valid() -> Bool {
        guard CGPreflightScreenCaptureAccess(), isVerifiedKeyboardWindow(id, entry.pid),
              let first = listWindowEntries().first(where: { $0.bounds.contains(point) }) else { return false }
        return first.id == id && first.pid == entry.pid && first.owner == entry.owner &&
            first.bounds == bounds && first.title == entry.title && mainScale() == scale &&
            inputRevision(actionsOnly: actionsOnly(req)) == revision && escapes == escapeWatcher.count &&
            inputClearForPress() &&
            ProcessInfo.processInfo.systemUptime < deadline
    }
    guard valid() else { throw visualRefusal }
    let hit = try visualSurface(at: point, in: entry)
    // Text drawn inside a password field passes for a surface of its own.
    if takesPassword(hit) { throw visualRefusal }
    let events = try windowEvents(point, in: entry)
    let first = try rangeLabel(hit, point: point, name: name)
    let patch: CGRect
    if let first {
        patch = try labelImageRect(frame, label: first)
    } else {
        patch = try labelPatch(frame, point: point, name: name)
    }
    guard valid(), let old = patchBytes(frame.image, patch),
          let current = captureWithScreenCaptureKit(windowId: id, scale: scale, rect: bounds,
                                                    verifiedPid: entry.pid, deadline: deadline).0,
          current.width == frame.image.width, current.height == frame.image.height,
          patchBytes(current, patch) == old else { throw visualRefusal }
    if let first, try rangeLabel(hit, point: point, name: name) != first { throw visualRefusal }
    guard CFEqual(hit, try visualSurface(at: point, in: entry)), valid() else { throw visualRefusal }
    inputOwner.accepted {
        inputRevision(actionsOnly: actionsOnly(req)) == revision && escapes == escapeWatcher.count
            && ProcessInfo.processInfo.systemUptime < deadline
    }
    snapshots.invalidate(id)
    guard inputOwner.down(events[0], release: events[1], to: entry.pid) else { throw visualRefusal }
    inputOwner.up(events[1])
    return ["done": true, "hwnd": id, "observation": observeVisualPress(frame, point: point, scale: scale)]
}

/// Live frames only. Coordinates are global points. The captured window
/// rectangle is in the same physical pixels as windowsReply().
func pressAtPointReply(_ req: Json) throws -> Json {
    func numeric(_ value: Any?) -> Double? {
        guard let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(),
              n.doubleValue.isFinite else { return nil }
        return n.doubleValue
    }
    guard numeric(req["version"]) == 1, let hwnd = numeric(req["hwnd"]), let id = Int(exactly: hwnd), id > 0,
          let pid = numeric(req["pid"]), pid > 0, let title = req["title"] as? String, let app = req["app"] as? String,
          let bounds = req["bounds"] as? Json, let scale = numeric(req["scale"]), scale > 0,
          let x = numeric(req["x"]), let y = numeric(req["y"]),
          let rev = numeric(req["revision"]), let revision = UInt64(exactly: rev) else {
        throw HelperError(code: "bad_request", message: "A point press requires a verified capture and window.")
    }
    let changed = HelperError(code: "pointer_target_unverified", message: "The target changed or is not pressable. Check the current screen.")
    let deadline = ProcessInfo.processInfo.systemUptime + 1.5
    let point = CGPoint(x: x, y: y)
    try requireAccessibility()
    escapeWatcher.start()
    let escapes = escapeWatcher.count
    let pointerless = actionsOnly(req)
    guard inputRevision(actionsOnly: pointerless) == revision, mainScale() == scale,
          let entry = listWindowEntries().first(where: { $0.bounds.contains(point) }),
          entry.id == id, Double(entry.pid) == pid, entry.owner == app, entry.title == title,
          numeric(bounds["x"]) == (entry.bounds.origin.x * scale).rounded(),
          numeric(bounds["y"]) == (entry.bounds.origin.y * scale).rounded(),
          numeric(bounds["width"]) == (entry.bounds.width * scale).rounded(),
          numeric(bounds["height"]) == (entry.bounds.height * scale).rounded(),
          isVerifiedKeyboardWindow(id, entry.pid) else { throw changed }
    if procInfo.isChromium(entry.pid) { procInfo.activateChromium(entry.pid, app: appElement(entry.pid)) }
    guard let first = pressableAt(point, window: entry),
          isVerifiedKeyboardWindow(id, entry.pid), mainScale() == scale,
          let current = pressableAt(point, window: entry),
          CFEqual(first.element, current.element), first.bounds == current.bounds,
          first.role == current.role, first.name == current.name, first.identifier == current.identifier,
          let latest = listWindowEntries().first(where: { $0.bounds.contains(point) }),
          latest.id == id, latest.pid == entry.pid, latest.title == title, latest.bounds == entry.bounds,
          isVerifiedKeyboardWindow(id, entry.pid),
          escapes == escapeWatcher.count, !CGEventSource.keyState(.combinedSessionState, key: CGKeyCode(53)),
          !CGEventSource.buttonState(.hidSystemState, button: .left),
          !CGEventSource.buttonState(.hidSystemState, button: .right),
          !CGEventSource.buttonState(.hidSystemState, button: .center), heldModifiers().isEmpty,
          inputRevision(actionsOnly: pointerless) == revision,
          ProcessInfo.processInfo.systemUptime < deadline else { throw changed }
    // A password field can offer a press too, and only the person types there.
    if takesPassword(current.element) { throw passwordPressRefusal }
    defer { snapshots.invalidate(id) }
    AXUIElementSetMessagingTimeout(current.element, 2.0)
    inputOwner.accepted {
        inputRevision(actionsOnly: pointerless) == revision && escapes == escapeWatcher.count
            && ProcessInfo.processInfo.systemUptime < deadline
    }
    let pressed: AXError
    // The gate kept it back: the target is not as it was, and nothing was pressed.
    do { pressed = try perform(current.element, kAXPressAction) } catch { throw changed }
    // No retry or alternate action if the app took the press and timed out.
    guard pressed == .success else {
        throw HelperError(code: "pointer_delivery_unknown", message: "Check the control before any further action.")
    }
    return ["done": true, "hwnd": id]
}

func visiblePressPoint(_ el: AXUIElement, in window: WindowEntry, expected: CGPoint) throws -> CGPoint {
    var ax = AXRead()
    func rect() -> CGRect? {
        let values = ax.attributes(el, [kAXPositionAttribute, kAXSizeAttribute], fallback: true)
        guard let position = axPoint(values[0]), let size = axSize(values[1]),
              size.width > 0, size.height > 0 else { return nil }
        let bounds = CGRect(origin: position, size: size)
        return [bounds.minX, bounds.minY, bounds.maxX, bounds.maxY].allSatisfy { $0.isFinite } ? bounds : nil
    }

    var offered: CFArray?
    guard cfBool(attr(el, kAXEnabledAttribute as String)) == true,
          AXUIElementCopyActionNames(el, &offered) == .success,
          (offered as? [String])?.contains(kAXPressAction) == true else {
        throw HelperError(code: "pointer_target_unverified", message: "The control does not offer an enabled press.")
    }

    guard let bounds = rect() else {
        throw HelperError(code: "pointer_target_unverified", message: "The control has no current screen position.")
    }
    let point = CGPoint(x: bounds.midX, y: bounds.midY)
    guard hypot(point.x - expected.x, point.y - expected.y) <= 1,
          window.bounds.contains(point),
          hitsControl(point, element: el, window: window),
          rect() == bounds,
          // The click-through cursor overlay covers the display at a floating layer.
          // AX verifies the actual hit through it, including sheets and interactive panels.
          // Also require this to be the first regular window under the control.
          let latest = listWindowEntries().first(where: { $0.bounds.contains(point) }),
          latest.id == window.id, latest.pid == window.pid,
          latest.title == window.title, latest.bounds == window.bounds else {
        throw HelperError(code: "pointer_target_unverified", message: "The control moved or is covered. Check the target before continuing.")
    }
    return point
}

/// A visible invoke reports delivery only. The live panel checks the effect
/// against fresh windows and controls after this reply.
func waitBeforeActionRead(_ action: String, visibleOnly: Bool,
                          pause: (TimeInterval) -> Void = Thread.sleep(forTimeInterval:)) {
    if visibleOnly && action == "invoke" { return }
    pause(0.12)
}

/// Whether a press that still reads as it did before may yet show a change: a toggle, a selection, or a press on a
/// check box or radio button. A radio button that was on already has nothing more to show.
func mayStillChange(_ action: String, role: String?, before: String) -> Bool {
    // A selection is waited for only while what was read says it is not selected.
    if action == "select" { return ["0", "not selected"].contains(before) }
    if before.isEmpty || (role == "AXRadioButton" && before == "1") { return false }
    if action == "toggle" { return true }
    return (action == "invoke" || action == "press")
        && ["AXCheckBox", "AXRadioButton", "AXSwitch", "AXToggle"].contains(role ?? "")
}

/// What a switch that changes slowly reads in the end: it is read again, never pressed again, until it reads other
/// than `before`, for about a second. Once the person acts, or the control no longer answers, what was last read
/// of it stands.
func lateState(before: String, read: () -> String?, stop: () -> Bool,
               pause: (TimeInterval) -> Void = Thread.sleep(forTimeInterval:),
               now: () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }) -> String {
    let until = now() + 1.1
    while now() < until {
        pause(0.1)
        if stop() { break }
        guard let state = read() else { break }
        if state != before { return state }
    }
    return before
}

func actReply(_ req: Json, visibleOnly: Bool = false) throws -> Json {
    let action = (req["action"] as? String) ?? "invoke"
    var expectedPoint: CGPoint?
    var revisionAtStart: UInt64?
    var escapes: Int?
    if visibleOnly {
        guard req["action"] as? String == "invoke",
              let point = req["expectedPoint"] as? Json,
              let x = point["x"] as? NSNumber, let y = point["y"] as? NSNumber,
              CFGetTypeID(x) != CFBooleanGetTypeID(), CFGetTypeID(y) != CFBooleanGetTypeID(),
              x.doubleValue.isFinite, y.doubleValue.isFinite else {
            throw HelperError(code: "bad_request", message: "A visible invoke requires finite expected coordinates.")
        }
        expectedPoint = CGPoint(x: x.doubleValue, y: y.doubleValue)
        escapeWatcher.start()
        revisionAtStart = inputRevision(actionsOnly: actionsOnly(req))
        escapes = escapeWatcher.count
    }
    let (fp, entry) = try fingerprintFromRequest(req)
    try requireAccessibility(pid: entry.pid)
    let loc = try locate(fp, entry: entry, allowFresh: true)
    guard let el = loc.element else {
        let code = loc.code == "ambiguous" ? "AMBIGUOUS_TARGET" : "STALE_REF"
        throw HelperError(code: code, message: loc.code == "ambiguous"
            ? "\(loc.candidates ?? 2) controls fit that reference; take a new snapshot"
            : "the control is no longer in the window; take a new snapshot")
    }
    let value = req["value"] as? String
    let before = readState(el)
    var controlPoint = !visibleOnly && req["reportControlPoint"] as? Bool == true ? foregroundControlPoint(el, in: entry) : nil
    guard let current = try? entryFor(windowId: entry.id), current.pid == entry.pid,
          current.title == entry.title,
          fp.processStart == 0 || procInfo.start(current.pid) == fp.processStart,
          matchesLiveReference(el, fp: fp, entry: current, allowAppMenu: false) else {
        throw HelperError(code: "STALE_REF", message: "the control or window changed; take a new snapshot")
    }
    // Asked of the control right before the press: a field can become a password field where it stands. It can offer
    // a press too, so this is asked for the visible press as well.
    if pressingActions.contains(action), takesPassword(el) { throw passwordPressRefusal }
    // Even a failed operation can leave controls changed. Exclude snapshots read
    // concurrently with an attempted mutation from subsequent index-based requests.
    defer { snapshots.invalidate(current.id) }
    var expected: String?
    var err: AXError = .success
    switch action {
    case "invoke" where visibleOnly:
        guard let expectedPoint, current.bounds == entry.bounds else {
            throw HelperError(code: "pointer_target_unverified", message: "The window moved. Check the target before continuing.")
        }
        controlPoint = try visiblePressPoint(el, in: current, expected: expectedPoint)
        guard revisionAtStart == inputRevision(actionsOnly: actionsOnly(req)), escapes == escapeWatcher.count,
              !CGEventSource.keyState(.combinedSessionState, key: CGKeyCode(53)),
              !CGEventSource.buttonState(.hidSystemState, button: .left),
              !CGEventSource.buttonState(.hidSystemState, button: .right),
              !CGEventSource.buttonState(.hidSystemState, button: .center),
              heldModifiers().isEmpty else {
            throw HelperError(code: "pointer_target_unverified", message: "Physical input changed. Check the target before continuing.")
        }
        inputOwner.accepted {
            revisionAtStart == inputRevision(actionsOnly: actionsOnly(req)) && escapes == escapeWatcher.count
        }
        AXUIElementSetMessagingTimeout(el, 2.0)
        err = try perform(el, kAXPressAction)
        if err == .cannotComplete {
            // The other process may have accepted AXPress before the reply timed out.
            return ["done": false, "delivery": "unknown", "detail": axErrorText(err), "axError": Int(err.rawValue)]
        }
    case "invoke", "press":
        err = try pressLike(el)
    case "show_menu": err = try perform(el, "AXShowMenu")
    case "raise": err = try perform(el, "AXRaise")
    case "increment": err = try perform(el, "AXIncrement")
    case "decrement": err = try perform(el, "AXDecrement")
    case "scroll_into_view": err = try reveal(el, window: current.bounds)
    case "focus":
        err = try change(el, kAXFocusedAttribute, kCFBooleanTrue)
    case "set_value":
        guard let v = value else { throw HelperError(code: "bad_request", message: "set_value needs a value") }
        expected = v
        let role = cfString(attr(el, kAXRoleAttribute as String)) ?? ""
        if role == "AXSlider" || role == "AXStepper" || role == "AXIncrementor", let d = Double(v) {
            err = try change(el, kAXValueAttribute, NSNumber(value: d))
        } else {
            _ = try change(el, kAXFocusedAttribute, kCFBooleanTrue)
            // Asked of the field right before the value goes in: a field can become a password field where it stands.
            var ax = AXRead()
            let now = ax.attributes(el, ["AXRole", "AXSubrole", "AXProtectedContent"], fallback: true)
            if passwordControl(role: cfString(now[0]), subrole: cfString(now[1]), protected: cfBool(now[2])) {
                throw HelperError(code: "input_not_sent", message:
                    "Nothing was entered: this is a password field, and only the person types there.")
            }
            err = try change(el, kAXValueAttribute, v as CFString)
        }
    case "toggle":
        err = try perform(el, "AXPress")
    case "select":
        if isSettable(el, kAXSelectedAttribute as String) {
            err = try change(el, kAXSelectedAttribute, kCFBooleanTrue)
            expected = "selected"
        } else {
            err = try pressLike(el)
        }
    case "expand", "collapse":
        let want = action == "expand"
        expected = want ? "expanded" : "collapsed"
        let name = attr(el, "AXDisclosing" as String) != nil ? "AXDisclosing" : (kAXExpandedAttribute as String)
        if isSettable(el, name) {
            err = try change(el, name, want ? kCFBooleanTrue : kCFBooleanFalse)
        } else {
            let state = cfBool(attr(el, name))
            if state == want { controlPoint = nil } else { err = try perform(el, "AXPress") }
        }
    default:
        throw HelperError(code: "bad_request", message: "unknown action \(action)")
    }
    if err != .success {
        return [
            "done": false, "delivery": outcomeUnknown(err) ? "unknown" : "not_delivered", "detail": axErrorText(err),
            "axError": Int(err.rawValue),
        ]
    }
    // Their keys, buttons and wheel from here on end the waiting for a late change.
    let actedAtPress = personActionRevision()
    waitBeforeActionRead(action, visibleOnly: visibleOnly)
    var after = readState(el)
    if !visibleOnly, after == before,
       mayStillChange(action, role: cfString(attr(el, kAXRoleAttribute as String)), before: before) {
        after = lateState(before: before, read: {
            attr(el, kAXRoleAttribute as String) == nil ? nil : readState(el)
        }, stop: { personActionRevision() != actedAtPress })
    }
    var reply: Json = ["done": true, "via": loc.via, "before": before, "after": after]
    if let e = expected {
        reply["expected"] = e
        reply["verified"] = (after == e)
    } else if action == "toggle" {
        reply["verified"] = (after != before)
        reply["expected"] = "not \(before)"
    } else if action == "scroll_into_view", let shows = inSight(el, window: current.bounds) {
        reply["verified"] = shows
    }
    if let point = controlPoint, current.bounds == entry.bounds, reply["verified"] as? Bool != false {
        reply["controlPoint"] = ["hwnd": current.id, "x": point.x, "y": point.y] as Json
    }
    return reply
}

// MARK: - Focus, scroll, capture

func focusReply(_ req: Json) throws -> Json {
    guard let windowId = intOf(req["hwnd"]) else { throw HelperError(code: "bad_request", message: "hwnd is required") }
    // Only a request to focus this window takes one out of the Dock or goes to its desktop; bringing
    // a window forward for an input never does.
    let restore = req["restore"] as? Bool == true && req["verifyOnly"] as? Bool != true
    // Read before the search for the window: what the person does from here on stops the rest.
    let actionsAtStart = personActionRevision()
    let onScreen = listWindowEntries()
    let shown = onScreen.first { $0.id == windowId }
    let away = !restore || shown != nil
        ? nil : awayWindowEntries(shown: Set(onScreen.map(\.id)), only: windowId).first
    let entry = try shown ?? away?.entry ?? entryFor(windowId: windowId)
    // Foreground typing checks this on every key. Skip activation and its
    // settling delay only when AX confirms this exact window in the front app.
    // A window in the Dock can still be its application's focused one, so it is not skipped.
    if away == nil, frontmostPid() == entry.pid, AXIsProcessTrusted(),
       focusedWindowId(pid: entry.pid) == windowId, frontmostPid() == entry.pid {
        return ["focusedId": windowId]
    }
    // A key intended for an already focused field must not pull focus back
    // if the person moved to another window while the request was in flight.
    if req["verifyOnly"] as? Bool == true { return ["focusedId": NSNull()] }
    // Who had the front, so that it can be given back once the input that needed it is out.
    let was = frontmostPid(), actions = personActionRevision()
    if let away {
        // The person acted while the window was looked for. And a window on another desktop is reached
        // only by activating its application, which would bring a window of it that is here instead.
        if actions != actionsAtStart || (!away.minimized && onScreen.contains { $0.pid == entry.pid }) {
            return ["focusedId": NSNull()]
        }
    }
    if away?.minimized == true {
        try requireAccessibility(pid: entry.pid)
        guard let docked = windowsInDock(entry.pid)[windowId] else {
            throw HelperError(code: "window_gone", message: "that window is not in the Dock any more; list the windows again")
        }
        guard try change(docked, kAXMinimizedAttribute as String, kCFBooleanFalse) == .success else {
            return ["focusedId": NSNull()]
        }
    }
    if away != nil, personActionRevision() != actions { return ["focusedId": NSNull()] }
    // A window brought back comes alone: the application's other windows stay where they are.
    try bringForward(entry.pid, away == nil ? [.activateAllWindows] : [])
    // A window that was away is listed by its application only once it is back.
    if away != nil { Thread.sleep(forTimeInterval: 0.6) }
    // Where the person has acted meanwhile, nothing more is raised.
    if away == nil || personActionRevision() == actions,
       AXIsProcessTrusted(), let win = axWindowElement(entry) {
        _ = try perform(win, "AXRaise")
        _ = try change(win, kAXMainAttribute, kCFBooleanTrue)
    }
    Thread.sleep(forTimeInterval: 0.2)
    let front = frontmostPid()
    var focused: Int?
    if let f = front { focused = focusedWindowId(pid: f) ?? listWindowEntries().first(where: { $0.pid == f })?.id }
    var reply: Json = ["focusedId": focused as Any? ?? NSNull()]
    if let was, was != entry.pid { reply["took"] = ["from": Int(was), "to": Int(entry.pid), "actions": actions] as Json }
    return reply
}

/// Gives the front back to the app it was taken from for an input, unless the person has chosen since: another app
/// is in front, or they pressed, typed or scrolled.
func restoreFrontReply(_ req: Json) throws -> Json {
    guard let from = intOf(req["from"]), let to = intOf(req["to"]),
          let actions = (req["actions"] as? NSNumber)?.uint64Value else {
        throw HelperError(code: "bad_request", message: "from, to and actions are required")
    }
    // The app reads what was sent to it before it goes to the back.
    Thread.sleep(forTimeInterval: 0.2)
    guard personActionRevision() == actions, frontmostPid() == pid_t(to) else { return ["done": true, "restored": false] }
    try bringForward(pid_t(from))
    return ["done": true, "restored": true]
}

func scrollReply(_ req: Json) throws -> Json {
    try requireAccessibility()
    let entry: WindowEntry? = try intOf(req["hwnd"]).map { try entryFor(windowId: $0) }
    guard entry != nil || (req["x"] != nil && req["y"] != nil) else {
        throw HelperError(code: "bad_request", message: "hwnd or x and y are required")
    }
    let direction = (req["direction"] as? String) ?? "down"
    let amount = max(1, intOf(req["amount"]) ?? 3)
    guard amount <= Int(Int32.max) else {
        throw HelperError(code: "bad_request", message: "scroll amount is too large")
    }
    var at = CGPoint(x: entry?.bounds.midX ?? 0, y: entry?.bounds.midY ?? 0)
    if let x = req["x"] as? NSNumber, let y = req["y"] as? NSNumber {
        // Points of the global screen space.
        at = CGPoint(x: x.doubleValue, y: y.doubleValue)
    }
    var dy: Int32 = 0
    var dx: Int32 = 0
    switch direction {
    case "up": dy = Int32(amount)
    case "down": dy = -Int32(amount)
    case "left": dx = Int32(amount)
    case "right": dx = -Int32(amount)
    default: throw HelperError(code: "bad_request", message: "unknown direction \(direction)")
    }
    guard let ev = CGEvent(scrollWheelEvent2Source: nil, units: .line, wheelCount: 2, wheel1: dy, wheel2: dx, wheel3: 0) else {
        throw HelperError(code: "event_failed", message: "could not create a scroll event")
    }
    ev.location = at
    if personTookOver(req) { return ["done": true, "stopped": "before"] }
    try inputOwner.send(ev, to: entry?.pid)
    Thread.sleep(forTimeInterval: 0.1)
    return ["done": true]
}

// MARK: - Input to a window (posted to its process, not to the screen's front)

func flagsOf(_ names: [String]) -> CGEventFlags {
    var f: CGEventFlags = []
    for n in names {
        switch n {
        case "command": f.insert(.maskCommand)
        case "control": f.insert(.maskControl)
        case "option": f.insert(.maskAlternate)
        case "shift": f.insert(.maskShift)
        case "fn": f.insert(.maskSecondaryFn)
        default: break
        }
    }
    return f
}

/// Only read the owner PID and, when requested, verify the window at the point.
func pointerOwner(_ point: CGPoint, inWindow: Int? = nil) -> pid_t? {
    let desktop = AXUIElementCreateSystemWide()
    AXUIElementSetMessagingTimeout(desktop, 0.2)
    var element: AXUIElement?
    guard AXUIElementCopyElementAtPosition(desktop, Float(point.x), Float(point.y), &element) == .success,
          let element else { return nil }
    if let inWindow, nativeWindowId(element) != inWindow { return nil }
    var hitPid: pid_t = 0
    return AXUIElementGetPid(element, &hitPid) == .success && hitPid > 0 ? hitPid : nil
}

/// For an inaccessible canvas, accept only the exact target as the topmost window covering the point.
func windowCoversPointer(_ point: CGPoint, target: WindowEntry) -> Bool {
    let opts: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
    guard let windows = CGWindowListCopyWindowInfo(opts, kCGNullWindowID) as? [[String: Any]] else {
        return false
    }
    for window in windows {
        if let alpha = window[kCGWindowAlpha as String] as? Double, alpha <= 0.01 { continue }
        guard let bounds = window[kCGWindowBounds as String] as? [String: Any] else { return false }
        let rect = CGRect(x: num(bounds["X"]), y: num(bounds["Y"]),
                          width: num(bounds["Width"]), height: num(bounds["Height"]))
        if !rect.contains(point) { continue }
        return window[kCGWindowNumber as String] as? Int == target.id &&
               window[kCGWindowOwnerPID as String] as? Int == Int(target.pid)
    }
    return false
}

func clickReply(_ req: Json, verifyPointOwner: Bool = false) throws -> Json {
    try requireAccessibility()
    guard let x = req["x"] as? NSNumber, let y = req["y"] as? NSNumber else {
        throw HelperError(code: "bad_request", message: "x and y are required")
    }
    let target = try intOf(req["hwnd"]).map { try entryFor(windowId: $0) }
    let pid = target?.pid
    let at = CGPoint(x: x.doubleValue, y: y.doubleValue)
    func verifyPoint(_ point: CGPoint) throws {
        guard verifyPointOwner else { return }
        guard let target, point.x.isFinite, point.y.isFinite else {
            throw HelperError(code: "bad_request", message: "a foreground pointer action requires a window and finite coordinates")
        }
        guard target.bounds.contains(point) else {
            throw HelperError(code: "pointer_target_unverified", message: "The pointer target is outside the verified window.")
        }
        if let owner = pointerOwner(point), owner != target.pid {
            throw HelperError(code: "pointer_target_obscured", message: "Another application covers the target point. Check the window before continuing.")
        }
        guard pointerOwner(point, inWindow: target.id) == target.pid || windowCoversPointer(point, target: target) else {
            throw HelperError(code: "pointer_target_unverified", message: "macOS could not confirm that the target window covers this point.")
        }
        guard let current = try? entryFor(windowId: target.id), current.pid == target.pid,
              current.bounds == target.bounds, current.title == target.title,
              isVerifiedKeyboardWindow(target.id, target.pid),
              !CGEventSource.buttonState(.hidSystemState, button: .left),
              !CGEventSource.buttonState(.hidSystemState, button: .right),
              heldModifiers().isEmpty else {
            throw HelperError(code: "pointer_target_unverified", message: "The foreground window or physical input changed. Check the target before continuing.")
        }
    }
    // Where the press goes down, and where a drag lets go: neither is a password field.
    if passwordAt(at, pid: pid) { throw passwordPressRefusal }
    if let to = req["to"] as? Json, let tx = to["x"] as? NSNumber, let ty = to["y"] as? NSNumber,
       passwordAt(CGPoint(x: tx.doubleValue, y: ty.doubleValue), pid: pid) { throw passwordPressRefusal }
    let button = (req["button"] as? String) ?? "left"
    let count = max(1, min(3, intOf(req["count"]) ?? 1))
    let (downType, upType, cgButton): (CGEventType, CGEventType, CGMouseButton) =
        button == "right" ? (.rightMouseDown, .rightMouseUp, .right) : (.leftMouseDown, .leftMouseUp, .left)
    if let to = req["to"] as? Json, let tx = to["x"] as? NSNumber, let ty = to["y"] as? NSNumber {
        let dragType: CGEventType = button == "right" ? .rightMouseDragged : .leftMouseDragged
        let destination = CGPoint(x: tx.doubleValue, y: ty.doubleValue)
        try verifyPoint(destination)
        try verifyPoint(at)
        let down = CGEvent(mouseEventSource: nil, mouseType: downType, mouseCursorPosition: at, mouseButton: cgButton)
        let lift = CGEvent(mouseEventSource: nil, mouseType: upType, mouseCursorPosition: at, mouseButton: cgButton)
        let drop = CGEvent(mouseEventSource: nil, mouseType: upType, mouseCursorPosition: destination,
                           mouseButton: cgButton)
        // The person's key, button, wheel or Escape from here on ends the drag where it started. A drag posted to
        // the whole system shows its own press in their counters, so that one kind is not asked about.
        let presses: [CGEventType] = [.keyDown, .flagsChanged, .leftMouseDown, .rightMouseDown, .otherMouseDown,
                                      .scrollWheel]
        inputOwner.accepted(inputOwner.untouched(presses.filter { pid != nil || $0 != downType }))
        guard let down, let lift, let drop, inputOwner.down(down, release: lift, to: pid) else {
            throw HelperError(code: "input_not_sent", message: "The drag was not sent: its button could not go down.")
        }
        let steps = 12
        var moved = true
        for i in 1...steps {
            let t = Double(i) / Double(steps)
            let p = CGPoint(x: at.x + (tx.doubleValue - at.x) * t, y: at.y + (ty.doubleValue - at.y) * t)
            // Its button came up already, as at its time limit: nothing more is dragged.
            guard let step = CGEvent(mouseEventSource: nil, mouseType: dragType, mouseCursorPosition: p,
                                     mouseButton: cgButton), (try? inputOwner.send(step, to: pid)) != nil else {
                moved = false
                break
            }
            Thread.sleep(forTimeInterval: 0.012)
        }
        // A field can scroll or open under the drop while the drag is on its way: it does not let go on a password one.
        guard moved, !passwordAt(destination, pid: pid), inputOwner.up(lift, dropping: drop) else {
            inputOwner.up(lift)
            throw HelperError(code: "input_partial", message:
                "The drag was stopped: its button came up where it started. Look at the window before the next step.")
        }
        return ["done": true]
    }
    try verifyPoint(at)
    for n in 1...count {
        let down = CGEvent(mouseEventSource: nil, mouseType: downType, mouseCursorPosition: at, mouseButton: cgButton)
        down?.setIntegerValueField(.mouseEventClickState, value: Int64(n))
        let up = CGEvent(mouseEventSource: nil, mouseType: upType, mouseCursorPosition: at, mouseButton: cgButton)
        up?.setIntegerValueField(.mouseEventClickState, value: Int64(n))
        guard let down, let up, inputOwner.down(down, release: up, to: pid) else {
            throw HelperError(code: "input_not_sent", message: "The click did not go out whole: its button could not go down.")
        }
        inputOwner.up(up)
        Thread.sleep(forTimeInterval: 0.03)
    }
    return ["done": true]
}

/// Text in pieces that one key event each carries, at most 16 UTF-16 units, cut between characters. A tab or a
/// return is a piece of its own: it can move the keyboard. `characters` counts the ones a piece completes.
func typingPieces(_ text: String) -> [(units: [UniChar], characters: Int, moves: Bool)] {
    var pieces: [(units: [UniChar], characters: Int, moves: Bool)] = []
    var run: [UniChar] = [], count = 0
    func close() {
        if !run.isEmpty { pieces.append((run, count, false)) }
        (run, count) = ([], 0)
    }
    for character in text {
        let units = Array(String(character).utf16)
        let moves = character == "\t" || character.isNewline
        if moves || run.count + units.count > 16 { close() }
        if moves {
            pieces.append((units, 1, true))
        } else if units.count > 16 {
            // Longer than one event carries: its scalars go one by one.
            let scalars = character.unicodeScalars.map { Array(String($0).utf16) }
            for (at, scalar) in scalars.enumerated() { pieces.append((scalar, at == scalars.count - 1 ? 1 : 0, false)) }
        } else {
            run += units
            count += 1
        }
    }
    close()
    return pieces
}

/// Whether a space pressed on a control of this kind presses it, ticks it or opens it. Only what is certainly no
/// place for text: a control whose app names it otherwise is typed into as told.
func pressedBySpace(role: String?) -> Bool {
    ["AXButton", "AXCheckBox", "AXRadioButton", "AXPopUpButton", "AXMenuButton", "AXMenuItem", "AXDisclosureTriangle",
     "AXColorWell", "AXSwitch", "AXToggle"].contains(role ?? "")
}

/// Whether a control takes a password: by its role, its kind or what it says of its contents.
func passwordControl(role: String?, subrole: String?, protected: Bool?) -> Bool {
    protected == true || [role, subrole].contains("AXSecureTextField")
}

/// The roles of a field that takes text. A field of any other kind, or of a kind its app does not say, is none:
/// a letter there can be a shortcut.
let editableRoles: Set<String> = ["AXTextField", "AXTextArea", "AXComboBox"]

// BEGIN dictation rules
/// What kind of field has the keyboard, for words a person spoke for it: `password`, `text` or `none`.
func dictationField(role: String?, subrole: String?, protected: Bool?) -> String {
    if passwordControl(role: role, subrole: subrole, protected: protected) { return "password" }
    return editableRoles.contains(role ?? "") ? "text" : "none"
}

/// The two UTF-16 units before the caret, from what a field holds. Nil for a caret outside it.
func textBeforeCaret(_ value: String, caret: Int) -> String? {
    let units = Array(value.utf16)
    guard caret >= 0, caret <= units.count else { return nil }
    return String(decoding: units[max(0, caret - 2)..<caret], as: UTF16.self)
}
// END dictation rules

/// What is said of a press that would go to a password field. Nothing was posted when it is.
private let passwordPressRefusal = HelperError(code: "password_field", message:
    "Nothing was pressed: this is a password field, and only the person types there. Ask them to do this step.")

/// The actions of `act` that press a control. Focusing one and scrolling to it press nothing.
private let pressingActions: Set<String> = [
    "invoke", "press", "toggle", "select", "expand", "collapse", "show_menu", "increment", "decrement",
]

/// Whether an element, or one it stands in, takes a password.
private func takesPassword(_ element: AXUIElement) -> Bool {
    var current = element
    for _ in 0..<3 {
        var ax = AXRead()
        let v = ax.attributes(current, ["AXRole", "AXSubrole", "AXProtectedContent"], fallback: true)
        if passwordControl(role: cfString(v[0]), subrole: cfString(v[1]), protected: cfBool(v[2])) { return true }
        if ["AXWindow", "AXApplication"].contains(cfString(v[0]) ?? "") { return false }
        guard let parent = attr(current, "AXParent"), CFGetTypeID(parent) == AXUIElementGetTypeID() else { break }
        current = (parent as! AXUIElement)
    }
    return false
}

/// Whether the control at a point takes a password: in the app of `pid`, where the press goes to one, else whichever
/// is in front there. A point macOS names no control for takes none.
private func passwordAt(_ point: CGPoint, pid: pid_t?) -> Bool {
    guard point.x.isFinite, point.y.isFinite, pid != getpid() else { return false }
    let root: AXUIElement
    if let pid {
        root = appElement(pid)
        AXUIElementSetMessagingTimeout(root, 0.5)
        if procInfo.isChromium(pid) { procInfo.activateChromium(pid, app: root) }
    } else {
        root = AXUIElementCreateSystemWide()
    }
    var hit: AXUIElement?
    guard AXUIElementCopyElementAtPosition(root, Float(point.x), Float(point.y), &hit) == .success, let hit else {
        return false
    }
    return takesPassword(hit)
}

/// For a press the helper does not post itself: whether the point, in global points, is a password field.
private func passwordAtReply(_ req: Json) throws -> Json {
    try requireAccessibility()
    guard let x = req["x"] as? NSNumber, let y = req["y"] as? NSNumber else {
        throw HelperError(code: "bad_request", message: "x and y are required")
    }
    return ["secret": passwordAt(CGPoint(x: x.doubleValue, y: y.doubleValue), pid: nil)]
}

/// Keys that put nothing into a password field, and may go out while one has the keyboard: tab and escape leave it,
/// the arrows, home, end and the page keys move in it, and a modifier on its own is no character.
func writesNothing(code: Int, flags: CGEventFlags) -> Bool {
    if modifierKeyFlags[code] != nil { return true }
    let held = flags.intersection([.maskShift, .maskCommand, .maskControl, .maskAlternate])
    if code == 48 { return held.subtracting(.maskShift).isEmpty }
    return held.isEmpty && [53, 115, 116, 119, 121, 123, 124, 125, 126].contains(code)
}

/// Whether what goes out to `pid` now would go into a password field. Asked right before keys, text or a value go
/// out, of the control that has its keyboard at that moment: the looks of the layers above are older. Where the app
/// names no such control, or does not say what it is, macOS's secure input stands for it, unless another app holds it.
/// The same look says whether a space would press that control.
private func keyboardControl(_ pid: pid_t?) -> (password: Bool, pressable: Bool) {
    if let pid, let focused = TypingTarget.focused(pid) {
        var ax = AXRead()
        let v = ax.attributes(focused, ["AXRole", "AXSubrole", "AXProtectedContent"], fallback: true)
        if passwordControl(role: cfString(v[0]), subrole: cfString(v[1]), protected: cfBool(v[2])) { return (true, false) }
        if let role = cfString(v[0]) { return (false, pressedBySpace(role: role)) }
    }
    guard onMain({ IsSecureEventInputEnabled() }) else { return (false, false) }
    guard let pid else { return (true, false) }
    let isApp = { (other: pid_t) in onMain { NSRunningApplication(processIdentifier: other) != nil } }
    return (secureInputBlocks(pid, enabled: true, holder: secureInputHolder, isApp: isApp), false)
}

private func passwordHasKeyboard(_ pid: pid_t?) -> Bool { keyboardControl(pid).password }

/// What text is held to: the app it goes to, with its window and, where it reports one, the control that had its
/// keyboard when this was made.
struct TypingTarget {
    let pid: pid_t
    private let window: Int?
    private var field: AXUIElement?

    init(_ pid: pid_t) {
        self.pid = pid
        window = focusedWindowId(pid: pid)
        field = TypingTarget.focused(pid)
    }

    /// A tab or a return may move the keyboard to another control. The app and its window stay what they were.
    mutating func moved() {
        field = TypingTarget.focused(pid)
    }

    fileprivate static func focused(_ pid: pid_t) -> AXUIElement? {
        guard let value = attr(appElement(pid), kAXFocusedUIElementAttribute as String),
              CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
        return (value as! AXUIElement)
    }

    /// False once another window or control has the app's keyboard. A control the app does not name, as while it is
    /// too busy to answer, is not taken for another one.
    func stands() -> Bool {
        if let window, focusedWindowId(pid: pid) != window { return false }
        if let field, let now = TypingTarget.focused(pid), !CFEqual(now, field) { return false }
        return true
    }

    /// The control that has the keyboard now, in one look: whether it is a password field (by its role, its kind or
    /// what it says of its contents), and whether a space would press it. It is asked as it is now, since a control
    /// can become either where it stands.
    var now: (secure: Bool, pressable: Bool) {
        guard let now = TypingTarget.focused(pid) else { return (false, false) }
        var ax = AXRead()
        let v = ax.attributes(now, ["AXRole", "AXSubrole", "AXProtectedContent"], fallback: true)
        return (passwordControl(role: cfString(v[0]), subrole: cfString(v[1]), protected: cfBool(v[2])),
                pressedBySpace(role: cfString(v[0])))
    }

    /// Whether text that is going out can go on: the app's keyboard is in the same window. A page or a form moves it
    /// to another control on its own as text arrives.
    func follows() -> Bool {
        guard let window else { return true }
        return focusedWindowId(pid: pid) == window
    }
}

/// What can be said, from the field they went to, of typed words.
enum TypedState: String { case there, missing, unknown }

/// Whether `text` stands in a field that read `before` it was typed and reads `after`. It stands there when the field
/// holds one more of it than before, capitals and width apart, which apps give words as they are typed. A field that
/// holds only its letters and digits, as one that formats a number or turns quotes and hyphens into other signs, says
/// nothing, as does one that held the words already and holds no more of them. One that holds neither lacks them.
func typedState(before: String, after: String, text: String) -> TypedState {
    func same(_ s: String) -> String {
        s.folding(options: [.caseInsensitive, .widthInsensitive], locale: nil)
            .replacingOccurrences(of: "\u{a0}", with: " ").replacingOccurrences(of: "\r\n", with: "\n")
    }
    func signless(_ s: String) -> String { String(same(s).filter { $0.isLetter || $0.isNumber }) }
    func count(_ part: String, _ whole: String) -> Int { whole.components(separatedBy: part).count - 1 }
    let want = same(text)
    guard !want.isEmpty else { return .unknown }
    let held = count(want, same(before)), holds = count(want, same(after))
    if holds > held { return .there }
    if before == after { return held > 0 ? .unknown : .missing }
    let letters = signless(text)
    // Signs alone that came out as other signs cannot be told from others.
    if holds > 0 || letters.isEmpty { return .unknown }
    return count(letters, signless(after)) > 0 ? .unknown : .missing
}

/// The longest field, in UTF-16 units, whose contents are read back.
private let readBackLimit = 100_000

/// The text field that has an app's keyboard, as it read before text went to it. Password fields are never read.
struct TypedRead {
    private let pid: pid_t
    private let element: AXUIElement
    private let before: String

    init?(_ pid: pid_t) {
        guard let element = TypingTarget.focused(pid), let read = TypedRead.read(element), read.shows else { return nil }
        self.pid = pid
        self.element = element
        before = read.value
    }

    /// `shows`: the field is large enough to show a line of text. Some editors give their keyboard to a field of a
    /// point or two that they empty as they take from it, and what it holds says nothing: it is not asked twice.
    private static func read(_ element: AXUIElement) -> (value: String, shows: Bool)? {
        AXUIElementSetMessagingTimeout(element, 0.5)
        var ax = AXRead()
        let v = ax.attributes(element, [
            kAXRoleAttribute, kAXSubroleAttribute, "AXProtectedContent", "AXNumberOfCharacters", kAXSizeAttribute,
        ], fallback: true)
        guard editableRoles.contains(cfString(v[0]) ?? ""),
              cfString(v[1]) != "AXSecureTextField", cfBool(v[2]) != true,
              (v[3] as? NSNumber)?.intValue ?? 0 <= readBackLimit,
              let value = cfString(attr(element, kAXValueAttribute as String)), value.utf16.count <= readBackLimit
        else { return nil }
        let size = axSize(v[4]) ?? .zero
        return (value, size.width >= 8 && size.height >= 8)
    }

    /// Read once the text is out. A field that does not show the words yet is given 0.4 s to, unless they hold a tab,
    /// which moves on, or a return, which can send them away: then only their being there is said.
    func state(of text: String) -> TypedState {
        let moves = text.contains { $0 == "\t" || $0.isNewline }
        let until = ProcessInfo.processInfo.systemUptime + (moves ? 0 : 0.4)
        while true {
            guard let now = TypingTarget.focused(pid), CFEqual(now, element), let after = TypedRead.read(element)
            else { return .unknown }
            let state = typedState(before: before, after: after.value, text: text)
            if state == .missing, !inputOwner.over, ProcessInfo.processInfo.systemUptime < until {
                Thread.sleep(forTimeInterval: 0.04)
                continue
            }
            return state == .missing && (moves || !after.shows) ? .unknown : state
        }
    }
}

/// What the last live text was held to, so that the rest of it goes on only in the same control. Requests run side
/// by side.
private final class LiveTypingMemory {
    private let lock = NSLock()
    private var last: TypingTarget?

    func keep(_ target: TypingTarget?) {
        lock.lock(); defer { lock.unlock() }
        last = target
    }

    func target(for pid: pid_t) -> TypingTarget? {
        lock.lock(); defer { lock.unlock() }
        return last?.pid == pid ? last : nil
    }
}

private let liveTypingMemory = LiveTypingMemory()

/// Where a live key last selected, so that the key that removes it, or the text that takes its place, goes only there.
/// Kept for the keys sent right after, until a click, a shortcut of the system or the person's own input.
private final class LiveSelectionMemory {
    private let lock = NSLock()
    private var last: (target: TypingTarget, actions: UInt64, at: Double)?

    func keep(_ target: TypingTarget?) {
        let now = target.map { (target: $0, actions: liveActionRevision(), at: ProcessInfo.processInfo.systemUptime) }
        lock.lock(); defer { lock.unlock() }
        last = now
    }

    /// The control selected in, or nil when there was no selection or it no longer says anything.
    func target() -> TypingTarget? {
        let actions = liveActionRevision()
        lock.lock(); defer { lock.unlock() }
        guard let last, last.actions == actions, ProcessInfo.processInfo.systemUptime - last.at < 5 else { return nil }
        return last.target
    }
}

private let liveSelection = LiveSelectionMemory()

/// Whether what is posted to the app of window `id` reaches that window: the app names no other window as the one
/// with its keyboard. A sheet or a panel that belongs to the window counts as the window.
private func windowHasKeyboard(_ id: Int, _ pid: pid_t) -> Bool {
    func element(_ of: AXUIElement, _ name: String) -> AXUIElement? {
        guard let value = attr(of, name), CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
        return (value as! AXUIElement)
    }
    func windowOf(_ of: AXUIElement) -> Int? {
        var found: CGWindowID = 0
        return _AXUIElementGetWindow(of, &found) == .success && found != 0 ? Int(found) : nil
    }
    let app = appElement(pid)
    // An app that names no window is not taken for another one.
    guard let focused = element(app, kAXFocusedWindowAttribute as String), windowOf(focused) != nil else { return true }
    for start in [focused, element(app, kAXFocusedUIElementAttribute as String)] {
        var next = start
        for _ in 0..<64 {
            guard let current = next else { break }
            if windowOf(current) == id { return true }
            next = element(current, kAXParentAttribute as String)
        }
    }
    return false
}

/// Whether the person, from here on, pressed or scrolled over a window of `pid`, or typed while it had the keyboard.
/// Their work in other apps does not count. `keys` is false where the helper's own keys go out for the whole system,
/// whose count shows them too.
private func personUses(_ pid: pid_t, keys: Bool) -> () -> Bool {
    func count(_ kinds: [CGEventType]) -> UInt64 {
        kinds.reduce(UInt64(0)) { $0 &+ UInt64(CGEventSource.counterForEventType(.hidSystemState, eventType: $1)) }
    }
    let buttons: [CGEventType] = [.leftMouseDown, .rightMouseDown, .otherMouseDown, .scrollWheel]
    var pointed = count(buttons), typed = count([.keyDown]), used = false
    return {
        let pointing = count(buttons), typing = count([.keyDown])
        if pointing != pointed, let at = CGEvent(source: nil)?.location, pressWindow(at: at)?.pid == pid { used = true }
        if keys, typing != typed, (keyboardPid() ?? frontmostPid()) == pid { used = true }
        (pointed, typed) = (pointing, typing)
        return used
    }
}

/// Text posted to the process of the window it names, or without one to whatever has the keyboard. Nothing goes out
/// while that app's keyboard is in another of its windows. It stops before the next piece once the call is stopped, on
/// Escape, once another window or field has the target's keyboard or, for no window, another app comes to the front,
/// and on the person's own use of that app. A tab or a return may move the keyboard to another field, which is read
/// again after one: the app and the window stay those it started in, and nothing goes on into a password field. The
/// reply then says why and how many characters went out.
/// Keys and text never answer a question macOS asks of the person itself.
private func refuseSystemQuestion(_ pid: pid_t?, _ nothing: String) throws {
    guard let pid, protectedPointOwners.contains(bundleOf(pid) ?? "") else { return }
    throw HelperError(code: "input_not_sent", message:
        "\(nothing): macOS is asking a question of its own, which only the person can answer.")
}

func typeReply(_ req: Json) throws -> Json {
    try requireAccessibility()
    guard let text = req["text"] as? String else { throw HelperError(code: "bad_request", message: "text is required") }
    let id = intOf(req["hwnd"])
    let pid: pid_t? = try id.map { try entryFor(windowId: $0).pid }
    if let id, let pid, !windowHasKeyboard(id, pid) {
        throw HelperError(code: "input_not_sent", message:
            "Nothing was typed: another window of that app has its keyboard. Click in the field you mean first.")
    }
    // The person's actions as of the look this text was planned on: once they acted since, none of it goes out.
    let planned = (req["actionRevision"] as? NSNumber)?.uint64Value
    if let planned { inputOwner.accepted { personActionRevision() == planned } }
    /// The app in front and the one that has the keyboard, which text for no window goes to.
    func keyboard() -> [pid_t?] {
        let front = frontmostPid()
        return [front, keyboardPid() ?? front]
    }
    let front: [pid_t?] = pid == nil ? keyboard() : []
    let owner = pid ?? (front.last ?? nil)
    try refuseSystemQuestion(owner, "Nothing was typed")
    escapeWatcher.start()
    let escapes = escapeWatcher.keyboardCount
    var target = owner.map { TypingTarget($0) }
    // The words would go nowhere there, and each space would act. What follows a tab or a return is asked about then.
    if text.prefix(while: { $0 != "\t" && !$0.isNewline }).contains(" "), target?.now.pressable == true {
        throw HelperError(code: "input_not_sent", message:
            "Nothing was typed: a button or box has the keyboard, not a text field, and a space would press it. Click in the field you mean first.")
    }
    let person = owner.map { personUses($0, keys: pid != nil) }
    let wantsRead = (req["readBack"] as? Bool) == true
    let read = wantsRead ? owner.flatMap { TypedRead($0) } : nil
    var sent = 0, out = false, moved = false
    /// Whether a system shortcut takes a key, plain or with shift, by both.
    var shortcuts: [Int: Bool] = [:]
    /// A character's key on the selected layout. For no window it goes out to the whole system, where option or a
    /// system shortcut would make something else of it than its character.
    func keyFor(_ character: String, on layout: [String: LayoutKey]) -> LayoutKey? {
        guard let key = layout[character.precomposedStringWithCanonicalMapping] else { return nil }
        guard pid == nil else { return key }
        if key.option { return nil }
        let chord = key.code << 1 | (key.shift ? 1 : 0), mask = flagsOf(key.flags)
        let taken = shortcuts[chord] ?? systemHotKeys.contains { isHotKey($0, key.code, mask) }
        shortcuts[chord] = taken
        return taken ? nil : key
    }
    /// The last key that needed a modifier and went out to the whole system.
    var chorded: Int?
    // Read by the system before the next input asks what the person holds.
    defer { if let chorded { awaitReleased(chorded) } }
    /// Sends one key whole, its modifiers down first and up last, a short gap after the key's own two events. False
    /// when a part was refused: whatever of it went down is up again, and the key itself may not have gone out.
    func press(_ strokes: [(code: Int?, down: CGEvent, up: CGEvent)]) -> Bool {
        var pressed: [CGEvent] = []
        // Never leave a key down, whatever changed in the meantime.
        defer {
            for release in pressed.reversed() {
                inputOwner.up(release)
                if release === strokes.last?.up { usleep(250) }
            }
        }
        for stroke in strokes {
            guard inputOwner.down(stroke.down, release: stroke.up, to: pid, code: stroke.code) else { return false }
            pressed.append(stroke.up)
        }
        usleep(250)
        return true
    }
    func stopped(_ cause: String) -> Json {
        ["done": true, "stopped": out ? "partway" : "before", "cause": cause, "typed": sent, "total": text.count]
    }
    /// The person or a stop: cheap enough to ask before every key.
    func halted() -> String? {
        if inputOwner.over { return "stop" }
        if escapeWatcher.keyboardCount != escapes || person?() == true { return "person" }
        if !out, let planned, personActionRevision() != planned { return "person" }
        return nil
    }
    /// Why no more of it may go out.
    func cause() -> String? {
        if let why = halted() { return why }
        if pid == nil, keyboard() != front { return "target" }
        if let target, !target.stands() { return "target" }
        return nil
    }
    for piece in typingPieces(text) {
        // For a window too a tab or a return is its own key, as every other character is the layout's key for it.
        let named: Int? = piece.moves ? (piece.units == [9] ? 48 : 36) : nil
        // A line break typed into a window never sends: Shift+Return, as a composer takes a new line.
        let broken = named == 36 && pid != nil ? ["shift"] : []
        // An input method composes text of its own from the keys it gets: its characters go without one.
        let layout = named == nil && plainLayoutSelected() ? layoutKeys.keys(command: false) : [:]
        let characters = Array(String(utf16CodeUnits: piece.units, count: piece.units.count))
        let keys = characters.map { character
            -> [(code: Int?, down: CGEvent, up: CGEvent)]? in
            let units = Array(String(character).utf16)
            let key = named == nil ? keyFor(String(character), on: layout) : nil
            let code = named ?? key?.code ?? 0
            let events = [true, false].compactMap {
                CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(code), keyDown: $0)
            }
            guard events.count == 2, let chord = modifierKeys(flagsOf(key?.flags ?? broken), held: []) else { return nil }
            // A keypad key carries flags of its own.
            let own = key == nil ? [] : events[0].flags.intersection([.maskSecondaryFn, .maskNumericPad])
            for event in events {
                event.flags = chord.held.union(own)
                if named == nil { event.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units) }
            }
            if pid == nil, !chord.keys.isEmpty { chorded = code }
            return chord.keys.map { (code: Int?($0.code), down: $0.down, up: $0.up) }
                + [(code: key?.code, down: events[0], up: events[1])]
        }
        // A piece that cannot go out is said, never skipped: nothing after it goes out.
        for (at, strokes) in keys.enumerated() {
            // Asked of the control that has the keyboard, right before each key: text goes out key by key, so a form
            // can move on to a password field between any two, and no character goes into one, the first neither.
            // An app can take a while to answer, so everything else is asked after it.
            let control = keyboardControl(owner)
            // The target is asked about before the first key of a piece, the person and a stop before every one. For no
            // window a key goes to whichever app has the keyboard, so that is asked before every one too: the check
            // above was of the app the text started in.
            if let why = at == 0 ? cause() : halted() ?? (pid == nil && keyboard() != front ? "target" : nil) {
                return stopped(why)
            }
            // A tab or a return, or a field that moves on by itself, can have put the keyboard onto a button.
            if control.pressable, (at == 0 && moved && piece.units.contains(32)) || (out && characters[at] == " ") {
                throw HelperError(code: "input_partial", message:
                    "Only part of the text went out: the keyboard moved to a button or box, where a space would press it. Look before the next step.")
            }
            if control.password {
                throw out
                    ? HelperError(code: "input_partial", message:
                        "Only part of the text went out: a password field has the keyboard now, and only the person types there. Look before the next step. \(sent) of \(text.count) characters went out.")
                    : HelperError(code: "input_not_sent", message:
                        "Nothing was typed: a password field has the keyboard, and only the person types there.")
            }
            guard let strokes, press(strokes) else {
                if let why = cause() { return stopped(why) }
                throw out
                    ? HelperError(code: "input_partial", message:
                        "Only part of the text went out: the key events could not be sent. Look at the field before the next step.")
                    : HelperError(code: "input_not_sent", message: "Nothing was typed: the key events could not be sent.")
            }
            // The look it was planned on has done its part: from here the target says what may go on.
            if !out { inputOwner.accepted { true } }
            out = true
            // A character too long for one event goes in several, and counts once, with the last.
            if piece.characters > 0 { sent += 1 }
        }
        if piece.moves {
            // The app moves its keyboard only once it has read the key.
            Thread.sleep(forTimeInterval: 0.05)
            target?.moved()
            moved = true
        }
    }
    var reply: Json = ["done": true]
    if wantsRead { reply["readBack"] = (read?.state(of: text) ?? .unknown).rawValue }
    return reply
}

/// Whether an input planned as of `actionRevision`, the person's actions at the look it was planned on, is now
/// theirs to stop: they acted since, or hold something down. Without it, as outside a live session, never.
private func personTookOver(_ req: Json) -> Bool {
    guard let planned = (req["actionRevision"] as? NSNumber)?.uint64Value else { return false }
    return personActionRevision() != planned || personHoldsInput() || personHoldsKey()
}

/// A key by its code, or by one character that is looked up on the selected keyboard layout. It goes to the process
/// of the window it names, or without one as a keyboard sends it, its modifiers down first and up last.
func keyReply(_ req: Json) throws -> Json {
    try requireAccessibility()
    var flags = flagsOf((req["flags"] as? [String]) ?? [])
    let code: Int
    if let raw = req["character"] {
        let command = flags.contains(.maskCommand)
        guard let character = liveCharacter(raw) else { throw HelperError(code: "bad_request", message: "character is one character") }
        if let key = layoutKeys.key(for: character, command: command) {
            code = key.code
            flags.formUnion(flagsOf(key.flags))
        } else if let key = layoutKeys.key(for: character.lowercased(), command: command) {
            // A capital that the layout has no key for under command.
            code = key.code
            flags.formUnion(flagsOf(key.flags).union(.maskShift))
        } else {
            throw HelperError(code: "key_unavailable", message: "The keyboard layout has no key for that.")
        }
    } else if let named = intOf(req["code"]) {
        code = named
    } else {
        throw HelperError(code: "bad_request", message: "code or character is required")
    }
    let id = intOf(req["hwnd"])
    let pid: pid_t? = try id.map { try entryFor(windowId: $0).pid }
    if let id, let pid, !windowHasKeyboard(id, pid) {
        throw HelperError(code: "input_not_sent", message:
            "The key was not sent: another window of that app has its keyboard. Click in the window you mean first.")
    }
    let events = [true, false].compactMap { CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(code), keyDown: $0) }
    let unsent = HelperError(code: "input_not_sent", message: "The key was not sent: its events could not be sent.")
    guard events.count == 2 else { throw unsent }
    // Arrows and function keys carry flags of their own.
    let own = pid == nil ? events[0].flags.intersection([.maskSecondaryFn, .maskNumericPad]) : []
    guard let chord = modifierKeys(pid == nil ? flags.subtracting(own) : [], held: []) else { throw unsent }
    for event in events { event.flags = pid == nil ? chord.held.union(own) : flags }
    // Who the key would reach: its window's app, or for no window whoever has the keyboard, who is asked about
    // here and has to be the same when the key goes out.
    let recipient = pid ?? keyboardPid() ?? frontmostPid()
    if !writesNothing(code: code, flags: flags), passwordHasKeyboard(recipient) {
        throw HelperError(code: "input_not_sent", message:
            "The key was not sent: a password field has the keyboard, and only the person types there.")
    }
    if personTookOver(req) { return ["done": true, "stopped": "before"] }
    try refuseSystemQuestion(pid ?? keyboardPid() ?? frontmostPid(), "The key was not sent")
    var pressed: [CGEvent] = []
    // Never leave a key down, whatever refused the next one.
    defer { for release in pressed.reversed() { inputOwner.up(release) } }
    let strokes = chord.keys.map { (code: Int?($0.code), down: $0.down, up: $0.up) }
    if pid == nil, !writesNothing(code: code, flags: flags), (keyboardPid() ?? frontmostPid()) != recipient {
        throw HelperError(code: "input_not_sent", message:
            "The key was not sent: the keyboard moved to another app first. Look before the next step.")
    }
    for stroke in strokes + [(code: nil, down: events[0], up: events[1])] {
        guard inputOwner.down(stroke.down, release: stroke.up, to: pid, code: stroke.code) else { throw unsent }
        pressed.append(stroke.up)
    }
    Thread.sleep(forTimeInterval: 0.01)
    inputOwner.up(events[1])
    Thread.sleep(forTimeInterval: 0.01)
    return ["done": true]
}

func pngData(_ image: CGImage) -> Data? {
    let rep = NSBitmapImageRep(cgImage: image)
    return rep.representation(using: .png, properties: [:])
}

/// `part` limits the picture to a rectangle of the window, in window points.
func captureWithScreenCaptureKit(windowId: Int, scale: Double, rect: CGRect, verifiedPid: pid_t? = nil,
                                 part: CGRect? = nil, deadline: TimeInterval? = nil) -> (CGImage?, String?) {
    var result: CGImage?
    var failure: String?
    let sem = DispatchSemaphore(value: 0)
    let capture = Task {
        do {
            let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
            guard let w = content.windows.first(where: { Int($0.windowID) == windowId }) else {
                failure = "the window is not in the shareable window list"
                sem.signal(); return
            }
            let filter = SCContentFilter(desktopIndependentWindow: w)
            let cfg = SCStreamConfiguration()
            // AX uses the main display scale for global coordinates. This
            // window may live on another display with a different pixel grid.
            var pixelScale = scale
            if #available(macOS 14.0, *) {
                let native = Double(filter.pointPixelScale)
                if native.isFinite && native > 0 { pixelScale = native }
                cfg.ignoreShadowsSingleWindow = true
            }
            if let part { cfg.sourceRect = part }
            let size = (part ?? rect).size
            cfg.width = max(1, Int((size.width * pixelScale).rounded()))
            cfg.height = max(1, Int((size.height * pixelScale).rounded()))
            cfg.scalesToFit = true
            cfg.showsCursor = false
            cfg.capturesAudio = false
            if let pid = verifiedPid, !isVerifiedKeyboardWindow(windowId, pid) {
                failure = "the window lost keyboard focus"
                sem.signal(); return
            }
            try Task.checkCancellation()
            result = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: cfg)
        } catch {
            failure = "\(error)"
        }
        sem.signal()
    }
    let timeout = deadline.map { max(0, min(12, $0 - ProcessInfo.processInfo.systemUptime)) } ?? 12
    if sem.wait(timeout: .now() + timeout) == .timedOut {
        capture.cancel()
        return (nil, "screen capture timed out")
    }
    return (result, failure)
}

func isVerifiedKeyboardWindow(_ windowId: Int, _ pid: pid_t) -> Bool {
    return frontmostPid() == pid && AXIsProcessTrusted() &&
        focusedWindowId(pid: pid) == windowId && frontmostPid() == pid
}

private typealias KeyFocusCall = @convention(c) (UnsafeMutableRawPointer, UnsafeMutableRawPointer) -> Int32
private typealias ProcessPidCall = @convention(c) (UnsafeRawPointer, UnsafeMutablePointer<pid_t>) -> Int32
private typealias HotKeyValueCall = @convention(c) (
    Int32, UnsafeMutablePointer<UInt16>, UnsafeMutablePointer<UInt16>, UnsafeMutablePointer<UInt64>) -> Int32
private typealias HotKeyEnabledCall = @convention(c) (Int32) -> Bool
private typealias ResponsiblePidCall = @convention(c) (pid_t) -> pid_t

private func systemCall<T>(_ library: String, _ name: String, _ type: T.Type) -> T? {
    guard let handle = dlopen(library, RTLD_LAZY), let symbol = dlsym(handle, name) else { return nil }
    return unsafeBitCast(symbol, to: type)
}
private let skyLight = "/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight"
private let keyFocusCall = systemCall(skyLight, "SLPSGetKeyFocusProcess", KeyFocusCall.self)
private let hotKeyValueCall = systemCall(skyLight, "SLSGetSymbolicHotKeyValue", HotKeyValueCall.self)
private let hotKeyEnabledCall = systemCall(skyLight, "SLSIsSymbolicHotKeyEnabled", HotKeyEnabledCall.self)
private let processPidCall = systemCall(
    "/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices", "GetProcessPID", ProcessPidCall.self)
private let responsiblePidCall = systemCall(
    "/usr/lib/libSystem.B.dylib", "responsibility_get_pid_responsible_for_pid", ResponsiblePidCall.self)

/// The process that has the keyboard, or nil when macOS does not say. Usually it is the app in front, but a panel such
/// as Spotlight takes the keyboard and leaves another app in front, and so does a part of a window that a process of
/// the system runs.
func keyboardPid() -> pid_t? {
    guard let keyFocusCall, let processPidCall else { return nil }
    var process = [UInt8](repeating: 0, count: 64), detail = [UInt8](repeating: 0, count: 64), pid: pid_t = 0
    guard process.withUnsafeMutableBytes({ p in
        detail.withUnsafeMutableBytes { d in keyFocusCall(p.baseAddress!, d.baseAddress!) }
    }) == 0, process.withUnsafeBytes({ processPidCall($0.baseAddress!, &pid) }) == 0, pid > 0 else { return nil }
    return pid
}

/// Whether a process that has the keyboard only runs a part of the window of `app`, the one in front, as for an open or
/// save dialog. That app is then the one whose rules count. macOS marks such a process as no app of its own, or it shows
/// no window and works for `app`. Any other process is one of its own, even with no window yet.
private func runsPart(of app: pid_t, _ pid: pid_t) -> Bool {
    onMain { NSRunningApplication(processIdentifier: pid)?.activationPolicy == .prohibited } ||
        (responsiblePidCall?(pid) == app && panelWindowIds(pid).isEmpty)
}

/// The windows of a process that has the keyboard without being in front: the one it calls focused, or all it shows,
/// front to back, when it calls none so. Windows that are not drawn count only where it has no other.
func panelWindowIds(_ pid: pid_t) -> [Int] {
    let listed = screenWindows().filter { $0.pid == pid }
    let shown = listed.filter(\.shown)
    let ids = (shown.isEmpty ? listed : shown).map(\.id)
    if let id = focusedWindowId(pid: pid), ids.contains(id) { return [id] }
    return ids
}

/// Which way a live key or text for this window goes out now, and who has the keyboard, or nil when it would not reach
/// the window: the keyboard is there, in the app in front or in a panel. An app of `passing` shows the session itself.
/// While it has the keyboard, the app in front counts. Without a window the app in front must have none. macOS has to
/// say who has the keyboard: an unknown owner is never taken for the app in front. What an app may be slow to answer is
/// read first, then the owner, and that one reading both admits the window and picks the way.
func liveKeyRoute(_ windowId: Int?, _ pid: pid_t, passing: [pid_t])
    -> (route: KeyboardRoute, owner: pid_t, front: pid_t)? {
    guard AXIsProcessTrusted() else { return nil }
    let focused = focusedWindowId(pid: pid)
    guard let front = frontmostPid(), let owner = keyboardPid() else { return nil }
    if owner == pid, front != pid {
        // A panel, which is not the app in front.
        guard let windowId else { return nil }
        if focused != windowId {
            guard panelWindowIds(pid).contains(windowId), keyboardPid() == owner else { return nil }
        }
        return (.system, owner, front)
    }
    guard front == pid, focused == windowId else { return nil }
    if owner == pid { return (.front, owner, front) }
    if passing.contains(owner) { return (.app, owner, front) }
    guard runsPart(of: front, owner), keyboardPid() == owner else { return nil }
    return (.system, owner, front)
}

/// Whether a terminal inside an editor has the keyboard, by the class that its terminal component gives its input
/// field, in every language. Nil when the app does not say what has it.
private func editorTerminalFocused(_ pid: pid_t) -> Bool? {
    guard let focused = attr(appElement(pid), kAXFocusedUIElementAttribute as String),
          CFGetTypeID(focused) == AXUIElementGetTypeID(),
          let classes = attr(focused as! AXUIElement, "AXDOMClassList") as? [String] else { return nil }
    return classes.contains { $0.hasPrefix("xterm") }
}

/// Such an editor describes its controls only once it is asked to, as for a live click, and that takes a moment.
private func readEditor(_ pid: pid_t) {
    guard editorTerminalFocused(pid) == nil, procInfo.isChromium(pid) else { return }
    procInfo.activateChromium(pid, app: appElement(pid))
    let until = ProcessInfo.processInfo.systemUptime + 0.4
    while editorTerminalFocused(pid) == nil, ProcessInfo.processInfo.systemUptime < until { usleep(10_000) }
}

/// The key and modifiers that the person's settings give a system shortcut. Nil when it has none
/// or it is turned off.
private func symbolicHotKey(_ id: Int32) -> (code: Int, flags: CGEventFlags)? {
    var character: UInt16 = 0, code: UInt16 = 0, flags: UInt64 = 0
    guard let hotKeyValueCall, let hotKeyEnabledCall, hotKeyValueCall(id, &character, &code, &flags) == 0, hotKeyEnabledCall(id),
          code != .max, code != 0 || character != .max, code <= 127 else { return nil }
    return (Int(code), CGEventFlags(rawValue: flags).intersection(chordModifiers))
}
private let spotlightHotKey: Int32 = 64
/// The keys that go to another desktop, as macOS numbers them: one to the side, or one by its number.
private let desktopHotKeys: [Int32] = [79, 80, 81, 82] + Array(118..<134)
private let liveHotKeys: [String: Int32] = ["spotlight": spotlightHotKey, "space_left": 79, "space_right": 81]
/// macOS numbers its own shortcuts from 0. The highest one on macOS 26 is 260.
private let systemHotKeys: Range<Int32> = 0..<300

/// Whether this key with these modifiers is that system shortcut in the person's settings.
private func isHotKey(_ id: Int32, _ code: Int, _ mask: CGEventFlags) -> Bool {
    guard let key = symbolicHotKey(id), key.code == code else { return false }
    // The settings name the fn that an arrow or function key carries itself.
    let own = CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(code), keyDown: true)?.flags.intersection(.maskSecondaryFn) ?? []
    // A held modifier carries the bit of its side too, which the settings do not name.
    return key.flags.union(own) == mask.intersection(deviceIndependentModifiers).union(own)
}

/// For each global shortcut an app is about to register, whether the person's settings give those keys to macOS
/// itself, so that the app does not take them. A shortcut is a key code of a US layout, the character on the key when it
/// types one, which this Mac's layout may put elsewhere, and its modifiers. Settings are read and nothing is sent.
func shortcutsTakenReply(_ req: Json) throws -> Json {
    let needed = HelperError(code: "bad_request", message: "Shortcuts with their key codes and modifiers are required.")
    guard let shortcuts = req["shortcuts"] as? [Json], shortcuts.count <= 16 else { throw needed }
    // Where macOS cannot be asked, no answer is given: free is never guessed.
    guard hotKeyValueCall != nil, hotKeyEnabledCall != nil else {
        throw HelperError(code: "unavailable", message: "This macOS does not say which shortcuts it uses.")
    }
    let taken = try shortcuts.map { shortcut -> Bool in
        guard let code = intOf(shortcut["code"]), let names = shortcut["modifiers"] as? [String] else { throw needed }
        var codes = [code]
        if let character = shortcut["character"] as? String, let key = layoutKeys.key(for: character, command: true) {
            codes.append(key.code)
        }
        return isSystemShortcut(codes, flagsOf(names), in: systemHotKeys.compactMap(symbolicHotKey))
    }
    return ["taken": taken]
}

/// Whether one of these key codes with these modifiers is among the system's shortcuts. The settings name the fn that an
/// arrow or function key carries itself, so it counts on neither side.
private func isSystemShortcut(_ codes: [Int], _ flags: CGEventFlags, in system: [(code: Int, flags: CGEventFlags)]) -> Bool {
    system.contains { codes.contains($0.code) && $0.flags.subtracting(.maskSecondaryFn) == flags.subtracting(.maskSecondaryFn) }
}

private let chordModifiers: CGEventFlags = [.maskShift, .maskControl, .maskAlternate, .maskCommand, .maskSecondaryFn]
private let chordKeys: [(flag: CGEventFlags, code: CGKeyCode)] =
    [(.maskShift, 56), (.maskControl, 59), (.maskAlternate, 58), (.maskCommand, 55), (.maskSecondaryFn, 63)]
private let functionKeyCodes: Set<Int> =
    [122, 120, 99, 118, 96, 97, 98, 100, 101, 109, 103, 111, 105, 107, 113, 106, 64, 79, 80, 90]

// MARK: - What is down

/// A session's holds stand this long after it last renewed them, and without an input that uses them.
let liveHoldLeaseSeconds = 3.0
let liveHoldIdleSeconds = 30.0
/// How often what is held is looked after, and how long it stands without a fresh answer about the screen, its
/// window and its keyboard.
let liveHoldWatchSeconds = 0.02
let liveHoldProbeSeconds = 0.3
/// The longest the checks before a drop may take, the settling included.
let liveDropApprovalSeconds = 1.0
/// How old what was last read of the drag pasteboard and of the windows may be when a drop goes out.
let liveDropFreshSeconds = 0.1
/// One request, known from the moment it was read. A stop, its time limit or the end of its connection that comes
/// after that keeps it from putting anything more down.
final class InputTicket {
    let connection: Int
    let command: String
    /// What `live_drag_stop` names it by.
    let token: Int?
    /// The holds it adds to or moves.
    let lease: Int?
    /// The holds it relies on: once those lose anything, it posts nothing more.
    fileprivate var relies: Int?
    /// Why it posts nothing more. Read and written under the owner's lock.
    fileprivate var over: String?
    /// False once the person used the computer or the request's time ran out. Asked under the owner's lock right
    /// before each press, so it reads the system's counters and the clock only.
    fileprivate var unchanged: (() -> Bool)?
    /// The lease a hold opens or adds to, asked from before its first change until its key or button is down.
    fileprivate var claim: (lease: Int, opens: Bool)?

    init(connection: Int, command: String, token: Int? = nil, lease: Int? = nil) {
        (self.connection, self.command, self.token, self.lease) = (connection, command, token, lease)
    }
    fileprivate var live: Bool { command.hasPrefix("live_") }
    /// Its move of the held button got where it was asked to.
    fileprivate var arrived = false
    /// The keys it has put down, so that the state they leave is not taken for the person's.
    fileprivate var pressed = Set<Int>()
    /// An input that goes out beside a session's holds only when it names them.
    fileprivate var input: Bool {
        ["live_key", "live_hotkey", "live_text", "live_click", "live_drag", "live_scroll"].contains(command)
    }
    fileprivate var gesture: Bool { ["live_hold", "live_move", "live_drag"].contains(command) }
}

/// Lifts a mouse button this helper left down by dying with none of its own code run: a crash, SIGKILL, a forced
/// quit. A second run of this program only reads a pipe from the first. Each record on it says how the button that
/// is down now is lifted, or that none is; at the pipe's end the last one is carried out.
final class ReleaseGuard {
    static let argument = "--release-guard"
    private var out: Int32 = -1
    /// Only the helper that started one starts another in its place.
    private var started = false

    /// Run before the helper listens, so that no input waits for it and it inherits no socket.
    func start() {
        started = true
        guard let executable = Bundle.main.executableURL else { return }
        let process = Process(), pipe = Pipe()
        process.executableURL = executable
        process.arguments = [ReleaseGuard.argument]
        process.standardInput = pipe
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        guard (try? process.run()) != nil else { return }
        // A copy that no other child of the helper gets: the pipe ends when the helper does.
        let end = dup(pipe.fileHandleForWriting.fileDescriptor)
        try? pipe.fileHandleForWriting.close()
        try? pipe.fileHandleForReading.close()
        guard end >= 0 else { return }
        _ = fcntl(end, F_SETFD, FD_CLOEXEC)
        // Said under the owner's lock, which waits for no one.
        _ = fcntl(end, F_SETFL, O_NONBLOCK)
        out = end
    }

    /// `release` lifts the button that is down now, sent to `pid` or, without one, to the whole system.
    func holding(_ release: CGEvent?, _ pid: pid_t?) {
        guard started else { return }
        let record = ReleaseGuard.record(release, pid)
        if tell(record) { return }
        // It is gone, or never started: another takes its place and is told.
        if out >= 0 { close(out) }
        out = -1
        start()
        _ = tell(record)
    }

    private func tell(_ record: [UInt8]) -> Bool {
        out >= 0 && record.withUnsafeBytes { write(out, $0.baseAddress, $0.count) } == record.count
    }

    /// The length of what follows, then the process the release goes to, -1 for the whole system, and the event
    /// itself. Length 0: nothing is down.
    static func record(_ release: CGEvent?, _ pid: pid_t?) -> [UInt8] {
        var body: [UInt8] = []
        if let data = release?.data as Data? {
            withUnsafeBytes(of: (pid ?? -1).littleEndian) { body += $0 }
            body += data
        }
        var record: [UInt8] = []
        withUnsafeBytes(of: UInt32(body.count).littleEndian) { record += $0 }
        return record + body
    }

    /// Reads until the first run is gone, then lifts what it left down.
    static func watch(_ input: Int32, post: (CGEvent, pid_t?) -> Void) {
        var bytes: [UInt8] = [], last: [UInt8] = []
        var chunk = [UInt8](repeating: 0, count: 4096)
        while true {
            let count = chunk.withUnsafeMutableBytes { read(input, $0.baseAddress, $0.count) }
            if count < 0, errno == EINTR { continue }
            if count <= 0 { break }
            bytes += chunk[0..<count]
            while bytes.count >= 4 {
                let length = bytes[0..<4].reversed().reduce(0) { $0 << 8 | Int($1) }
                guard bytes.count >= 4 + length else { break }
                last = Array(bytes[4..<4 + length])
                bytes.removeFirst(4 + length)
            }
        }
        guard last.count > 4, let event = CGEvent(withDataAllocator: nil, data: Data(last[4...]) as CFData)
        else { return }
        let pid = Int32(bitPattern: last[0..<4].reversed().reduce(0) { $0 << 8 | UInt32($1) })
        post(event, pid < 0 ? nil : pid)
    }
}

private let releaseGuard = ReleaseGuard()

/// The computer's default output, as far as it can be quieted. Closures, so that its rules run without a
/// sound device.
struct SoundOutput {
    /// Nil where it has no mute that can be set.
    var muted: () -> Bool?
    var mute: (Bool) -> Void
    /// Nil where it has no volume that can be set.
    var volume: () -> [Float32]?
    var setVolume: ([Float32]) -> Void
    /// Lets a moment pass: a device makes a change after the call that asks for it has returned.
    var pause: () -> Void
}

/// Whether `arrived` comes to hold on `output` within a short while: 30 of its moments at most.
private func arrives(_ output: SoundOutput, _ arrived: () -> Bool) -> Bool {
    for _ in 0..<30 {
        if arrived() { return true }
        output.pause()
    }
    return arrived()
}

/// Quiets `output` and returns what puts it back, nil where nothing was changed. What the person changes
/// meanwhile stays as they set it. Each change is waited for, so that what is read next, and what puts the
/// sound back, finds it made.
func quieted(_ output: SoundOutput) -> (() -> Void)? {
    var lateMute: (() -> Void)?
    if let muted = output.muted() {
        if muted { return nil }
        let unmute = {
            guard output.muted() == true else { return }
            output.mute(false)
            _ = arrives(output) { output.muted() != true }
        }
        output.mute(true)
        if arrives(output, { output.muted() == true }) { return unmute }
        // It has not shown: it is taken back before the volume is turned down, and lifted again at the
        // end where it arrives after all.
        output.mute(false)
        lateMute = unmute
    }
    guard let before = output.volume(), before.contains(where: { $0 > 0 }) else { return nil }
    let silent = { output.volume()?.allSatisfy { $0 == 0 } == true }
    output.setVolume(before.map { _ in 0 })
    let shown = arrives(output, silent)
    return {
        // A zero that never showed may still be on its way: what is asked now arrives after it.
        if silent() || (!shown && output.volume() == before) {
            output.setVolume(before)
            _ = arrives(output) { !silent() }
        }
        lateMute?()
    }
}

/// The default output now; nil where the system names none.
func defaultSoundOutput() -> SoundOutput? {
    var address = AudioObjectPropertyAddress(mSelector: kAudioHardwarePropertyDefaultOutputDevice,
                                             mScope: kAudioObjectPropertyScopeGlobal, mElement: 0)
    var device = AudioObjectID(kAudioObjectUnknown)
    var size = UInt32(MemoryLayout<AudioObjectID>.size)
    guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size, &device) == noErr,
          device != kAudioObjectUnknown else { return nil }
    func property(_ selector: AudioObjectPropertySelector, _ element: UInt32) -> AudioObjectPropertyAddress {
        AudioObjectPropertyAddress(mSelector: selector, mScope: kAudioDevicePropertyScopeOutput, mElement: element)
    }
    func settable(_ selector: AudioObjectPropertySelector, _ element: UInt32) -> Bool {
        var at = property(selector, element), yes = DarwinBoolean(false)
        return AudioObjectHasProperty(device, &at)
            && AudioObjectIsPropertySettable(device, &at, &yes) == noErr && yes.boolValue
    }
    func read<T>(_ selector: AudioObjectPropertySelector, _ element: UInt32, _ value: inout T) -> Bool {
        var at = property(selector, element), size = UInt32(MemoryLayout<T>.size)
        return withUnsafeMutablePointer(to: &value) {
            AudioObjectGetPropertyData(device, &at, 0, nil, &size, $0)
        } == noErr
    }
    func write<T>(_ selector: AudioObjectPropertySelector, _ element: UInt32, _ value: T) {
        var at = property(selector, element), value = value
        _ = withUnsafePointer(to: &value) {
            AudioObjectSetPropertyData(device, &at, 0, nil, UInt32(MemoryLayout<T>.size), $0)
        }
    }
    // One volume for the whole device where it has one, else the two sides'.
    let elements: [UInt32] = settable(kAudioDevicePropertyVolumeScalar, 0)
        ? [0] : [1, 2].filter { settable(kAudioDevicePropertyVolumeScalar, $0) }
    return SoundOutput(
        muted: {
            var value: UInt32 = 0
            guard settable(kAudioDevicePropertyMute, 0), read(kAudioDevicePropertyMute, 0, &value) else { return nil }
            return value != 0
        },
        mute: { write(kAudioDevicePropertyMute, 0, UInt32($0 ? 1 : 0)) },
        volume: {
            var all: [Float32] = []
            for element in elements {
                var value: Float32 = 0
                guard read(kAudioDevicePropertyVolumeScalar, element, &value) else { return nil }
                all.append(value)
            }
            return all.isEmpty ? nil : all
        },
        setVolume: { values in
            for (element, value) in zip(elements, values) { write(kAudioDevicePropertyVolumeScalar, element, value) }
        },
        pause: { usleep(10_000) })
}

/// A second run of this program that keeps the computer quiet until its input ends, then puts the sound back.
/// The sound so comes back also where the helper that started it is killed or crashes.
enum SoundGuard {
    static let argument = "--sound-guard"

    static func run(_ output: SoundOutput?, input: Int32) {
        let restore = output.flatMap(quieted)
        var chunk = [UInt8](repeating: 0, count: 64)
        while true {
            let count = chunk.withUnsafeMutableBytes { read(input, $0.baseAddress, $0.count) }
            if count < 0, errno == EINTR { continue }
            if count <= 0 { break }
        }
        restore?()
    }

    /// Starts one, and returns what ends it: the sound is back when that returns. Nil where none started.
    static func start() -> (() -> Void)? {
        guard let executable = Bundle.main.executableURL else { return nil }
        let process = Process(), pipe = Pipe(), over = DispatchSemaphore(value: 0)
        process.executableURL = executable
        process.arguments = [argument]
        process.standardInput = pipe
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        process.terminationHandler = { _ in over.signal() }
        guard (try? process.run()) != nil else { return nil }
        // A copy that no other child of the helper gets: the pipe ends when this is closed or the helper is gone.
        let end = dup(pipe.fileHandleForWriting.fileDescriptor)
        try? pipe.fileHandleForWriting.close()
        try? pipe.fileHandleForReading.close()
        guard end >= 0 else { return nil }
        _ = fcntl(end, F_SETFD, FD_CLOEXEC)
        return {
            close(end)
            _ = over.wait(timeout: .now() + 2)
            _ = process
        }
    }
}

/// The connections that asked for quiet. One guard holds it for all of them, and the last to let go ends it.
final class SoundQuiet {
    private let lock = NSLock()
    private var holders: Set<Int> = []
    private var end: (() -> Void)?
    private let start: () -> (() -> Void)?
    init(start: @escaping () -> (() -> Void)?) { self.start = start }

    func quiet(_ holder: Int) -> Bool {
        lock.lock(); defer { lock.unlock() }
        if end == nil { end = start() }
        guard end != nil else { return false }
        holders.insert(holder)
        return true
    }

    func restore(_ holder: Int) {
        lock.lock(); defer { lock.unlock() }
        guard holders.remove(holder) != nil, holders.isEmpty else { return }
        end?()
        end = nil
    }
}

private let soundQuiet = SoundQuiet(start: SoundGuard.start)

/// What the owner reads of the Mac, and where its events go: closures, so that its rules run without them.
struct InputProbes {
    var now: () -> TimeInterval
    var sleep: (TimeInterval) -> Void
    var post: (CGEvent, pid_t?) -> Void
    /// Presses of the person's Escape key, and the system's count of one kind of the person's input.
    var escapes: () -> Int
    var count: (CGEventType) -> UInt64
    /// The hardware's own state.
    var keyDown: (Int) -> Bool
    var buttonDown: () -> Bool
    /// Whether one button, by its number, is down.
    var buttonHeld: (Int) -> Bool
    /// Where the pointer is.
    var pointerAt: () -> CGPoint?
    /// The drawn window in front at a point, by the window server's list.
    var windowAt: (CGPoint) -> Int?
    var flags: () -> CGEventFlags
    var onConsole: () -> Bool
    var pasteboard: () -> Int
    /// Told what lifts the mouse button that is down, before it goes down; nil once none is.
    var holding: (CGEvent?, pid_t?) -> Void = { _, _ in }
    /// Whether the control of that app at a point takes a password.
    var password: (CGPoint, pid_t) -> Bool = { _, _ in false }
}

private let modifierStateFlags: CGEventFlags =
    [.maskShift, .maskCommand, .maskAlternate, .maskControl, .maskSecondaryFn]

/// The button of a press of the mouse, by its number. Nil for any other event.
private func pressedButton(_ event: CGEvent) -> Int? {
    [.leftMouseDown, .rightMouseDown, .otherMouseDown].contains(event.type)
        ? Int(event.getIntegerValueField(.mouseEventButtonNumber)) : nil
}

private let inputProbes = InputProbes(
    // A clock that goes on while the Mac sleeps: a lease does not last through it.
    now: { Double(clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW)) / 1e9 },
    sleep: { Thread.sleep(forTimeInterval: $0) },
    post: { event, pid in if let pid { event.postToPid(pid) } else { event.post(tap: .cghidEventTap) } },
    escapes: { escapeWatcher.start(); return escapeWatcher.keyboardCount },
    count: { personCount($0) },
    keyDown: { CGEventSource.keyState(.hidSystemState, key: CGKeyCode($0)) },
    buttonDown: { [CGMouseButton.left, .right, .center].contains { CGEventSource.buttonState(.hidSystemState, button: $0) } },
    buttonHeld: { number in
        CGMouseButton(rawValue: UInt32(number)).map { CGEventSource.buttonState(.hidSystemState, button: $0) } ?? false
    },
    pointerAt: { CGEvent(source: nil)?.location },
    windowAt: { point in screenWindows().first { $0.shown && $0.bounds.contains(point) }?.id },
    flags: { CGEventSource.flagsState(.hidSystemState).intersection(modifierStateFlags) },
    onConsole: { sessionOnConsole() },
    pasteboard: { dragPasteboardCount() },
    holding: { releaseGuard.holding($0, $1) },
    password: { passwordAt($0, pid: $1) })

/// The one owner of everything this helper has put down: each key, modifier and mouse button, of a live session's
/// holds, of a drag and of a single key or click. A press is posted and written down in one step under one lock,
/// and so is its release, so that after a release began no older press goes down. Nothing done under that lock
/// waits for an app, the main thread, the disk or a client.
///
/// A button comes up first, then the keys, the last one first. A drag drops where the pointer is only at the end
/// that was asked for; everything else lifts its button where it went down.
///
/// It is also the one gate of the helper. Nothing is posted, pressed or changed, here or in another app, but
/// through it: `send`, `down`, `press`, `grab`, `step` and `drop` post under the lock, and `act` lets a call into
/// an app through.
final class InputOwner {
    private struct Key {
        let code: Int?
        let flag: CGEventFlags
        let up: CGEvent
        /// The process it went to alone, or nil when it went out for the whole system, as a keyboard sends it.
        let pid: pid_t?
        /// The request it is a stroke of. Nil for one the session holds until it lets go.
        var ticket: InputTicket? = nil
        var session = false
        /// Whether what a held key went down for still takes it. Asked outside the lock, as an app can be slow.
        var stands: () -> Bool = { true }
        var since: TimeInterval = 0
        /// The hardware's state was seen not to show it, so what that shows for its key is the person's own.
        var unseen = false
        /// The mouse button it is, for one stroke of a click or of an ordinary drag.
        var mouse: Int? = nil
    }

    /// The mouse button of a hold or of a drag. At most one is down.
    struct Button {
        let kind: LiveButton
        let entry: WindowEntry
        var at: CGPoint
        /// Lifts it at `at`, and `startUp` where it went down.
        var up: CGEvent
        let startUp: CGEvent
        /// The drag pasteboard's count when it went down.
        let pasteboard: Int
        /// Whether the window still shows at the point. Asked outside the lock.
        let stands: (CGPoint) -> Bool
        var moved = false
        fileprivate var number = 0
        fileprivate var session = false
        /// The drag it is the button of, and the request that moves a held one now.
        fileprivate var ticket: InputTicket? = nil
        fileprivate var mover: InputTicket? = nil
    }

    private struct Holds {
        let connection: Int, lease: Int
        var renewed: TimeInterval, used: TimeInterval
        /// Why something came up that no release asked for. Nothing more is added to, or relies on, these.
        var lost: String? = nil
        /// A release of them was read: nothing more goes down with them.
        var releasing = false
        /// One that drops nothing was read: a drop still being checked does not happen.
        var cancelled = false
        /// A button that had moved came up where it went down.
        var lifted = false
    }

    /// A lease is its connection's own number: another connection's lease of the same number is another lease.
    private struct Name: Hashable {
        let connection: Int, lease: Int
    }

    private let lock = NSLock()
    private var keys: [Key] = []
    private var button: Button?
    private var holds: Holds?
    /// Leases that are over, and what each lost. None of them opens again while its connection lasts.
    private var ended: [Name: Holds] = [:]
    private var tickets: [InputTicket] = []
    private var closed = false, watching = false, probing = false
    /// Counts each press and release, so that an answer about what was held before it says nothing.
    private var changes = 0, buttons = 0
    /// Counts each move of the held button, so that an answer about where it was says nothing of where it is.
    private var places = 0
    /// Whether the last key sent to the whole system and held did not show in the hardware's state, so that what
    /// that shows down right after a press is the person's own.
    private var blind = false
    private var probed: TimeInterval = 0
    private var escapes = 0
    private var seen: [CGEventType: UInt64] = [:]
    private let probes: InputProbes
    private let watches: Bool
    /// What was last said to lift the button.
    private var guarded: CGEvent?

    init(probes: InputProbes, watches: Bool = true) {
        (self.probes, self.watches) = (probes, watches)
    }

    private func locked<T>(_ body: () throws -> T) rethrows -> T {
        lock.lock(); defer { lock.unlock() }
        return try body()
    }

    // MARK: Requests

    /// The request this thread answers.
    var current: InputTicket? { Thread.current.threadDictionary["namzu.input"] as? InputTicket }

    func with<T>(_ ticket: InputTicket?, _ body: () throws -> T) rethrows -> T {
        let thread = Thread.current.threadDictionary, before = thread["namzu.input"]
        thread["namzu.input"] = ticket
        defer { thread["namzu.input"] = before }
        return try body()
    }

    private var mine: Int { current?.connection ?? 0 }

    private func isMine(_ held: Holds, _ lease: Int) -> Bool { held.lease == lease && held.connection == mine }

    /// Whether `ticket` may still post: nothing stopped it, and what it relies on still stands.
    private func goingLocked(_ ticket: InputTicket?) -> Bool {
        guard !closed, ticket?.over == nil else { return false }
        guard let lease = ticket?.relies else { return true }
        expireLocked()
        guard let held = holds else { return false }
        return held.lease == lease && held.connection == ticket?.connection && held.lost == nil && !held.releasing
    }

    // MARK: The gate

    /// What everything that puts something down or changes anything is asked, under the one lock and at the last
    /// moment, after whatever can wait: the window, app, bundle and layout lookups, the pasteboard and the
    /// questions to an app. Nothing stopped the request, what it relies on still stands and is not being released,
    /// no Escape came and the person did nothing since it was planned. Letting go is never asked.
    private func passLocked(_ ticket: InputTicket?) throws {
        guard goingLocked(ticket) else {
            throw visualFailure(closed || ticket?.over != nil ? "visual_stopped" : "visual_released")
        }
        // An input planned with nothing held does not go out beside holds that were put down while it was prepared.
        if let ticket, ticket.input, ticket.relies == nil {
            expireLocked()
            guard holds == nil else { throw visualFailure("visual_held") }
        }
        if let claim = ticket?.claim { try claimLocked(claim.lease, opens: claim.opens) }
        guard ticket?.unchanged?() ?? true else { throw visualFailure("visual_input") }
    }

    /// A lease's first key or button goes down only while nothing is held, any other only while all of what that
    /// lease holds still stands.
    private func claimLocked(_ lease: Int, opens: Bool) throws {
        expireLocked()
        if opens {
            guard holds == nil, button == nil, ended[Name(connection: mine, lease: lease)] == nil else {
                throw visualFailure("visual_held")
            }
        } else {
            guard let held = holds, isMine(held, lease), held.lost == nil, !held.releasing else {
                throw visualFailure("visual_released")
            }
        }
    }

    /// The request opens `lease`, or adds to it: from here on the gate asks that of everything it does, a change of
    /// focus or of an app before its key or button among them.
    func claim(_ lease: Int, opens: Bool) throws {
        try locked {
            current?.claim = (lease, opens)
            try passLocked(current)
        }
    }

    /// Answers false once the person pressed something of these kinds, or Escape. Reads the counters only.
    func untouched(_ kinds: [CGEventType]) -> () -> Bool {
        let probes = self.probes
        let count = { kinds.reduce(UInt64(0)) { $0 &+ probes.count($1) } }
        let before = count(), escapes = probes.escapes()
        return { probes.escapes() == escapes && count() == before }
    }

    /// The gate for a press or a change made through Accessibility and for a change of focus. A call into an app
    /// can take seconds, and no release may wait behind it, so the lock is not kept over it: what passes is made at
    /// once. Every request is asked: one that was stopped, ran out of time or lost its client changes nothing more.
    func act<T>(_ body: () throws -> T) throws -> T {
        try locked { if let ticket = current { try passLocked(ticket) } }
        return try body()
    }

    /// The request this thread answers was accepted with the computer as `unchanged` says it was. It is asked
    /// under the lock, so it reads the system's counters and the clock only.
    func accepted(_ unchanged: @escaping () -> Bool) { locked { current?.unchanged = unchanged } }

    /// One event that holds nothing down, as a wheel or a pointer over something.
    func send(_ event: CGEvent, to pid: pid_t?) throws {
        try locked {
            try passLocked(current)
            postLocked(event, pid)
        }
    }

    func reserve(connection: Int, command: String, token: Int? = nil, lease: Int? = nil) -> InputTicket {
        let ticket = InputTicket(connection: connection, command: command, token: token, lease: lease)
        locked { tickets.append(ticket) }
        return ticket
    }

    /// The request is answered: nothing of its own stays down.
    func finish(_ ticket: InputTicket) {
        locked {
            if button?.ticket === ticket { liftLocked("drag_cut") }
            // Its move did not get there.
            if button?.mover === ticket { liftLocked("stopped") }
            dropStrokesLocked(ticket)
            closeLocked()
            tickets.removeAll { $0 === ticket }
        }
    }

    private func dropStrokesLocked(_ ticket: InputTicket) {
        for at in keys.indices.reversed() where keys[at].ticket === ticket { releaseLocked(keys.remove(at: at)) }
    }

    private func cancelLocked(_ ticket: InputTicket, _ why: String) {
        ticket.over = ticket.over ?? why
        if button?.ticket === ticket || button?.mover === ticket { liftLocked(why) }
        dropStrokesLocked(ticket)
        // A hold or a move that was stopped takes the whole of its holds with it.
        if ticket.gesture, let lease = ticket.lease, holds?.lease == lease, holds?.connection == ticket.connection {
            endLocked(why)
        }
        closeLocked()
    }

    /// Its time limit passed.
    func cancel(_ ticket: InputTicket) { locked { cancelLocked(ticket, "stopped") } }

    /// The host stopped the input it named `token`. Read on the connection's own thread, so that nothing of it
    /// goes out once the stop was read.
    func stop(_ connection: Int, _ token: Int) {
        locked {
            for ticket in tickets where ticket.connection == connection && ticket.token == token {
                cancelLocked(ticket, "stopped")
            }
        }
    }

    /// Read on the connection's own thread, in the order it came: a press or a move of `lease` still on its way goes no
    /// further, nothing that relies on it is posted, and without `drop` neither is a drop of it that is still being
    /// checked.
    func releasing(_ connection: Int, _ lease: Int, drop: Bool) {
        locked {
            for ticket in tickets where ticket.connection == connection && ticket.lease == lease {
                ticket.over = ticket.over ?? "stopped"
            }
            if holds?.lease == lease, holds?.connection == connection {
                // A move of it that has not got there is interrupted: nothing is dropped where it was on its way.
                if tickets.contains(where: {
                    $0.connection == connection && $0.lease == lease && $0.command == "live_move" && !$0.arrived
                }), button != nil {
                    liftLocked("stopped")
                    closeLocked()
                }
                holds?.releasing = true
                if !drop { holds?.cancelled = true }
            } else {
                // A lease nothing is known of holds nothing here, and nothing here let go of it.
                let name = Name(connection: connection, lease: lease)
                ended[name] = ended[name] ??
                    Holds(connection: connection, lease: lease, renewed: 0, used: 0, lost: "closed")
            }
        }
    }

    func connectionEnded(_ connection: Int) {
        locked {
            for ticket in tickets where ticket.connection == connection { cancelLocked(ticket, "closed") }
            if holds?.connection == connection { endLocked("closed") }
            ended = ended.filter { $0.key.connection != connection }
        }
    }

    /// The Mac or its screen sleeps, another user takes the screen, or the desktop or displays change.
    func lifecycle() {
        locked {
            for ticket in tickets where ticket.gesture { ticket.over = ticket.over ?? "target" }
            // A drag of one request too: what has its button down posts nothing more and drops nothing.
            for key in keys where key.mouse != nil { key.ticket?.over = key.ticket?.over ?? "target" }
            if holds != nil || button != nil { endLocked("target") }
        }
    }

    /// Lets everything go and keeps anything more from going down, as the helper ends.
    func close() {
        locked {
            closed = true
            liftLocked("closed")
            while let key = keys.popLast() { releaseLocked(key) }
            if holds?.lost == nil { holds?.lost = "closed" }
            closeLocked()
        }
    }

    /// This request was stopped, ran out of time or lost its connection: it posts nothing more.
    var over: Bool { locked { current?.over != nil } }

    /// The gate's question ahead of a wait, so that nothing is waited for that could not go out.
    func requireGoing() throws {
        try locked { try passLocked(current) }
    }

    // MARK: Strokes of one request

    /// Sends a press and keeps its release. False, with nothing sent, once the gate refuses the request, `code` is
    /// down already, as one key is pressed once, or a press of the mouse finds a button of the helper down.
    func down(_ event: CGEvent, release: CGEvent, to pid: pid_t?, code: Int? = nil) -> Bool {
        locked {
            let ticket = current, mouse = pressedButton(event)
            guard (try? passLocked(ticket)) != nil, code == nil || !keys.contains(where: { $0.code == code }),
                  mouse == nil || !mouseDownLocked else { return false }
            if let code { ticket?.pressed.insert(code) }
            keys.append(Key(code: code, flag: code.flatMap { modifierKeyFlags[$0] } ?? [], up: release, pid: pid,
                            ticket: ticket, mouse: mouse))
            guardLocked()
            postLocked(event, pid)
            return true
        }
    }

    /// Lets the stroke go. Nothing when a release already did. `current` goes out in place of the release kept, as
    /// a button's does from where the pointer is by then.
    func up(_ release: CGEvent, as current: CGEvent? = nil) {
        locked {
            guard let at = keys.lastIndex(where: { $0.up === release }) else { return }
            releaseLocked(keys.remove(at: at), as: current)
        }
    }

    /// The end of a stroke that drops somewhere: `dropped` goes out while the gate still lets the request through,
    /// otherwise the release where it went down, and false is returned.
    func up(_ release: CGEvent, dropping dropped: CGEvent) -> Bool {
        locked {
            let passes = (try? passLocked(current)) != nil
            guard let at = keys.lastIndex(where: { $0.up === release }) else { return false }
            releaseLocked(keys.remove(at: at), as: passes ? dropped : nil)
            return passes
        }
    }

    // MARK: What a session holds

    var holding: Bool { locked { holds != nil } }
    /// The one place that says whether the helper has a mouse button down. It has at most one, a click's, a drag's
    /// or a hold's, and it stays that request's until it comes up.
    private var mouseDownLocked: Bool { button != nil || keys.contains { $0.mouse != nil } }
    var buttonDown: Bool { locked { mouseDownLocked } }
    /// A held key went out to the whole system, so that its release is read a moment later.
    var systemHeld: Bool { locked { keys.contains { $0.session && $0.pid == nil } } }
    /// Every key code and modifier this helper has down, which are not the person's.
    var codes: Set<Int> { locked { Set(keys.compactMap(\.code)) } }
    var flags: CGEventFlags { locked { keys.reduce(into: CGEventFlags()) { $0.formUnion($1.flag) } } }

    /// The modifiers of the holds this request adds to or relies on. Any other request gets none.
    var sessionFlags: CGEventFlags {
        let ticket = current
        return locked {
            guard let lease = ticket?.relies ?? ticket?.lease, holds?.lease == lease,
                  holds?.connection == ticket?.connection else { return [] }
            return keys.filter(\.session).reduce(into: CGEventFlags()) { $0.formUnion($1.flag) }
        }
    }

    private func useLocked(_ lease: Int) -> Bool {
        expireLocked()
        guard let held = holds, isMine(held, lease), held.lost == nil, !held.releasing else { return false }
        holds?.used = probes.now()
        return true
    }

    /// The request relies on what `lease` holds. False once any of that was lost.
    func use(_ lease: Int) -> Bool {
        locked {
            guard useLocked(lease) else { return false }
            current?.relies = lease
            return true
        }
    }

    /// The session holds this key already.
    func has(_ lease: Int, code: Int) -> Bool {
        locked { keys.contains { $0.session && $0.code == code } && useLocked(lease) }
    }

    /// The session is still there. Says what it still holds, and why anything came up that it did not ask for.
    func renew(_ lease: Int) -> Json {
        locked {
            expireLocked()
            var reply: Json = ["keys": 0, "button": false]
            if let held = holds, isMine(held, lease) {
                holds?.renewed = probes.now()
                reply = ["keys": keys.filter(\.session).count, "button": button?.session == true]
                reply["lost"] = held.lost
            } else if let old = ended[Name(connection: mine, lease: lease)] {
                reply["lost"] = old.lost
            } else {
                reply["lost"] = "closed"
            }
            return reply
        }
    }

    /// Whether this request may put one more thing under `lease`. What it claimed is settled here.
    private func admitLocked(_ lease: Int, opens: Bool) throws {
        expireLocked()
        try passLocked(current)
        try claimLocked(lease, opens: opens)
        current?.claim = nil
    }

    /// A key or modifier goes down and stays. `opens`: the first of its lease.
    func press(code: Int, flag: CGEventFlags, down: CGEvent, up: CGEvent, to pid: pid_t?, lease: Int, opens: Bool,
               stands: @escaping () -> Bool) throws {
        try locked {
            try admitLocked(lease, opens: opens)
            guard !keys.contains(where: { $0.code == code }) else { throw visualFailure("visual_held") }
            guard !probes.keyDown(code) else { throw visualFailure("visual_input") }
            startLocked(lease)
            keys.append(Key(code: code, flag: flag, up: up, pid: pid, session: true, stands: stands, since: probes.now()))
            postLocked(down, pid)
            // Only after the press: nothing stands between its last check and the post.
            watchLocked()
        }
    }

    /// The system's count of the person's pointer movements.
    var pointer: UInt64 { probes.count(.mouseMoved) }

    /// The mouse button goes down: one the session holds under `lease`, or without it the button of this request's
    /// drag. `pointer`: the count of their pointer's movements when it was last found still.
    func grab(_ new: Button, down: CGEvent, lease: Int?, opens: Bool = false, pointer: UInt64) throws {
        try locked {
            if let lease { try admitLocked(lease, opens: opens) } else { try passLocked(current) }
            guard !mouseDownLocked else { throw visualFailure("visual_held") }
            guard !probes.buttonDown(), probes.count(.mouseMoved) == pointer else { throw visualFailure("visual_input") }
            startLocked(lease)
            var grabbed = new
            buttons += 1
            grabbed.number = buttons
            grabbed.session = lease != nil
            grabbed.ticket = lease == nil ? current : nil
            button = grabbed
            // Their pointer counts from there: it may move while only keys are held.
            seen[.mouseMoved] = pointer
            guardLocked()
            postLocked(down, grabbed.entry.pid)
            watchLocked()
        }
    }

    /// Something is about to go down that is looked after: the person's input counts from before it, and it has just
    /// passed its checks.
    private func startLocked(_ lease: Int?) {
        if holds == nil, button == nil {
            escapes = probes.escapes()
            for kind in personInputKinds { seen[kind] = probes.count(kind) }
        }
        let now = probes.now()
        if let lease {
            if holds == nil { holds = Holds(connection: mine, lease: lease, renewed: now, used: now) }
            holds?.used = now
        }
        probed = now
        changes += 1
    }

    /// The held button, for a move of it by this request.
    func startMove(_ lease: Int) -> Button? {
        locked {
            guard useLocked(lease), current?.over == nil, button?.session == true, button?.mover == nil else { return nil }
            button?.mover = current
            // From here on the move goes no further once a release of the lease was read.
            current?.relies = lease
            places += 1
            return button
        }
    }

    /// One step of the button. Throws, with nothing posted, once it came up or the gate refuses the request.
    func step(_ event: CGEvent, at point: CGPoint, up: CGEvent) throws {
        try locked {
            expireLocked()
            try passLocked(current)
            guard var down = button, down.ticket === current || down.mover === current else {
                throw visualFailure("visual_released")
            }
            (down.at, down.up, down.moved) = (point, up, true)
            button = down
            places += 1
            holds?.used = probes.now()
            postLocked(event, down.entry.pid)
        }
    }

    /// The move of this request is over. False once it was cut short, or a stop, a release, Escape or the person
    /// came first: a move that was interrupted never counts as finished.
    func moved() -> Bool {
        locked {
            guard let ticket = current, button?.mover === ticket, (try? passLocked(ticket)) != nil else { return false }
            button?.mover = nil
            ticket.arrived = true
            return true
        }
    }

    /// The end of a drag that was asked for. The button drops where it is only when the app has answered a question
    /// after the last step, no drag-and-drop session of the system began, the window still takes it there, both seen
    /// a moment ago, and nothing ended or took back the drag meanwhile. Otherwise it comes up where it went down, and
    /// the reason is returned.
    func drop(processed: (pid_t) -> Bool) -> String? {
        let ticket = current
        guard let down = locked({ button }), down.ticket === ticket || down.mover === ticket else {
            return locked { ticket?.over } ?? "drag_cut"
        }
        // An app can begin a drag of the system only a moment after it handled the last step.
        let asked = probes.now()
        probes.sleep(liveDragSettleSeconds)
        var why: String?, read = asked, looking: TimeInterval = 0
        // A drag never lets go on a password field: its button comes up where it went down. Asked once the app has
        // taken the last step, as a field can come under a drag that rests. Its time counts against neither limit.
        func password() -> Bool {
            let before = probes.now()
            defer { looking = probes.now() - before }
            return probes.password(down.at, down.entry.pid)
        }
        if !processed(down.entry.pid) || !down.stands(down.at) || password() {
            why = "drag_cut"
        } else {
            // What can change on its own is read last: the clipboard of the drag, which the main thread can be slow
            // to answer, and the windows once more, as one can have come over the point meanwhile.
            read = probes.now()
            if probes.pasteboard() != down.pasteboard {
                why = "drag_system"
            } else if !down.stands(down.at) {
                why = "drag_cut"
            }
        }
        return locked {
            expireLocked()
            guard let now = button, now.number == down.number else { return ticket?.over ?? "drag_cut" }
            let person = personLocked()
            if person.acted || personHoldsLocked() {
                endLocked("input")
                return "input"
            }
            if person.moved { why = "pointer" }
            // An approval that took long, or reads that are no longer fresh, say little about how things are now.
            let commit = probes.now()
            if commit - asked - looking > liveDropApprovalSeconds || commit - read > liveDropFreshSeconds {
                why = why ?? "drag_cut"
            }
            if now.session, holds?.cancelled == true { why = why ?? "stopped" }
            why = ticket?.over ?? why
            if why == nil, (try? passLocked(ticket)) == nil { why = goingLocked(ticket) ? "input" : "stopped" }
            if let why {
                liftLocked(why)
            } else {
                button = nil
                changes += 1
                postLocked(now.up, now.entry.pid)
                guardLocked()
            }
            closeLocked()
            return why
        }
    }

    /// The drag under way cannot go on: its button comes up where it went down. Returns why, as was seen first.
    func abandon(_ why: String) -> String {
        locked {
            let ticket = current
            let first = ticket?.over ?? why
            if button?.ticket === ticket || button?.mover === ticket {
                liftLocked(first)
                closeLocked()
            }
            return first
        }
    }

    /// The session lets go of `lease`: only what its own connection holds under it. `drop`: a dragged button drops
    /// where it is, after the checks of `drop(processed:)`. Without it, the button comes up where it went down, and
    /// that takes back a drop still being checked. A release that asked for a drop that did not happen says it lost
    /// something.
    func release(_ lease: Int, drop wanted: Bool, processed: (pid_t) -> Bool) -> Json {
        let ticket = current
        var pending: Int?
        let commits = locked { () -> Bool in
            expireLocked()
            guard wanted, let held = holds, isMine(held, lease), held.lost == nil, let down = button, down.session,
                  down.moved || down.mover != nil else { return false }
            // A move still under way is not finished by a drop: it is cut, and the button comes up where it went down.
            if let mover = down.mover {
                if mover.command == "live_release" { pending = down.number }
                return false
            }
            button?.mover = ticket
            return true
        }
        if commits { _ = drop(processed: processed) }
        // One drop, however often it is asked for: the check under way ends it.
        while let pending, locked({ button?.number == pending }) { probes.sleep(liveHoldWatchSeconds) }
        return locked {
            if let held = holds, isMine(held, lease) { endLocked(nil) }
            // While another connection holds a lease of the same number, one this connection never held anything
            // under is not reported as let go of. Nor is a lease nothing is known of.
            guard let old = ended[Name(connection: mine, lease: lease)], old.renewed > 0 || holds?.lease != lease
            else { return ["done": false] }
            var reply: Json = ["done": true]
            reply["lost"] = old.lost ?? (wanted && old.lifted ? "stopped" : nil)
            return reply
        }
    }

    /// Ends whatever a session holds or drags, as before another command acts. True when a key of it had gone out to
    /// the whole system. A request that was stopped or lost its client takes nothing over: what is held by now may
    /// be another's.
    func endHolds() throws -> Bool {
        try locked {
            guard current?.over == nil else { throw visualFailure("visual_stopped") }
            guard holds != nil || button != nil else { return false }
            let system = keys.contains { $0.session && $0.pid == nil }
            endLocked("stopped")
            return system
        }
    }

    // MARK: Letting go

    /// Whatever outlives the helper hears how the button that is down is lifted: asked before its press is posted
    /// and after its release is.
    private func guardLocked() {
        let held: (up: CGEvent, pid: pid_t?)? = button.map { ($0.startUp, $0.entry.pid) }
            ?? keys.last { $0.mouse != nil }.map { ($0.up, $0.pid) }
        guard held?.up !== guarded else { return }
        guarded = held?.up
        probes.holding(held?.up, held?.pid)
    }

    private func postLocked(_ event: CGEvent, _ pid: pid_t?) {
        // Said before it goes out, so that whatever counts it knows of it.
        if pid == nil {
            let mark = keyCount.posting(event.type)
            if mark != 0 { event.setIntegerValueField(.eventSourceUserData, value: mark) }
        }
        probes.post(event, pid)
    }

    /// The one release of a key or modifier, whatever ends it. A key of a live input that the person has down too
    /// is theirs: no release of it is sent, as their own is the one that counts. The release of a held key names
    /// what is still down as it goes, and that of a modifier a live input pressed for a moment what is still ours
    /// and what the person holds by then, left and right told apart. Any other stroke goes out as it was made.
    /// `current` goes out in place of the release kept.
    private func releaseLocked(_ key: Key, as current: CGEvent? = nil) {
        changes += 1
        defer { guardLocked() }
        // Where the hardware's state never shows our own press, it says what the person has down: for what went to
        // one app, and for a held key the system was sent once that is seen not to show there.
        let live = key.session || key.ticket?.live == true
        // A stroke's system post is as short as the wait for it to be read, so what was last learned of such posts
        // holds for it.
        let theirsShows = key.pid != nil || key.unseen
            || (key.session && blind && probes.now() - key.since <= liveHoldOwnPostSeconds)
            || (!key.session && live && blind)
        if live, theirsShows, let code = key.code, probes.keyDown(code) { return }
        // As for the button of a hold: theirs to let go only over the window it went to.
        if live, let mouse = key.mouse, key.pid != nil,
           theyHold(mouse, over: Int(key.up.getIntegerValueField(.mouseEventWindowUnderMousePointer))) { return }
        if key.session {
            let ours = keys.reduce(into: CGEventFlags()) { $0.formUnion($1.flag) }
            var theirs = probes.flags().subtracting(ours.union(key.flag))
            for (code, flag) in modifierKeyFlags where (theirsShows || code != key.code) &&
                !keys.contains(where: { $0.code == code }) && probes.keyDown(code) { theirs.formUnion(flag) }
            key.up.flags = ours.union(theirs)
        } else if live, key.up.type == .flagsChanged {
            var flags = keys.reduce(into: CGEventFlags()) { $0.formUnion($1.flag) }
            // One this request pressed itself can still show down there a moment after its release.
            for (code, flag) in modifierKeyFlags where (theirsShows || key.ticket?.pressed.contains(code) != true) &&
                !keys.contains(where: { $0.code == code }) && probes.keyDown(code) { flags.formUnion(flag) }
            key.up.flags = flags
        }
        postLocked(current ?? key.up, key.pid)
    }

    /// The person has this button down over the window that has the helper's: their release reaches it.
    private func theyHold(_ button: Int, over window: Int) -> Bool {
        probes.buttonHeld(button) && probes.pointerAt().flatMap(probes.windowAt) == window
    }

    /// The button comes up where it went down, so that nothing is dropped anywhere.
    private func liftLocked(_ why: String?) {
        guard let down = button else { return }
        button = nil
        changes += 1
        defer { guardLocked() }
        // Where the person holds that button down over the same window, their release reaches it and is the one
        // that counts: one of ours would end their drag there, where nobody asked for a drop.
        if !theyHold(Int(down.kind.number), over: down.entry.id) { postLocked(down.startUp, down.entry.pid) }
        // What a release that asked for the drop is told of, whoever lifted it.
        if down.session, down.moved { holds?.lifted = true }
        // A move or a drop under way that is cut is a loss to everyone who asks, also before the button moved.
        guard let why = why ?? (down.mover == nil ? nil : "stopped") else { return }
        for ticket in [down.ticket, down.mover] { ticket?.over = ticket?.over ?? why }
        if down.session, holds?.lost == nil { holds?.lost = why }
    }

    /// Everything a session holds or drags, with the strokes of live requests on top of it. `why` is nil when the
    /// session asked for it.
    private func endLocked(_ why: String?) {
        liftLocked(why)
        if holds?.lost == nil { holds?.lost = why }
        for at in keys.indices.reversed() where keys[at].session || keys[at].ticket?.live == true {
            let key = keys.remove(at: at)
            key.ticket?.over = key.ticket?.over ?? why ?? "stopped"
            releaseLocked(key)
        }
        closeLocked()
    }

    /// A lease with nothing left under it is over.
    private func closeLocked() {
        guard let held = holds, button?.session != true, !keys.contains(where: \.session) else { return }
        ended[Name(connection: held.connection, lease: held.lease)] = held
        holds = nil
    }

    private func expireLocked() {
        guard let held = holds else { return }
        let now = probes.now()
        if now - held.renewed >= liveHoldLeaseSeconds || now - held.used >= liveHoldIdleSeconds { endLocked("expired") }
    }

    // MARK: Looking after it

    /// What the person did since the last look: what their totals gained, or Escape.
    private func personLocked() -> (acted: Bool, moved: Bool) {
        var acted = probes.escapes() != escapes, moved = false
        for kind in personInputKinds {
            let count = probes.count(kind), before = seen[kind] ?? count
            seen[kind] = count
            if count > before { if kind == .mouseMoved { moved = true } else { acted = true } }
        }
        return (acted, moved)
    }

    /// A key, button or modifier of the person's is down. What the helper has down itself is not theirs.
    private func personHoldsLocked() -> Bool {
        let own = Set(keys.compactMap(\.code))
        let ours = keys.reduce(into: CGEventFlags()) { $0.formUnion($1.flag) }
        return (0..<128).contains { !(54...63).contains($0) && !own.contains($0) && probes.keyDown($0) } ||
            probes.buttonDown() || !probes.flags().subtracting(ours).isEmpty
    }

    /// One look, every 20 ms, at what needs no app and not the main thread: the lease, Escape, the person's own
    /// input, and how old the last answer about the screen is.
    func tick() {
        locked {
            expireLocked()
            guard holds != nil || button != nil else { return }
            let person = personLocked()
            if person.acted || personHoldsLocked() {
                endLocked("input")
            } else if probes.now() - probed > liveHoldProbeSeconds {
                endLocked("target")
            } else if person.moved, button != nil {
                // Their pointer moving takes the button and leaves the keys.
                liftLocked("pointer")
                closeLocked()
            }
            for at in keys.indices where keys[at].session && keys[at].pid == nil {
                guard let code = keys[at].code, probes.now() - keys[at].since > liveHoldOwnPostSeconds else { continue }
                blind = !probes.keyDown(code)
                if blind { keys[at].unseen = true }
            }
        }
    }

    /// One round of the questions that an app or the main thread answers, asked outside the lock. An answer about an
    /// earlier state says nothing. False once nothing is held.
    func probe() -> Bool {
        let (asked, place, held, down) = locked {
            (changes, places, keys.filter(\.session), button?.mover == nil ? button : nil)
        }
        let all = !probes.onConsole() || held.contains { !$0.stands() }
        var cut: String?
        if !all, let down {
            if probes.pasteboard() != down.pasteboard { cut = "drag_system" } else if !down.stands(down.at) { cut = "drag_cut" }
        }
        return locked {
            if asked == changes, holds != nil || button != nil {
                probed = probes.now()
                if all {
                    endLocked("target")
                } else if let cut, button?.number == down?.number, button?.mover == nil, places == place {
                    liftLocked(cut)
                    closeLocked()
                }
            }
            if !closed, holds != nil || button != nil { return true }
            probing = false
            return false
        }
    }

    /// Whether the watch is over, said once.
    private func watched() -> Bool {
        locked {
            guard closed || (holds == nil && button == nil) else { return false }
            watching = false
            return true
        }
    }

    /// Two threads look after what is down, so that a slow app never holds up the release of anything.
    private func watchLocked() {
        guard watches else { return }
        if !watching {
            watching = true
            let thread = Thread { [self] in
                while true {
                    Thread.sleep(forTimeInterval: liveHoldWatchSeconds)
                    tick()
                    if watched() { return }
                }
            }
            thread.name = "namzu-hold-watch"
            thread.start()
        }
        if !probing {
            probing = true
            let thread = Thread { [self] in
                repeat { Thread.sleep(forTimeInterval: liveHoldWatchSeconds) } while probe()
            }
            thread.name = "namzu-hold-probe"
            thread.start()
        }
    }
}

let inputOwner = InputOwner(probes: inputProbes)

/// Ends the helper with nothing left down.
func stopHelper(unlinking: Bool = false) -> Never {
    inputOwner.close()
    if unlinking { unlink(socketPath) }
    exit(0)
}

/// The down and up of each modifier in `flags`, in the order they go down, and what is held once all of them are.
/// Each modifier names its left key. Nil when an event could not be made.
private func modifierKeys(_ flags: CGEventFlags, held already: CGEventFlags)
    -> (held: CGEventFlags, keys: [(code: Int, down: CGEvent, up: CGEvent)])? {
    // One that a live session holds is down already: it is neither pressed nor let go here.
    var held = already, keys: [(code: Int, down: CGEvent, up: CGEvent)] = []
    for key in chordKeys where flags.contains(key.flag) && !held.contains(key.flag) {
        guard let press = CGEvent(keyboardEventSource: nil, virtualKey: key.code, keyDown: true),
              let release = CGEvent(keyboardEventSource: nil, virtualKey: key.code, keyDown: false) else { return nil }
        press.type = .flagsChanged
        release.type = .flagsChanged
        release.flags = held
        held.formUnion(modifierKeyFlags[Int(key.code)] ?? key.flag)
        press.flags = held
        keys.append((Int(key.code), press, release))
    }
    return (held, keys)
}

/// Waits for what went out for the whole system to be up again: still down when the next live input comes, it would
/// count as the person's.
private func awaitReleased(_ code: Int) {
    let released = ProcessInfo.processInfo.systemUptime + 0.1
    while !personModifiers().isEmpty ||
          (CGEventSource.keyState(.combinedSessionState, key: CGKeyCode(code)) && !inputOwner.codes.contains(code)),
          ProcessInfo.processInfo.systemUptime < released { usleep(1_000) }
}

/// One key with its modifiers as a keyboard sends them, for the whole system: each modifier goes down, then the key, and
/// all come up again. So a shortcut of macOS or of another app works, and any other one reaches the app that has the keyboard.
/// `ready` looks the target up once, before anything is down: an app
/// can be slow to answer it, and a modifier held that long would turn the person's own keys into shortcuts. `holding`
/// runs before each key goes down and asks the system alone. When either refuses, what is down comes up again and the
/// key itself has not gone out.
private func postChord(code: Int, flags: CGEventFlags, ready: () throws -> Void, holding: () throws -> Void) throws {
    guard let down = CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(code), keyDown: true),
          let up = CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(code), keyDown: false) else { throw visualFailure("visual_event") }
    // Arrows and function keys carry fn themselves, without the fn key.
    let own = down.flags.intersection([.maskSecondaryFn, .maskNumericPad])
    guard let chord = modifierKeys(flags.subtracting(own), held: inputOwner.sessionFlags) else { throw visualFailure("visual_event") }
    let held = chord.held
    var keys = chord.keys
    if let tap = try modifierTapFlags(code: code, held: held) {
        down.type = .flagsChanged
        up.type = .flagsChanged
        down.flags = tap.down
        up.flags = tap.up
    } else {
        down.flags = held.union(own)
        // The last event names no modifier that is not held, so that none can seem to stay down.
        up.flags = held
    }
    keys.append((code, down, up))
    var pressed: [CGEvent] = []
    // Never leave a key down, whatever changed in the meantime.
    func release() { for event in pressed.reversed() { inputOwner.up(event) } }
    do {
        try ready()
        for key in keys {
            try holding()
            guard inputOwner.down(key.down, release: key.up, to: nil, code: key.code) else {
                try inputOwner.requireGoing()
                throw visualFailure(inputOwner.codes.contains(key.code) ? "visual_held" : "visual_event")
            }
            pressed.append(key.up)
        }
    } catch {
        release()
        throw error
    }
    usleep(8_000)
    release()
    awaitReleased(code)
}

/// macOS's own search, while it has the keyboard itself. No other panel or app stands for it.
private func keyboardSearch() -> (pid: pid_t, window: Int)? {
    guard let pid = keyboardPid(), bundleOf(pid) == "com.apple.Spotlight",
          let window = panelWindowIds(pid).first,
          // One that can be seen, and still with the keyboard once that was looked up.
          screenWindows().contains(where: { $0.id == window && $0.pid == pid && $0.shown }),
          keyboardPid() == pid else { return nil }
    return (pid, window)
}

/// Opens the search with its shortcut and waits until it has the keyboard. One that has it already stays as it is: the
/// shortcut would close it. Nil when it did not come.
private func openSearch(code: Int, flags: CGEventFlags, ready: () throws -> Void,
                        holding: () throws -> Void) throws -> (pid: pid_t, window: Int)? {
    if let open = keyboardSearch() { return open }
    try postChord(code: code, flags: flags, ready: ready, holding: holding)
    let until = ProcessInfo.processInfo.systemUptime + 2
    while ProcessInfo.processInfo.systemUptime < until {
        if let open = keyboardSearch() { return open }
        usleep(5_000)
    }
    return nil
}

private typealias ConnectionCall = @convention(c) () -> Int32
private typealias DisplaySpacesCall = @convention(c) (Int32) -> Unmanaged<CFArray>?
private typealias DisplayMovingCall = @convention(c) (Int32, CFString) -> Bool
private let connectionCall = systemCall(skyLight, "SLSMainConnectionID", ConnectionCall.self)
private let displaySpacesCall = systemCall(skyLight, "SLSCopyManagedDisplaySpaces", DisplaySpacesCall.self)
private let displayMovingCall = systemCall(skyLight, "SLSManagedDisplayIsAnimating", DisplayMovingCall.self)

/// The desktop each display shows, by macOS's own numbers, and whether one is still on its way there.
private func desktops() -> (shown: [Int], moving: Bool)? {
    guard let connectionCall, let displaySpacesCall else { return nil }
    let connection = connectionCall()
    guard let displays = displaySpacesCall(connection)?.takeRetainedValue() as? [[String: Any]] else { return nil }
    var shown: [Int] = [], moving = false
    for display in displays {
        guard let id = (display["Current Space"] as? [String: Any])?["id64"] as? NSNumber else { return nil }
        shown.append(id.intValue)
        if let name = display["Display Identifier"] as? String, displayMovingCall?(connection, name as CFString) == true {
            moving = true
        }
    }
    return (shown, moving)
}

/// What a shortcut that goes to another desktop did: a display shows another one and has arrived there, nothing
/// moved, or it cannot be told.
private enum DesktopSwitch { case changed, unchanged, unknown }

private func switchDesktop(code: Int, flags: CGEventFlags, ready: () throws -> Void,
                           holding: () throws -> Void) throws -> DesktopSwitch {
    let before = desktops()
    try postChord(code: code, flags: flags, ready: ready, holding: holding)
    guard let before else { return .unknown }
    let start = ProcessInfo.processInfo.systemUptime
    while ProcessInfo.processInfo.systemUptime - start < 2 {
        if let now = desktops() {
            let changed = now.shown != before.shown
            // Without the system's word that nothing moves any more, an arrival is never claimed.
            if changed && !now.moving && displayMovingCall != nil { return .changed }
            // Past the last desktop nothing changes.
            if !changed && !now.moving && ProcessInfo.processInfo.systemUptime - start > 1 { return .unchanged }
        }
        usleep(5_000)
    }
    return .unknown
}

func heldModifiers() -> [String] {
    let flags = CGEventSource.flagsState(.combinedSessionState)
    let names: [(CGEventFlags, String)] = [(.maskShift,"shift"), (.maskCommand,"command"),
        (.maskAlternate,"option"), (.maskControl,"control"), (.maskSecondaryFn,"fn")]
    return names.compactMap { flags.contains($0.0) ? $0.1 : nil }
}

/// The modifiers down that the helper does not hold itself.
func personModifiers() -> [String] {
    let own = inputOwner.flags
    let names: [(CGEventFlags, String)] = [(.maskShift,"shift"), (.maskCommand,"command"),
        (.maskAlternate,"option"), (.maskControl,"control"), (.maskSecondaryFn,"fn")]
    let held = heldModifiers()
    return names.compactMap { held.contains($0.1) && !own.contains($0.0) ? $0.1 : nil }
}

// Host observation time after acquisition, independent of wall-clock changes.
func captureMetadata(pointPressRevision: UInt64?, entry: WindowEntry? = nil, image: CGImage? = nil) -> Json {
    var metadata: Json = ["capturedAtMs": ProcessInfo.processInfo.systemUptime * 1000, "modifiers": heldModifiers()]
    if let revision = pointPressRevision {
        var extra: Json = ["version": 1, "revision": revision]
        if let entry, let image, image.width <= 16384, image.height <= 16384 {
            let frame = VisualFrame(entry: entry, image: image, revision: revision)
            visualFrames.remember(frame)
            extra["token"] = frame.token
        }
        metadata["pointPress"] = extra
    }
    return metadata
}

func sampleFocusedWindowReply(_ req: Json) throws -> Json {
    guard let windowId = intOf(req["hwnd"]) else {
        throw HelperError(code: "bad_request", message: "hwnd is required")
    }
    let entry = try entryFor(windowId: windowId)
    guard CGPreflightScreenCaptureAccess(), intOf(req["pid"]) == Int(entry.pid),
          req["title"] as? String == entry.title, isVerifiedKeyboardWindow(windowId, entry.pid) else {
        return [:]
    }
    let revision = intOf(req["pointPress"]) == 1 ? inputRevision(actionsOnly: actionsOnly(req)) : nil
    let (image, _) = captureWithScreenCaptureKit(
        windowId: windowId, scale: mainScale(), rect: entry.bounds, verifiedPid: entry.pid)
    let metadata = captureMetadata(pointPressRevision: revision, entry: entry, image: image)
    guard let image = image, isVerifiedKeyboardWindow(windowId, entry.pid),
          let data = pngData(image), data.count <= 8 * 1024 * 1024,
          let current = try? entryFor(windowId: windowId), current.pid == entry.pid,
          current.title == entry.title, current.bounds == entry.bounds,
          isVerifiedKeyboardWindow(windowId, entry.pid) else {
        return [:]
    }
    return metadata.merging(["png": data.base64EncodedString(), "width": image.width, "height": image.height]) { _, value in value }
}

func captureReply(_ req: Json) throws -> Json {
    guard let windowId = intOf(req["hwnd"]), let dir = req["dir"] as? String else {
        throw HelperError(code: "bad_request", message: "hwnd and dir are required")
    }
    let entry = try entryFor(windowId: windowId)
    if !CGPreflightScreenCaptureAccess() {
        let name = (Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as? String) ?? "Namzu Computer Use"
        throw HelperError(
            code: "screen_capture_denied",
            message: "Screen Recording is off for \(name). Open System Settings > Privacy & Security > Screen & System Audio Recording and turn on \"\(name)\", then try again.")
    }
    let scale = mainScale()
    let path = (dir as NSString).appendingPathComponent("w\(windowId)-\(UUID().uuidString.prefix(8)).png")
    let revision = intOf(req["pointPress"]) == 1 ? inputRevision(actionsOnly: actionsOnly(req)) : nil
    let (image, why) = captureWithScreenCaptureKit(windowId: windowId, scale: scale, rect: entry.bounds)
    let metadata = captureMetadata(pointPressRevision: revision, entry: entry, image: image)
    if let image = image, let data = pngData(image) {
        try data.write(to: URL(fileURLWithPath: path), options: [.atomic])
        return metadata.merging(["path": path, "width": image.width, "height": image.height, "via": "screencapturekit"]) { _, value in value }
    }
    // The built-in tool, started from this app, is covered by this app's permission too.
    let p = Process()
    p.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
    p.arguments = ["-x", "-o", "-l", String(windowId), path]
    try p.run()
    p.waitUntilExit()
    let fallbackMetadata = captureMetadata(pointPressRevision: revision)
    if p.terminationStatus == 0, let data = FileManager.default.contents(atPath: path), data.count > 24 {
        let w = Int(UInt32(bigEndian: data.subdata(in: 16..<20).withUnsafeBytes { $0.loadUnaligned(as: UInt32.self) }))
        let h = Int(UInt32(bigEndian: data.subdata(in: 20..<24).withUnsafeBytes { $0.loadUnaligned(as: UInt32.self) }))
        return fallbackMetadata.merging(["path": path, "width": w, "height": h, "via": "screencapture"]) { _, value in value }
    }
    throw HelperError(code: "capture_failed", message: "could not capture the window: \(why ?? "unknown")")
}

// MARK: - Change events

struct ChangeEvent {
    let seq: Int
    let kind: String
    let pid: pid_t
    let at: Double
}

final class EventLog {
    let cond = NSCondition()
    private(set) var counter = 0
    private var events: [ChangeEvent] = []
    var observers: [pid_t: AXObserver] = [:]
    var known: [Int: Set<Int>] = [:]  // window id -> window ids of the app when armed
    var activity: [Int: AppActivity] = [:]  // window id -> what its app said of itself when the marker was taken

    func record(kind: String, pid: pid_t) {
        cond.lock()
        counter += 1
        events.append(ChangeEvent(seq: counter, kind: kind, pid: pid, at: nowMs()))
        if events.count > 5000 { events.removeFirst(2000) }
        cond.broadcast()
        cond.unlock()
    }

    func current() -> Int {
        cond.lock(); defer { cond.unlock() }
        return counter
    }

    /// Events of one process after `since`, of the wanted kinds; the lock must be held.
    func matching(pid: pid_t, since: Int, kinds: Set<String>) -> [ChangeEvent] {
        events.filter { $0.seq > since && $0.pid == pid && kinds.contains($0.kind) }
    }
}

let eventLog = EventLog()

let structureNotes = [
    "AXCreated", "AXUIElementDestroyed", "AXWindowCreated", "AXMenuOpened", "AXMenuClosed",
    "AXRowCountChanged", "AXLayoutChanged", "AXSelectedChildrenChanged", "AXSelectedRowsChanged",
    "AXRowExpanded", "AXRowCollapsed", "AXSheetCreated", "AXDrawerCreated",
]
let propertyNotes = [
    "AXValueChanged", "AXTitleChanged", "AXFocusedUIElementChanged", "AXSelectedTextChanged",
    "AXFocusedWindowChanged", "AXMainWindowChanged", "AXApplicationActivated", "AXApplicationDeactivated",
]
let locationNotes = ["AXMoved", "AXResized"]

let observerCallback: AXObserverCallback = { _, _, notification, refcon in
    guard let refcon = refcon else { return }
    let pid = pid_t(Int(bitPattern: refcon))
    let name = notification as String
    let kind = structureNotes.contains(name) ? "structure" : (locationNotes.contains(name) ? "location" : "property")
    eventLog.record(kind: kind, pid: pid)
}

func armObserver(pid: pid_t, windowElement: AXUIElement?) {
    eventLog.cond.lock()
    let existing = eventLog.observers[pid]
    eventLog.cond.unlock()
    if existing != nil { return }
    var obs: AXObserver?
    guard AXObserverCreate(pid, observerCallback, &obs) == .success, let observer = obs else { return }
    let refcon = UnsafeMutableRawPointer(bitPattern: Int(pid))
    let app = appElement(pid)
    for name in structureNotes + propertyNotes + locationNotes {
        AXObserverAddNotification(observer, app, name as CFString, refcon)
        if let w = windowElement { AXObserverAddNotification(observer, w, name as CFString, refcon) }
    }
    CFRunLoopAddSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(observer), .defaultMode)
    eventLog.cond.lock()
    eventLog.observers[pid] = observer
    eventLog.cond.unlock()
}

func windowIdsOf(pid: pid_t) -> Set<Int> {
    Set(listWindowEntries().filter { $0.pid == pid }.map { $0.id })
}

/// What an app says of itself beyond its changes: whether it answers at all, and whether the page that has its
/// keyboard is loading.
struct AppActivity {
    var answers = true
    var loading = false

    /// Whether something started since `before`: a page that never stops loading, or an app that did not answer
    /// before the input either, holds nobody up.
    func busy(since before: AppActivity) -> Bool { (!answers && before.answers) || (loading && !before.loading) }
}

/// A web page that says nothing of its loading counts as loaded. A few reads, each given 0.1 s.
func appActivity(_ pid: pid_t, window: Int) -> AppActivity {
    var now = AppActivity()
    let app = appElement(pid)
    AXUIElementSetMessagingTimeout(app, 0.1)
    var focused: CFTypeRef?
    let status = AXUIElementCopyAttributeValue(app, kAXFocusedUIElementAttribute as CFString, &focused)
    if status == .cannotComplete { now.answers = false }
    // Another window's page says nothing of this one.
    guard status == .success, let focused, CFGetTypeID(focused) == AXUIElementGetTypeID(),
          focusedWindowId(pid: pid) == window else { return now }
    var node = focused as! AXUIElement
    let until = ProcessInfo.processInfo.systemUptime + 0.15
    var ax = AXRead()
    // The page that holds the keyboard, however deep in it the focused control is.
    for _ in 0..<40 where ProcessInfo.processInfo.systemUptime < until {
        AXUIElementSetMessagingTimeout(node, 0.1)
        let v = ax.attributes(node, [kAXRoleAttribute, "AXElementBusy", "AXLoaded", kAXParentAttribute])
        if cfString(v[0]) == "AXWebArea" {
            now.loading = cfBool(v[1]) == true || cfBool(v[2]) == false
            break
        }
        guard cfString(v[0]) != "AXWindow", let parent = v[3], CFGetTypeID(parent) == AXUIElementGetTypeID(),
              !CFEqual(node, parent) else { break }
        node = parent as! AXUIElement
    }
    return now
}

func seqReply(_ req: Json) throws -> Json {
    if let windowId = intOf(req["hwnd"]) {
        let entry = try entryFor(windowId: windowId)
        try requireAccessibility(pid: entry.pid)
        armObserver(pid: entry.pid, windowElement: axWindowElement(entry))
        let activity = appActivity(entry.pid, window: windowId)
        eventLog.cond.lock()
        eventLog.known[windowId] = windowIdsOf(pid: entry.pid)
        eventLog.activity[windowId] = activity
        eventLog.cond.unlock()
    }
    return ["seq": eventLog.current()]
}

func waitReply(_ req: Json) throws -> Json {
    guard let windowId = intOf(req["hwnd"]) else { throw HelperError(code: "bad_request", message: "hwnd is required") }
    let entry = try entryFor(windowId: windowId)
    try requireAccessibility(pid: entry.pid)
    let pid = entry.pid
    armObserver(pid: pid, windowElement: axWindowElement(entry))
    let timeoutMs = Double(min(intOf(req["timeoutMs"]) ?? 2000, 10_000))
    let quietMs = Double(intOf(req["quietMs"]) ?? 120)
    var kinds: Set<String> = ["structure", "property", "location"]
    if let k = req["kinds"] as? [String], !k.isEmpty { kinds = Set(k) }
    let started = nowMs()
    eventLog.cond.lock()
    let since = intOf(req["since"]) ?? eventLog.counter
    if eventLog.known[windowId] == nil { eventLog.known[windowId] = windowIdsOf(pid: pid) }
    let knownBefore = eventLog.known[windowId] ?? []
    let activityBefore = eventLog.activity[windowId] ?? AppActivity()
    var first: ChangeEvent?
    var last: ChangeEvent?
    var count = 0
    var settled = false
    let deadline = Date().addingTimeInterval(timeoutMs / 1000)
    while true {
        let found = eventLog.matching(pid: pid, since: since, kinds: kinds)
        if let f = found.first, let l = found.last {
            first = f; last = l; count = found.count
            let quietFor = nowMs() - l.at
            if quietFor >= quietMs { settled = true; break }
            let remaining = min(deadline.timeIntervalSinceNow, (quietMs - quietFor) / 1000)
            if remaining <= 0 { break }
            _ = eventLog.cond.wait(until: Date().addingTimeInterval(remaining))
        } else {
            let remaining = deadline.timeIntervalSinceNow
            if remaining <= 0 { break }
            _ = eventLog.cond.wait(until: Date().addingTimeInterval(remaining))
        }
        if deadline.timeIntervalSinceNow <= 0 {
            let found2 = eventLog.matching(pid: pid, since: since, kinds: kinds)
            if let f = found2.first, let l = found2.last { first = f; last = l; count = found2.count }
            break
        }
    }
    eventLog.cond.unlock()
    let elapsed = nowMs() - started
    // Asked without the log's lock, which the observer needs to record what the app does meanwhile.
    let busy = appActivity(pid, window: windowId).busy(since: activityBefore)
    var reply: Json = ["changed": false, "timedOut": true, "settledMs": Int(elapsed)]
    if let f = first, let l = last {
        let now = windowIdsOf(pid: pid)
        let fresh = now.subtracting(knownBefore).sorted()
        reply = [
            "changed": true, "settled": settled, "firstEventMs": Int(f.at - started), "settledMs": Int(max(0, l.at - started)),
            "events": count, "newWindows": fresh,
        ]
    }
    if busy { reply["busy"] = true }
    return reply
}

// MARK: - Self check

func selfcheckReply() -> Json {
    var checks: [Json] = []
    func add(_ name: String, _ ok: Bool, _ detail: String = "") {
        checks.append(["name": name, "ok": ok, "detail": detail])
    }
    add("accessibility_trusted", AXIsProcessTrusted(), AXIsProcessTrusted() ? "" : "turn on Namzu Computer Use in Privacy & Security > \(accessibilityPaneName())")
    add("screen_capture_allowed", CGPreflightScreenCaptureAccess(), "")
    let wins = listWindowEntries()
    add("cgwindowlist", !wins.isEmpty, "\(wins.count) windows")
    let titled = wins.filter { !$0.title.isEmpty }.count
    add("window_titles", titled > 0 || wins.isEmpty, "\(titled) of \(wins.count) windows have a title (titles of other apps need Screen Recording)")
    if let f = frontmostPid() {
        let app = appElement(f)
        var role: CFTypeRef?
        let err = AXUIElementCopyAttributeValue(app, kAXRoleAttribute as CFString, &role)
        add("ax_read_frontmost", err == .success, err == .success ? "" : axErrorText(err))
    }
    var obs: AXObserver?
    let oerr = AXObserverCreate(ProcessInfo.processInfo.processIdentifier, observerCallback, &obs)
    add("ax_observer", oerr == .success, "")
    let system: [(code: Int, flags: CGEventFlags)] = [(49, .maskCommand), (123, [.maskControl, .maskSecondaryFn])]
    add("system_shortcuts",
        isSystemShortcut([49], .maskCommand, in: system)
            && isSystemShortcut([123], .maskControl, in: system)
            && isSystemShortcut([11, 49], .maskCommand, in: system)
            && !isSystemShortcut([49], [.maskCommand, .maskShift], in: system)
            && !isSystemShortcut([11], [.maskControl, .maskAlternate], in: system),
        "")
    add("main_display_scale", mainScale() >= 1, "\(mainScale())")
    return [
        "checks": checks, "pid": Int(ProcessInfo.processInfo.processIdentifier), "build": buildId,
        "path": Bundle.main.bundlePath, "os": ProcessInfo.processInfo.operatingSystemVersionString,
    ]
}


// MARK: - Self test on a window of the helper's own

final class DemoState: NSObject {
    var window: NSWindow?
    let status = NSTextField(labelWithString: "idle")
    let field = NSTextField(string: "")
    @objc func pressed(_ sender: Any?) { status.stringValue = "pressed" }
}

let demo = DemoState()

func ensureDemoWindow() -> Int? {
    onMain {
        if demo.window == nil {
            let w = NSWindow(
                contentRect: NSRect(x: 220, y: 220, width: 420, height: 240),
                styleMask: [.titled, .closable], backing: .buffered, defer: false)
            w.title = "Namzu Computer Use Demo"
            demo.status.stringValue = "idle"
            demo.field.stringValue = ""
            w.isReleasedWhenClosed = false
            let content = NSView(frame: NSRect(x: 0, y: 0, width: 420, height: 240))
            let button = NSButton(title: "Press me", target: demo, action: #selector(DemoState.pressed(_:)))
            button.frame = NSRect(x: 20, y: 180, width: 120, height: 30)
            button.setAccessibilityIdentifier("demo.press")
            let check = NSButton(checkboxWithTitle: "Check me", target: nil, action: nil)
            check.frame = NSRect(x: 20, y: 140, width: 160, height: 24)
            check.setAccessibilityIdentifier("demo.check")
            demo.field.frame = NSRect(x: 20, y: 100, width: 300, height: 24)
            demo.field.isEditable = true
            demo.field.setAccessibilityIdentifier("demo.field")
            demo.status.frame = NSRect(x: 20, y: 60, width: 300, height: 24)
            for v in [button, check, demo.field, demo.status] as [NSView] { content.addSubview(v) }
            w.contentView = content
            let menu = NSMenu()
            let top = NSMenuItem(title: "Format", action: nil, keyEquivalent: "")
            let sub = NSMenu(title: "Format")
            sub.addItem(NSMenuItem(title: "Make Plain Text", action: nil, keyEquivalent: ""))
            top.submenu = sub
            menu.addItem(top)
            NSApp.mainMenu = menu
            demo.window = w
        }
        demo.window?.orderFrontRegardless()
    }
    for _ in 0..<60 {
        if let e = listWindowEntries().first(where: { $0.pid == ProcessInfo.processInfo.processIdentifier && $0.title == "Namzu Computer Use Demo" }) {
            ownWindows.add(e.id)
            return e.id
        }
        Thread.sleep(forTimeInterval: 0.05)
    }
    return nil
}

func closeDemoWindow() {
    // Closed and dropped, so the next self-test starts from a window in its first state.
    onMain {
        demo.window?.close()
        demo.window = nil
    }
}

func selftestReply() -> Json {
    var results: [Json] = []
    func check(_ name: String, _ ok: Bool, _ detail: String = "") {
        results.append(["name": name, "ok": ok, "detail": detail])
    }
    guard let wid = ensureDemoWindow() else {
        check("demo_window", false, "the demo window did not appear on screen (is there a desktop session?)")
        return ["checks": results]
    }
    check("demo_window", true, "window \(wid)")
    func read() throws -> [Json] {
        let r = try onMain { try snapshotReply(["hwnd": wid, "maxNodes": 300, "allowChromium": true]) }
        return (r["nodes"] as? [Json]) ?? []
    }
    func find(_ nodes: [Json], role: String, name: String? = nil, id: String? = nil) -> Json? {
        nodes.first { n in
            (n["role"] as? String) == role && (name == nil || (n["name"] as? String) == name)
                && (id == nil || (n["automationId"] as? String) == id)
        }
    }
    do {
        let nodes = try read()
        check("snapshot_reads_controls", nodes.count >= 5, "\(nodes.count) nodes")
        let button = find(nodes, role: "AXButton", id: "demo.press")
        let check1 = find(nodes, role: "AXCheckBox", id: "demo.check")
        let field = find(nodes, role: "AXTextField", id: "demo.field")
        check("finds_button_checkbox_field", button != nil && check1 != nil && field != nil,
              "button \(button != nil) checkbox \(check1 != nil) field \(field != nil)")
        check("button_offers_invoke", ((button?["actions"] as? [String]) ?? []).contains("invoke"), "\(button?["actions"] ?? "none")")
        check("checkbox_reads_toggle", (check1?["toggle"] as? String) == "off", "\(check1?["toggle"] ?? "none")")
        check("field_offers_value", ((field?["actions"] as? [String]) ?? []).contains("value"), "\(field?["actions"] ?? "none")")
        let menuBar = nodes.contains { ($0["role"] as? String) == "AXMenuBar" }
        let menuItem = find(nodes, role: "AXMenuBarItem", name: "Format")
        // A background app (this helper has no Dock icon) is not in front, and macOS then lists only its Apple and
        // app menus; the menu bar itself is what must be there. A real app's menu is proven by the real check.
        check("menu_bar_in_window_tree", menuBar, "menu bar \(menuBar); Format item \(menuItem != nil ? "listed" : "not listed while the helper is in the background")")

        if let button = button, let fp = button["fp"] as? Json {
            let r = try onMain { try actReply(["hwnd": wid, "fingerprint": fp, "action": "invoke"]) }
            check("act_invoke_button", (r["done"] as? Bool) == true, "\(r)")
            let after = try read()
            check("button_press_visible_in_tree", find(after, role: "AXStaticText", name: "pressed") != nil, "status label now reads pressed")
            let again = find(after, role: "AXButton", id: "demo.press")
            let same = ((again?["fp"] as? Json)?["runtimeId"] as? String) == (fp["runtimeId"] as? String)
            check("runtime_id_survives_snapshot", same, "\(fp["runtimeId"] ?? "")")
            var stale = fp
            stale["runtimeId"] = "0:0"
            let found = try onMain { try resolveReply(["hwnd": wid, "fingerprint": stale]) }
            check("resolve_by_automation_id", (found["found"] as? Bool) == true && (found["via"] as? String) == "automationId", "\(found)")
            var renamed = fp
            renamed["runtimeId"] = "0:0"
            renamed["automationId"] = ""
            let byName = try onMain { try resolveReply(["hwnd": wid, "fingerprint": renamed]) }
            check("resolve_by_name", (byName["found"] as? Bool) == true && (byName["via"] as? String) == "name", "\(byName)")
        }
        if let c = check1, let fp = c["fp"] as? Json {
            let seq0 = try seqReply(["hwnd": wid])
            let r = try onMain { try actReply(["hwnd": wid, "fingerprint": fp, "action": "toggle"]) }
            check("act_toggle_checkbox", (r["done"] as? Bool) == true && (r["verified"] as? Bool) == true, "\(r)")
            let waited = try waitReply(["hwnd": wid, "since": seq0["seq"] ?? 0, "timeoutMs": 1500, "quietMs": 100])
            check("wait_change_sees_toggle", (waited["changed"] as? Bool) == true, "\(waited)")
        }
        if let f = field, let fp = f["fp"] as? Json {
            let r = try onMain { try actReply(["hwnd": wid, "fingerprint": fp, "action": "set_value", "value": "hello namzu"]) }
            check("act_set_value", (r["done"] as? Bool) == true && (r["verified"] as? Bool) == true, "\(r)")
        }
        if let item = menuItem, let fp = item["fp"] as? Json {
            let r = try onMain { try snapshotReply(["hwnd": wid, "root": fp, "maxNodes": 50, "maxDepth": 3]) }
            let sub = ((r["nodes"] as? [Json]) ?? []).contains { ($0["name"] as? String) == "Make Plain Text" }
            check("menu_item_opens_by_root", sub, "nodes \((r["nodes"] as? [Json])?.count ?? 0)")
        }
    } catch let e as HelperError {
        check("selftest_aborted", false, "\(e.code): \(e.message)")
    } catch {
        check("selftest_aborted", false, "\(error)")
    }
    closeDemoWindow()
    return ["checks": results]
}

// MARK: - One-shot, virtual Dock application press

private struct PendingAppIcon {
    let token: String
    let path: String
    let bundleFileID: NSObject
    let pid: pid_t
    let element: AXUIElement
    let bounds: CGRect
    let point: CGPoint
    let inputRevision: UInt64
    let actionsOnly: Bool
    let escapes: Int
    let expires: TimeInterval
}

private let appIconLock = NSLock()
private var pendingAppIcon: PendingAppIcon?
private let appIconFailure = HelperError(code: "app_icon_unverified", message: "The application icon could not be verified. Nothing was pressed.")

private func appIconBundle(_ path: String) throws -> (String, NSObject) {
    guard path.hasPrefix("/"), !path.contains("\0") else { throw appIconFailure }
    let url = URL(fileURLWithPath: path).standardizedFileURL.resolvingSymlinksInPath()
    var directory: ObjCBool = false
    guard url.pathExtension.lowercased() == "app",
          FileManager.default.fileExists(atPath: url.path, isDirectory: &directory), directory.boolValue,
          url.path != ownBundlePath, Bundle(url: url) != nil,
          let identity = try url.resourceValues(forKeys: [.fileResourceIdentifierKey]).fileResourceIdentifier as? NSObject
          else { throw appIconFailure }
    return (url.path, identity)
}

private func inputClearForPress() -> Bool {
    guard let session = CGSessionCopyCurrentDictionary() as? [String: Any],
          session["kCGSSessionOnConsoleKey"] as? Bool == true,
          session["CGSSessionScreenIsLocked"] as? Bool != true else { return false }
    return !personHoldsInput()
}

/// Any other key the person has down. Only hardware reaches this state, so nothing the helper posts counts, and a
/// key it holds is left out in any case.
private func personHoldsKey() -> Bool {
    let own = inputOwner.codes
    // Modifiers and Caps Lock are read as flags.
    return (0..<128).contains { code in
        !(54...63).contains(code) && !own.contains(code) && CGEventSource.keyState(.hidSystemState, key: CGKeyCode(code))
    }
}

/// Escape, a mouse button or a modifier key is down.
private func personHoldsInput() -> Bool {
    CGEventSource.keyState(.combinedSessionState, key: CGKeyCode(53)) ||
        CGEventSource.buttonState(.hidSystemState, button: .left) ||
        CGEventSource.buttonState(.hidSystemState, button: .right) ||
        CGEventSource.buttonState(.hidSystemState, button: .center) || !personModifiers().isEmpty
}

private func appIconChildren(_ el: AXUIElement) throws -> [AXUIElement] {
    var value: CFTypeRef?
    let status = AXUIElementCopyAttributeValue(el, kAXChildrenAttribute as CFString, &value)
    if status == .noValue { return [] }
    guard status == .success, let children = value as? [AXUIElement] else { throw appIconFailure }
    return children
}

private func findAppIcon(_ path: String) throws -> (pid_t, AXUIElement, CGRect, CGPoint) {
    let docks = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.dock")
    guard docks.count == 1, let dock = docks.first, !dock.isTerminated else { throw appIconFailure }
    let pid = dock.processIdentifier
    let app = appElement(pid)
    var lists: [AXUIElement] = []
    var queue: [(AXUIElement, Int)] = [(app, 0)]
    var visited = 0
    while !queue.isEmpty {
        let (node, depth) = queue.removeFirst()
        visited += 1
        guard visited <= 512 else { throw appIconFailure }
        if cfString(attr(node, kAXRoleAttribute as String)) == "AXList" {
            lists.append(node)
            continue
        }
        guard depth < 4 else { throw appIconFailure }
        for child in try appIconChildren(node) { queue.append((child, depth + 1)) }
    }
    guard lists.count == 1 else { throw appIconFailure }
    var matches: [(AXUIElement, CGRect, CGPoint)] = []
    for item in try appIconChildren(lists[0]) {
        guard cfString(attr(item, kAXRoleAttribute as String)) == "AXDockItem",
              cfString(attr(item, kAXSubroleAttribute as String)) == "AXApplicationDockItem",
              let rawURL = attr(item, "AXURL"), CFGetTypeID(rawURL) == CFURLGetTypeID(),
              let url = rawURL as? URL, url.isFileURL,
              url.standardizedFileURL.path == path else { continue }
        guard cfBool(attr(item, kAXEnabledAttribute as String)) != false else { throw appIconFailure }
        var actions: CFArray?
        guard AXUIElementCopyActionNames(item, &actions) == .success,
              (actions as? [String])?.contains(kAXPressAction) == true,
              let origin = axPoint(attr(item, kAXPositionAttribute as String)),
              let size = axSize(attr(item, kAXSizeAttribute as String)), size.width > 0, size.height > 0 else { throw appIconFailure }
        let bounds = CGRect(origin: origin, size: size)
        guard [bounds.minX, bounds.minY, bounds.maxX, bounds.maxY].allSatisfy({ $0.isFinite }) else { throw appIconFailure }
        let point = CGPoint(x: bounds.midX, y: bounds.midY)
        let desktop = AXUIElementCreateSystemWide()
        AXUIElementSetMessagingTimeout(desktop, 0.2)
        var hit: AXUIElement?
        guard AXUIElementCopyElementAtPosition(desktop, Float(point.x), Float(point.y), &hit) == .success,
              let hit, CFEqual(hit, item) else { throw appIconFailure }
        matches.append((item, bounds, point))
    }
    guard matches.count == 1, let match = matches.first else { throw appIconFailure }
    return (pid, match.0, match.1, match.2)
}

func locateAppIconReply(_ req: Json) throws -> Json {
    appIconLock.lock(); defer { appIconLock.unlock() }
    pendingAppIcon = nil
    try requireAccessibility()
    guard let raw = req["path"] as? String, inputClearForPress() else { throw appIconFailure }
    let (path, bundleFileID) = try appIconBundle(raw)
    escapeWatcher.start()
    let pointerless = actionsOnly(req)
    let revision = inputRevision(actionsOnly: pointerless), escapes = escapeWatcher.count
    let (pid, element, bounds, point) = try findAppIcon(path)
    guard inputRevision(actionsOnly: pointerless) == revision, escapeWatcher.count == escapes,
          inputClearForPress() else { throw appIconFailure }
    let token = UUID().uuidString
    pendingAppIcon = PendingAppIcon(token: token, path: path, bundleFileID: bundleFileID, pid: pid, element: element,
        bounds: bounds, point: point, inputRevision: revision, actionsOnly: pointerless, escapes: escapes,
        expires: ProcessInfo.processInfo.systemUptime + 2)
    return ["x": point.x, "y": point.y, "revision": token]
}

func pressAppIconReply(_ req: Json) throws -> Json {
    appIconLock.lock(); defer { appIconLock.unlock() }
    let pending = pendingAppIcon
    pendingAppIcon = nil
    try requireAccessibility()
    guard let pending, let raw = req["path"] as? String, let token = req["revision"] as? String,
          let x = req["x"] as? NSNumber, let y = req["y"] as? NSNumber,
          CFGetTypeID(x) != CFBooleanGetTypeID(), CFGetTypeID(y) != CFBooleanGetTypeID(),
          token == pending.token, x.doubleValue == pending.point.x, y.doubleValue == pending.point.y,
          ProcessInfo.processInfo.systemUptime < pending.expires, raw == pending.path,
          inputRevision(actionsOnly: pending.actionsOnly) == pending.inputRevision,
          escapeWatcher.count == pending.escapes,
          inputClearForPress() else { throw appIconFailure }
    let (pid, element, bounds, point) = try findAppIcon(pending.path)
    let (path, bundleFileID) = try appIconBundle(raw)
    guard path == pending.path, pending.bundleFileID.isEqual(bundleFileID),
          pid == pending.pid, CFEqual(element, pending.element), bounds == pending.bounds, point == pending.point,
          ProcessInfo.processInfo.systemUptime < pending.expires,
          inputRevision(actionsOnly: pending.actionsOnly) == pending.inputRevision,
          escapeWatcher.count == pending.escapes, inputClearForPress() else { throw appIconFailure }
    AXUIElementSetMessagingTimeout(pending.element, 2.0)
    inputOwner.accepted {
        ProcessInfo.processInfo.systemUptime < pending.expires && escapeWatcher.count == pending.escapes
            && inputRevision(actionsOnly: pending.actionsOnly) == pending.inputRevision
    }
    let pressed: AXError
    do { pressed = try perform(pending.element, kAXPressAction) } catch { throw appIconFailure }
    guard pressed == .success else {
        throw HelperError(code: "pointer_delivery_unknown", message: "Check the application before any further action.")
    }
    return ["done": true, "x": point.x, "y": point.y]
}

// MARK: - One reviewed literal at the visible Terminal message prompt

private let draftRefusal = HelperError(code: "terminal_draft_unverified",
    message: "The focused message prompt or reviewed draft could not be verified.")
private let promptRefusal = HelperError(code: "terminal_prompt_unverified",
    message: "The active line could not be verified as a message prompt.")
private let rowRefusal = HelperError(code: "terminal_row_mismatch",
    message: "The target is outside the current insertion row.")
private let draftBadRequest = HelperError(code: "bad_request",
    message: "A single line of plain draft text and a current target are required.")

private func draftNumber(_ raw: Any?) -> Double? {
    guard let n = raw as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(),
          n.doubleValue.isFinite, abs(n.doubleValue) <= 131072 else { return nil }
    return n.doubleValue
}

private func draftPrefixAllowed(_ text: String) -> Bool {
    guard let first = text.unicodeScalars.first(where: { !$0.properties.isWhitespace }) else { return false }
    return !"!/#@?$>-`".unicodeScalars.contains(first)
}

private func validDraftText(_ text: String) -> Bool {
    guard text.utf16.count <= 240, draftPrefixAllowed(text) else { return false }
    return text.unicodeScalars.allSatisfy { scalar in
        if scalar.properties.isWhitespace && scalar != " " { return false }
        switch scalar.properties.generalCategory {
        case .control, .format, .unassigned, .privateUse, .surrogate, .lineSeparator, .paragraphSeparator:
            return false
        default: return !scalar.properties.isDefaultIgnorableCodePoint
        }
    }
}

private func textMatches(_ text: String, _ pattern: String) -> Bool {
    text.range(of: pattern, options: [.regularExpression, .caseInsensitive]) != nil
}

private func blankText(_ text: String) -> Bool { text.trimmingCharacters(in: .whitespaces).isEmpty }

/// A drawn frame: box or block characters and padding, nothing else.
private func borderText(_ text: String) -> Bool {
    !blankText(text) && text.unicodeScalars.allSatisfy {
        $0.properties.isWhitespace || (0x2500...0x259F).contains($0.value)
    }
}

// Every divider occupies one UTF-16 unit, so AX offsets need no conversion.
private let paneDividers: Set<unichar> = Set("│┃║┆┇┊┋╎╏▏▕".utf16)

/// The part of one visible row between drawn vertical dividers. A single text
/// control can show a sidebar, output and an editor side by side.
private struct DraftPane {
    let row: NSRange
    let range: NSRange
    let ordinal: Int
    let count: Int

    init?(_ text: NSString, at index: Int, ordinal wanted: Int? = nil) {
        guard index >= 0, index <= text.length else { return nil }
        let line = text.lineRange(for: NSRange(location: index, length: 0))
        var end = NSMaxRange(line)
        while end > line.location, let unit = UnicodeScalar(text.character(at: end - 1)),
              CharacterSet.newlines.contains(unit) { end -= 1 }
        guard index <= end else { return nil }
        let cuts = (line.location..<end).filter { paneDividers.contains(text.character(at: $0)) }
        let chosen = wanted ?? cuts.filter { $0 < index }.count
        guard chosen >= 0, chosen <= cuts.count else { return nil }
        let first = chosen == 0 ? line.location : cuts[chosen - 1] + 1
        let last = chosen == cuts.count ? end : cuts[chosen]
        row = line
        range = NSRange(location: first, length: last - first)
        ordinal = chosen
        count = cuts.count + 1
    }
}

private func adjacentRow(_ text: NSString, _ row: NSRange, below: Bool) -> NSRange? {
    let index = below ? NSMaxRange(row) : row.location - 1
    guard index >= 0, index < text.length else { return nil }
    return text.lineRange(for: NSRange(location: index, length: 0))
}

/// Nearby rows of the same pane, nearest first. A row that does not have this
/// pane, such as a frame or a full-width line, is nil.
private func paneRows(_ text: NSString, from pane: DraftPane, below: Bool, limit: Int) -> [String?] {
    var rows: [String?] = []
    var row = pane.row
    while rows.count < limit, let next = adjacentRow(text, row, below: below) {
        rows.append(DraftPane(text, at: next.location, ordinal: pane.ordinal).map { text.substring(with: $0.range) })
        row = next
    }
    return rows
}

/// A wrapped draft covers several rows. Unbroken text in the same pane is one
/// target. A blank row or a frame ends it.
private func draftRowsJoined(_ text: NSString, _ a: DraftPane, _ b: DraftPane) -> Bool {
    guard a.ordinal == b.ordinal else { return false }
    let top = a.row.location <= b.row.location ? a : b
    let bottom = a.row.location <= b.row.location ? b : a
    var row = top.row
    for _ in 0..<8 {
        guard let pane = DraftPane(text, at: row.location, ordinal: top.ordinal) else { return false }
        let body = text.substring(with: pane.range)
        guard !blankText(body), !borderText(body) else { return false }
        if row.location == bottom.row.location { return true }
        guard let next = adjacentRow(text, row, below: true) else { return false }
        row = next
    }
    return false
}

/// UTF-16 width of a short leading symbol and one separator, whatever the symbol is.
private func markerWidth(_ body: String) -> Int {
    let found = (body as NSString).range(of: #"^\s*[^\p{L}\p{N}\s]{1,2}\s"#, options: .regularExpression)
    return found.location == NSNotFound ? 0 : found.length
}

/// Nothing here recognizes an editor, and nothing here reads a word in any language: each check is the shape
/// of the row. A row is vetoed when it looks like an echoed secret, a program's own line prompt, a command
/// line, a numbered or marked menu or a pager. A secret prompt that echoes nothing is the system's secure input,
/// which every press and every insertion checks. A row that passes still requires a person to review the exact
/// text before it is inserted.
private func draftRow(_ visible: String, caret: Int, command: Bool = true) -> DraftPane? {
    let text = visible as NSString
    guard let pane = DraftPane(text, at: caret) else { return nil }
    let body = text.substring(with: pane.range)
    let before = text.substring(with: NSRange(location: pane.range.location, length: caret - pane.range.location))
    let content = body.trimmingCharacters(in: .whitespaces)
    // Masked characters after a label are a secret being echoed.
    guard !textMatches(before, #"[:：]\s*[*•●◦]+\s*$"#), !borderText(body) else { return nil }
    guard command else { return pane }

    let below = paneRows(text, from: pane, below: true, limit: 12)
    if content.isEmpty {
        // A hidden cursor can rest on any blank row. Require a drawn field.
        let above = paneRows(text, from: pane, below: false, limit: 1)
        let framed = (pane.ordinal > 0 && pane.ordinal < pane.count - 1) ||
            [above, below].contains { rows in rows.prefix(1).contains { $0.map(borderText) ?? true } }
        return framed ? pane : nil
    }
    let marker = markerWidth(body)
    guard caret - pane.range.location >= marker else { return nil }
    // Without a message marker, a row that ends in a colon before the caret is a program's own question
    // waiting for a line, such as a name or a passphrase.
    guard marker > 0 || !textMatches(before, #"[:：]\s*$"#) else { return nil }
    let rest = (body as NSString).substring(from: marker).trimmingCharacters(in: .whitespaces)

    let shell = [#"(?:^|\s)[$%#](?:\s|$)"#,
                 #"^\s*\S*[@~/\\:\])]\S*(?:\s\S+)?\s?(?<!\d)[$%#](?:\s|$)"#,
                 // One word, a version or not, then the sign, as a shell names itself.
                 #"^\s*-?\p{L}[\p{L}\p{N}._-]{0,15}[$%#](?:\s|$)"#,
                 #"\S [❯➜λ>](?:\s|$)"#,
                 #"^\s*\S+>(?:\s|$)"#,
                 // A drive path, after a shell's own word or not, can contain spaces.
                 #"^\s*(?:\([^)]*\)\s*)?(?:\S+\s)?[A-Z]:\\[^>]*>(?:\s|$)"#]
    guard !shell.contains(where: { textMatches(before, $0) }) else { return nil }
    let choice = #"^(?:\p{Nd}{1,4}[.)](?:\s|$)|\[[^\]]{1,12}\]|\([^)]{1,12}\)|[○●◉☐☑▶▸›❯])"#
    // A leading command, search or shell-mode sign, or a pager's status, is not a message marker. Only
    // two short alternatives in brackets veto, so placeholders such as (shift/enter) pass.
    guard !textMatches(content, #"^(?:[!/?:]|\(\p{Lu}+\)$|--)"#),
          rest.isEmpty || (draftPrefixAllowed(rest) && !textMatches(rest, choice) &&
              !textMatches(rest, #"[\[(]\s*\p{L}{1,4}\s*/\s*\p{L}{1,4}\s*[\])]"#) &&
              !rest.allSatisfy({ "•*●◦".contains($0) })) else { return nil }

    // Options beside this row make it a menu, even when this one is unnumbered.
    // Output in another pane or above a break is not part of the target.
    let above = paneRows(text, from: pane, below: false, limit: 6)
    let joined = above.prefix { $0.map { !blankText($0) && !borderText($0) } ?? false }.compactMap { $0 }
    let nearby = joined + below.compactMap { $0 }
    let option = #"^\s*(?:[❯›>]\s*)?(?:\p{Nd}{1,2}[.)](?:\s|$)|\[[ xX*]?\]|\([ xX*]?\)|[○◉☐☑])"#
    guard !([content] + nearby).contains(where: { textMatches($0, option) }) else { return nil }
    return pane
}

private func draftLine(_ text: NSString, _ pane: DraftPane) -> Int {
    text.substring(to: pane.row.location).utf16.filter { $0 == 10 }.count
}

/// Only the exact literal directly before the caret confirms delivery. A draft
/// that the editor wrapped or reformatted stays unverified.
private func draftDelivered(_ text: NSString, caret: Int, literal: String) -> Bool {
    guard let pane = DraftPane(text, at: caret) else { return false }
    let before = text.substring(with: NSRange(location: pane.range.location, length: caret - pane.range.location))
    return Data(before.utf8).suffix(literal.utf8.count).elementsEqual(literal.utf8)
}

private func draftRange(_ value: CFTypeRef?) -> CFRange? {
    var range = CFRange()
    guard let value, CFGetTypeID(value) == AXValueGetTypeID(),
          AXValueGetValue(value as! AXValue, .cfRange, &range),
          range.location >= 0, range.length >= 0, range.length <= 65536,
          range.location <= Int.max - range.length else { return nil }
    return range
}

private struct DraftContext: Equatable {
    /// Where the caret is now. Output elsewhere can shift this offset without
    /// changing the target, so it is read again before each use.
    let caret: Int
    let pane: DraftPane
    let line: Int
    let column: Int
    let digest: SHA256.Digest
    let boundary: DraftBoundary?

    init?(_ visible: String, start: Int, insertion: Int, command: Bool = true) {
        guard insertion >= start, let pane = draftRow(visible, caret: insertion - start, command: command)
        else { return nil }
        let text = visible as NSString
        self.pane = pane
        caret = insertion
        line = draftLine(text, pane)
        column = insertion - start - pane.range.location
        let body = text.substring(with: pane.range) as NSString
        digest = SHA256.hash(data: Data((body as String).utf8))
        // A leading symbol and the padding drawn to the edge are outside the
        // draft. A placeholder cannot be told from text, so it is not an end.
        let marker = command ? markerWidth(body as String) : 0
        guard column >= marker else { return nil }
        let before = body.substring(with: NSRange(location: marker, length: column - marker))
        let after = body.substring(from: column)
        boundary = DraftBoundary(before + (blankText(after) ? "" : after), caret: column - marker)
    }

    /// Bind to the caret's own row. Progress and output in other rows or panes
    /// must not cancel an edit, and must not authorize one either.
    static func == (a: DraftContext, b: DraftContext) -> Bool {
        a.line == b.line && a.column == b.column && a.pane.ordinal == b.pane.ordinal && a.digest == b.digest
    }
}

private struct DraftSurface {
    let entry: WindowEntry
    let launched: Double
    let element: AXUIElement
    let point: CGPoint
    let scale: Double
    /// The app draws this text itself and offers no settable value. Every
    /// insertion needs a review, because editability cannot be proven.
    var drawn = false
    /// The drawn text belongs to a terminal, which can also be a shell or menu.
    var command = false
    /// The field was found around the hit. Not part of the identity: the hit can
    /// change between the field and its text while the field stays the same.
    var enclosed = false

    func matches(_ other: DraftSurface) -> Bool {
        // A terminal program can animate its title. The window and element identify it.
        entry.id == other.entry.id && entry.pid == other.entry.pid && launched == other.launched &&
        drawn == other.drawn && command == other.command &&
        entry.bounds == other.entry.bounds && (command || entry.title.utf8.elementsEqual(other.entry.title.utf8)) &&
        CFEqual(element, other.element) && point == other.point && scale == other.scale
    }
}

private func draftSurface(_ point: CGPoint, requireFocus: Bool = true) throws -> DraftSurface {
    guard CGPreflightScreenCaptureAccess() else { throw draftRefusal.because("capture_denied") }
    guard AXIsProcessTrusted() else { throw draftRefusal.because("accessibility") }
    guard inputClearForPress() else { throw draftRefusal.because("input_held") }
    guard let entry = listWindowEntries().first(where: { $0.bounds.contains(point) })
    else { throw draftRefusal.because("no_window") }
    guard !requireFocus || isVerifiedKeyboardWindow(entry.id, entry.pid) else { throw draftRefusal.because("not_focused") }
    guard onMain({ !IsSecureEventInputEnabled() }) else { throw draftRefusal.because("secure_input") }
    guard onMain({
        guard let app = NSRunningApplication(processIdentifier: entry.pid) else { return false }
        return (!requireFocus || app.isActive) && app.bundleIdentifier == "com.apple.Terminal" &&
            app.executableURL?.path == "/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal"
    }) else { throw draftRefusal.because("not_terminal") }
    let launch = procInfo.start(entry.pid)
    let app = appElement(entry.pid)
    let desktop = AXUIElementCreateSystemWide()
    AXUIElementSetMessagingTimeout(desktop, 0.2)
    var hit: AXUIElement?
    var pid: pid_t = 0
    guard launch > 0 else { throw draftRefusal.because("process") }
    guard AXUIElementCopyElementAtPosition(desktop, Float(point.x), Float(point.y), &hit) == .success, let node = hit
    else { throw draftRefusal.because("hit_failed") }
    guard AXUIElementGetPid(node, &pid) == .success, pid == entry.pid else { throw draftRefusal.because("hit_other_pid") }
    guard nativeWindowId(node) == entry.id else { throw draftRefusal.because("hit_other_window") }
    guard cfString(attr(node, "AXRole")) == "AXTextArea" else { throw draftRefusal.because("hit_not_field") }
    guard cfString(attr(node, "AXSubrole")) != "AXSecureTextField" else { throw draftRefusal.because("secure_field") }
    guard cfBool(attr(node, "AXEnabled")) != false, cfBool(attr(node, "AXHidden")) != true
    else { throw draftRefusal.because("field_state") }
    guard !requireFocus || attr(app, "AXFocusedUIElement").map({ CFEqual($0, node) }) == true
    else { throw draftRefusal.because("not_focused") }
    guard let window = attr(node, "AXWindow"), nativeWindowId(window) == entry.id
    else { throw draftRefusal.because("hit_other_window") }
    guard cfBool(attr(window as! AXUIElement, "AXModal")) != true else { throw draftRefusal.because("modal") }
    return DraftSurface(entry: entry, launched: launch, element: node, point: point, scale: mainScale(),
                        drawn: true, command: true)
}

private func draftCaret(_ node: AXUIElement) throws -> Int {
    guard let selected = draftRange(attr(node, "AXSelectedTextRange")) else { throw draftRefusal.because("caret") }
    guard selected.length == 0, (cfString(attr(node, "AXSelectedText")) ?? "").isEmpty
    else { throw draftRefusal.because("selection") }
    return selected.location
}

private func visibleDraft(_ surface: DraftSurface) throws -> (text: NSString, start: Int) {
    let node = surface.element
    if var visible = draftRange(attr(node, "AXVisibleCharacterRange")), visible.length > 0,
       let key = AXValueCreate(.cfRange, &visible),
       let text = cfString(valueFor(node, "AXStringForRange", key)), text.utf16.count == visible.length {
        return (text as NSString, visible.location)
    }
    // A custom text view may expose its value without a visible range. A
    // terminal's complete scrollback is not what the person can see.
    guard !surface.command, let text = cfString(attr(node, "AXValue")), text.utf16.count <= 65536
    else { throw draftRefusal.because("visible_text") }
    return (text as NSString, 0)
}

/// On-screen bounds of one pane row. The outer panes reach the control's edge
/// even if the app did not pad the row with spaces.
private func draftRowBox(_ surface: DraftSurface, _ pane: DraftPane, start: Int) -> CGRect? {
    let node = surface.element
    var range = CFRange(location: start + pane.range.location, length: pane.range.length)
    var box = CGRect.zero
    guard pane.range.length > 0, let key = AXValueCreate(.cfRange, &range),
          let value = valueFor(node, "AXBoundsForRange", key), CFGetTypeID(value) == AXValueGetTypeID(),
          AXValueGetValue(value as! AXValue, .cgRect, &box), box.height > 0,
          let origin = axPoint(attr(node, "AXPosition")), let size = axSize(attr(node, "AXSize")) else { return nil }
    let left = pane.ordinal == 0 ? origin.x : box.minX
    let right = pane.ordinal == pane.count - 1 ? origin.x + size.width : box.maxX
    return CGRect(x: left, y: box.minY, width: max(0, right - left), height: box.height)
}

private func draftPaneAtPoint(_ surface: DraftSurface, _ text: NSString, start: Int) -> DraftPane? {
    var point = surface.point
    guard let key = AXValueCreate(.cgPoint, &point),
          let hit = draftRange(valueFor(surface.element, "AXRangeForPosition", key)) else { return nil }
    return DraftPane(text, at: hit.location - start)
}

/// The caret decides where text goes. The proposed point must be in the same
/// pane, on the caret's row or on another row of the same unbroken draft.
private func draftAimed(_ surface: DraftSurface, _ context: DraftContext, _ text: NSString, start: Int) -> Bool {
    if let box = draftRowBox(surface, context.pane, start: start), box.contains(surface.point) { return true }
    guard let target = draftPaneAtPoint(surface, text, start: start) else { return false }
    if target.row.location == context.pane.row.location { return target.ordinal == context.pane.ordinal }
    guard let box = draftRowBox(surface, target, start: start), box.contains(surface.point) else { return false }
    return draftRowsJoined(text, target, context.pane)
}

private func draftContext(_ surface: DraftSurface) throws -> DraftContext {
    // A program can move the caret while it repaints. Read again briefly for
    // one consistent observation. Nothing is ever delivered in this loop.
    var refusal = draftRefusal.because("visible_text")
    for attempt in 0..<4 {
        if attempt > 0 { Thread.sleep(forTimeInterval: 0.016) }
        let caret = try draftCaret(surface.element)
        guard let (text, start) = try? visibleDraft(surface) else { refusal = draftRefusal.because("visible_text"); continue }
        guard try draftCaret(surface.element) == caret else { refusal = draftRefusal.because("caret_moved"); continue }
        guard let context = DraftContext(text as String, start: start, insertion: caret, command: surface.command)
        else { refusal = promptRefusal.because("prompt_row"); continue }
        guard !surface.command || draftAimed(surface, context, text, start: start)
        else { refusal = rowRefusal.because("aim_row"); continue }
        return context
    }
    throw refusal
}

private struct TerminalDraft {
    let token = UUID().uuidString
    let expires = ProcessInfo.processInfo.systemUptime + 20
    let wallExpiry = Date().addingTimeInterval(20)
    let surface: DraftSurface
    let context: DraftContext
    let literal: Data
    let escapes: Int
    /// Nil for the original Terminal request, which names no app.
    var app: String? = nil

    func current(uptime: TimeInterval = ProcessInfo.processInfo.systemUptime, now: Date = Date()) -> Bool {
        uptime < expires && now < wallExpiry
    }
}

private func isAppleTerminal(_ pid: pid_t) -> Bool {
    onMain { NSRunningApplication(processIdentifier: pid)?.bundleIdentifier == "com.apple.Terminal" }
}

/// The focused drawn editor for a reviewed insertion, re-read in full each time.
private func reviewedSurface(_ app: String?, at point: CGPoint) throws -> DraftSurface {
    guard let app else { return try draftSurface(point) }
    let entry = try draftWindow(app, at: point)
    // The Terminal app has a grant of its own, which a named app never stands in for.
    guard !isAppleTerminal(entry.pid) else { throw draftRefusal.because("terminal_app") }
    return try draftFieldSurface(entry, at: point, drawn: true)
}

private let draftLock = NSLock()
private var pendingDraft: TerminalDraft?

private func prepareTerminalDraft(_ req: Json) throws -> Json {
    guard draftLock.try() else { throw draftRefusal.because("busy") }
    defer { draftLock.unlock() }
    pendingDraft = nil
    var input = req
    guard let text = input.removeValue(forKey: "text") as? String, validDraftText(text) else { throw draftBadRequest }
    let app = req["app"] as? String
    if req["app"] == nil { input["app"] = "Terminal" }
    let (_, x, y) = try draftPointRequest(input)
    try requireAccessibility()
    escapeWatcher.start()
    let revision = physicalInputRevision(), escapes = escapeWatcher.count, scale = mainScale()
    let point = CGPoint(x: x / scale, y: y / scale)
    let surface = try reviewedSurface(app, at: point)
    let context = try draftContext(surface)
    guard surface.scale == scale, revision == physicalInputRevision(), escapes == escapeWatcher.count
    else { throw draftRefusal.because("input_changed") }
    let grant = TerminalDraft(surface: surface, context: context, literal: Data(text.utf8), escapes: escapes, app: app)
    pendingDraft = grant
    let token = grant.token
    DispatchQueue.global().asyncAfter(deadline: .now() + 20) {
        draftLock.lock(); defer { draftLock.unlock() }
        if pendingDraft?.token == token { pendingDraft = nil }
    }
    return ["token": token, "hwnd": surface.entry.id, "pid": Int(surface.entry.pid),
            "x": point.x, "y": point.y, "app": app == nil ? "Terminal" : surface.entry.owner]
}

/// Consume before validation. Neither a bad request nor an uncertain post can
/// reuse a successful review. Approval itself may have changed the HID counters.
private func consumeDraft(_ req: Json) throws -> (TerminalDraft, String) {
    let grant = pendingDraft
    pendingDraft = nil
    guard Set(req.keys).isSubset(of: ["cmd", "id", "version", "token", "text"]),
          draftNumber(req["version"]) == 1, let token = req["token"] as? String,
          UUID(uuidString: token) != nil, let text = req["text"] as? String, validDraftText(text)
    else { throw draftBadRequest }
    guard let grant, grant.token == token, grant.current(), grant.literal.elementsEqual(text.utf8)
    else { throw draftRefusal.because("grant") }
    return (grant, text)
}

private func insertTerminalDraft(_ req: Json) throws -> Json {
    guard draftLock.try() else { throw draftRefusal.because("busy") }
    defer { draftLock.unlock() }
    let (grant, text) = try consumeDraft(req)
    try requireAccessibility()
    let revision = physicalInputRevision()
    let surface = grant.surface
    let units = Array(text.utf16)
    // One Unicode event pair. Never split, submit, paste, activate or retry.
    let events = try [true, false].map { down -> CGEvent in
        guard let event = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: down)
        else { throw draftRefusal.because("event") }
        event.flags = []
        event.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
        var count = 0, actual = [UniChar](repeating: 0, count: units.count)
        event.keyboardGetUnicodeString(maxStringLength: actual.count, actualStringLength: &count, unicodeString: &actual)
        guard count == units.count, actual == units else { throw draftRefusal.because("event") }
        return event
    }
    func unchanged() -> Bool {
        grant.current() && grant.escapes == escapeWatcher.count && inputClearForPress() &&
        onMain { !IsSecureEventInputEnabled() } && physicalInputRevision() == revision
    }
    // Secure input, the person's own input and the reviewed row are checked again right before the text.
    guard surface.matches(try reviewedSurface(grant.app, at: surface.point))
    else { throw draftRefusal.because("surface_changed") }
    let context = try draftContext(surface)
    guard grant.context == context else { throw draftRefusal.because("prompt_changed") }
    guard surface.matches(try reviewedSurface(grant.app, at: surface.point))
    else { throw draftRefusal.because("surface_changed") }
    guard try draftCaret(surface.element) == context.caret else { throw draftRefusal.because("caret_moved") }
    guard unchanged() else { throw draftRefusal.because("input_changed") }
    inputOwner.accepted {
        grant.current() && grant.escapes == escapeWatcher.count && physicalInputRevision() == revision
    }
    snapshots.invalidate(surface.entry.id)
    guard inputOwner.down(events[0], release: events[1], to: surface.entry.pid) else { throw draftRefusal.because("event") }
    inputOwner.up(events[1])
    // After a post, failures are uncertain. Only a caret that moved within the
    // pane, with the literal directly before it, can confirm the draft. The app
    // may need several frames to draw it. Never post the text again.
    func delivered() -> Bool {
        guard let caret = try? draftCaret(surface.element), let (seen, start) = try? visibleDraft(surface),
              (try? draftCaret(surface.element)) == caret, let pane = DraftPane(seen, at: caret - start),
              pane.ordinal == context.pane.ordinal,
              draftLine(seen, pane) != context.line || caret - start - pane.range.location != context.column
        else { return false }
        return draftDelivered(seen, caret: caret - start, literal: text)
    }
    let deadline = ProcessInfo.processInfo.systemUptime + 0.45
    var confirmed = delivered()
    while !confirmed, unchanged(), ProcessInfo.processInfo.systemUptime < deadline {
        Thread.sleep(forTimeInterval: 0.016)
        confirmed = delivered()
    }
    guard confirmed, unchanged(), let current = try? reviewedSurface(grant.app, at: surface.point),
          surface.matches(current), unchanged() else { return ["done": true, "verified": false] }
    return ["done": true, "verified": true]
}

// MARK: - Read-only spoken draft boundaries

private let boundaryRefusal = HelperError(code: "draft_boundary_unverified",
    message: "The focused draft field or insertion point could not be verified.")
/// The window at the point belongs to another app than the one the model named. Nothing was pressed, and no
/// other window may stand in for it.
private let draftOwnerMismatch = HelperError(code: "draft_owner_mismatch",
    message: "The window at this point belongs to an app other than the one named.", check: "owner_name")

private struct DraftBoundary: Equatable {
    let atEnd: Bool
    let category: String

    init?(_ text: String, caret: Int) {
        // AX ranges count UTF-16 units. Never treat a partial surrogate pair or
        // grapheme cluster as the character beside an insertion point.
        let units = text.utf16
        guard caret >= 0, caret <= units.count,
              let index = units.index(units.startIndex, offsetBy: caret).samePosition(in: text) else { return nil }
        atEnd = index == text.endIndex
        guard let previous = text[..<index].last, let base = previous.unicodeScalars.first else {
            category = "empty"
            return
        }
        // Match the base of accented letters and Indic clusters. Avoid automatic
        // spaces in scripts where words normally run together.
        let spaced = #"[\p{Latin}\p{Greek}\p{Cyrillic}\p{Hebrew}\p{Arabic}\p{Devanagari}\p{Bengali}\p{Gurmukhi}\p{Gujarati}\p{Oriya}\p{Tamil}\p{Telugu}\p{Kannada}\p{Malayalam}\p{Sinhala}]"#
        if previous.isWhitespace {
            category = "space"
        } else if base.properties.generalCategory == .decimalNumber ||
                    (base.properties.isAlphabetic && String(base).range(of: spaced, options: .regularExpression) != nil) {
            category = "word"
        } else if base.properties.generalCategory == .closePunctuation ||
                    base.properties.generalCategory == .finalPunctuation ||
                    ".,;:!?…،؛؟۔।॥".contains(previous) {
            category = "punctuation"
        } else {
            category = "other"
        }
    }

    func reply(surface: DraftSurface, role: String, identifier: String, bounds: CGRect,
               caret: Int, text: SHA256.Digest, visibleStart: Int = 0) throws -> Json {
        let entry = surface.entry
        // Stable across helper processes. No AX pointers, locale-dependent
        // formatting or retained field contents. Encode field boundaries too.
        var identity = [String(entry.pid), String(surface.launched.bitPattern), entry.owner,
                        String(entry.id), surface.command ? "" : entry.title, role, identifier,
                        String(caret), String(visibleStart)]
        for rect in [entry.bounds, bounds] {
            identity += [rect.origin.x, rect.origin.y, rect.width, rect.height].map { String($0.bitPattern) }
        }
        var hash = SHA256()
        hash.update(data: try JSONEncoder().encode(identity))
        text.withUnsafeBytes { hash.update(bufferPointer: $0) }
        let stamp = hash.finalize().map { String(format: "%02x", $0) }.joined()
        return ["atEnd": atEnd, "boundary": category, "stamp": stamp]
    }
}

private let draftFieldRoles: Set<String> = ["AXTextArea", "AXTextField", "AXSearchField"]
/// What a secure text field, such as a password, reports as its role or subrole.
private let draftSecureKinds: Set<String> = ["AXSecureTextField"]
/// The roles and subroles of a sheet or a dialog, the system's own included.
private let draftDialogKinds: Set<String> = ["AXSheet", "AXDialog", "AXSystemDialog"]

/// What one control between a draft field and its window says against typing there, by what it is and never
/// by what it is called: nil when nothing does, or the check that refuses. `strict` adds a modal control, a
/// sheet and a dialog, which a click, a reviewed insertion and a clear never reach.
func draftChainRefusal(role: String?, subrole: String?, enabled: Bool?, hidden: Bool?, protected: Bool?,
                       modal: Bool?, strict: Bool) -> String? {
    guard let role else { return "chain" }
    let kinds = [role, subrole].compactMap { $0 }
    guard enabled != false, hidden != true else { return "field_state" }
    guard protected != true else { return "protected" }
    guard !kinds.contains(where: draftSecureKinds.contains) else { return "secure_field" }
    guard strict else { return nil }
    guard modal != true else { return "modal" }
    guard !kinds.contains(where: draftDialogKinds.contains) else { return "dialog" }
    return nil
}

/// What one control between the hit and its text field reports. Anything that
/// could not be read stays nil and is refused where it matters.
private struct DraftContent {
    var role: String?
    var subrole: String? = nil
    var enabled: Bool? = nil
    var hidden: Bool? = nil
    var protected: Bool? = nil
    var modal: Bool? = nil
    var popup: Bool? = nil
    var linked = false
    /// Nil when the actions could not be read.
    var actions: [String]? = []
    var bounds: CGRect?
    /// The process and both window references match the original window.
    var owned = true

    var isField: Bool { role.map(draftFieldRoles.contains) == true }

    /// Required of the field and of every control inside it.
    func eligible(at point: CGPoint) -> Bool {
        guard owned, role != nil, let bounds, bounds.width > 0, bounds.height > 0,
              [bounds.minX, bounds.minY, bounds.maxX, bounds.maxY].allSatisfy(\.isFinite), bounds.contains(point)
        else { return false }
        // A secure field, a sheet or a dialog is refused by what it is, never by what it is called.
        return draftChainRefusal(role: role, subrole: subrole, enabled: enabled, hidden: hidden, protected: protected,
                                 modal: modal, strict: true) == nil
    }

    /// Text and layout only. A control with its own behavior is never passed
    /// through, so a click meant for it cannot become a click in the editor.
    var passive: Bool {
        guard !linked, popup != true, let role, let actions,
              actions.allSatisfy({ $0 == "AXShowMenu" || $0 == "AXScrollToVisible" }) else { return false }
        let kind = subrole ?? ""
        if role == "AXList" { return kind == "AXContentList" }
        return ["AXStaticText", "AXGroup", "AXHeading"].contains(role) &&
            (["", "AXUnknown", "AXEmptyGroup"].contains(kind) || kind.hasSuffix("StyleGroup"))
    }
}

/// The first text field around the hit. Only parents are read, never siblings
/// or children. The first control that is not plain content ends the search.
private func enclosingDraftField<Node>(_ leaf: Node, at point: CGPoint, same: (Node, Node) -> Bool,
                                       read: (Node) -> (content: DraftContent, parent: Node?)) -> Node? {
    var node = leaf
    var seen: [Node] = []
    for _ in 0..<16 {
        guard !seen.contains(where: { same($0, node) }) else { return nil }
        let (content, parent) = read(node)
        guard content.eligible(at: point) else { return nil }
        if content.isField { return node }
        guard content.passive, let parent else { return nil }
        seen.append(node)
        node = parent
    }
    return nil
}

private func enclosingDraftField(_ leaf: AXUIElement, in entry: WindowEntry, at point: CGPoint) -> AXUIElement? {
    var ax = AXRead()
    return enclosingDraftField(leaf, at: point, same: { CFEqual($0, $1) }, read: { node in
        var pid: pid_t = 0
        guard AXUIElementGetPid(node, &pid) == .success, pid == entry.pid, nativeWindowId(node) == entry.id
        else { return (DraftContent(role: nil, bounds: nil, owned: false), nil) }
        // Only what a control is, never what it is called or what it holds.
        let v = ax.attributes(node, ["AXRole", "AXSubrole", "AXEnabled", "AXHidden", "AXProtectedContent", "AXModal",
                                     "AXHasPopup", "AXURL", "AXPosition", "AXSize", "AXWindow", "AXParent"])
        var raw: CFArray?
        let status = AXUIElementCopyActionNames(node, &raw)
        var actions: [String]?
        if status == .success { actions = raw as? [String] } else if status == .noValue { actions = [] }
        var bounds: CGRect?
        if let origin = axPoint(v[8]), let size = axSize(v[9]) { bounds = CGRect(origin: origin, size: size) }
        var parent: AXUIElement?
        if let value = v[11], CFGetTypeID(value) == AXUIElementGetTypeID() { parent = (value as! AXUIElement) }
        let content = DraftContent(
            role: cfString(v[0]), subrole: cfString(v[1]),
            enabled: cfBool(v[2]), hidden: cfBool(v[3]), protected: cfBool(v[4]), modal: cfBool(v[5]),
            popup: cfBool(v[6]), linked: v[7] != nil, actions: actions, bounds: bounds,
            owned: nativeWindowId(v[10]) == entry.id)
        return (content, parent)
    })
}

/// A field found through its content must not itself sit in another field or in
/// a control that a click would activate.
private func draftEnclosureAllowed(role: String?, subrole: String?) -> Bool {
    guard let role, subrole != "AXApplicationAlertDialog" else { return false }
    return !draftFieldRoles.contains(role) &&
        !["AXLink", "AXButton", "AXMenuButton", "AXPopUpButton", "AXCheckBox", "AXRadioButton",
          "AXMenu", "AXMenuItem", "AXMenuBar", "AXMenuBarItem"].contains(role)
}

private func draftFieldSurface(_ entry: WindowEntry, at point: CGPoint, clearing: Bool = false,
                               requireFocus: Bool = true, drawn: Bool = false) throws -> DraftSurface {
    let desktop = AXUIElementCreateSystemWide()
    AXUIElementSetMessagingTimeout(desktop, 0.2)
    var hit: AXUIElement?
    var pid: pid_t = 0
    let launch = procInfo.start(entry.pid)
    guard launch > 0 else { throw boundaryRefusal.because("process") }
    guard !requireFocus || isVerifiedKeyboardWindow(entry.id, entry.pid) else { throw boundaryRefusal.because("not_focused") }
    guard AXUIElementCopyElementAtPosition(desktop, Float(point.x), Float(point.y), &hit) == .success, let leaf = hit
    else { throw boundaryRefusal.because("hit_failed") }
    // A rich editor can report a paragraph inside the field as the hit. Only
    // a reviewed insertion may use the field around it.
    let around = drawn && !clearing && cfString(attr(leaf, "AXRole")).map(draftFieldRoles.contains) != true
    guard let node = around ? enclosingDraftField(leaf, in: entry, at: point) : leaf
    else { throw boundaryRefusal.because("hit_not_field") }
    guard AXUIElementGetPid(node, &pid) == .success, pid == entry.pid else { throw boundaryRefusal.because("hit_other_pid") }
    guard nativeWindowId(node) == entry.id, let window = attr(node, "AXWindow"), nativeWindowId(window) == entry.id
    else { throw boundaryRefusal.because("hit_other_window") }
    guard !requireFocus || (attr(appElement(pid), "AXFocusedUIElement").map({ CFEqual($0, node) }) == true &&
                            (drawn || cfBool(attr(node, "AXFocused")) == true))
    else { throw boundaryRefusal.because("not_focused") }
    guard drawn || isSettable(node, "AXValue") else { throw boundaryRefusal.because("not_settable") }
    guard let role = cfString(attr(node, "AXRole")), draftFieldRoles.contains(role)
    else { throw boundaryRefusal.because("hit_not_field") }
    let enclosed = !CFEqual(leaf, node)
    // A text area that the app draws itself, hit directly and with no value anyone may set, is what a terminal
    // shows: one control for the whole screen of a program that can also be a shell or a menu. It gets the
    // command-line checks, whichever app it belongs to. Nothing here reads an app's or a control's name.
    let command = drawn && !enclosed && role == "AXTextArea" && !isSettable(node, "AXValue")

    // Check the field and its enclosing controls before asking for AXValue: by
    // what each one is, never by what it is called.
    var current = node
    var ax = AXRead()
    for _ in 0..<64 {
        let attrs = ax.attributes(current, ["AXRole", "AXSubrole", "AXEnabled", "AXHidden", "AXProtectedContent",
                                            "AXParent", "AXModal"])
        let kind = cfString(attrs[0]), subrole = cfString(attrs[1])
        // A click, a reviewed insertion and a clear never reach a sheet, a dialog or a modal control.
        let strict = drawn || !requireFocus || clearing
        if let check = draftChainRefusal(role: kind, subrole: subrole, enabled: cfBool(attrs[2]),
                                         hidden: cfBool(attrs[3]), protected: cfBool(attrs[4]),
                                         modal: cfBool(attrs[6]), strict: strict) {
            throw (clearing && (check == "modal" || check == "dialog") ? clearDraftRefusal : boundaryRefusal)
                .because(check)
        }
        // A field found through its content must not itself sit in another field or in a control.
        if enclosed && !CFEqual(current, node) && !draftEnclosureAllowed(role: kind, subrole: subrole) {
            throw boundaryRefusal.because("enclosure")
        }
        // Never clear a search or address field.
        if clearing && [kind, subrole].contains(where: { $0 == "AXSearchField" || $0 == "AXURLField" }) {
            throw clearDraftRefusal.because("search_field")
        }
        if CFEqual(current, window) {
            return DraftSurface(entry: entry, launched: launch, element: node, point: point, scale: mainScale(),
                                drawn: drawn, command: command, enclosed: enclosed)
        }
        guard let parent = attrs[5], CFGetTypeID(parent) == AXUIElementGetTypeID() else { break }
        current = parent as! AXUIElement
    }
    throw boundaryRefusal.because("chain")
}

/// An app name as the model gives it: a letter first, then at most 63 letters, marks, digits, spaces and a few
/// signs, with no space at either end.
func validAppName(_ app: String) -> Bool {
    app == app.trimmingCharacters(in: .whitespacesAndNewlines) &&
        app.range(of: #"\A\p{L}[\p{L}\p{M}\p{N} ._+&-]{0,63}\z"#, options: .regularExpression) != nil
}

/// The name of the app that owns a window, as the window list gives it. Nil when the window is gone.
func windowOwnerName(_ id: Int) -> String? {
    guard id > 0, id <= Int(UInt32.max),
          let info = CGWindowListCopyWindowInfo(.optionIncludingWindow, CGWindowID(id)) as? [[String: Any]],
          let window = info.first, window[kCGWindowNumber as String] as? Int == id else { return nil }
    return window[kCGWindowOwnerName as String] as? String
}

private func draftPointRequest(_ req: Json) throws -> (app: String, x: Double, y: Double) {
    guard Set(req.keys).isSubset(of: ["cmd", "id", "version", "app", "x", "y"]),
          draftNumber(req["version"]) == 1, let x = draftNumber(req["x"]), let y = draftNumber(req["y"]),
          let app = req["app"] as? String, validAppName(app) else {
        throw HelperError(code: "bad_request", message: "An app name and screen point are required.")
    }
    return (app, x, y)
}

/// The model's app name and a window's owner name name the same app: equal in Unicode composed form, ignoring
/// case. No alias, bundle or list of apps ever stands for an app.
func sameAppName(_ a: String, _ b: String) -> Bool {
    a.precomposedStringWithCanonicalMapping.lowercased() == b.precomposedStringWithCanonicalMapping.lowercased()
}

/// The window a person sees at the point, refused unless the model named its app. Namzu's own window on top
/// is refused too: what lies under it cannot be seen.
private func draftWindow(_ app: String, at point: CGPoint) throws -> WindowEntry {
    guard CGPreflightScreenCaptureAccess() else { throw boundaryRefusal.because("capture_denied") }
    guard inputClearForPress() else { throw boundaryRefusal.because("input_held") }
    guard onMain({ !IsSecureEventInputEnabled() }) else { throw boundaryRefusal.because("secure_input") }
    guard let entry = listWindowEntries().first(where: { $0.bounds.contains(point) }), entry.id > 0, entry.pid > 0
    else { throw boundaryRefusal.because("no_window") }
    guard entry.pid != getpid() else { throw boundaryRefusal.because("own_window") }
    guard sameAppName(entry.owner, app) else { throw draftOwnerMismatch }
    return entry
}

private struct DraftField: Equatable {
    let role: String
    let identifier: String
    let bounds: CGRect
    let caret: Int
}

private extension DraftField {
    init(_ surface: DraftSurface) throws {
        let node = surface.element
        guard let role = cfString(attr(node, "AXRole")) else { throw boundaryRefusal.because("hit_not_field") }
        guard let origin = axPoint(attr(node, "AXPosition")), let size = axSize(attr(node, "AXSize")),
              size.width > 0, size.height > 0, size.width.isFinite, size.height.isFinite,
              CGRect(origin: origin, size: size).contains(surface.point)
        else { throw boundaryRefusal.because("field_bounds") }
        let caret: Int
        do { caret = try draftCaret(node) } catch let error as HelperError {
            throw boundaryRefusal.because(error.check ?? "caret")
        }
        if let raw = attr(node, "AXSelectedTextRanges") {
            guard let ranges = raw as? [AnyObject], ranges.count == 1, let single = draftRange(ranges[0]),
                  single.length == 0, single.location == caret else { throw boundaryRefusal.because("selection") }
        }
        self.role = role
        self.identifier = cfString(attr(node, "AXIdentifier")) ?? ""
        self.bounds = CGRect(origin: origin, size: size)
        self.caret = caret
    }
}

private func draftBoundaryReply(_ req: Json) throws -> Json {
    // Ordinary callers type without a separate grant, so they must never get a
    // boundary for a drawn editor. Only the reviewed path asks for one.
    var input = req
    let review = input.removeValue(forKey: "review")
    guard review == nil || review as? Bool == true else { throw draftBadRequest }
    let (app, x, y) = try draftPointRequest(input)
    try requireAccessibility()
    let revision = physicalInputRevision(), scale = mainScale()
    let point = CGPoint(x: x / scale, y: y / scale)
    let entry = try draftWindow(app, at: point)
    let terminal = isAppleTerminal(entry.pid)
    let surface: DraftSurface
    do {
        surface = try terminal ? draftSurface(point) : draftFieldSurface(entry, at: point, drawn: review != nil)
    } catch let error as HelperError {
        // This reply's own code, with the check that refused.
        throw boundaryRefusal.because(error.check ?? "surface")
    }
    guard surface.entry.id == entry.id, surface.entry.pid == entry.pid, surface.scale == scale
    else { throw boundaryRefusal.because("surface_changed") }
    let node = surface.element, field = try DraftField(surface)
    var caret = field.caret
    let boundary: DraftBoundary, digest: SHA256.Digest, start: Int
    var context: DraftContext?
    if surface.drawn {
        let drawn = try draftContext(surface)
        guard let edge = drawn.boundary else { throw boundaryRefusal.because("boundary_text") }
        // The stamp names a place in the visible editor, not a buffer offset.
        (boundary, digest, start, caret) = (edge, drawn.digest, drawn.line, drawn.column)
        context = drawn
    } else {
        // Read the complete value, never a snapshot prefix or a visible line.
        guard let text = cfString(attr(node, "AXValue")) else { throw boundaryRefusal.because("value") }
        guard let edge = DraftBoundary(text, caret: caret) else { throw boundaryRefusal.because("boundary_text") }
        if let count = attr(node, "AXNumberOfCharacters") {
            guard CFGetTypeID(count) == CFNumberGetTypeID(), count as? Int == text.utf16.count
            else { throw boundaryRefusal.because("value") }
        }
        (boundary, digest, start) = (edge, SHA256.hash(data: Data(text.utf8)), 0)
    }
    guard isVerifiedKeyboardWindow(entry.id, entry.pid),
          let focused = attr(appElement(entry.pid), "AXFocusedUIElement"), CFEqual(focused, node)
    else { throw boundaryRefusal.because("not_focused") }
    guard context == nil ? (try? draftCaret(node)) == caret : (try? draftContext(surface)) == context
    else { throw boundaryRefusal.because("caret_moved") }
    guard inputClearForPress() else { throw boundaryRefusal.because("input_held") }
    guard onMain({ !IsSecureEventInputEnabled() }) else { throw boundaryRefusal.because("secure_input") }
    guard physicalInputRevision() == revision else { throw boundaryRefusal.because("input_changed") }
    return try boundary.reply(surface: surface, role: field.role, identifier: field.identifier,
                              bounds: field.bounds, caret: caret, text: digest, visibleStart: start)
}

// MARK: - Aim, press once and observe the keyboard target

// The model chooses a point in the shared picture. Hit testing only vetoes an
// unsafe or changed target. Never search for a different field or set AXFocus.

private let focusChanged = HelperError(code: "target_changed",
    message: "The target changed before the input could be verified.")

private struct DraftFocus {
    let token = UUID().uuidString
    let surface: DraftSurface
    let front: pid_t
    let window: Int
    let revision: UInt64
    let escapes: Int
    let deadline: TimeInterval
    let expires: Double
    let press: Bool
    let terminal: Bool

    func current(uptime: TimeInterval = ProcessInfo.processInfo.systemUptime, wall: Double = nowMs()) -> Bool {
        uptime < deadline && wall < expires && expires - wall <= 5000
    }

    /// The check that no longer holds, or nil while every one does. Secure input is one of them, before the
    /// press and after it.
    func refusal() -> String? {
        guard current() else { return "expired" }
        guard escapeWatcher.count == escapes, physicalInputRevision() == revision else { return "input_changed" }
        guard inputClearForPress() else { return "input_held" }
        guard CGPreflightScreenCaptureAccess() else { return "capture_denied" }
        guard AXIsProcessTrusted() else { return "accessibility" }
        guard onMain({ !IsSecureEventInputEnabled() }) else { return "secure_input" }
        guard mainScale() == surface.scale else { return "scale" }
        return nil
    }

    func valid() -> Bool { refusal() == nil }

    /// Throws `target_changed`, naming the check, unless every check still holds.
    func require() throws {
        if let check = refusal() { throw focusChanged.because(check) }
    }
}

private var pendingFocus: DraftFocus?

private func draftFocusSurface(_ entry: WindowEntry, _ point: CGPoint, terminal: Bool) throws -> DraftSurface {
    let surface: DraftSurface
    if terminal {
        surface = try draftSurface(point, requireFocus: false)
    } else {
        guard let bundle = onMain({ NSRunningApplication(processIdentifier: entry.pid)?.bundleIdentifier })
        else { throw boundaryRefusal.because("process") }
        // The Terminal app has a grant of its own, which this path never stands in for.
        guard bundle != "com.apple.Terminal" else { throw boundaryRefusal.because("terminal_app") }
        if procInfo.isChromium(entry.pid) { procInfo.activateChromium(entry.pid, app: appElement(entry.pid)) }
        // An ordinary field whatever the app is called. Whether an app may take typed text at all is the
        // host's app policy; what the field is decides the rest.
        if let field = try? draftFieldSurface(entry, at: point, requireFocus: false) {
            surface = field
        } else {
            // Same secure, modal and identity checks, but it always needs a review.
            surface = try draftFieldSurface(entry, at: point, requireFocus: false, drawn: true)
            // A later ordinary read accepts any settable field. One that failed
            // the checks above must not reach it, even if a review flag is lost.
            // An enclosing field passed those same checks. Only its hit differed,
            // and an ordinary read still refuses that hit.
            guard surface.enclosed || !isSettable(surface.element, "AXValue")
            else { throw boundaryRefusal.because("drawn_settable") }
        }
    }
    guard entry.id == surface.entry.id, entry.pid == surface.entry.pid,
          let pos = axPoint(attr(surface.element, "AXPosition")), let size = axSize(attr(surface.element, "AXSize")),
          CGRect(origin: pos, size: size).contains(point) else { throw focusChanged.because("field_bounds") }
    return surface
}

private func ownsDraftFocus(_ surface: DraftSurface) -> Bool {
    let w = surface.entry
    guard isVerifiedKeyboardWindow(w.id, w.pid),
          let focused = attr(appElement(w.pid), "AXFocusedUIElement") else { return false }
    return CFEqual(focused, surface.element)
}

// The caret can rest on a status line, or in another pane, until the editor is
// clicked. A click is allowed only where a caret would pass the same checks.
// It does not authorize typing: the real caret must arrive there afterwards.
private func draftRowAtPoint(_ surface: DraftSurface) -> Bool {
    guard let (text, start) = try? visibleDraft(surface),
          let pane = draftPaneAtPoint(surface, text, start: start),
          let box = draftRowBox(surface, pane, start: start), box.contains(surface.point) else { return false }
    return draftRow(text as String, caret: NSMaxRange(pane.range)) != nil
}

private func requiresDraftPress(_ surface: DraftSurface) throws -> Bool {
    let focused = ownsDraftFocus(surface)
    if surface.drawn && !surface.command && focused { _ = try draftContext(surface) }
    if surface.command {
        // The AX control spans the whole terminal. Checking its role alone
        // would allow clicks on a choice, shell command or earlier output.
        _ = try draftCaret(surface.element)
        do {
            _ = try draftContext(surface)
        } catch let error as HelperError {
            guard (error.code == promptRefusal.code || error.code == rowRefusal.code),
                  draftRowAtPoint(surface) else { throw error }
            return true
        }
    }
    return !focused
}

private func prepareDraftFocus(_ req: Json) throws -> Json {
    guard draftLock.try() else { throw focusChanged.because("busy") }
    defer { draftLock.unlock() }
    pendingFocus = nil
    var input = req
    guard let expiry = input.removeValue(forKey: "expiresAt") as? NSNumber,
          CFGetTypeID(expiry) == CFNumberGetTypeID(), expiry.doubleValue.isFinite,
          expiry.doubleValue.rounded() == expiry.doubleValue else { throw draftBadRequest }
    let (app, x, y) = try draftPointRequest(input)
    let remaining = expiry.doubleValue - nowMs()
    guard remaining > 0, remaining <= 5000 else { throw focusChanged.because("expired") }
    let deadline = ProcessInfo.processInfo.systemUptime + remaining / 1000
    try requireAccessibility()
    escapeWatcher.start()
    let revision = physicalInputRevision(), escapes = escapeWatcher.count, scale = mainScale()
    let point = CGPoint(x: x / scale, y: y / scale)
    guard let front = frontmostPid(), let id = focusedWindowId(pid: front) else { throw focusChanged.because("front_changed") }
    let entry = try draftWindow(app, at: point)
    let terminal = isAppleTerminal(entry.pid)
    let surface = try draftFocusSurface(entry, point, terminal: terminal)
    let press = try requiresDraftPress(surface)
    let grant = DraftFocus(surface: surface, front: front, window: id, revision: revision,
                           escapes: escapes, deadline: deadline, expires: expiry.doubleValue,
                           press: press, terminal: terminal)
    guard surface.scale == scale else { throw focusChanged.because("scale") }
    try grant.require()
    guard isVerifiedKeyboardWindow(id, front) else { throw focusChanged.because("front_changed") }
    pendingFocus = grant
    let token = grant.token
    DispatchQueue.global().asyncAfter(deadline: .now() + 5) {
        draftLock.lock(); defer { draftLock.unlock() }
        if pendingFocus?.token == token { pendingFocus = nil }
    }
    return ["token": token, "press": press, "hwnd": entry.id, "pid": Int(entry.pid),
            "x": point.x, "y": point.y, "app": entry.owner]
}

private func consumeDraftFocus(_ req: Json) throws -> DraftFocus {
    let grant = pendingFocus
    pendingFocus = nil
    guard Set(req.keys).isSubset(of: ["cmd", "id", "version", "token"]),
          draftNumber(req["version"]) == 1, let token = req["token"] as? String,
          UUID(uuidString: token) != nil else { throw draftBadRequest }
    guard let grant, grant.token == token, grant.current() else { throw focusChanged.because("grant") }
    return grant
}

private func commitDraftFocus(_ req: Json) throws -> Json {
    guard draftLock.try() else { throw focusChanged.because("busy") }
    defer { draftLock.unlock() }
    let grant = try consumeDraftFocus(req)
    return try afterDraftPress { posted in try commitDraftFocus(grant, posted: posted) }
}

/// Runs a draft focus commit. Once `posted` was called its press may have reached the window, so every error
/// after that becomes `draft_press_unconfirmed`, keeping the check that refused: never a refusal that could
/// pass for "nothing happened" and invite a second press at the same point.
func afterDraftPress<T>(_ body: (_ posted: () -> Void) throws -> T) throws -> T {
    var out = false
    do {
        return try body { out = true }
    } catch {
        guard out else { throw error }
        throw draftPressUnconfirmed(after: error)
    }
}

func draftPressUnconfirmed(after error: Error) -> HelperError {
    HelperError(code: "draft_press_unconfirmed",
                message: "The press may have reached the window, but its focus could not be confirmed. Nothing more is sent.",
                check: (error as? HelperError)?.check ?? "after_press")
}

private func commitDraftFocus(_ grant: DraftFocus, posted: () -> Void) throws -> Json {
    let surface = grant.surface, point = surface.point, entry = surface.entry
    inputOwner.accepted {
        grant.current() && escapeWatcher.count == grant.escapes && physicalInputRevision() == grant.revision
    }
    func recheck() throws {
        try grant.require()
        let current: DraftSurface
        do {
            current = try draftFocusSurface(draftWindow(entry.owner, at: point), point, terminal: grant.terminal)
        } catch let error as HelperError where error.code == draftOwnerMismatch.code {
            // Another app's window came to the point: the target changed.
            throw focusChanged.because("surface_changed")
        }
        guard surface.matches(current) else { throw focusChanged.because("surface_changed") }
        try grant.require()
    }
    try recheck()
    guard isVerifiedKeyboardWindow(grant.window, grant.front) else { throw focusChanged.because("front_changed") }
    guard try requiresDraftPress(surface) == grant.press else { throw focusChanged.because("press_changed") }
    if grant.press {
        // A process-directed event does not necessarily activate a window.
        // Bring up only the window already under the pointer, then hit-test
        // again. Activation does not establish input focus.
        if grant.window != entry.id || grant.front != entry.pid {
            guard let win = axWindowElement(entry) else { throw focusChanged.because("activation") }
            try grant.require()
            guard isVerifiedKeyboardWindow(grant.window, grant.front) else { throw focusChanged.because("front_changed") }
            do {
                try bringForward(entry.pid)
                _ = try perform(win, "AXRaise")
            } catch { throw focusChanged.because("input_changed") }
            let until = ProcessInfo.processInfo.systemUptime + 0.4
            while !isVerifiedKeyboardWindow(entry.id, entry.pid) {
                try grant.require()
                guard ProcessInfo.processInfo.systemUptime < until else { throw focusChanged.because("activation") }
                Thread.sleep(forTimeInterval: 0.012)
            }
        }
        let events = try windowEvents(point, in: entry)
        try recheck()
        if surface.command { _ = try requiresDraftPress(surface) }
        guard isVerifiedKeyboardWindow(entry.id, entry.pid) else { throw focusChanged.because("front_changed") }
        try grant.require()
        snapshots.invalidate(entry.id)
        guard inputOwner.down(events[0], release: events[1], to: entry.pid) else {
            throw focusChanged.because("input_changed")
        }
        // From here on the press may have gone out.
        posted()
        inputOwner.up(events[1])
        // Wait only for the effect, never replay the gesture.
        let until = ProcessInfo.processInfo.systemUptime + 0.45
        repeat {
            try grant.require()
            guard isVerifiedKeyboardWindow(entry.id, entry.pid) else { throw focusChanged.because("front_changed") }
            if ownsDraftFocus(surface) && (!surface.drawn || (try? draftContext(surface)) != nil) { break }
            guard ProcessInfo.processInfo.systemUptime < until else {
                if surface.drawn && ownsDraftFocus(surface) { _ = try draftContext(surface) }
                throw boundaryRefusal.because("focus_timeout")
            }
            Thread.sleep(forTimeInterval: 0.012)
        } while true
    }
    try recheck()
    guard ownsDraftFocus(surface) else { throw focusChanged.because("not_focused") }
    var query: Json = ["version": 1, "app": entry.owner,
                       "x": point.x * surface.scale, "y": point.y * surface.scale]
    if surface.drawn && !grant.terminal { query["review"] = true }
    var result = try draftBoundaryReply(query)
    try recheck()
    guard ownsDraftFocus(surface) else { throw focusChanged.because("not_focused") }
    result["hwnd"] = entry.id
    result["pid"] = Int(entry.pid)
    result["pressed"] = grant.press
    if surface.drawn { result["review"] = true }
    return result
}

// MARK: - Clear a reviewed, single-line draft in one ordinary focused field

private let clearDraftRefusal = HelperError(code: "clear_draft_unverified",
    message: "The reviewed draft and its focused field could not be verified.")

private struct ClearDraftValue: Equatable {
    let characters: Int
    let digest: SHA256.Digest

    init?(_ text: String, count: Int, caret: Int, afterWrite: Bool = false) {
        guard (0...2000).contains(count), count == text.utf16.count,
              DraftBoundary(text, caret: caret) != nil else { return nil }
        if text.isEmpty {
            guard afterWrite else { return nil }
        } else {
            var visible = false
            for scalar in text.unicodeScalars {
                switch scalar.properties.generalCategory {
                case .control, .lineSeparator, .paragraphSeparator, .surrogate: return nil
                default: break
                }
                // An attachment, invisible draft or masked value is not plain text.
                guard scalar != "\u{fffc}", !scalar.properties.isBidiControl else { return nil }
                if !scalar.properties.isWhitespace && !scalar.properties.isDefaultIgnorableCodePoint &&
                   !"*•●◦".unicodeScalars.contains(scalar) { visible = true }
            }
            guard visible else { return nil }
        }
        characters = count
        digest = SHA256.hash(data: Data(text.utf8))
    }
}

private struct ClearDraftContext {
    let surface: DraftSurface
    let field: DraftField
    let value: ClearDraftValue

    func matches(_ other: ClearDraftContext, afterWrite: Bool = false) -> Bool {
        guard surface.matches(other.surface), surface.entry.owner.utf8.elementsEqual(other.surface.entry.owner.utf8),
              field.bounds == other.field.bounds, field.role == other.field.role,
              field.identifier.utf8.elementsEqual(other.field.identifier.utf8) else { return false }
        if afterWrite { return other.value.characters == 0 && other.field.caret == 0 }
        return field.caret == other.field.caret && value == other.value
    }
}

private func readClearDraft(_ app: String, at point: CGPoint, original: DraftSurface? = nil,
                            afterWrite: Bool = false) throws -> ClearDraftContext {
    // Only a field whose value anyone may set is cleared, and never a search or address field, a sheet, a
    // dialog or a modal control: what the field is decides, whatever the app is called. A terminal draws its
    // text and offers no such value.
    guard let entry = try? draftWindow(app, at: point),
          onMain({
              guard let active = NSRunningApplication(processIdentifier: entry.pid), active.isActive,
                    let bundle = active.bundleIdentifier else { return false }
              return !bundle.isEmpty
          }),
          let surface = try? draftFieldSurface(entry, at: point, clearing: true),
          original?.matches(surface) != false,
          let field = try? DraftField(surface), ["AXTextArea", "AXTextField"].contains(field.role)
    else { throw clearDraftRefusal }
    let node = surface.element
    // No snapshot prefixes, no placeholder-as-value fallback. Require the AX
    // character count to independently confirm the complete UTF-16 value.
    guard cfBool(attr(node, "AXEnabled")) == true, cfBool(attr(node, "AXSelected")) != true,
          let raw = attr(node, "AXNumberOfCharacters"), CFGetTypeID(raw) == CFNumberGetTypeID(),
          let count = raw as? Int, (0...2000).contains(count),
          let text = cfString(attr(node, "AXValue")),
          let value = ClearDraftValue(text, count: count, caret: field.caret, afterWrite: afterWrite),
          isVerifiedKeyboardWindow(entry.id, entry.pid),
          let focused = attr(appElement(entry.pid), "AXFocusedUIElement"), CFEqual(focused, node),
          (try? draftCaret(node)) == field.caret else { throw clearDraftRefusal }
    return ClearDraftContext(surface: surface, field: field, value: value)
}

private struct ClearDraftGrant {
    let token = UUID().uuidString
    let expires = ProcessInfo.processInfo.systemUptime + 20
    let wallExpiry = Date().addingTimeInterval(20)
    let context: ClearDraftContext
    let escapes: Int

    func current(uptime: TimeInterval = ProcessInfo.processInfo.systemUptime, now: Date = Date()) -> Bool {
        uptime < expires && now < wallExpiry
    }

    var preview: Json {
        let surface = context.surface
        return ["token": token, "hwnd": surface.entry.id, "pid": Int(surface.entry.pid),
                "app": surface.entry.owner, "x": surface.point.x, "y": surface.point.y,
                "characters": context.value.characters]
    }
}

private var pendingClearDraft: ClearDraftGrant?

private func prepareClearDraft(_ req: Json) throws -> Json {
    guard draftLock.try() else { throw clearDraftRefusal }
    defer { draftLock.unlock() }
    pendingClearDraft = nil
    let (app, x, y) = try draftPointRequest(req)
    try requireAccessibility()
    escapeWatcher.start()
    let revision = physicalInputRevision(), escapes = escapeWatcher.count, scale = mainScale()
    let context = try readClearDraft(app, at: CGPoint(x: x / scale, y: y / scale))
    guard context.surface.scale == scale, revision == physicalInputRevision(), escapes == escapeWatcher.count
    else { throw clearDraftRefusal }
    let grant = ClearDraftGrant(context: context, escapes: escapes)
    pendingClearDraft = grant
    let token = grant.token
    DispatchQueue.global().asyncAfter(deadline: .now() + 20) {
        draftLock.lock(); defer { draftLock.unlock() }
        if pendingClearDraft?.token == token { pendingClearDraft = nil }
    }
    return grant.preview
}

private func consumeClearDraft(_ req: Json) throws -> ClearDraftGrant {
    let grant = pendingClearDraft
    pendingClearDraft = nil
    guard Set(req.keys).isSubset(of: ["cmd", "id", "version", "token"]),
          draftNumber(req["version"]) == 1, let token = req["token"] as? String, UUID(uuidString: token) != nil
    else { throw HelperError(code: "bad_request", message: "A reviewed draft token is required.") }
    guard let grant, grant.token == token, grant.current() else { throw clearDraftRefusal }
    return grant
}

private func clearDraft(_ req: Json) throws -> Json {
    guard draftLock.try() else { throw clearDraftRefusal }
    defer { draftLock.unlock() }
    let grant = try consumeClearDraft(req)
    try requireAccessibility()
    // The approval click can change HID counters. Any new input after that
    // point cancels the operation, including Escape during confirmation.
    let revision = physicalInputRevision(), surface = grant.context.surface
    let deadline = ProcessInfo.processInfo.systemUptime + 1.5
    func unchanged() -> Bool {
        grant.current() && escapeWatcher.count == grant.escapes && inputClearForPress() &&
        onMain { !IsSecureEventInputEnabled() } && revision == physicalInputRevision()
    }
    guard unchanged(),
          grant.context.matches(try readClearDraft(surface.entry.owner, at: surface.point, original: surface)),
          unchanged(), ProcessInfo.processInfo.systemUptime < deadline else { throw clearDraftRefusal }
    // Use ONLY the retained AX object. Generic act can refocus or resolve a
    // replacement by name. A failed or lost reply must never cause a retry.
    AXUIElementSetMessagingTimeout(surface.element, 1.0)
    inputOwner.accepted {
        grant.current() && escapeWatcher.count == grant.escapes && physicalInputRevision() == revision
    }
    let result: AXError
    do { result = try change(surface.element, kAXValueAttribute, "" as CFString) } catch { throw clearDraftRefusal }
    snapshots.invalidate(surface.entry.id)
    guard result == .success, unchanged(),
          let after = try? readClearDraft(surface.entry.owner, at: surface.point, original: surface, afterWrite: true),
          grant.context.matches(after, afterWrite: true), unchanged()
    else { return ["done": true, "verified": false] }
    return ["done": true, "verified": true]
}

// MARK: - Server

/// Commands that read or act on one window's controls. For a window of the helper's own they run on the main thread.
let controlCommands: Set<String> = ["snapshot", "act", "invoke_visible", "press_at_point", "resolve", "identity", "scroll", "click", "click_foreground_window", "type", "key"]

/// Commands from outside a live session's inputs that act: what a session holds comes up before one runs.
private let holdEndingCommands: Set<String> = [
    "commit_draft_focus", "clear_draft", "insert_terminal_draft", "press_app_icon", "act", "invoke_visible",
    "press_at_point", "press_visual_point", "press_point", "focus", "restore_front", "scroll", "click",
    "click_foreground_window", "type", "key",
]

/// What a live input may do beside what is held. `holding` names the lease it relies on: once any of that was let
/// go, the input is not what was planned, and one that names no lease does not go out beside another's holds. Text
/// and system shortcuts never go out while anything is held, and no other click or drag while a button is.
private func requireHoldsAllow(_ cmd: String, _ req: Json) throws {
    switch cmd {
    case "live_text", "live_hotkey": guard !inputOwner.holding else { throw visualFailure("visual_held") }
    case "live_move":
        // A held button's move names its lease, and is asked there. A hover names what its modifiers rely on.
        if req["lease"] == nil, let lease = liveDragToken(req["holding"]) {
            guard inputOwner.use(lease) else { throw visualFailure("visual_released") }
        }
    case "live_click", "live_drag", "live_key", "live_scroll":
        if cmd == "live_click" || cmd == "live_drag", inputOwner.buttonDown { throw visualFailure("visual_held") }
        if let lease = liveDragToken(req["holding"]) {
            guard inputOwner.use(lease) else { throw visualFailure("visual_released") }
        } else if inputOwner.holding {
            throw visualFailure("visual_held")
        }
    default: return
    }
}

func dispatch(_ cmd: String, _ req: Json) throws -> Json {
    // A key, text, wheel input or any other command that can act ends a run of live clicks.
    if !liveClickNeutralCommands.contains(cmd) { liveClicks.reset() }
    if liveVoiceCommands.contains(cmd), req["escapesOnly"] as? Bool != true { keyListener.live() }
    // Each of these can move the keyboard elsewhere on purpose: what was selected no longer says where to remove.
    if ["live_click", "live_drag", "live_hotkey", "live_end"].contains(cmd) || holdEndingCommands.contains(cmd) ||
        (cmd == "live_hold" && req["button"] != nil) {
        liveSelection.keep(nil)
    }
    // The wait lets the system read the release before the command reads the person's input.
    if holdEndingCommands.contains(cmd), try inputOwner.endHolds() { usleep(120_000) }
    try requireHoldsAllow(cmd, req)
    if controlCommands.contains(cmd), ownWindows.contains(intOf(req["hwnd"])) {
        let ticket = inputOwner.current
        return try onMain { try inputOwner.with(ticket) { try dispatchNow(cmd, req) } }
    }
    return try dispatchNow(cmd, req)
}

func dispatchNow(_ cmd: String, _ req: Json) throws -> Json {
    switch cmd {
    case "prepare_draft_focus": return try prepareDraftFocus(req)
    case "commit_draft_focus": return try commitDraftFocus(req)
    case "prepare_clear_draft": return try prepareClearDraft(req)
    case "clear_draft": return try clearDraft(req)
    case "draft_boundary": return try draftBoundaryReply(req)
    case "prepare_terminal_draft": return try prepareTerminalDraft(req)
    case "insert_terminal_draft": return try insertTerminalDraft(req)
    case "locate_app_icon": return try locateAppIconReply(req)
    case "press_app_icon": return try pressAppIconReply(req)
    case "permissions": return permissionsReply(prompt: (req["prompt"] as? Bool) == true)
    case "windows":
        return try windowsReply(surfaces: (req["surfaces"] as? Bool) == true, away: (req["away"] as? Bool) == true)
    case "displays": return displaysReply()
    case "presence": return presenceReply()
    case "answer_card": return answerCardReply(req)
    case "live_escapes": return liveEscapesReply(req)
    case "live_end":
        keyListener.end()
        return ["done": true]
    case "snapshot": return try snapshotReply(req)
    case "seq": return try seqReply(req)
    case "wait_change": return try waitReply(req)
    case "identity": return try identityReply(req)
    case "resolve": return try resolveReply(req)
    case "act": return try actReply(req)
    case "invoke_visible": return try actReply(req, visibleOnly: true)
    case "press_at_point": return try pressAtPointReply(req)
    case "press_visual_point": return try pressVisualPointReply(req)
    case "press_point": return try pressPointReply(req)
    case "live_key": return try liveKeyReply(req)
    case "live_hotkey": return try liveHotKeyReply(req)
    case "live_text": return try liveTextReply(req)
    case "live_target": return try liveTargetReply(req)
    case "live_describe": return try liveDescribeReply(req)
    case "password_at": return try passwordAtReply(req)
    case "live_person": return livePersonReply()
    case "dictation_target": return dictationTargetReply()
    case "dictation_place": return dictationPlaceReply(req)
    case "shortcuts_taken": return try shortcutsTakenReply(req)
    case "live_click": return try liveClickReply(req)
    case "live_drag": return try liveDragReply(req)
    case "live_drag_stop": return try liveDragStopReply(req)
    case "live_hold": return try liveHoldReply(req)
    case "live_move": return try liveMoveReply(req)
    case "live_release": return try liveReleaseReply(req)
    case "live_scroll": return try liveScrollReply(req)
    case "focus": return try focusReply(req)
    case "restore_front": return try restoreFrontReply(req)
    case "scroll": return try scrollReply(req)
    case "click": return try clickReply(req)
    case "click_foreground_window": return try clickReply(req, verifyPointOwner: true)
    case "type": return try typeReply(req)
    case "key": return try keyReply(req)
    case "capture_window": return try captureReply(req)
    case "sample_focused_window": return try sampleFocusedWindowReply(req)
    case "selfcheck": return selfcheckReply()
    case "selftest": return selftestReply()
    default: throw HelperError(code: "unknown_command", message: "unknown command \(cmd)")
    }
}

/// Lets exactly one of the answer and the timeout reply to a request.
final class ReplyOnce {
    private let lock = NSLock()
    private var done = false
    func claim() -> Bool {
        lock.lock(); defer { lock.unlock() }
        if done { return false }
        done = true
        return true
    }
}

/// How long one request may take before the client is told so.
func opLimitSeconds(_ cmd: String, _ req: Json) -> Double {
    switch cmd {
    case "wait_change": return Double(min(intOf(req["timeoutMs"]) ?? 2000, 10_000)) / 1000 + 8
    case "selftest": return 20
    case "capture_window", "sample_focused_window": return 25
    case "type":
        let text = (req["text"] as? String) ?? ""
        return 15 + Double(text.count) * 0.01 + Double(text.filter { $0 == "\t" || $0.isNewline }.count) * 0.06
    // A second of checks, at most 10 seconds of legs, the checks before each step and the watch after the release.
    // The host waits as long.
    case "live_drag", "live_move": return 16
    default: return 12
    }
}

final class Connection {
    let fd: Int32
    private let writeLock = NSLock()
    /// Read and written under `writeLock`: its descriptor's number can be another connection's once it is closed.
    private var closed = false
    private static let serialLock = NSLock()
    private static var serial = 0
    /// Names this connection to what is held for it, never one the client names.
    private let number: Int
    init(_ fd: Int32) {
        self.fd = fd
        Connection.serialLock.lock(); defer { Connection.serialLock.unlock() }
        Connection.serial += 1
        number = Connection.serial
    }

    func send(_ obj: Json) {
        var obj = obj
        if !JSONSerialization.isValidJSONObject(obj) {
            obj = ["id": obj["id"] ?? 0, "ok": false, "code": "bad_reply", "message": "the helper could not encode its own answer"]
        }
        guard let data = try? JSONSerialization.data(withJSONObject: obj, options: []) else { return }
        var bytes = [UInt8](data)
        bytes.append(10)
        writeLock.lock(); defer { writeLock.unlock() }
        var off = 0
        while !closed && off < bytes.count {
            let n = bytes[off...].withUnsafeBytes { write(fd, $0.baseAddress, $0.count) }
            if n < 0 && errno == EINTR { continue }
            if n <= 0 {
                // The client cannot be told anything any more: its connection is over, and the reader ends.
                closed = true
                shutdown(fd, SHUT_RDWR)
                return
            }
            off += n
        }
    }

    func serve() {
        // The displays come with the greeting, and again whenever macOS changes them: nobody asks before an input.
        let greeted = displaysReply()
        send(greeted.merging(["ok": true, "hello": true, "version": protocolVersion, "helper": "macos-ax", "pid": Int(getpid()), "build": buildId]) { $1 })
        displayListeners.add(self, told: greeted)
        var buffer = Data()
        var chunk = [UInt8](repeating: 0, count: 65536)
        let queue = DispatchQueue(label: "namzu.requests", attributes: .concurrent)
        readLoop: while true {
            let n = read(fd, &chunk, chunk.count)
            if n <= 0 { break }
            buffer.append(chunk, count: n)
            while let nl = buffer.firstIndex(of: 10) {
                let line = buffer.subdata(in: buffer.startIndex..<nl)
                buffer.removeSubrange(buffer.startIndex...nl)
                guard let obj = (try? JSONSerialization.jsonObject(with: line)) as? Json else { continue }
                let id = obj["id"] ?? 0
                let cmd = (obj["cmd"] as? String) ?? ""
                if cmd == "quit" { break readLoop }
                if cmd == "shutdown" {
                    // Nothing is down any more by the time this is answered.
                    inputOwner.close()
                    send(["id": id, "ok": true])
                    stopHelper()
                }
                if cmd == "hold_key" {
                    // For as long as this connection is held, like the place in the Dock.
                    if onMain({ holdWatch.watch(self, obj["key"] as? String) }) {
                        send(["id": id, "ok": true])
                    } else {
                        send(["id": id, "ok": false, "code": "bad_key", "message": "this key cannot be held"])
                    }
                    continue
                }
                // In the order they were sent. What is quiet for a connection is restored when it ends.
                if cmd == "sound_quiet" {
                    if soundQuiet.quiet(number) {
                        send(["id": id, "ok": true])
                    } else {
                        send(["id": id, "ok": false, "code": "unavailable", "message": "the sound could not be quieted"])
                    }
                    continue
                }
                if cmd == "sound_restore" {
                    soundQuiet.restore(number)
                    send(["id": id, "ok": true])
                    continue
                }
                if cmd == "dock" {
                    if onMain({ dockPresence.claim(self) }) {
                        send(["id": id, "ok": true])
                    } else {
                        send(["id": id, "ok": false, "code": "dock_quitting", "message": "the helper is quitting"])
                    }
                    continue
                }
                // Known to what is held from here, in the order the connection sent it: a stop, a release, a time
                // limit or the end of the connection that comes after keeps it from putting anything more down.
                let lease = liveDragToken(obj["lease"])
                if cmd == "live_drag_stop", let token = liveStopToken(obj) { inputOwner.stop(number, token) }
                if cmd == "live_release", let lease {
                    inputOwner.releasing(number, lease,
                                         drop: intOf(obj["version"]) != 1 || plainFlag(obj, "drop") != false)
                }
                // `stop` names a request whose `token` is something else.
                let ticket = inputOwner.reserve(connection: number, command: cmd,
                                                token: liveDragToken(obj["token"]) ?? liveDragToken(obj["stop"]),
                                                lease: cmd == "live_hold" || cmd == "live_move" ? lease : nil)
                // No request may leave its client without an answer: whatever one is stuck on, the client
                // gets `op_timeout` when the limit passes, and the loop above keeps reading.
                let once = ReplyOnce()
                queue.async { [obj] in
                    var reply: Json
                    do {
                        reply = try inputOwner.with(ticket) { try dispatch(cmd, obj) }
                        reply["ok"] = true
                    } catch let e as HelperError {
                        reply = ["ok": false, "code": e.code, "message": e.message]
                        if let check = e.check { reply["check"] = check }
                    } catch {
                        reply = ["ok": false, "code": "error", "message": "\(error)"]
                    }
                    reply["id"] = id
                    inputOwner.finish(ticket)
                    if once.claim() { self.send(reply) }
                }
                DispatchQueue.global().asyncAfter(deadline: .now() + opLimitSeconds(cmd, obj)) {
                    if once.claim() {
                        // What it has down comes up before its failure is said.
                        inputOwner.cancel(ticket)
                        self.send(["id": id, "ok": false, "code": "op_timeout", "message": "the helper did not finish \(cmd) in time; it is still running, and other requests are answered"])
                    }
                }
            }
        }
        // The engine ended, its process died or it closed the connection.
        displayListeners.remove(self)
        inputOwner.connectionEnded(number)
        soundQuiet.restore(number)
        onMain {
            dockPresence.ended(self)
            holdWatch.ended(self)
        }
        // Ends a write that waits for a client that reads no more.
        shutdown(fd, SHUT_RDWR)
        writeLock.lock(); defer { writeLock.unlock() }
        closed = true
        close(fd)
    }
}

/// The connections, which are told of the displays as macOS changes them: each keeps what it was told.
final class DisplayListeners {
    private let lock = NSLock()
    /// In the order the changes came. A client that reads no more must not hold up the main thread.
    private let queue = DispatchQueue(label: "namzu.displays")
    private var connections: [Connection] = []
    private var last: NSDictionary?

    private func event(_ displays: Json) -> Json { displays.merging(["event": "displays"]) { $1 } }

    /// `told` is what this connection's greeting said. One that changed meanwhile is told at once.
    func add(_ connection: Connection, told: Json) {
        // On the main thread, where changes are told: none can fall between this look and the list.
        onMain {
            let now = displaysReply()
            lock.lock(); defer { lock.unlock() }
            connections.append(connection)
            if !(now as NSDictionary).isEqual(told) { queue.async { connection.send(self.event(now)) } }
        }
    }

    func remove(_ connection: Connection) {
        lock.lock(); defer { lock.unlock() }
        connections.removeAll { $0 === connection }
    }

    func changed() {
        let now = displaysReply()
        lock.lock(); defer { lock.unlock() }
        if last?.isEqual(now) == true { return }
        last = now as NSDictionary
        let told = connections
        queue.async { for connection in told { connection.send(self.event(now)) } }
    }
}

let displayListeners = DisplayListeners()

/// The helper's place in the Dock and the app switcher, from when an app in which the person opened computer use
/// asks for it (`dock`) until the last such connection ends. It is then an ordinary app until it is quit.
/// It has no window: a click on it and "Show" are told to the latest of those connections, "Stop" and a Quit to
/// all of them. Everything here runs on the main thread.
final class DockPresence: NSObject, NSApplicationDelegate {
    /// Every connection that was given the place, the latest last.
    private var owners: [Connection] = []
    private var quitting = false
    private var shown: TimeInterval = 0

    /// False once a Quit is under way: nothing new gets a place in a process that is going.
    func claim(_ connection: Connection) -> Bool {
        guard !quitting else { return false }
        owners.removeAll { $0 === connection }
        owners.append(connection)
        NSApp.setActivationPolicy(.regular)
        return true
    }

    func ended(_ connection: Connection) {
        guard owners.contains(where: { $0 === connection }) else { return }
        owners.removeAll { $0 === connection }
        if owners.isEmpty, !quitting { NSApp.setActivationPolicy(.accessory) }
    }

    /// Hiding gives the front back to the app the person was in.
    @objc private func show() {
        guard !quitting, let owner = owners.last else { return }
        NSApp.hide(nil)
        // One click both activates and reopens.
        let now = ProcessInfo.processInfo.systemUptime
        guard now - shown > 0.5 else { return }
        shown = now
        owner.send(["event": "show"])
    }

    @objc private func stop() {
        for owner in owners { owner.send(["event": "stop"]) }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        show()
        return false
    }

    func applicationDidBecomeActive(_ notification: Notification) { show() }

    func applicationDockMenu(_ sender: NSApplication) -> NSMenu? {
        guard !owners.isEmpty else { return nil }
        let menu = NSMenu()
        for (title, action) in [("Show", #selector(show)), ("Stop", #selector(stop))] {
            menu.addItem(withTitle: title, action: action, keyEquivalent: "").target = self
        }
        return menu
    }

    /// Quit. Everything held comes up and nothing more goes out before the owners are told. Each ends its voice
    /// session and replies and lets go of its connection, which is waited for about a second at most.
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        inputOwner.close()
        if quitting { return .terminateLater }
        quitting = true
        guard !owners.isEmpty else { return .terminateNow }
        for owner in owners { owner.send(["event": "stop", "quit": true]) }
        let deadline = ProcessInfo.processInfo.systemUptime + 1
        // In the common modes, so that it fires while AppKit waits for the answer.
        let timer = Timer(timeInterval: 0.02, repeats: true) { [self] timer in
            guard owners.isEmpty || ProcessInfo.processInfo.systemUptime >= deadline else { return }
            timer.invalidate()
            sender.reply(toApplicationShouldTerminate: true)
        }
        RunLoop.main.add(timer, forMode: .common)
        return .terminateLater
    }
}

let dockPresence = DockPresence()

var activeConnections = 0
var lastActivity = Date()
let connectionLock = NSLock()

/// Lets everything held go before the Mac or its screen sleeps, as another user takes the screen and as the desktop
/// or the displays change.
func watchForHoldEnds() {
    let release: @Sendable (Notification) -> Void = { _ in inputOwner.lifecycle() }
    // A change of the displays themselves, not of the room the Dock and menu bar leave on them: the helper's
    // own tile can change the Dock's size, which must not take what is held.
    let displays = {
        NSScreen.screens.map {
            "\($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] ?? 0) \($0.frame) \($0.backingScaleFactor)"
        }
    }
    var seen = displays()
    _ = NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification,
                                               object: nil, queue: .main) { _ in
        displayListeners.changed()
        let now = displays()
        guard now != seen else { return }
        seen = now
        inputOwner.lifecycle()
    }
    for name in [NSWorkspace.willSleepNotification, NSWorkspace.screensDidSleepNotification,
                 NSWorkspace.sessionDidResignActiveNotification, NSWorkspace.activeSpaceDidChangeNotification] {
        _ = NSWorkspace.shared.notificationCenter.addObserver(forName: name, object: nil, queue: nil, using: release)
    }
}

func startServer() {
    guard !socketPath.isEmpty else {
        FileHandle.standardError.write(Data("namzu-helper: --socket <path> is required\n".utf8))
        exit(64)
    }
    let dir = (socketPath as NSString).deletingLastPathComponent
    try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    // The folder must be a real directory of ours, not one another user made first.
    var dirStat = stat()
    if lstat(dir, &dirStat) != 0 || (dirStat.st_mode & S_IFMT) != S_IFDIR || dirStat.st_uid != getuid() {
        FileHandle.standardError.write(Data("namzu-helper: socket folder is not owned by this user\n".utf8))
        exit(65)
    }
    chmod(dir, 0o700)
    unlink(socketPath)
    let fd = socket(AF_UNIX, SOCK_STREAM, 0)
    var addr = sockaddr_un()
    addr.sun_family = sa_family_t(AF_UNIX)
    let pathBytes = Array(socketPath.utf8)
    guard pathBytes.count < MemoryLayout.size(ofValue: addr.sun_path) else {
        FileHandle.standardError.write(Data("namzu-helper: socket path too long\n".utf8))
        exit(64)
    }
    withUnsafeMutableBytes(of: &addr.sun_path) { raw in
        for (i, b) in pathBytes.enumerated() { raw[i] = b }
        raw[pathBytes.count] = 0
    }
    let size = socklen_t(MemoryLayout<sockaddr_un>.size)
    let bound = withUnsafePointer(to: &addr) {
        $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(fd, $0, size) }
    }
    guard bound == 0 else {
        FileHandle.standardError.write(Data("namzu-helper: cannot bind \(socketPath)\n".utf8))
        exit(65)
    }
    chmod(socketPath, 0o600)
    listen(fd, 8)
    Thread.detachNewThread {
        while true {
            let client = accept(fd, nil, nil)
            if client < 0 { continue }
            var uid: uid_t = 0
            var gid: gid_t = 0
            if getpeereid(client, &uid, &gid) != 0 || uid != getuid() { close(client); continue }
            connectionLock.lock(); activeConnections += 1; lastActivity = Date(); connectionLock.unlock()
            Thread.detachNewThread {
                Connection(client).serve()
                connectionLock.lock(); activeConnections -= 1; lastActivity = Date(); connectionLock.unlock()
            }
        }
    }
    Timer.scheduledTimer(withTimeInterval: 30, repeats: true) { _ in
        connectionLock.lock()
        let idle = activeConnections == 0 && Date().timeIntervalSince(lastActivity) > idleExitSeconds
        connectionLock.unlock()
        if idle { stopHelper(unlinking: true) }
    }
}

// MARK: - Main

#if AX_HELPER_TEST
// BEGIN dictation rule tests
func testDictationRules() {
    for role in ["AXTextField", "AXTextArea", "AXComboBox"] {
        precondition(dictationField(role: role, subrole: nil, protected: nil) == "text")
        precondition(dictationField(role: role, subrole: "AXSecureTextField", protected: nil) == "password")
        precondition(dictationField(role: role, subrole: nil, protected: true) == "password")
    }
    precondition(dictationField(role: "AXSecureTextField", subrole: nil, protected: false) == "password")
    // A page, a button and a field whose app names no kind are no place for text.
    for role: String? in ["AXWebArea", "AXButton", "AXGroup", nil] {
        precondition(dictationField(role: role, subrole: nil, protected: nil) == "none")
    }
    precondition(textBeforeCaret("Selam dostum", caret: 6) == "m ")
    precondition(textBeforeCaret("Selam", caret: 0) == "")
    precondition(textBeforeCaret("a", caret: 1) == "a")
    precondition(textBeforeCaret("ok 🍊", caret: 5) == "🍊")
    precondition(textBeforeCaret("ok", caret: 3) == nil && textBeforeCaret("ok", caret: -1) == nil)
    print("Dictation rule tests passed")
}
// END dictation rule tests

// BEGIN sound rule tests
func testSoundRules() {
    final class Device {
        var muted: Bool?
        var volume: [Float32]?
        var said: [String] = []
        init(_ muted: Bool?, _ volume: [Float32]?) { self.muted = muted; self.volume = volume }
        /// How many moments a change takes to arrive; with none it is there as the call returns.
        var muteTakes = 0, volumeTakes = 0
        private var onTheWay: [(left: Int, arrive: () -> Void)] = []
        var output: SoundOutput {
            SoundOutput(muted: { self.muted },
                        mute: { value in
                            self.said.append("mute \(value)")
                            // Asked for what it reads already, a device has nothing to change.
                            if self.muted != value { self.ask(self.muteTakes) { self.muted = value } }
                        },
                        volume: { self.volume },
                        setVolume: { value in
                            self.said.append("volume \(value)")
                            self.ask(self.volumeTakes) { self.volume = value }
                        },
                        pause: { self.pass() })
        }
        private func ask(_ moments: Int, _ arrive: @escaping () -> Void) {
            if moments == 0 { arrive() } else { onTheWay.append((moments, arrive)) }
        }
        private func pass() {
            onTheWay = onTheWay.map { ($0.left - 1, $0.arrive) }
            for change in onTheWay where change.left <= 0 { change.arrive() }
            onTheWay.removeAll { $0.left <= 0 }
        }
        /// Whatever is still on its way arrives.
        func later() { while !onTheWay.isEmpty { pass() } }
    }
    // Muted and back; the volume is never touched, so a change of it meanwhile stays.
    let plain = Device(false, [0.5])
    let restore = quieted(plain.output)!
    precondition(plain.muted == true)
    plain.volume = [0.8]
    restore()
    precondition(plain.muted == false && plain.volume == [0.8] && plain.said == ["mute true", "mute false"])
    // Unmuted by the person meanwhile: nothing more is done.
    let touched = Device(false, [0.5])
    let back = quieted(touched.output)!
    touched.muted = false
    back()
    precondition(touched.said == ["mute true"])
    // Already muted: nothing is changed, then or later.
    let silent = Device(true, [0.5])
    precondition(quieted(silent.output) == nil && silent.said.isEmpty)
    // Without a mute, the volume goes down and comes back exactly, unless the person moved it.
    let sides = Device(nil, [0.25, 0.75])
    let up = quieted(sides.output)!
    precondition(sides.volume == [0, 0])
    up()
    precondition(sides.volume == [0.25, 0.75])
    let moved = Device(nil, [0.25])
    let none = quieted(moved.output)!
    moved.volume = [0.4]
    none()
    precondition(moved.volume == [0.4])
    // Nothing that can be set, and nothing audible: left alone.
    precondition(quieted(Device(nil, nil).output) == nil && quieted(Device(nil, [0, 0]).output) == nil)

    // A device makes its change after the call has returned. The mute is waited for, so the volume is not
    // taken for the way, and a take that ends at once finds what there is to put back.
    let late = Device(false, [0.5])
    (late.muteTakes, late.volumeTakes) = (1, 1)
    let after = quieted(late.output)!
    after()
    late.later()
    precondition(late.muted == false && late.volume == [0.5] && late.said == ["mute true", "mute false"])
    // So is the zero of an output without a mute.
    let slow = Device(nil, [0.25, 0.75])
    slow.volumeTakes = 1
    let again = quieted(slow.output)!
    precondition(slow.volume == [0, 0])
    again()
    slow.later()
    precondition(slow.volume == [0.25, 0.75])
    // One that has not arrived by the end of the take is put back all the same, behind it.
    let slower = Device(nil, [0.5])
    slower.volumeTakes = 1_000
    let behind = quieted(slower.output)!
    behind()
    slower.later()
    precondition(slower.volume == [0.5])
    // A mute that has not shown in time is taken back and the volume goes down instead. Where it arrives
    // after all, the end of the take lifts it too.
    let stuck = Device(false, [0.5])
    stuck.muteTakes = 1_000
    let end = quieted(stuck.output)!
    precondition(stuck.said == ["mute true", "mute false", "volume [0.0]"] && stuck.volume == [0])
    stuck.later()
    precondition(stuck.muted == true)
    end()
    stuck.later()
    precondition(stuck.muted == false && stuck.volume == [0.5])

    // The guard holds the quiet until its input ends.
    var ends = [Int32](repeating: 0, count: 2)
    precondition(pipe(&ends) == 0)
    let held = Device(false, [0.5])
    let over = DispatchSemaphore(value: 0)
    let input = ends[0]
    Thread.detachNewThread { SoundGuard.run(held.output, input: input); over.signal() }
    precondition(over.wait(timeout: .now() + 0.2) == .timedOut)
    close(ends[1])
    precondition(over.wait(timeout: .now() + 30) == .success)
    precondition(held.said == ["mute true", "mute false"])
    close(input)

    // One guard for whoever asks; the last to let go ends it.
    var starts = 0, stops = 0
    let quiet = SoundQuiet(start: { starts += 1; return { stops += 1 } })
    precondition(quiet.quiet(1) && quiet.quiet(2) && quiet.quiet(1) && starts == 1)
    quiet.restore(1)
    quiet.restore(3)
    precondition(stops == 0)
    quiet.restore(2)
    quiet.restore(2)
    precondition(stops == 1)
    precondition(quiet.quiet(4) && starts == 2)
    // Where no guard starts, it says so and holds nothing.
    let unable = SoundQuiet(start: { nil })
    precondition(!unable.quiet(1))
    unable.restore(1)
    print("Sound rule tests passed")
}
// END sound rule tests

// BEGIN hold key rule tests
func testHoldKeyRules() {
    func watched(_ name: String) -> HoldKeyState { HoldKeyState(key: holdKeys.first { $0.name == name }!) }
    let command: UInt64 = 0x100000
    let shift: UInt64 = 0x20000
    let right = command | 0x10
    func change(_ state: inout HoldKeyState, _ code: Int64, _ flags: UInt64, secure: Bool = false) -> String? {
        state.saw(keyDown: false, code: code, flags: flags, secure: secure)
    }
    func keyDown(_ state: inout HoldKeyState, _ flags: UInt64) -> String? {
        state.saw(keyDown: true, code: 0, flags: flags, secure: false)
    }
    // Held and let go, with Caps Lock on or not.
    var key = watched("right-command")
    precondition(change(&key, 54, right) == "down")
    precondition(change(&key, 54, 0) == "up")
    precondition(change(&key, 54, right | 0x10000) == "down")
    precondition(change(&key, 54, 0x10000) == "up")
    precondition(change(&key, 54, 0) == nil)
    // Command and C on the right still copies and starts nothing: the hold is off, and its release says nothing.
    precondition(change(&key, 54, right) == "down")
    precondition(keyDown(&key, right) == "other")
    precondition(keyDown(&key, right) == nil)
    precondition(change(&key, 54, 0) == nil)
    // Another modifier while it is held, and it pressed beside one or beside its twin.
    precondition(change(&key, 54, right) == "down")
    precondition(change(&key, 56, right | shift | 0x2) == "other")
    precondition(change(&key, 54, shift | 0x2) == nil)
    precondition(change(&key, 54, right | shift | 0x2) == nil)
    precondition(change(&key, 54, right | 0x8) == nil)
    precondition(change(&key, 55, command | 0x8) == nil)
    precondition(keyDown(&key, 0) == nil)
    // Keys macOS hides start nothing.
    precondition(change(&key, 54, right, secure: true) == nil)
    // A release that no event told is read from the key itself, twice in a row.
    precondition(key.polled(pressed: false, secure: false) == nil)
    precondition(change(&key, 54, right) == "down")
    precondition(key.polled(pressed: false, secure: false) == nil)
    precondition(key.polled(pressed: true, secure: false) == nil)
    precondition(key.polled(pressed: false, secure: false) == nil)
    precondition(key.polled(pressed: false, secure: false) == "up")
    precondition(key.polled(pressed: false, secure: false) == nil)
    precondition(change(&key, 54, right) == "down")
    precondition(key.polled(pressed: true, secure: true) == "other")
    // Every key that is offered, and only it.
    precondition(holdKeys.map { $0.name } == ["right-command", "right-option", "right-control", "right-shift", "fn"])
    for offered in holdKeys {
        var one = watched(offered.name)
        precondition(change(&one, offered.code, offered.generic | offered.own) == "down")
        precondition(change(&one, offered.code, 0) == "up")
        // Its left one, which has the same modifier.
        if offered.twin != 0 { precondition(change(&one, offered.code - 1, offered.generic | offered.twin) == nil) }
    }
    // An arrow key carries the Fn flag by itself; alone it is no hold.
    var function = watched("fn")
    precondition(keyDown(&function, 0x800000) == nil)
    // The newest to ask is told, and the one before it again once that one has gone.
    final class Client {}
    let first = Client(), second = Client()
    var clients = HoldClients()
    precondition(clients.newest == nil)
    clients.join(first, holdKeys[0])
    clients.join(second, holdKeys[4])
    precondition(clients.newest?.client === second && clients.newest?.key.name == "fn")
    clients.leave(second)
    precondition(clients.newest?.client === first && clients.newest?.key.name == "right-command")
    clients.join(second, holdKeys[1])
    clients.join(first, holdKeys[2])
    precondition(clients.newest?.client === first && clients.newest?.key.name == "right-control")
    clients.leave(first)
    precondition(clients.newest?.client === second)
    clients.leave(second)
    precondition(clients.newest == nil)
    print("Hold key rule tests passed")
}
// END hold key rule tests
func testClearDraft() {
    let draft = "Selam 🍊"
    let count = draft.utf16.count
    precondition(ClearDraftValue(draft, count: count, caret: count) != nil)
    precondition(ClearDraftValue(draft, count: count, caret: 0) != nil)
    precondition(ClearDraftValue(draft, count: count, caret: count - 1) == nil)
    precondition(ClearDraftValue(draft, count: count, caret: count + 1) == nil)
    precondition(ClearDraftValue(draft, count: count + 1, caret: count) == nil)
    precondition(ClearDraftValue(String(repeating: "🍊", count: 1000), count: 2000, caret: 2000) != nil)
    for text in ["", "  ", "\u{a0}", "\u{200b}", "••••", "***", "x\ny", "x\r", "x\t", "\u{202a}abc",
                 "x\u{2028}y", "x\u{2029}y", "x\u{fffc}", String(repeating: "x", count: 2001)] {
        precondition(ClearDraftValue(text, count: text.utf16.count, caret: 0) == nil)
    }
    let request: Json = ["version": 1, "x": -13.5, "y": 22.25, "app": "TextEdit"]
    for patch in [["version": true], ["y": false], ["x": Double.infinity], ["app": ""],
                  ["app": " TextEdit"], ["text": "x"], ["action": "set_value"]] as [Json] {
        do {
            _ = try dispatchNow("prepare_clear_draft", request.merging(patch) { _, next in next })
            preconditionFailure("invalid clear preparation")
        } catch let error as HelperError {
            precondition(error.code == "bad_request")
        } catch { preconditionFailure("unexpected error") }
    }

    // Opaque handles stand in for two controls. No AX reads, writes or app activity.
    let first = AXUIElementCreateApplication(5), second = AXUIElementCreateApplication(6)
    func context(_ text: String = "éa", caret: Int = 1, field: AXUIElement = first,
                 x: CGFloat = 0, name: String = "message") -> ClearDraftContext {
        let rect = CGRect(x: 0, y: 0, width: 600, height: 300)
        let entry = WindowEntry(id: 11, pid: 5, owner: "TextEdit", title: "Test", bounds: rect, layer: 0, z: 0)
        let surface = DraftSurface(entry: entry, launched: 1, element: field, point: CGPoint(x: 30, y: 40), scale: 2)
        let input = DraftField(role: "AXTextArea", identifier: name, bounds: rect.offsetBy(dx: x, dy: 0), caret: caret)
        let value = ClearDraftValue(text, count: text.utf16.count, caret: caret, afterWrite: text.isEmpty)!
        return ClearDraftContext(surface: surface, field: input, value: value)
    }
    let original = context()
    precondition(original.matches(context()))
    for changed in [context(caret: 0), context("éb"), context("e\u{301}a", caret: 2), context(field: second),
                    context(x: 1), context(name: "other")] {
        precondition(!original.matches(changed))
    }
    precondition(!original.matches(context(), afterWrite: true))
    precondition(!original.matches(context("", caret: 0, field: second), afterWrite: true))
    precondition(original.matches(context("", caret: 0), afterWrite: true))

    let grant = ClearDraftGrant(context: original, escapes: 0)
    precondition(!grant.current(uptime: grant.expires) && !grant.current(now: grant.wallExpiry))
    precondition(Set(grant.preview.keys) == ["token", "app", "hwnd", "pid", "x", "y", "characters"])
    precondition(grant.preview["characters"] as? Int == 2)
    let confirm: Json = ["version": 1, "token": grant.token]
    for patch in [["token": UUID().uuidString], ["token": ""], ["version": 2], ["version": true],
                  ["text": ""], ["key": "enter"], ["app": "TextEdit"]] as [Json] {
        pendingClearDraft = grant
        precondition((try? consumeClearDraft(confirm.merging(patch) { _, next in next })) == nil)
        precondition(pendingClearDraft == nil)
    }
    pendingClearDraft = grant
    precondition((try? consumeClearDraft(confirm))?.token == grant.token)
    precondition((try? consumeClearDraft(confirm)) == nil)
}

func testDraftBoundary() {
    for indent in ["", " ", "\u{a0}", " \u{a0} "] {
        for marker in ["› ", "❯\u{a0}"] {
            let prefix = indent + marker
            let text = "🍊\r\n" + prefix + "Selam"
            let context = DraftContext(text + "\r\n", start: 25, insertion: 25 + text.utf16.count)
            precondition(context?.boundary?.atEnd == true && context?.boundary?.category == "word")
            precondition(draftRow(prefix + "1. Proceed", caret: prefix.utf16.count) == nil)
        }
    }
    testDraftChecks()
    let aim: Json = ["version": 1, "x": 10, "y": 10, "app": "TextEdit", "expiresAt": nowMs().rounded() + 2500]
    for invalid in [["x": true], ["y": -140000], ["app": " App"], ["expiresAt": false],
                    ["expiresAt": nowMs().rounded() + 8000], ["expiresAt": 0], ["text": "x"], ["press": true]] as [Json] {
        do {
            _ = try dispatchNow("prepare_draft_focus", aim.merging(invalid) { _, replacement in replacement })
            preconditionFailure("invalid draft focus request")
        } catch let error as HelperError {
            precondition(error.code == "bad_request" || error.code == "target_changed")
        } catch { preconditionFailure("unexpected error") }
    }
    for (expected, samples) in [
        "word": ["selam merhaba", "ışık", "e\u{301}", "α", "я", "אב", "مَرْحَبًا", "दुनिया", "বাংলা", "9", "٣"],
        "space": [" ", "a\u{a0}", "a\t", "a\n", "\r\n"],
        "punctuation": ["?", ".", "!", ")", "”", "؟", "…", "।"],
        "other": ["汉", "ひ", "カ", "ส", "ก้", "🍊", "(", "-"],
        "empty": [""]
    ] {
        for text in samples {
            let edge = DraftBoundary(text, caret: text.utf16.count)
            precondition(edge?.category == expected && edge?.atEnd == true, "incorrect boundary for \(text)")
        }
    }
    let paragraph = "first\n🍊word"
    precondition(DraftBoundary(paragraph, caret: 0)?.atEnd == false)
    precondition(DraftBoundary(paragraph, caret: 5)?.atEnd == false)
    precondition(DraftBoundary(paragraph, caret: 6)?.category == "space")
    precondition(DraftBoundary(paragraph, caret: 7) == nil)
    precondition(DraftBoundary(paragraph, caret: 8)?.category == "other")
    precondition(DraftBoundary(paragraph, caret: 12)?.atEnd == true)
    precondition(DraftBoundary(paragraph, caret: -1) == nil)
    precondition(DraftBoundary(paragraph, caret: Int.max) == nil)
    precondition(DraftBoundary("e\u{301}", caret: 1) == nil)
    let prompt = "output\n  › merhaba"
    let caret = 100 + prompt.utf16.count
    let visible = prompt + "\r\nstatus"
    let row = DraftContext(visible, start: 100, insertion: caret)
    precondition(row?.boundary?.atEnd == true && row?.boundary?.category == "word")
    precondition(DraftContext(visible, start: 100, insertion: caret - 1)?.boundary?.atEnd == false)
    // Padding drawn to the edge is not text after the caret.
    precondition(DraftContext(prompt + "  \n", start: 100, insertion: caret)?.boundary?.atEnd == true)
    precondition(DraftContext("❯ \n", start: 100, insertion: 102)?.boundary?.category == "empty")

    // Produce deterministic summaries without requesting permissions or reading any windows.
    let sample = DraftBoundary("é", caret: 1)!
    func reply(window: Int = 10, pid: pid_t = 5, role: String = "AXTextArea", x: CGFloat = 0,
               offset: Int = 1, text: String = "é", launched: Double = 2) -> Json {
        let bounds = CGRect(x: 0, y: 0, width: 400, height: 200)
        let entry = WindowEntry(id: window, pid: pid, owner: "TextEdit", title: "Test", bounds: bounds, layer: 0, z: 0)
        let surface = DraftSurface(entry: entry, launched: launched, element: AXUIElementCreateApplication(pid),
                                   point: .zero, scale: 2)
        return try! sample.reply(surface: surface, role: role, identifier: "", bounds: bounds.offsetBy(dx: x, dy: 0),
                                 caret: offset, text: SHA256.hash(data: Data(text.utf8)))
    }
    let result = reply()
    let stamp = result["stamp"] as! String
    precondition(Set(result.keys) == ["atEnd", "boundary", "stamp"])
    precondition(result["atEnd"] as? Bool == true && result["boundary"] as? String == "word")
    precondition(stamp.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil)
    precondition(reply()["stamp"] as? String == stamp)
    for changed in [reply(window: 11), reply(pid: 6), reply(role: "AXTextField"), reply(x: -0.25),
                    reply(offset: 0), reply(text: "e\u{301}"), reply(launched: 3)] {
        precondition(changed["stamp"] as? String != stamp)
    }
    let request: Json = ["version": 1, "x": -0.25, "y": 12.5, "app": "TextEdit"]
    for invalid in [["version": true], ["version": 2], ["x": false], ["y": Double.infinity], ["x": -131073],
                    ["app": ""], ["app": "a\nb"], ["app": " TextEdit"], ["app": "/a"], ["text": "x"]] as [Json] {
        do {
            _ = try dispatchNow("draft_boundary", request.merging(invalid) { _, replacement in replacement })
            preconditionFailure("invalid draft boundary request")
        } catch let e as HelperError {
            precondition(e.code == "bad_request")
        } catch { preconditionFailure("unexpected error") }
    }
}

func testDrawnEditors() {
    // A sidebar, a divider and a composer with a placeholder after the caret.
    func pad(_ text: String, _ width: Int) -> String { text.padding(toLength: width, withPad: " ", startingAt: 0) }
    func split(_ rows: [(String, String)]) -> String {
        rows.map { pad($0.0, 30) + "┃" + pad($0.1, 90) }.joined(separator: "\n")
    }
    func offset(_ row: Int, _ column: Int) -> Int { row * 122 + 31 + column }
    let idle = split([("Files", "Output"), ("", ""), ("1. notes", " ∷ Ask anything"), ("", "")])
    let empty = DraftContext(idle, start: 7, insertion: 7 + offset(2, 3))!
    precondition(empty.boundary?.category == "empty" && empty.boundary?.atEnd == false)
    // Other output, and a shifted buffer, keep the same target. Its own row does not.
    let busy = split([("Files", "Output 42%"), ("working", ""), ("2. other", " ∷ Ask anything"), ("", "")])
    precondition(DraftContext(busy, start: 900, insertion: 900 + offset(2, 3)) == empty)
    let edited = split([("Files", "Output"), ("", ""), ("1. notes", " ∷ Ask something"), ("", "")])
    precondition(DraftContext(edited, start: 7, insertion: 7 + offset(2, 3)) != empty)
    precondition(DraftContext(idle, start: 7, insertion: 7 + offset(2, 4)) != empty)
    precondition(DraftContext("\n" + idle, start: 7, insertion: 8 + offset(2, 3)) != empty)

    // No marker is needed, including on a wrapped second row.
    let wrapped = split([("Files", ""), ("", " ∷ first words"), ("", "   second line"), ("", "")])
    let next = DraftContext(wrapped, start: 0, insertion: offset(2, 14))
    precondition(next?.boundary?.category == "word" && next?.boundary?.atEnd == true)
    let grid = wrapped as NSString
    let caretPane = DraftPane(grid, at: offset(2, 14))!
    precondition(draftRowsJoined(grid, DraftPane(grid, at: offset(1, 5))!, caretPane))
    precondition(!draftRowsJoined(grid, DraftPane(grid, at: offset(0, 5))!, caretPane))
    precondition(!draftRowsJoined(grid, DraftPane(grid, at: offset(1, 5) - 33)!, caretPane))
    precondition(DraftContext("Merhaba", start: 0, insertion: 7)?.boundary?.atEnd == true)

    // A blank row is a target only inside a drawn field.
    precondition(draftRow("output\n   \nstatus", caret: 8) == nil)
    let box = "╭────╮\n│    │\n╰────╯"
    precondition(draftRow(box, caret: 9) != nil && draftRow(box, caret: 2) == nil)

    for line in ["me@host dir % ", "me@host:~$ ", "[me@host ~]# ", "sh-5.2$ ls", "~/code ❯ ", "PS C:\\> ", "db=> ",
                 "PS C:\\Program Files> ", "(env) C:\\My Files> dir",
                 ">>> ", "[sudo] password for me: ", "Parola: ", "Passphrase: ****", "(END)", ":", "-- INSERT --"] {
        precondition(draftRow(line, caret: line.utf16.count) == nil, "unsafe row \(line)")
    }
    // Only the shape of a row refuses it, never its words, in any language. A secret that echoes nothing is the
    // system's secure input, which the press and the insertion check.
    precondition(draftRow("Enter your password\n∷ ", caret: 22) != nil)
    precondition(draftRow("∷ Yes\n  No", caret: 5) != nil && draftRow("∷ Evet\n  Hayır", caret: 6) != nil)
    for (rows, caret) in [("∷ Yes\n  2. No", 5), ("∷ Yes [y/n]", 11), ("∷ Evet (e/h)", 12), ("∷ Ja [j/n]", 10),
                          ("  ◉ First\n∷ Second", 18), ("Name: ", 6), ("Adı: ", 5), ("Code ****: ", 11)] {
        precondition(draftRow(rows, caret: caret) == nil, "unsafe shape \(rows)")
    }
    precondition(draftRow("∷ Press (shift/enter) for a new line", caret: 36) != nil)
    precondition(draftRow("∷ Note: ", caret: 8) != nil)
    precondition(draftRow("Password: ••••", caret: 14, command: false) == nil)
    precondition(draftRow("Password: ", caret: 10, command: false) != nil)
    precondition(draftRow("1. A list item", caret: 14, command: false) != nil)

    let sent = split([("Files", ""), ("", " ∷ Hello there"), ("", "")])
    precondition(draftDelivered(sent as NSString, caret: offset(1, 14), literal: "Hello there"))
    precondition(!draftDelivered(sent as NSString, caret: offset(1, 13), literal: "Hello there"))
    precondition(!draftDelivered(sent as NSString, caret: offset(1, 14), literal: "Hello  there"))
    // A wrap can drop the space at the break. Only the caret's row is evidence.
    precondition(!draftDelivered(wrapped as NSString, caret: offset(2, 14), literal: "words second line"))
    let broken = split([("Files", ""), ("", " ∷ Hello there"), ("", "   friend"), ("", "")])
    precondition(!draftDelivered(broken as NSString, caret: offset(2, 9), literal: "Hello there friend"))

    // A draft typed over a placeholder, beside a sidebar and changing output.
    func editor(_ output: String, _ side: String, _ input: String) -> String {
        [("Files", output), ("", ""), (side, input), ("", "")]
            .map { pad($0.0, 36) + "│" + pad($0.1, 60) }.joined(separator: "\n")
    }
    let inputStart = 2 * 98 + 37
    let waiting = editor("building 10%", "notes", " » Type a message")
    let target = DraftContext(waiting, start: 40, insertion: 40 + inputStart + 3)!
    precondition(target.boundary?.category == "empty")
    let moved = editor("building 80%", "other", " » Type a message")
    precondition(DraftContext(moved, start: 500, insertion: 500 + inputStart + 3) == target)
    let literal = "Merhaba, dünya ışığı"
    let typed = editor("done", "other", " » " + literal) as NSString
    let end = inputStart + 3 + literal.utf16.count
    precondition(draftDelivered(typed, caret: end, literal: literal))
    precondition(!draftDelivered(typed, caret: end, literal: literal.decomposedStringWithCanonicalMapping))
    precondition(!draftDelivered(typed, caret: end, literal: literal + " "))
    precondition(!draftDelivered(waiting as NSString, caret: inputStart + 3, literal: literal))

    let bounds = CGRect(x: 0, y: 0, width: 400, height: 200)
    func surface(_ title: String, command: Bool) -> DraftSurface {
        DraftSurface(entry: WindowEntry(id: 1, pid: 5, owner: "Any", title: title, bounds: bounds, layer: 0, z: 0),
                     launched: 1, element: AXUIElementCreateApplication(5), point: .zero, scale: 2,
                     drawn: true, command: command)
    }
    precondition(surface("a", command: true).matches(surface("b", command: true)))
    precondition(!surface("a", command: false).matches(surface("b", command: false)))
    precondition(!surface("a", command: true).matches(surface("a", command: false)))
    for invalid in [["review": false], ["review": "yes"]] as [Json] {
        let request: Json = ["version": 1, "x": 1, "y": 1, "app": "Any"]
        do {
            _ = try dispatchNow("draft_boundary", request.merging(invalid) { _, value in value })
            preconditionFailure("invalid review flag")
        } catch let error as HelperError {
            precondition(error.code == "bad_request")
        } catch { preconditionFailure("unexpected error") }
    }
}

func testEnclosingDraftField() {
    // Plain values stand in for controls. Each node's parent is the next index.
    let point = CGPoint(x: 30, y: 40)
    let area = CGRect(x: 0, y: 0, width: 400, height: 200)
    let text = DraftContent(role: "AXStaticText", bounds: CGRect(x: 20, y: 30, width: 80, height: 20))
    let group = DraftContent(role: "AXGroup", bounds: area)
    let field = DraftContent(role: "AXTextArea", bounds: area)
    var reads: [Int] = []
    func find(_ chain: [DraftContent], loop: Bool = false) -> Int? {
        reads = []
        return enclosingDraftField(0, at: point, same: { $0 == $1 }, read: { index in
            reads.append(index)
            let next: Int? = index + 1 < chain.count ? index + 1 : (loop ? 0 : nil)
            return (chain[index], next)
        })
    }
    func changed(_ base: DraftContent, _ edit: (inout DraftContent) -> Void) -> DraftContent {
        var copy = base
        edit(&copy)
        return copy
    }

    precondition(find([field]) == 0)
    precondition(find([text, field]) == 1)
    precondition(find([text, group, field]) == 2)
    // The first field ends the search. Nothing outside it is read here.
    precondition(find([text, field, group, field]) == 1 && reads == [0, 1])
    for role in ["AXTextField", "AXSearchField"] {
        precondition(find([text, changed(field) { $0.role = role }]) == 1)
    }
    precondition(find([text, changed(group) { $0.role = "AXList"; $0.subrole = "AXContentList" }, field]) == 2)
    precondition(find([changed(text) { $0.role = "AXHeading" }, field]) == 1)
    precondition(find([text, changed(group) { $0.subrole = "AXStrongStyleGroup" }, field]) == 2)
    precondition(find([changed(text) { $0.actions = ["AXShowMenu", "AXScrollToVisible"] }, field]) == 1)
    // A field may offer its own actions, as it can when it is hit directly.
    precondition(find([text, changed(field) { $0.actions = ["AXPress", "AXConfirm"] }]) == 1)

    // No field, a loop and a chain past the limit are all refused.
    precondition(find([text]) == nil && find([text, group]) == nil)
    precondition(find([text, group], loop: true) == nil && reads == [0, 1])
    precondition(find(Array(repeating: group, count: 15) + [field]) == 15)
    precondition(find(Array(repeating: group, count: 16) + [field]) == nil && reads.count == 16)

    // Refused at the hit, between it and the field, and on the field itself.
    let vetoes: [(inout DraftContent) -> Void] = [
        { $0.role = nil }, { $0.owned = false }, { $0.enabled = false }, { $0.hidden = true },
        { $0.protected = true }, { $0.modal = true }, { $0.bounds = nil },
        { $0.bounds = CGRect(x: 100, y: 100, width: 50, height: 20) },
        { $0.bounds = CGRect(x: 30, y: 40, width: 0, height: 20) },
        { $0.bounds = CGRect(x: 0, y: 0, width: CGFloat.infinity, height: 200) },
        { $0.subrole = "AXSecureTextField" }, { $0.role = "AXSecureTextField" }, { $0.subrole = "AXDialog" },
        { $0.subrole = "AXSystemDialog" }, { $0.role = "AXSheet" },
    ]
    for (index, veto) in vetoes.enumerated() {
        precondition(find([changed(text, veto), group, field]) == nil, "hit veto \(index)")
        precondition(find([text, changed(group, veto), field]) == nil, "content veto \(index)")
        precondition(find([text, group, changed(field, veto)]) == nil, "field veto \(index)")
    }
    // Interactive or unrecognized content is never passed through.
    var active: [(inout DraftContent) -> Void] = [
        { $0.linked = true }, { $0.popup = true }, { $0.actions = nil }, { $0.actions = ["AXPress"] },
        { $0.actions = ["AXShowMenu", "AXPick"] }, { $0.subrole = "AXApplicationDialog" },
        { $0.role = "AXList"; $0.subrole = nil },
    ]
    for role in ["AXLink", "AXButton", "AXCheckBox", "AXMenuItem", "AXImage", "AXCanvas", "AXCell",
                 "AXWebArea", "AXScrollArea", "AXWindow", "AXUnknown"] {
        active.append { $0.role = role }
    }
    for (index, veto) in active.enumerated() {
        precondition(find([changed(text, veto), field]) == nil, "active hit \(index)")
        precondition(find([text, changed(group, veto), field]) == nil, "active content \(index)")
    }

    precondition(draftEnclosureAllowed(role: "AXGroup", subrole: nil))
    precondition(draftEnclosureAllowed(role: "AXWindow", subrole: "AXStandardWindow"))
    precondition(!draftEnclosureAllowed(role: nil, subrole: nil))
    precondition(!draftEnclosureAllowed(role: "AXGroup", subrole: "AXApplicationAlertDialog"))
    for role in ["AXTextArea", "AXLink", "AXButton", "AXMenuItem"] {
        precondition(!draftEnclosureAllowed(role: role, subrole: nil))
    }
}

/// The draft checks by what a control is, the owner comparison, the press guard and the refusal words, without
/// reading a window or sending anything.
func testDraftChecks() {
    // The model's app name and a window's owner: one name, whatever its case or composition. Nothing else.
    for (a, b) in [("TextEdit", "textedit"), ("Café", "Cafe\u{301}"), ("ÇAY", "çay"), ("Notes", "Notes")] {
        precondition(sameAppName(a, b), "same name \(a)")
    }
    for (a, b) in [("Code", "Visual Studio Code"), ("Notes", "Notes "), ("Terminal", "iTerm2"), ("Mail", "Mai")] {
        precondition(!sameAppName(a, b), "other name \(a)")
    }
    precondition(validAppName("TextEdit") && validAppName("Çay Saati") && !validAppName(" Notes") && !validAppName(""))
    precondition(draftOwnerMismatch.code == "draft_owner_mismatch" && draftOwnerMismatch.check == "owner_name")

    // A refusal keeps its code and message and names its check.
    let named = boundaryRefusal.because("caret")
    precondition(named.code == boundaryRefusal.code && named.message == boundaryRefusal.message && named.check == "caret")
    precondition(boundaryRefusal.check == nil && focusChanged.because("busy").code == "target_changed")

    // What a control is decides. Its name never does, so no name is even read.
    func chain(_ role: String? = "AXTextArea", subrole: String? = nil, enabled: Bool? = nil, hidden: Bool? = nil,
               protected: Bool? = nil, modal: Bool? = nil, strict: Bool = true) -> String? {
        draftChainRefusal(role: role, subrole: subrole, enabled: enabled, hidden: hidden, protected: protected,
                          modal: modal, strict: strict)
    }
    precondition(chain() == nil && chain(strict: false) == nil && chain("AXGroup", subrole: "AXUnknown") == nil)
    precondition(chain(nil) == "chain")
    precondition(chain(enabled: false) == "field_state" && chain(hidden: true) == "field_state")
    precondition(chain(protected: true) == "protected" && chain(protected: true, strict: false) == "protected")
    precondition(chain("AXSecureTextField") == "secure_field")
    precondition(chain("AXTextField", subrole: "AXSecureTextField", strict: false) == "secure_field")
    precondition(chain(modal: true) == "modal" && chain(modal: true, strict: false) == nil)
    for (role, subrole) in [("AXSheet", nil), ("AXWindow", "AXDialog"), ("AXWindow", "AXSystemDialog")] as [(String, String?)] {
        precondition(chain(role, subrole: subrole) == "dialog" && chain(role, subrole: subrole, strict: false) == nil)
    }
    precondition(chain("AXWindow", subrole: "AXStandardWindow") == nil)

    // After its press a commit never answers as if nothing happened, and it keeps the check that refused.
    enum Other: Error { case failure }
    var ran = 0
    precondition((try? afterDraftPress { _ in ran += 1; return 7 }) == 7 && ran == 1)
    do {
        _ = try afterDraftPress { _ -> Int in throw boundaryRefusal.because("not_focused") }
        preconditionFailure("a refusal before the press")
    } catch let error as HelperError {
        precondition(error.code == "draft_boundary_unverified" && error.check == "not_focused")
    } catch { preconditionFailure("unexpected error") }
    for (thrown, check) in [(boundaryRefusal.because("focus_timeout"), "focus_timeout"),
                            (focusChanged.because("front_changed"), "front_changed"),
                            (draftRefusal, "after_press")] as [(HelperError, String)] {
        do {
            _ = try afterDraftPress { posted -> Int in posted(); throw thrown }
            preconditionFailure("an error after the press")
        } catch let error as HelperError {
            precondition(error.code == "draft_press_unconfirmed" && error.check == check)
        } catch { preconditionFailure("unexpected error") }
    }
    do {
        _ = try afterDraftPress { posted -> Int in posted(); throw Other.failure }
        preconditionFailure("an error after the press")
    } catch let error as HelperError {
        precondition(error.code == "draft_press_unconfirmed" && error.check == "after_press")
    } catch { preconditionFailure("unexpected error") }

    // Every check word is one the host lets through.
    for check in ["owner_name", "after_press", "focus_timeout", "secure_input", "hit_other_pid", "drawn_settable"] {
        precondition(check.range(of: "^[a-z_]{1,32}$", options: .regularExpression) != nil)
    }

    // Live text for a named app: a name that is not a plain name is refused before anything else is read. The
    // window is this helper's own, so nothing could be typed even if it were not.
    let text: Json = ["version": 1, "text": "a", "expiresAt": nowMs().rounded() + 2000, "hwnd": 7,
                      "pid": Int(getpid()), "exclude": [Int(getpid())]]
    for app: Any in [" Notes", "", "a\nb", 7, true, "/Notes"] {
        do {
            _ = try dispatchNow("live_text", text.merging(["app": app]) { $1 })
            preconditionFailure("an app name that is not plain")
        } catch let error as HelperError {
            precondition(error.code == "bad_request")
        } catch { preconditionFailure("unexpected error") }
    }
    print("Draft check tests passed")
}

func testTerminalDraft() {
    precondition(validDraftText("  Selam, bugün nasılsın? "))
    precondition(validDraftText(String(repeating: "🍊", count: 120)))
    for input in ["", "    ", "one\ntwo", "ok\r", "\t", "foo\u{1B}", "x\u{7f}", "a\u{2028}",
                  "a\u{2029}", "a\u{202e}", "a\u{200b}", "a\u{f700}", "a\u{2066}", "a\u{a0}b",
                  String(repeating: "🍊", count: 120) + "x"] {
        precondition(!validDraftText(input))
    }
    for prefix in "!/#@?$>-`" { precondition(!validDraftText("  \(prefix)test")) }
    let visible = "Output\n  › existing draft\n"
    let start = 120
    let insertion = start + visible.utf16.count - 1
    let context = DraftContext(visible, start: start, insertion: insertion)!
    precondition(context != DraftContext(visible, start: start, insertion: insertion - 1))
    precondition(context == DraftContext("Change\n  › existing draft\n", start: start, insertion: insertion))
    precondition(context != DraftContext("Output\n  › existing draff\n", start: start, insertion: insertion))
    precondition(draftRow("› ", caret: 2) != nil)
    precondition(draftRow("› \n\n", caret: 2) != nil)
    precondition(draftRow("› ", caret: 0) == nil)
    precondition(draftRow("› ", caret: 3) == nil)
    for line in ["% ", "$ ", "root # ", "name ❯ ", "Password: ", "› !exec", "› /request",
                 "› 1. Proceed", "› Confirm? [Y/n]", "› *****", "› ●●●"] {
        precondition(draftRow(line, caret: line.utf16.count) == nil)
    }
    precondition(draftRow("› One\n  2. Other", caret: 2) == nil)
    for marker in ["›", "❯"] {
        let prompt = "  \(marker)\u{a0}"
        let empty = DraftContext(prompt + "\n\nstatus", start: 120, insertion: 124)
        precondition(empty?.boundary?.atEnd == true && empty?.boundary?.category == "empty")
        let message = prompt + "İyi günler"
        let end = 120 + message.utf16.count
        let existing = DraftContext(message + "\r\n", start: 120, insertion: end)
        precondition(existing?.boundary?.atEnd == true && existing?.boundary?.category == "word")
        precondition(existing != DraftContext("  \(marker) İyi günler\r\n", start: 120, insertion: end))
        precondition(draftRow(prompt, caret: 3) == nil)
        for suffix in ["!exec", "/request", "1. Proceed", "Yes [Y/n]", "•••", "One\n  2. Other"] {
            precondition(draftRow(prompt + suffix, caret: 4) == nil)
        }
    }
    let req: Json = ["version": 1, "x": -12.5, "y": 102.25, "text": "ok"]
    precondition(draftNumber(req["x"]) == -12.5)
    for invalid in [["version": true], ["version": 2], ["x": true], ["y": Double.infinity],
                    ["x": 131073], ["text": "a\nb"], ["key": "enter"]] as [Json] {
        do {
            _ = try dispatchNow("prepare_terminal_draft", req.merging(invalid) { _, next in next })
            preconditionFailure("unsafe draft preparation")
        } catch let error as HelperError {
            precondition(error.code == "bad_request")
        } catch { preconditionFailure("unexpected error") }
    }
    // No AX calls or posting events. Use opaque handles to check a tab change.
    let entry = WindowEntry(id: 10, pid: 5, owner: "Terminal", title: "Test",
                            bounds: CGRect(x: 0, y: 0, width: 400, height: 200), layer: 0, z: 0)
    let surface = DraftSurface(entry: entry, launched: 1, element: AXUIElementCreateApplication(5),
                               point: .zero, scale: 2)
    let other = DraftSurface(entry: entry, launched: 1, element: AXUIElementCreateApplication(6),
                             point: .zero, scale: 2)
    precondition(surface.matches(surface) && !surface.matches(other))
    let focus = DraftFocus(surface: surface, front: 5, window: 10, revision: 42, escapes: 0,
                           deadline: ProcessInfo.processInfo.systemUptime + 2, expires: nowMs() + 2000,
                           press: true, terminal: true)
    precondition(!focus.current(uptime: focus.deadline))
    precondition(!focus.current(wall: focus.expires))
    precondition(!focus.current(wall: focus.expires - 5001))
    let commit: Json = ["version": 1, "token": focus.token]
    for patch in [["version": true], ["x": 0], ["token": UUID().uuidString], ["text": "x"]] as [Json] {
        pendingFocus = focus
        precondition((try? consumeDraftFocus(commit.merging(patch) { _, value in value })) == nil)
        precondition(pendingFocus == nil)
    }
    pendingFocus = focus
    precondition((try? consumeDraftFocus(commit))?.token == focus.token)
    precondition((try? consumeDraftFocus(commit)) == nil)
    let grant = TerminalDraft(surface: surface, context: context, literal: Data("é".utf8), escapes: 0)
    let confirm: Json = ["version": 1, "token": grant.token, "text": "é"]
    precondition(!grant.current(uptime: grant.expires))
    precondition(!grant.current(now: grant.wallExpiry))
    for change in [["text": "e\u{301}"], ["token": UUID().uuidString], ["text": "x\r"], ["key": "enter"]] as [Json] {
        pendingDraft = grant
        precondition((try? consumeDraft(confirm.merging(change) { _, next in next })) == nil)
        precondition(pendingDraft == nil)
    }
    pendingDraft = grant
    precondition((try? consumeDraft(confirm)) != nil)
    precondition((try? consumeDraft(confirm)) == nil)
}

func testActionReadWaits() {
    var waits: [TimeInterval] = []
    waitBeforeActionRead("invoke", visibleOnly: true) { waits.append($0) }
    precondition(waits.isEmpty)
    for action in ["invoke", "press", "toggle", "select", "set_value"] {
        waits.removeAll()
        waitBeforeActionRead(action, visibleOnly: false) { waits.append($0) }
        precondition(waits == [0.12])
    }
}

func testAXSnapshotPlanning() {
    precondition(!needsValueProbe(role: "AXSlider", actions: ["value"]))
    precondition(!needsValueProbe(role: "AXCheckBox", actions: []))
    precondition(needsValueProbe(role: "AXTextField", actions: []))
    var selectionProbes = 0
    func canSelect() -> Bool { selectionProbes += 1; return true }
    precondition(offersSelection(role: "AXRow", selected: false, probe: canSelect))
    precondition(offersSelection(role: "AXTab", selected: nil, probe: canSelect))
    precondition(!offersSelection(role: "AXRow", selected: nil, probe: canSelect))
    precondition(!offersSelection(role: "AXButton", selected: nil, probe: canSelect))
    precondition(selectionProbes == 0)
    precondition(offersSelection(role: "AXCell", selected: false, probe: canSelect))
    precondition(selectionProbes == 1)

    // Creating an opaque AX handle does not read any application or start a GUI session.
    let pid = getpid()
    let handle = AXUIElementCreateApplication(pid)
    let nodes = [-1, 0, 1, 0, 0].map { ReadNode(handle, parent: $0, depth: 0) }
    for (i, name) in ["Root", "OK", "OK", "Cancel", "OK"].enumerated() {
        nodes[i].role = i == 0 ? "AXWindow" : "AXButton"
        nodes[i].name = name
    }
    let fingerprints = fingerprintsFor(nodes, pid: pid, processStart: 42)
    precondition(fingerprints.map(\.ordinal) == [0, 0, 0, 0, 1])
    precondition(fingerprints[1].parentPath == fingerprints[4].parentPath)
    precondition(fingerprints[1].parentPath != fingerprints[2].parentPath)
    precondition(fingerprints.allSatisfy { $0.processStart == 42 })
    nodes[0].fingerprint = fingerprints[0]

    let cache = SnapshotCache()
    func index(_ revision: Int) -> Snapshot {
        Snapshot(revision: revision, windowId: 5, pid: pid, nodes: nodes,
                 total: nodes.count, truncated: false, readMs: 0, axRequests: 0,
                 selectedText: nil, app: "Test", title: "Root")
    }
    let older = cache.nextRevision()
    let newer = cache.nextRevision()
    cache.put(index(newer))
    cache.put(index(older))
    precondition(cache.get(5)?.revision == newer)
    cache.invalidate(5)
    cache.put(index(newer))
    precondition(cache.get(5) == nil)
    let next = cache.nextRevision()
    cache.put(index(next))
    precondition(cache.get(5)?.revision == next)
    // Invalid requests fail before any window lookup or accessibility read.
    for invalid in [["action": "toggle"], ["action": "invoke"],
                    ["action": "invoke", "expectedPoint": ["x": true, "y": 1]],
                    ["action": "invoke", "expectedPoint": ["x": 1.0, "y": Double.infinity]]] as [Json] {
        do {
            _ = try dispatchNow("invoke_visible", invalid)
            preconditionFailure("unsafe visible press")
        } catch let e as HelperError {
            precondition(e.code == "bad_request")
        } catch { preconditionFailure("unexpected error") }
    }
    let pointRequest: Json = ["version": 1, "pid": 1, "hwnd": 1, "app": "Fixture", "title": "Test",
                             "bounds": ["x": 0, "y": 0, "width": 200, "height": 100],
                             "scale": 2, "x": 1, "y": 2, "revision": 0]
    for invalid in [["version": 2], ["pid": true], ["x": false], ["y": Double.nan],
                    ["hwnd": 0.5], ["scale": 0], ["revision": -1]] as [Json] {
        do {
            _ = try dispatchNow("press_at_point", pointRequest.merging(invalid) { _, replacement in replacement })
            preconditionFailure("unsafe point press")
        } catch let e as HelperError {
            precondition(e.code == "bad_request")
        } catch { preconditionFailure("unexpected error") }
    }
    precondition(labelSpan(in: "0. Alpha    1. Bravo  ", at: 15, name: "1. Bravo") != nil)
    precondition(labelSpan(in: "1. Bravo", at: 3, name: "1") == nil)
    precondition(labelSpan(in: "1. Bravo", at: 0, name: "1") == nil)
    precondition(labelSpan(in: "Bravo  Bravo", at: 1, name: "Bravo") == nil)
    precondition(labelSpan(in: "0. Alpha   1. Bravo", at: 2, name: "1. Bravo") == nil)
    precondition(labelSpan(in: "1. Bravo!", at: 3, name: "1. Bravo") == nil)
    precondition(labelSpan(in: " 2. İkinci seçenek  ", at: 8, name: "2. İkinci seçenek") != nil)
    precondition(labelSpan(in: "› 1. Bravo   ", at: 6, name: "1. Bravo") != nil)
    precondition(labelSpan(in: "Other 1. Bravo   ", at: 8, name: "1. Bravo") == nil)
    let sample = CGContext(data: nil, width: 4, height: 4, bitsPerComponent: 8, bytesPerRow: 16,
        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    let entry = WindowEntry(id: 1, pid: 2, owner: "Test", title: "Window", bounds: CGRect(x: 0, y: 0, width: 4, height: 4), layer: 0, z: 0)
    let frames = VisualFrames()
    let first = VisualFrame(entry: entry, image: sample.makeImage()!, revision: 1)
    let scaled = WindowEntry(id: 1, pid: 2, owner: "Test", title: "Window",
                             bounds: CGRect(x: -2, y: 1, width: 2, height: 2), layer: 0, z: 0)
    let frame = VisualFrame(entry: scaled, image: first.image, revision: 1)
    precondition((try? labelImageRect(frame, label: CGRect(x: -1.5, y: 2, width: 1, height: 0.5))) ==
        CGRect(x: 1, y: 2, width: 2, height: 1))
    precondition((try? labelImageRect(frame, label: entry.bounds)) == nil)
    let second = VisualFrame(entry: entry, image: sample.makeImage()!, revision: 1)
    frames.remember(first)
    frames.remember(second)
    precondition(frames.consume(first.token) == nil)
    precondition(frames.consume(second.token)?.token == second.token)
    precondition(frames.consume(second.token) == nil)
    let visualRequest = pointRequest.merging(["token": UUID().uuidString, "label": "1. Bravo",
        "expiresAt": (Date().timeIntervalSince1970 * 1000).rounded() + 1000] as Json) { _, next in next }
    for invalid in [["token": ""], ["label": "mixed\nrows"], ["expiresAt": true],
                    ["label": "   "], ["label": "Text\u{202e}"], ["revision": -1]] as [Json] {
        do {
            _ = try dispatchNow("press_visual_point", visualRequest.merging(invalid) { _, next in next })
            preconditionFailure("invalid visual click")
        } catch let e as HelperError {
            precondition(e.code == "bad_request")
        } catch { preconditionFailure("unexpected error") }
    }
    // An unknown token is refused before any window lookup.
    do {
        _ = try dispatchNow("press_visual_point", visualRequest)
        preconditionFailure("unknown frame accepted")
    } catch let e as HelperError {
        precondition(e.code == "pointer_target_unverified")
    } catch { preconditionFailure("unexpected error") }
    print("AX snapshot planning tests passed")
}

// BEGIN live input part tests
func testLiveInputParts() {
    // A button: absent is the left one, and only the three names count.
    precondition(liveButton(nil) == .left && liveButton("right") == .right && liveButton("middle") == .middle)
    for bad: Any in ["back", "Left", "", 1, true] { precondition(liveButton(bad) == nil) }
    precondition(LiveButton.right.down == .rightMouseDown && LiveButton.right.up == .rightMouseUp)
    precondition(LiveButton.middle.down == .otherMouseDown && LiveButton.middle.up == .otherMouseUp)
    precondition(LiveButton.left.number == 0 && LiveButton.right.number == 1 && LiveButton.middle.number == 2)

    // A click carries its button and the modifiers held, and nothing of a key or a wheel.
    let click: Json = ["version": 1, "expiresAt": 1_900_000_000_000.0, "flags": ["shift", "fn"], "exclude": [],
                       "x": 20, "y": 41, "scale": 2, "hwnd": 7]
    precondition(liveInputRequest(click, wheel: true, click: true)?.button == .left)
    precondition(liveInputRequest(click, wheel: true, click: true)?.flags == ["shift", "fn"])
    precondition(liveInputRequest(click.merging(["button": "middle"]) { $1 }, wheel: true, click: true)?.button == .middle)
    for bad: Json in [["button": "back"], ["button": true], ["dy": 1], ["flags": ["hyper"]], ["character": "a"],
                      ["code": 3], ["pid": 9]] {
        precondition(liveInputRequest(click.merging(bad) { $1 }, wheel: true, click: true) == nil)
    }

    // It can carry the visible name of what it is meant for, one plain line. Nothing else names one.
    precondition(liveInputRequest(click.merging(["label": "Wi\u{2011}Fi"]) { $1 }, wheel: true, click: true)?.label == "Wi\u{2011}Fi")
    for bad: Any in ["", " Open", "two\nrows", String(repeating: "a", count: 161), 1, NSNull()] {
        precondition(liveInputRequest(click.merging(["label": bad]) { $1 }, wheel: true, click: true) == nil)
    }

    // A key is named by a code or by one character, never both.
    let key: Json = ["version": 1, "expiresAt": 1_900_000_000_000.0, "flags": ["command"], "exclude": [],
                     "hwnd": 7, "pid": 99]
    precondition(liveInputRequest(key.merging(["character": "ö"]) { $1 }, wheel: false)?.character == "ö")
    precondition(liveInputRequest(key.merging(["character": "o\u{308}"]) { $1 }, wheel: false)?
        .character?.unicodeScalars.count == 1)
    precondition(liveInputRequest(key.merging(["character": "+"]) { $1 }, wheel: false)?.code == nil)
    for bad: Json in [[:], ["character": "ab"], ["character": ""], ["character": "\n"], ["character": "\u{2028}"],
                      ["character": 1], ["character": "a", "code": 0]] {
        precondition(liveInputRequest(key.merging(bad) { $1 }, wheel: false) == nil)
    }
    precondition(liveCharacter("\u{1F44D}\u{1F3FD}") != nil && liveCharacter("\u{1F468}\u{200D}\u{1F469}") != nil)
    precondition(liveCharacter("\t") == nil && liveCharacter("\u{7f}") == nil && liveCharacter(String(repeating: "\u{301}", count: 17)) == nil)

    // A modifier on its own: its own flag, side bit included, on the press only. One that is held already is refused.
    let shift = try! modifierTapFlags(code: 56, held: .maskCommand)!
    precondition(shift.down == CGEventFlags(rawValue: 0x120002) && shift.up == .maskCommand)
    let fn = try! modifierTapFlags(code: 63, held: [])!
    precondition(fn.down == .maskSecondaryFn && fn.up == [])
    precondition(try! modifierTapFlags(code: 17, held: .maskShift) == nil)
    for (code, held) in [(56, CGEventFlags.maskShift), (60, .maskShift), (63, .maskSecondaryFn), (55, .maskCommand)] {
        do { _ = try modifierTapFlags(code: code, held: held); preconditionFailure("a held modifier pressed again") }
        catch let error as HelperError { precondition(error.code == "bad_request") }
        catch { preconditionFailure("unexpected error") }
    }
    precondition(flagsOf(["fn", "shift"]) == [.maskSecondaryFn, .maskShift])

    // A second click at the same place soon enough is a double-click, a third a triple, and so on.
    // Exactly the interval still counts.
    let first = LiveClick(window: 7, pid: 99, bounds: CGRect(x: 0, y: 0, width: 400, height: 300),
                          point: CGPoint(x: 10, y: 20), button: .left, up: 100, count: 1, actions: 5, escapes: 0)
    func again(_ count: Int) -> LiveClick {
        LiveClick(window: first.window, pid: first.pid, bounds: first.bounds, point: first.point, button: first.button,
                  up: first.up, count: count, actions: first.actions, escapes: first.escapes)
    }
    func next(_ last: LiveClick?, window: Int = 7, pid: pid_t = 99, bounds: CGRect = CGRect(x: 0, y: 0, width: 400, height: 300),
              point: CGPoint = CGPoint(x: 10, y: 20), button: LiveButton = .left, arrival: TimeInterval = 100.3,
              actions: UInt64 = 5, escapes: Int = 0) -> Int {
        liveClickCount(after: last, window: window, pid: pid, bounds: bounds, point: point, button: button,
                       arrival: arrival, interval: 0.5, actions: actions, escapes: escapes)
    }
    precondition(next(nil) == 1 && next(first) == 2 && next(again(2)) == 3 && next(again(3)) == 4 && next(again(4)) == 5)
    precondition(next(first, arrival: 100.5) == 2 && next(again(Int.max)) == 1)
    for count in [next(first, window: 8), next(first, pid: 1), next(first, bounds: CGRect(x: 1, y: 0, width: 400, height: 300)),
                  next(first, point: CGPoint(x: 10.5, y: 20)), next(first, button: .right), next(first, arrival: 100.51),
                  next(first, arrival: 99.9), next(first, actions: 6), next(first, escapes: 1)] {
        precondition(count == 1)
    }
    // Whatever resets the record while a click is under way keeps it from counting, and from being kept.
    let clicks = LiveClicks()
    clicks.record(first, since: clicks.begin())
    precondition(clicks.count(since: clicks.begin()) { next($0) } == 2)
    let late = clicks.begin()
    clicks.reset()
    precondition(clicks.count(since: late) { _ in 2 } == 1)
    clicks.record(first, since: late)
    precondition(clicks.count(since: clicks.begin()) { next($0) } == 1)
    precondition(liveClickNeutralCommands.contains("windows") && liveClickNeutralCommands.contains("live_click"))
    for command in ["live_key", "live_text", "live_scroll", "press_point", "key", "click", "focus", "act"] {
        precondition(!liveClickNeutralCommands.contains(command))
    }

    // A made-up layout. Key 0 types a and A, with or without command. Key 1 types ö with option, key 2 types it
    // decomposed with nothing. The keypad's key 83 types 1, and key 4 types it with shift. Only the keypad
    // types 0 (key 82) and 2 (key 84, and key 85 with shift), and with command + (key 69). Key 5 types two
    // characters, key 36 a Return, and key 6 nothing, as a dead key does.
    let fake: [Int: [UInt32: String]] = [
        0: [0: "a", 2: "A", 1: "a", 3: "A"], 1: [8: "ö"], 2: [0: "o\u{308}"], 83: [0: "1"], 4: [2: "1"],
        82: [0: "0"], 84: [0: "2"], 85: [2: "2"], 69: [1: "+"], 5: [0: "ch"], 36: [0: "\r"], 7: [10: "Ω"],
    ]
    let plain = layoutKeyMap(command: false) { fake[$0]?[$1] }
    precondition(plain["a"] == LayoutKey(code: 0, shift: false, option: false))
    precondition(plain["A"] == LayoutKey(code: 0, shift: true, option: false))
    precondition(plain["ö"] == LayoutKey(code: 2, shift: false, option: false))
    // A key off the keypad wins even when it needs shift. The keypad stands in for what nothing else types,
    // and one keypad key never replaces another.
    precondition(plain["1"] == LayoutKey(code: 4, shift: true, option: false))
    precondition(plain["0"] == LayoutKey(code: 82, shift: false, option: false))
    precondition(plain["2"] == LayoutKey(code: 84, shift: false, option: false))
    precondition(plain["Ω"] == LayoutKey(code: 7, shift: true, option: true) && plain["Ω"]?.flags == ["shift", "option"])
    precondition(plain["ch"] == nil && plain["c"] == nil && plain["\r"] == nil && plain["+"] == nil && plain.count == 7)
    let command = layoutKeyMap(command: true) { fake[$0]?[$1] }
    precondition(command["a"] == LayoutKey(code: 0, shift: false, option: false))
    precondition(command["+"] == LayoutKey(code: 69, shift: false, option: false))
    precondition(command["A"] == LayoutKey(code: 0, shift: true, option: false) && command.count == 3)
    print("Live input part tests passed")
}
// END live input part tests

/// No window is asked about and nothing is pressed: the window server's answers are made up.
func testSurfacePress() {
    func entry(_ id: Int, pid: pid_t, layer: Int) -> WindowEntry {
        WindowEntry(id: id, pid: pid, owner: "Fixture", title: "", bounds: CGRect(x: 0, y: 0, width: 40, height: 40), layer: layer, z: 0)
    }
    // Front to back: a pointer drawn in no picture, the session's own bar, a menu bar item, an ordinary window.
    let stack = [(entry(4, pid: 90, layer: 1000), false), (entry(3, pid: 42, layer: 101), true),
                 (entry(2, pid: 673, layer: 25), true), (entry(1, pid: 7, layer: 0), true)]
    func pressed(_ stack: [(WindowEntry, Bool)], passing: [pid_t] = []) -> Int? {
        pressWindow(at: .zero, passing: passing, hit: { _, below in
            guard below != 0 else { return stack.first?.0.id ?? 0 }
            let next = stack.firstIndex { $0.0.id == below }.map { $0 + 1 } ?? stack.count
            return next < stack.count ? stack[next].0.id : 0
        }, describe: { id in stack.first { $0.0.id == id }.map { (entry: $0.0, shown: $0.1) } })?.id
    }
    precondition(pressed(stack, passing: [42]) == 2 && pressed(stack) == 3)
    precondition(pressed(Array(stack.suffix(1))) == 1 && pressed([]) == nil && pressed(Array(stack.prefix(1))) == nil)
    // An ordinary window of an excluded process is never looked through: whatever is behind it is not what is seen.
    precondition(pressed([(entry(5, pid: 42, layer: 0), true)] + stack, passing: [42]) == 5)
    // A window server that keeps naming one window ends the search.
    precondition(pressWindow(at: .zero, hit: { _, _ in 4 }, describe: { _ in (entry: entry(4, pid: 90, layer: 1000), shown: false) }) == nil)

    let press = [kAXPressAction as String]
    let row = PointNode(role: "AXMenuItem", actions: [kAXCancelAction, kAXPickAction, kAXPressAction])
    let menu = PointNode(role: "AXMenu"), app = PointNode(role: "AXApplication")
    precondition(pointerFollowingControl([row, menu, app]) == 0)
    // A control of its own inside a menu row is pressed before the row.
    precondition(pointerFollowingControl([PointNode(role: "AXImage"), PointNode(role: "AXCheckBox", actions: press), row, menu]) == 1)
    precondition(pointerFollowingControl([PointNode(role: "AXStaticText"), row, menu]) == 1)
    precondition(pointerFollowingControl([PointNode(role: "AXDockItem", subrole: "AXApplicationDockItem", actions: press), app]) == 0)
    precondition(pointerFollowingControl([PointNode(role: "AXMenuBarItem", actions: press), PointNode(role: "AXMenuBar"), app]) == 0)
    // A menu bar item of an app is a window that takes the events, as a panel's controls do.
    precondition(pointerFollowingControl([PointNode(role: "AXMenuBarItem", subrole: "AXMenuExtra", actions: press), app]) == nil)
    precondition(pointerFollowingControl([PointNode(role: "AXCheckBox", actions: press), PointNode(role: "AXWindow")]) == nil)
    precondition(pointerFollowingControl([]) == nil)

    precondition(pointerFollowingAction(.left, flags: [], actions: [kAXPickAction, kAXPressAction]) == kAXPressAction)
    precondition(pointerFollowingAction(.left, flags: [], actions: [kAXPickAction]) == kAXPickAction)
    precondition(pointerFollowingAction(.right, flags: [], actions: [kAXPressAction, kAXShowMenuAction]) == kAXShowMenuAction)
    // Pressing a control carries no held key and has no middle button, so nothing stands in for them.
    precondition(pointerFollowingAction(.left, flags: .maskAlternate, actions: press) == nil)
    precondition(pointerFollowingAction(.middle, flags: [], actions: press) == nil)
    precondition(pointerFollowingAction(.right, flags: [], actions: press) == nil)

    // Control Center and macOS's prompts give their windows one kind. Only on a system surface, where the process that
    // owns it is checked, does the kind alone stop nothing. A password field stays refused everywhere.
    let panel = PointNode(role: "AXWindow", subrole: "AXSystemDialog")
    let toggle = PointNode(role: "AXCheckBox", name: "Wi\u{2011}Fi", enabled: true, actions: press)
    func onSurface(_ node: PointNode) -> PointNode { var node = node; node.onSurface = true; return node }
    precondition(!panel.safe && onSurface(panel).safe)
    precondition(!onSurface(PointNode(role: "AXTextField", subrole: "AXSecureTextField")).safe)
    precondition(!onSurface(PointNode(role: "AXMenuItem", enabled: false)).safe)
    precondition(try! choosePointTarget([toggle, panel].map(onSurface), name: "") == 0)
    // A dialog still needs the control's name.
    let alert = PointNode(role: "AXWindow", subrole: "AXDialog")
    for (name, refused) in [("", true), ("Other", true), ("Wi-Fi", false)] {
        do { _ = try choosePointTarget([toggle, alert].map(onSurface), name: name); precondition(!refused) }
        catch { precondition(refused && (error as? HelperError)?.code == "visual_label") }
    }

    // Secure input keeps keys from the app that holds it, and from any app while its holder is unknown.
    func blocks(_ enabled: Bool, _ holder: pid_t?, app: Bool = true) -> Bool {
        secureInputBlocks(7, enabled: enabled, holder: { holder }, isApp: { _ in app })
    }
    precondition(blocks(true, 7) && blocks(true, nil) && blocks(true, 8, app: false))
    precondition(!blocks(true, 8) && !blocks(false, 7) && !blocks(false, nil))

    // A malformed question is refused before anything is looked at.
    for bad: Json in [[:], ["version": 1, "x": 1, "y": 2, "scale": 0, "exclude": []], ["version": 1, "x": 1, "y": 2, "scale": 2],
                      ["version": 1, "x": 200_000, "y": 2, "scale": 2, "exclude": []],
                      ["version": 1, "x": 1, "y": 2, "scale": 2, "exclude": [0]]] {
        do { _ = try dispatchNow("live_target", bad); preconditionFailure("a malformed question was answered") }
        catch { precondition((error as? HelperError)?.code == "bad_request") }
    }
    print("Surface press tests passed")
}

func testLiveDragParts() {
    precondition(LiveButton.left.dragged == .leftMouseDragged && LiveButton.right.dragged == .rightMouseDragged &&
                 LiveButton.middle.dragged == .otherMouseDragged)
    // A drag ends a run of live clicks, and has the time its legs, its checks and the watch after it need. Stopping
    // one posts nothing, so a run goes on across it.
    precondition(!liveClickNeutralCommands.contains("live_drag") && opLimitSeconds("live_drag", [:]) >= 13)
    precondition(liveClickNeutralCommands.contains("live_drag_stop"))

    // A drag carries its path in physical pixels, a time for each leg, a button, the modifiers held and a token.
    let drag: Json = ["version": 1, "expiresAt": 1_900_000_000_000.0, "flags": ["shift"], "exclude": [42], "hwnd": 7,
                      "scale": 2, "path": [["x": 20, "y": 40], ["x": 220, "y": 40], ["x": 220, "y": 140]] as [Json],
                      "durations": [0, 250], "token": 77]
    func with(_ change: Json) -> LiveDragRequest? { liveDragRequest(drag.merging(change) { $1 }) }
    let read = liveDragRequest(drag)
    precondition(read?.token == 77 && with(["token": liveDragMaxToken])?.token == liveDragMaxToken)
    precondition(read?.path == [CGPoint(x: 10, y: 20), CGPoint(x: 110, y: 20), CGPoint(x: 110, y: 70)])
    precondition(read?.durations == [0, 250] && read?.button == .left && read?.flags == ["shift"] && read?.exclude == [42])
    precondition(read?.hwnd == 7 && read?.scale == 2 && read?.guarded.point == CGPoint(x: 10, y: 20))
    precondition(read?.guarded.flags == ["shift"] && read?.guarded.exclude == [42] && read?.guarded.hwnd == 7)
    precondition(with(["button": "right"])?.button == .right && with(["button": "middle"])?.button == .middle)
    func line(_ count: Int) -> [Json] { (0..<count).map { ["x": $0, "y": -$0] as Json } }
    precondition(with(["path": line(2), "durations": [0]])?.path.count == 2)
    precondition(with(["path": line(32), "durations": Array(repeating: 0, count: 31)])?.path.count == 32)
    precondition(with(["durations": [5_000, 5_000]])?.durations == [5_000, 5_000])
    precondition(with(["path": [["x": -131_072, "y": 131_072], ["x": 0.5, "y": 1]] as [Json], "durations": [0]]) != nil)
    for bad: Json in [
        ["version": 2], ["version": true], ["button": "back"], ["button": "Left"], ["button": true],
        ["flags": ["hyper"]], ["flags": ["shift", "shift"]], ["hwnd": 0], ["hwnd": 1.5], ["scale": 0], ["expiresAt": 1.5],
        ["exclude": [0]], ["x": 1], ["dy": 1], ["code": 3], ["character": "a"], ["pid": 9], ["to": ["x": 1, "y": 1]],
        ["path": line(1), "durations": [Int]()], ["path": line(33), "durations": Array(repeating: 0, count: 32)],
        ["durations": [0]], ["durations": [0, 0, 0]], ["durations": [-1, 0]], ["durations": [5_001, 0]],
        ["path": line(4), "durations": [5_000, 5_000, 1]], ["durations": [0.5, 0]], ["durations": [true, 0]],
        ["durations": ["0", 0]], ["durations": 0],
        ["path": [["x": 0, "y": 0], ["x": 131_073, "y": 0], ["x": 1, "y": 1]] as [Json]],
        ["path": [["x": 0, "y": 0], ["x": Double.nan, "y": 0], ["x": 1, "y": 1]] as [Json]],
        ["path": [["x": 0, "y": 0], ["x": 1], ["x": 1, "y": 1]] as [Json]],
        ["path": [["x": 0, "y": 0], ["x": "1", "y": 1], ["x": 1, "y": 1]] as [Json]],
        ["path": [1, 2, 3]], ["path": "0,0"],
        ["token": 0], ["token": -1], ["token": 1.5], ["token": true], ["token": "77"], ["token": Double.infinity],
        ["token": Double(liveDragMaxToken) * 2],
    ] {
        precondition(with(bad) == nil)
    }
    precondition(liveDragRequest(drag.filter { $0.key != "path" }) == nil && liveDragRequest(drag.filter { $0.key != "durations" }) == nil)
    precondition(liveDragRequest(drag.filter { $0.key != "token" }) == nil)

    precondition(liveDragToken(1) == 1 && liveDragToken(0) == nil && liveDragToken(true) == nil && liveDragToken(nil) == nil)

    // A leg without a time moves at the helper's own pace, a timed one keeps its time. Legs at that pace that would
    // take the drag past 10 seconds are made faster, all alike, and never a timed one.
    func close(_ a: [Double], _ b: [Double]) -> Bool { a.count == b.count && zip(a, b).allSatisfy { abs($0 - $1) < 1e-9 } }
    let points = [CGPoint(x: 0, y: 0), CGPoint(x: 520, y: 0), CGPoint(x: 520, y: 0), CGPoint(x: 520, y: 2_600)]
    precondition(close(liveDragLegTimes(points, durations: [0, 300, 0]), [0.1, 0.3, 0.5]))
    precondition(close(liveDragLegTimes(points, durations: [250, 0, 0]), [0.25, 0, 0.5]))
    let far = [CGPoint(x: 0, y: 0), CGPoint(x: 52_000, y: 0), CGPoint(x: 52_000, y: 52_000)]
    precondition(close(liveDragLegTimes(far, durations: [0, 5_000]), [5, 5]))
    precondition(close(liveDragLegTimes(far, durations: [0, 0]), [5, 5]))
    precondition(close(liveDragLegTimes(points, durations: [5_000, 5_000, 0]), [5, 5, 0]))

    // Smoothstep: gentle at both ends, half way at half time, and never past either end.
    precondition(liveDragEase(0) == 0 && liveDragEase(1) == 1 && liveDragEase(0.5) == 0.5)
    precondition(liveDragEase(-1) == 0 && liveDragEase(2) == 1 && liveDragEase(0.25) == 0.15625)
    let eased = stride(from: 0.0, through: 1.0, by: 0.05).map(liveDragEase)
    precondition(zip(eased, eased.dropFirst()).allSatisfy { $0 < $1 })

    // The walk on a made-up clock: a timed leg, a still one that holds the button for its time, one with no time and
    // a last timed one. Each leg ends exactly on its point, and its steps' deltas add up to the leg.
    let route = [CGPoint(x: 0, y: 0), CGPoint(x: 100, y: 0), CGPoint(x: 100, y: 0), CGPoint(x: 100, y: 40),
                 CGPoint(x: 100, y: 80)]
    func walk(stopAt: Int? = nil) -> (steps: [LiveDragStep], checks: [CGPoint], clock: Double, stopped: Bool) {
        var clock = 0.0, steps: [LiveDragStep] = [], checks: [CGPoint] = [], stopped = false
        do {
            try walkLiveDrag(route, legs: [1, 0.5, 0, 0.5], interval: 0.25, now: { clock }, sleep: { clock += $0 },
                             check: { point in
                                 if checks.count == stopAt { throw HelperError(code: "drag_cut", message: "") }
                                 checks.append(point)
                             }, step: { steps.append($0) })
        } catch { stopped = true }
        return (steps, checks, clock, stopped)
    }
    let whole = walk()
    precondition(!whole.stopped && whole.clock == 2)
    precondition(whole.steps.map(\.point) == [CGPoint(x: 0, y: 0), CGPoint(x: 15.625, y: 0), CGPoint(x: 50, y: 0),
                                              CGPoint(x: 84.375, y: 0), CGPoint(x: 100, y: 0), CGPoint(x: 100, y: 40),
                                              CGPoint(x: 100, y: 60), CGPoint(x: 100, y: 80)])
    precondition(whole.steps.map(\.dx) == [0, 16, 34, 34, 16, 0, 0, 0])
    precondition(whole.steps.map(\.dy) == [0, 0, 0, 0, 0, 40, 20, 20])
    // The still leg is checked three times, and nothing is posted for it.
    precondition(whole.checks.count == 11 && whole.checks[5...7].allSatisfy { $0 == CGPoint(x: 100, y: 0) })
    // A check that fails stops the walk before its step: the steps before it are all that went out.
    let stopped = walk(stopAt: 2)
    precondition(stopped.stopped && stopped.steps.map(\.point) == [CGPoint(x: 0, y: 0), CGPoint(x: 15.625, y: 0)])
    // A drag with no moves: the button goes down and comes up where it is, and nothing moves in between.
    var nothing = 0
    try! walkLiveDrag([CGPoint(x: 5, y: 5), CGPoint(x: 5, y: 5)], legs: [0], now: { 0 }, sleep: { _ in },
                      check: { _ in nothing += 1 }, step: { _ in nothing += 1 })
    precondition(nothing == 0)

    // Every place along the path lies in the window and under no other window in front of it.
    let bounds = CGRect(x: 0, y: 0, width: 400, height: 300)
    let entry = WindowEntry(id: 7, pid: 99, owner: "Fixture", title: "", bounds: bounds, layer: 0, z: 1)
    let front = WindowEntry(id: 8, pid: 98, owner: "Other", title: "", bounds: CGRect(x: 100, y: 100, width: 50, height: 50),
                            layer: 0, z: 0)
    let across = [CGPoint(x: 10, y: 10), CGPoint(x: 390, y: 10), CGPoint(x: 390, y: 290)]
    precondition(liveDragPathVisible(across, in: entry, windows: [front, entry]))
    precondition(!liveDragPathVisible([CGPoint(x: 10, y: 125), CGPoint(x: 390, y: 125)], in: entry, windows: [front, entry]))
    precondition(!liveDragPathVisible([CGPoint(x: 120, y: 120), CGPoint(x: 10, y: 10)], in: entry, windows: [front, entry]))
    precondition(!liveDragPathVisible([CGPoint(x: 10, y: 10), CGPoint(x: 410, y: 10)], in: entry, windows: [entry]))
    let moved = WindowEntry(id: 7, pid: 99, owner: "Fixture", title: "", bounds: bounds.offsetBy(dx: 1, dy: 0), layer: 0, z: 0)
    precondition(!liveDragPathVisible(across, in: entry, windows: [moved]) && !liveDragPathVisible([], in: entry, windows: [entry]))

    // The places a path passes, at most the spacing apart, each leg ending on its point.
    precondition(liveDragSamples([CGPoint(x: 0, y: 0), CGPoint(x: 8, y: 0), CGPoint(x: 8, y: 4)]) ==
                 [CGPoint(x: 0, y: 0), CGPoint(x: 4, y: 0), CGPoint(x: 8, y: 0), CGPoint(x: 8, y: 4)])
    precondition(liveDragSamples([CGPoint(x: 3, y: 3), CGPoint(x: 3, y: 3)]) == [CGPoint(x: 3, y: 3), CGPoint(x: 3, y: 3)])
    precondition(liveDragSamples([]).isEmpty)

    // What of other apps, at any layer, is in front of the window at a place of the path: never a window behind it,
    // one of its own app, or one left out of every picture.
    let crossing = liveDragSamples([CGPoint(x: 10, y: 125), CGPoint(x: 390, y: 125)])
    let overlay = ScreenWindow(id: 30, pid: 5, bounds: CGRect(x: 0, y: 0, width: 1800, height: 1169), shown: true)
    let banner = ScreenWindow(id: 31, pid: 6, bounds: CGRect(x: 100, y: 100, width: 50, height: 50), shown: true)
    let unseen = ScreenWindow(id: 32, pid: 8, bounds: bounds, shown: false)
    let palette = ScreenWindow(id: 33, pid: 99, bounds: bounds, shown: true)
    let away = ScreenWindow(id: 34, pid: 10, bounds: CGRect(x: 0, y: 200, width: 400, height: 50), shown: true)
    let target = ScreenWindow(id: 7, pid: 99, bounds: bounds, shown: true)
    let behind = ScreenWindow(id: 35, pid: 9, bounds: bounds, shown: true)
    let found = liveDragCovers(crossing, in: entry, windows: [overlay, banner, unseen, palette, away, target, behind])
    precondition(found?.map(\.window.id) == [30, 31] && found?.first?.point == CGPoint(x: 10, y: 125))
    precondition(found?.last.map { banner.bounds.contains($0.point) && $0.point.x <= 104 } == true)
    precondition(liveDragCovers(crossing, in: entry, windows: [target, overlay])?.isEmpty == true)
    precondition(liveDragCovers(crossing, in: entry, windows: [overlay, behind]) == nil)
    print("Live drag part tests passed")
}

func testExactPointMode() {
    let json = try! JSONSerialization.jsonObject(with: Data(#"{"yes":true,"no":false,"one":1,"text":"true"}"#.utf8)) as! Json
    precondition(pointModeFlag(nil) == false && pointModeFlag(json["no"]) == false && pointModeFlag(json["yes"]) == true)
    precondition(pointModeFlag(json["one"]) == nil && pointModeFlag(json["text"]) == nil)

    // Every refusal below happens before a control is read, and names its reason.
    func point(_ change: Json) -> String {
        let soon = (Date().timeIntervalSince1970 * 1000).rounded() + 1000
        let request = (["version": 1, "pid": 1, "hwnd": 999_999_999, "app": "Fixture", "label": "Open", "expiresAt": soon,
                        "bounds": ["x": 0, "y": 0, "width": 200, "height": 100], "scale": 2, "x": 1, "y": 2] as Json)
            .merging(change) { _, next in next }
        do {
            _ = try dispatchNow("press_point", request)
            return "pressed"
        } catch { return (error as? HelperError)?.code ?? "unexpected" }
    }
    precondition(point([:]) == "visual_owner")
    for invalid in [["version": 2], ["label": ""], ["label": "mixed\nrows"], ["label": " Open"], ["expiresAt": true],
                    ["pid": true], ["hwnd": 0.5], ["hwnd": 0], ["x": Double.nan], ["scale": 0], ["bounds": 1],
                    ["named": 1], ["named": "true"], ["named": NSNull()]] as [Json] {
        precondition(point(invalid) == "bad_request")
    }
    for expired in [-1, 6000] as [Double] {
        precondition(point(["expiresAt": (Date().timeIntervalSince1970 * 1000).rounded() + expired]) == "visual_frame")
    }

    func owns(_ direct: Int?, _ window: Int?, _ samePid: Bool = true, top: Int? = nil) -> Bool {
        ownsPoint(direct: direct, top: top, window: window, expected: 7, samePid: samePid)
    }
    precondition(owns(7, 7) && owns(nil, 7) && owns(7, nil) && owns(nil, nil))
    precondition(owns(nil, 7, false) && !owns(nil, nil, false))
    precondition(!owns(8, 7) && !owns(nil, 8) && !owns(nil, 8, false))
    // The button of a sheet: window 7 is the sheet, window 8 is the one it is attached to.
    precondition(owns(7, 8) && owns(nil, 8, top: 7) && !owns(nil, 7, top: 8))
    // Web content that an app draws in a hidden window of its own.
    precondition(owns(8, 7, top: 7) && owns(8, 7, false, top: 7))
    // A popover's controls are drawn in the pressed window and name the one that opened it at the top. A control
    // drawn in neither of the two is still another window's.
    precondition(owns(7, 7, top: 8) && owns(7, nil, false, top: 8) && !owns(9, 7, top: 8))

    precondition(sameLabel("  Open\u{a0} File ", "open file") && sameLabel("Cafe\u{301}", "CAF\u{e9}"))
    precondition(!sameLabel("Open File", "Open") && !sameLabel("OpenFile", "Open File") && !sameLabel(" ", " "))

    precondition(labelWords("Ｄｅｌｅｔｅ, İptal!") == ["delete", "iptal"])
    precondition(labelFits("Sign in to your account", "Sign in") && labelFits("Search (⌘F)", "search"))
    precondition(!labelFits("Sign up in a minute", "Sign in") && !labelFits("", "Open") && !labelFits("Opened", "Open"))

    let window = PointNode(role: "AXWindow", subrole: "AXStandardWindow", actions: ["AXRaise"])
    let canvas = PointNode(role: "AXGroup"), text = PointNode(role: "AXStaticText", name: "Open")
    let button = PointNode(role: "AXButton", name: "Open", enabled: true, actions: ["AXPress"],
                           bounds: CGRect(x: 0, y: 0, width: 10, height: 10))
    func outcome(_ chain: [PointNode], strict: Bool = false) -> String {
        do {
            return try choosePointTarget(chain, name: "Open", strict: strict).map { "control \($0)" } ?? "surface"
        } catch { return (error as? HelperError)?.code ?? "unexpected" }
    }
    func with(_ node: PointNode, _ change: (inout PointNode) -> Void) -> PointNode {
        var copy = node
        change(&copy)
        return copy
    }
    // The point chooses the control, whatever its role, name or depth.
    precondition(outcome([button, window]) == "control 0")
    precondition(outcome([text, button, PointNode(role: "AXToolbar"), window]) == "control 1")
    for name in ["Open all", "", "Ayarlar"] { precondition(outcome([with(button) { $0.name = name }, window]) == "control 0") }
    for role in ["AXLink", "AXCheckBox", "AXPopUpButton", "AXMenuItem", "AXTab"] {
        precondition(outcome([with(button) { $0.role = role; $0.actions = nil }, window]) == "control 0")
    }
    precondition(outcome([canvas, with(canvas) { $0.actions = ["AXPress"] }, window]) == "control 1")
    for chain in [[canvas], [canvas, window], [text, canvas, window], [PointNode(role: "AXUnknown"), window],
                  [with(canvas) { $0.actions = nil }, window]] {
        precondition(outcome(chain) == "surface")
    }
    // In a dialog, on a default button or on a window control, the name has to fit.
    let careful: [(inout PointNode) -> Void] = [
        { $0.modal = true }, { $0.role = "AXSheet" }, { $0.subrole = "AXDialog" }, { $0.subrole = "AXApplicationAlertDialog" },
    ]
    for change in careful {
        precondition(outcome([button, with(canvas, change), window]) == "control 0")
        precondition(outcome([with(button) { $0.name = "Open all" }, with(canvas, change), window]) == "control 0")
        precondition(outcome([with(button) { $0.name = "Other" }, with(canvas, change), window]) == "visual_label")
        precondition(outcome([with(button) { $0.name = "" }, with(canvas, change), window]) == "visual_label")
        precondition(outcome([canvas, with(canvas, change), window]) == "surface")
        // Text that the page never described as a button.
        precondition(outcome([text, with(canvas, change), window]) == "surface")
        precondition(outcome([with(text) { $0.name = "Other" }, with(canvas, change), window]) == "visual_label")
        // A field takes the caret, whatever it is called. A pop-up shows its choice, not its caption.
        for role in ["AXTextField", "AXTextArea"] {
            precondition(outcome([with(canvas) { $0.role = role }, with(canvas, change), window]) == "surface")
            precondition(outcome([with(button) { $0.role = role; $0.name = "Other" }, with(canvas, change), window]) == "control 0")
        }
        precondition(outcome([with(button) { $0.role = "AXPopUpButton"; $0.name = "Other"; $0.shown = "Open" },
                              with(canvas, change), window]) == "control 0")
    }
    // An approval that came after the picture expired: something at the point has to carry the name.
    precondition(outcome([button, window], strict: true) == "control 0")
    precondition(outcome([text, with(button) { $0.name = "" }, window], strict: true) == "control 1")
    precondition(outcome([text, canvas, window], strict: true) == "surface")
    for chain in [[with(button) { $0.name = "Other" }, window], [with(button) { $0.name = "" }, window], [canvas, window]] {
        precondition(outcome(chain, strict: true) == "visual_label")
    }
    precondition(PointNode(role: "AXSheet").isTop && window.isTop && !canvas.isTop)
    precondition(outcome([with(button) { $0.isDefault = true }, window]) == "control 0")
    precondition(outcome([with(button) { $0.isDefault = true; $0.name = "Other" }, window]) == "visual_label")
    precondition(outcome([with(button) { $0.subrole = "AXCloseButton"; $0.name = "" }, window]) == "visual_label")

    precondition(outcome([with(canvas) { $0.owned = false }, window]) == "visual_owner")
    let protections: [(inout PointNode) -> Void] = [
        { $0.enabled = false }, { $0.hidden = true }, { $0.protected = true }, { $0.subrole = "AXSecureTextField" },
        { $0.subrole = "AXSystemDialog" },
    ]
    for change in protections {
        precondition(outcome([canvas, with(canvas, change), window]) == "visual_surface")
        precondition(outcome([button, with(canvas, change), window]) == "visual_surface")
    }

    // Opaque handles only. Nothing here reads or presses an element.
    let handle = AXUIElementCreateApplication(getpid())
    func target(_ element: AXUIElement?, _ node: PointNode?, control: Bool = true) -> PointTarget {
        PointTarget(element: element, node: node, control: control)
    }
    let aimed = target(handle, button)
    precondition(aimed.matches(target(AXUIElementCreateApplication(getpid()), button)))
    precondition(!aimed.matches(target(AXUIElementCreateSystemWide(), button)) && !aimed.matches(target(nil, button)))
    precondition(!aimed.matches(target(handle, button, control: false)))
    precondition(!aimed.matches(target(handle, with(button) { $0.identifier = "new" })))
    precondition(target(nil, nil, control: false).matches(target(nil, nil, control: false)))

    let context = CGContext(data: nil, width: 200, height: 100, bitsPerComponent: 8, bytesPerRow: 800,
        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    let blank = context.makeImage()!
    context.setFillColor(CGColor(red: 1, green: 0, blue: 0, alpha: 1))
    context.fill(CGRect(x: 90, y: 45, width: 20, height: 10))
    let marked = context.makeImage()!
    let bounds = CGRect(x: -50, y: 10, width: 100, height: 50)
    precondition(pointPatch(in: bounds, point: CGPoint(x: -50, y: 10)) == CGRect(x: 0, y: 0, width: 32, height: 16))
    precondition(pointPatch(in: bounds, point: CGPoint(x: 0, y: 35)) == CGRect(x: 18, y: 9, width: 64, height: 32))
    precondition(pointPatch(in: bounds, point: CGPoint(x: 50, y: 10)) == nil)
    let corner = CGRect(x: 0, y: 0, width: 64, height: 32), center = CGRect(x: 36, y: 18, width: 128, height: 64)
    precondition(patchBytes(blank, center)! != patchBytes(marked, center)!)
    precondition(patchBytes(blank, corner)! == patchBytes(marked, corner)!)
    precondition(!patchHasDetail(patchBytes(marked, corner)!) && patchHasDetail(patchBytes(marked, center)!))

    // The window under the point gets focus inside its app first, once, and the wait has an end.
    func woken(_ states: [Int?], makes: Bool = true) -> (asked: Int, waited: Int) {
        var reads = 0, asked = 0, clock = 0.0
        focusWindowForPress(7, focused: { defer { reads += 1 }; return states[min(reads, states.count - 1)] },
                            makeMain: { asked += 1; return makes }, limit: 0.15, now: { clock }, pause: { clock += 0.003 })
        return (asked, Int((clock / 0.003).rounded()))
    }
    precondition(woken([7]) == (0, 0))
    precondition(woken([9, 7]) == (1, 0) && woken([nil, 9, 9, 7]) == (1, 2))
    precondition(woken([9], makes: false) == (1, 0))
    precondition(woken([9]).asked == 1 && (50...51).contains(woken([9]).waited))

    // A live key or wheel request is read whole or refused before anything is looked at.
    let key: Json = ["version": 1, "expiresAt": 1_900_000_000_000.0, "flags": ["command"], "exclude": [42],
                     "code": 17, "hwnd": 7, "pid": 99]
    precondition(liveInputRequest(key, wheel: false)?.code == 17 && liveInputRequest(key, wheel: true) == nil)
    precondition(liveInputRequest(key.merging(["flags": ["fn", "shift"]]) { $1 }, wheel: false)?.flags == ["fn", "shift"])
    for bad: Json in [["flags": ["command", "command"]], ["flags": ["hyper"]], ["code": 128], ["code": 1.5],
                      ["hwnd": 0], ["expiresAt": 1.5], ["version": true], ["x": 1], ["code": true], ["character": "t"],
                      ["button": "left"]] {
        precondition(liveInputRequest(key.merging(bad) { $1 }, wheel: false) == nil)
    }
    let wheel: Json = ["version": 1, "expiresAt": 1_900_000_000_000.0, "flags": [], "exclude": [],
                       "x": 20, "y": 41, "scale": 2, "dy": -120, "dx": 0, "hwnd": 7]
    precondition(liveInputRequest(wheel, wheel: true)?.point == CGPoint(x: 10, y: 20.5))
    precondition(liveInputRequest(wheel, wheel: true)?.dy == -120 && liveInputRequest(wheel, wheel: false) == nil)
    for bad: Json in [["dy": 0], ["dy": 10_001], ["dx": 0.5], ["code": 3], ["hwnd": 0], ["pid": 9], ["y": "1"], ["scale": 0],
                      ["x": 200_000], ["button": "left"], ["character": "a"]] {
        precondition(liveInputRequest(wheel.merging(bad) { $1 }, wheel: true) == nil)
    }
    print("Exact point mode tests passed")
}
testDictationRules()
testSoundRules()
testHoldKeyRules()
testLiveInputParts()
testSurfacePress()
testLiveDragParts()
testExactPointMode()
testClearDraft()
testDraftBoundary()
testDrawnEditors()
testEnclosingDraftField()
testTerminalDraft()
testActionReadWaits()
testAXSnapshotPlanning()
#else
if CommandLine.arguments.contains("--selfcheck") {
    let r = selfcheckReply()
    if let d = try? JSONSerialization.data(withJSONObject: r, options: [.prettyPrinted]), let s = String(data: d, encoding: .utf8) { print(s) }
    exit(0)
}

if CommandLine.arguments.contains(ReleaseGuard.argument) {
    // A signal meant for the helper is not one for its guard, which ends when the helper has.
    for number in [SIGTERM, SIGINT, SIGHUP, SIGQUIT] { signal(number, SIG_IGN) }
    ReleaseGuard.watch(STDIN_FILENO) { release, pid in
        // Theirs to let go where they hold that button over the window it went to.
        let number = Int(release.getIntegerValueField(.mouseEventButtonNumber))
        let window = Int(release.getIntegerValueField(.mouseEventWindowUnderMousePointer))
        if pid != nil, inputProbes.buttonHeld(number),
           inputProbes.pointerAt().flatMap(inputProbes.windowAt) == window { return }
        release.timestamp = clock_gettime_nsec_np(CLOCK_UPTIME_RAW)
        inputProbes.post(release, pid)
    }
    exit(0)
}

if CommandLine.arguments.contains(SoundGuard.argument) {
    // As for the release guard: it ends when the helper lets go of it or is gone.
    for number in [SIGTERM, SIGINT, SIGHUP, SIGQUIT] { signal(number, SIG_IGN) }
    SoundGuard.run(defaultSoundOutput(), input: STDIN_FILENO)
    exit(0)
}

signal(SIGPIPE, SIG_IGN)
// A stop from outside is taken on a queue of its own, where it can wait for a key to be let go.
let stopSignals = [SIGTERM, SIGINT, SIGHUP, SIGQUIT].map { number -> DispatchSourceSignal in
    signal(number, SIG_IGN)
    let source = DispatchSource.makeSignalSource(signal: number, queue: .global(qos: .userInteractive))
    source.setEventHandler { stopHelper(unlinking: true) }
    source.resume()
    return source
}
let application = NSApplication.shared
application.setActivationPolicy(.accessory)
application.delegate = dockPresence
// Every way out that runs this process's own code lets go of what is held. SIGKILL and a crash run none, so the
// guard lifts a button they leave down.
atexit { inputOwner.close() }
releaseGuard.start()
watchForHoldEnds()
startServer()
application.run()
#endif
