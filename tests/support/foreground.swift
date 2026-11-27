// Read-only observer for the macOS headless CLI test. No window titles or app names are recorded.
import AppKit
import CoreGraphics
import Darwin
import Foundation

let root = Int32(CommandLine.arguments[1])!
let stop = CommandLine.arguments[2]
let workspace = NSWorkspace.shared
var descendants = Set<pid_t>()
var childWindowIDs = Set<Int>()
var newBrowserWindowIDs = Set<Int>()
var baselineBrowserWindows = Set<Int>()
var browserActivations = 0
var childActivations = 0
var frontChanges = 0
var samples = 0
var peakVisibleWindows = 0

// Read system-wide counters and sample pointer displacement without event taps,
// key codes, window titles or coordinates in the report.
let eventGroups: [String: [CGEventType]] = [
    "pointerMotion": [.mouseMoved, .leftMouseDragged, .rightMouseDragged, .otherMouseDragged],
    "buttonTransitions": [.leftMouseDown, .leftMouseUp, .rightMouseDown, .rightMouseUp, .otherMouseDown, .otherMouseUp],
    "keyTransitions": [.keyDown, .keyUp, .flagsChanged],
    "scroll": [.scrollWheel],
]
func inputCounts(_ source: CGEventSourceStateID) -> [String: UInt32] {
    eventGroups.mapValues { types in
        types.reduce(UInt32(0)) { $0 &+ CGEventSource.counterForEventType(source, eventType: $1) }
    }
}
let initialSessionCounts = inputCounts(.combinedSessionState)
let initialHIDCounts = inputCounts(.hidSystemState)
func changes(_ source: CGEventSourceStateID, since initial: [String: UInt32]) -> [String: UInt32] {
    var current = inputCounts(source)
    for (group, count) in initial { current[group]! &-= count }
    return current
}
var lastPointer = NSEvent.mouseLocation
var pointerChanges = 0

func updateDescendants() {
    var queue = [root]
    var i = 0
    while i < queue.count {
        var children = [pid_t](repeating: 0, count: 256)
        let count = children.withUnsafeMutableBytes {
            proc_listchildpids(queue[i], $0.baseAddress, Int32($0.count))
        }
        for child in children.prefix(max(0, Int(count))) where child > 0 && child != getpid() {
            descendants.insert(child)
            queue.append(child)
        }
        i += 1
    }
}

func browserName(_ name: String) -> Bool {
    let s = name.lowercased()
    return s.contains("chrome") || s.contains("chromium") || s.contains("microsoft edge") || s.contains("com.microsoft.edgemac")
}

guard let initialApp = workspace.frontmostApplication else { exit(2) }
let initialFront = initialApp.processIdentifier
let startedOutsideBrowser = !browserName(initialApp.bundleIdentifier ?? "") && !browserName(initialApp.localizedName ?? "")
var lastFront = initialFront
func observeFront(_ pid: pid_t) {
    if lastFront != pid { frontChanges += 1; lastFront = pid }
}

func sample() {
    updateDescendants()
    let point = NSEvent.mouseLocation
    if point != lastPointer { pointerChanges += 1; lastPointer = point }
    if let pid = workspace.frontmostApplication?.processIdentifier { observeFront(pid) }
    guard let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
            as? [[String: Any]] else { exit(3) }
    var visibleWindows = 0
    for window in windows {
        guard let pid = window[kCGWindowOwnerPID as String] as? Int32,
              let number = window[kCGWindowNumber as String] as? Int,
              let alpha = window[kCGWindowAlpha as String] as? Double, alpha > 0 else { continue }
        visibleWindows += 1
        if descendants.contains(pid) { childWindowIDs.insert(number) }
        if browserName(window[kCGWindowOwnerName as String] as? String ?? "") {
            if samples == 0 { baselineBrowserWindows.insert(number) }
            else if !baselineBrowserWindows.contains(number) { newBrowserWindowIDs.insert(number) }
        }
    }
    peakVisibleWindows = max(peakVisibleWindows, visibleWindows)
    samples += 1
}

let token = workspace.notificationCenter.addObserver(
    forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main
) { event in
    guard let app = event.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication else { return }
    updateDescendants()
    if descendants.contains(app.processIdentifier) { childActivations += 1 }
    if browserName(app.bundleIdentifier ?? "") || browserName(app.localizedName ?? "") { browserActivations += 1 }
    observeFront(app.processIdentifier)
}
sample()
print("ready")
fflush(stdout)
repeat {
    RunLoop.main.run(until: Date().addingTimeInterval(0.025))
    sample()
} while !FileManager.default.fileExists(atPath: stop) && getppid() == root
workspace.notificationCenter.removeObserver(token)
let result: [String: Any] = [
    "samples":samples, "desktopWindowsObservable":peakVisibleWindows > 0,
    "observedDescendants":descendants.count, "onScreenChildWindows":childWindowIDs.count,
    "newOnScreenBrowserWindows":newBrowserWindowIDs.count, "childActivations":childActivations,
    "browserActivations":browserActivations, "foregroundChanges":frontChanges,
    "foregroundPreserved":lastFront == initialFront, "startedOutsideBrowser":startedOutsideBrowser,
    "sampledPointerChanges":pointerChanges,
    "sessionInputEvents":changes(.combinedSessionState, since: initialSessionCounts),
    "hidInputEvents":changes(.hidSystemState, since: initialHIDCounts),
    "sessionCountersObservable":["pointerMotion", "buttonTransitions", "keyTransitions"].allSatisfy {
        initialSessionCounts[$0]! > 0
    },
]
print(String(decoding: try JSONSerialization.data(withJSONObject: result), as: UTF8.self))
