// focus-helper: the native side of Focus, one long-running process instead of an `osascript` every few seconds.
//
// Speaks newline-delimited JSON on stdin/stdout:
//   request   {"id": 1, "method": "sample", "params": {...}}
//   response  {"id": 1, "result": ...}  or  {"id": 1, "error": "..."}
//   event     {"event": "activated"} (app switch) · {"event": "calendarChanged"}
//
// Methods
//   sample {tabs}                 frontmost app, its focused window title (Accessibility), the browser tab (Automation)
//   watch {tabs}                  from now on, emit {"event":"sample","data":…} whenever the frontmost app, its window
//                                 or its title changes (Accessibility notifications), plus a slow safety check
//   calendar.status               "granted" | "denied" | "notDetermined"
//   calendar.request              asks for full Calendar access; returns the new status
//   calendar.list                 [{id, title, color, source}]
//   calendar.events {from, to, ids}  occurrences in the range (ms epoch), declined ones left out
//   ai.status                     {available, reason}: Apple's on-device model (macOS 26+, Apple Intelligence on)
//   ai.respond {instructions, prompt}  {text}
//
// Privacy prompts are attributed to the app that started this process (Focus.app), whose Info.plist carries the
// usage strings. Nothing leaves the machine. The process exits when stdin closes (Focus quit or crashed).

import AppKit
import ApplicationServices
import EventKit
import Foundation

#if canImport(FoundationModels)
import FoundationModels
#endif

// MARK: - Output

let outLock = NSLock()

func emit(_ obj: [String: Any]) {
  guard JSONSerialization.isValidJSONObject(obj), var data = try? JSONSerialization.data(withJSONObject: obj) else { return }
  data.append(0x0A)
  outLock.lock()
  FileHandle.standardOutput.write(data)
  outLock.unlock()
}

func reply(_ id: Any, _ result: Any) { emit(["id": id, "result": result]) }
func fail(_ id: Any, _ message: String) { emit(["id": id, "error": message]) }

// MARK: - Frontmost window

let chromium: Set<String> = [
  "com.google.Chrome", "com.google.Chrome.canary", "company.thebrowser.Browser", "com.brave.Browser",
  "com.microsoft.edgemac", "com.vivaldi.Vivaldi", "com.operasoftware.Opera",
]
let safari: Set<String> = ["com.apple.Safari", "com.apple.SafariTechnologyPreview"]
var tabScripts: [String: NSAppleScript] = [:]

func tabScript(for bid: String) -> NSAppleScript? {
  if let s = tabScripts[bid] { return s }
  let source: String
  if chromium.contains(bid) {
    source = """
      tell application id "\(bid)"
        if (count of windows) = 0 then return ""
        set t to active tab of front window
        return (URL of t) & linefeed & (title of t)
      end tell
      """
  } else if safari.contains(bid) {
    source = """
      tell application id "\(bid)"
        if (count of documents) = 0 then return ""
        return (URL of front document) & linefeed & (name of front document)
      end tell
      """
  } else { return nil }
  guard let s = NSAppleScript(source: source) else { return nil }
  s.compileAndReturnError(nil)
  tabScripts[bid] = s
  return s
}

func axString(_ el: AXUIElement, _ attr: String) -> String? {
  var v: CFTypeRef?
  guard AXUIElementCopyAttributeValue(el, attr as CFString, &v) == .success else { return nil }
  return v as? String
}

func axElement(_ el: AXUIElement, _ attr: String) -> AXUIElement? {
  var v: CFTypeRef?
  guard AXUIElementCopyAttributeValue(el, attr as CFString, &v) == .success, let v else { return nil }
  guard CFGetTypeID(v) == AXUIElementGetTypeID() else { return nil }
  return (v as! AXUIElement)
}

func sample(tabs: Bool) -> [String: Any] {
  guard let app = NSWorkspace.shared.frontmostApplication else { return ["app": ""] }
  let bid = app.bundleIdentifier ?? ""
  var out: [String: Any] = ["app": app.localizedName ?? "", "bid": bid, "title": "", "url": "", "tab": "", "ax": true]
  if AXIsProcessTrusted() {
    let el = AXUIElementCreateApplication(app.processIdentifier)
    AXUIElementSetMessagingTimeout(el, 1.0)
    if let w = axElement(el, kAXFocusedWindowAttribute) ?? axElement(el, kAXMainWindowAttribute) {
      out["title"] = axString(w, kAXTitleAttribute) ?? ""
    }
  } else {
    out["ax"] = false
  }
  if tabs, let script = tabScript(for: bid) {
    var err: NSDictionary?
    if let r = script.executeAndReturnError(&err).stringValue, !r.isEmpty {
      let parts = r.split(separator: "\n", maxSplits: 1, omittingEmptySubsequences: false).map(String.init)
      out["url"] = parts.first ?? ""
      out["tab"] = parts.count > 1 ? parts[1] : ""
    }
  }
  return out
}

// MARK: - Watching (event-driven capture)

// Instead of being asked every few seconds, the helper listens: app switches (NSWorkspace), focused-window and title
// changes (AXObserver on the frontmost app and its window). A browser's window title follows its tab, so tab switches
// arrive as title changes. Each event is debounced, sampled, and emitted only when the result differs.

var watching = false
var watchTabs = true
var lastEmitted = ""
var pendingSample: DispatchWorkItem?
var axObserver: AXObserver?
var observedWindow: AXUIElement?
let safetyInterval: TimeInterval = 30

func scheduleSample(after delay: TimeInterval = 0.25) {
  guard watching else { return }
  pendingSample?.cancel()
  let work = DispatchWorkItem { emitSampleIfChanged() }
  pendingSample = work
  DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
}

func emitSampleIfChanged(force: Bool = false) {
  let s = sample(tabs: watchTabs)
  guard let data = try? JSONSerialization.data(withJSONObject: s, options: [.sortedKeys]),
    let key = String(data: data, encoding: .utf8)
  else { return }
  if !force && key == lastEmitted { return }
  lastEmitted = key
  emit(["event": "sample", "data": s])
}

private let axCallback: AXObserverCallback = { _, element, notification, _ in
  if (notification as String) == kAXFocusedWindowChangedNotification || (notification as String) == kAXMainWindowChangedNotification {
    observeFocusedWindow()
  }
  scheduleSample()
}

/** Title changes are reported per window, so the focused window gets its own registration. */
func observeFocusedWindow() {
  guard let obs = axObserver, let app = NSWorkspace.shared.frontmostApplication else { return }
  if let old = observedWindow { AXObserverRemoveNotification(obs, old, kAXTitleChangedNotification as CFString) }
  observedWindow = nil
  let el = AXUIElementCreateApplication(app.processIdentifier)
  if let w = axElement(el, kAXFocusedWindowAttribute) ?? axElement(el, kAXMainWindowAttribute) {
    if AXObserverAddNotification(obs, w, kAXTitleChangedNotification as CFString, nil) == .success { observedWindow = w }
  }
}

func observeFrontmostApp() {
  if let obs = axObserver {
    CFRunLoopRemoveSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(obs), .defaultMode)
  }
  axObserver = nil
  observedWindow = nil
  guard watching, AXIsProcessTrusted(), let app = NSWorkspace.shared.frontmostApplication else { return }
  var obs: AXObserver?
  guard AXObserverCreate(app.processIdentifier, axCallback, &obs) == .success, let obs else { return }
  let el = AXUIElementCreateApplication(app.processIdentifier)
  for n in [kAXFocusedWindowChangedNotification, kAXMainWindowChangedNotification, kAXTitleChangedNotification] {
    AXObserverAddNotification(obs, el, n as CFString, nil)
  }
  CFRunLoopAddSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(obs), .defaultMode)
  axObserver = obs
  observeFocusedWindow()
}

var safetyTimer: Timer?

func startWatching(tabs: Bool) {
  watchTabs = tabs
  watching = true
  observeFrontmostApp()
  safetyTimer?.invalidate()
  // A slow check for what no notification reports (an address change that keeps the title, a missed event).
  safetyTimer = Timer.scheduledTimer(withTimeInterval: safetyInterval, repeats: true) { _ in emitSampleIfChanged() }
  emitSampleIfChanged(force: true)
}

func stopWatching() {
  watching = false
  safetyTimer?.invalidate()
  safetyTimer = nil
  pendingSample?.cancel()
  observeFrontmostApp()
}

// MARK: - Calendar

var store = EKEventStore()

func calendarStatus() -> String {
  switch EKEventStore.authorizationStatus(for: .event) {
  case .fullAccess: return "granted"
  case .notDetermined: return "notDetermined"
  default: return "denied"
  }
}

func hex(_ c: NSColor?) -> String {
  guard let c = c?.usingColorSpace(.sRGB) else { return "#8a93a3" }
  return String(format: "#%02x%02x%02x", Int(round(c.redComponent * 255)), Int(round(c.greenComponent * 255)), Int(round(c.blueComponent * 255)))
}

func calendarList() -> [[String: Any]] {
  guard calendarStatus() == "granted" else { return [] }
  return store.calendars(for: .event).map {
    ["id": $0.calendarIdentifier, "title": $0.title, "color": hex($0.color), "source": $0.source?.title ?? ""]
  }
}

func calendarEvents(from: Double, to: Double, ids: [String]) -> [[String: Any]] {
  guard calendarStatus() == "granted" else { return [] }
  var cals: [EKCalendar]? = nil
  if !ids.isEmpty {
    let want = Set(ids)
    cals = store.calendars(for: .event).filter { want.contains($0.calendarIdentifier) }
    if cals!.isEmpty { return [] }
  }
  let pred = store.predicateForEvents(
    withStart: Date(timeIntervalSince1970: from / 1000), end: Date(timeIntervalSince1970: to / 1000), calendars: cals)
  return store.events(matching: pred).compactMap { ev -> [String: Any]? in
    // Invitations you declined are not time you spent.
    if let me = ev.attendees?.first(where: { $0.isCurrentUser }), me.participantStatus == .declined { return nil }
    let start = ev.startDate.timeIntervalSince1970 * 1000
    let base = ev.calendarItemIdentifier
    return [
      "id": "\(base)@\(Int(start))",
      "title": ev.title ?? "",
      "start": start,
      "end": ev.endDate.timeIntervalSince1970 * 1000,
      "allDay": ev.isAllDay,
      "calendarId": ev.calendar.calendarIdentifier,
      "calendarTitle": ev.calendar.title,
      "color": hex(ev.calendar.color),
      "location": ev.location ?? "",
      "url": ev.url?.absoluteString ?? "",
      "attendees": ev.attendees?.count ?? 0,
    ]
  }
}

// MARK: - On-device model

func aiStatus() -> [String: Any] {
  #if canImport(FoundationModels)
  if #available(macOS 26.0, *) {
    switch SystemLanguageModel.default.availability {
    case .available:
      return ["available": true, "reason": ""]
    case .unavailable(let why):
      let reason: String
      switch why {
      case .deviceNotEligible: reason = "This Mac can't run Apple Intelligence."
      case .appleIntelligenceNotEnabled: reason = "Apple Intelligence is turned off in System Settings."
      case .modelNotReady: reason = "The on-device model is still downloading."
      @unknown default: reason = "The on-device model isn't available."
      }
      return ["available": false, "reason": reason]
    }
  }
  #endif
  return ["available": false, "reason": "Needs macOS 26 or later with Apple Intelligence."]
}

#if canImport(FoundationModels)
/// The model's answer as a typed value: no echoed logs, no stray quotes, nothing to clean up.
@available(macOS 26.0, *)
@Generable
struct EntryGuess {
  @Guide(description: "The task, 3 to 8 words, starting with a past-tense verb, sentence case, no trailing period")
  var description: String
}
#endif

/// One structured call: {description}. Falls back to an error the caller handles.
func aiEntry(_ id: Any, instructions: String, prompt: String) {
  #if canImport(FoundationModels)
  if #available(macOS 26.0, *) {
    Task {
      do {
        let session = LanguageModelSession(instructions: instructions)
        let r = try await session.respond(to: prompt, generating: EntryGuess.self)
        reply(id, ["description": r.content.description])
      } catch {
        fail(id, "\(error)")
      }
    }
    return
  }
  #endif
  fail(id, "unavailable")
}

func aiRespond(_ id: Any, instructions: String, prompt: String) {
  #if canImport(FoundationModels)
  if #available(macOS 26.0, *) {
    Task {
      do {
        let session = LanguageModelSession(instructions: instructions)
        let r = try await session.respond(to: prompt)
        reply(id, ["text": r.content])
      } catch {
        fail(id, "\(error)")
      }
    }
    return
  }
  #endif
  fail(id, "unavailable")
}

// MARK: - Requests

func handle(_ line: String) {
  guard let data = line.data(using: .utf8),
    let msg = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
    let id = msg["id"], let method = msg["method"] as? String
  else { return }
  let p = msg["params"] as? [String: Any] ?? [:]
  switch method {
  case "ping":
    reply(id, "pong")
  case "sample":
    reply(id, sample(tabs: p["tabs"] as? Bool ?? true))
  case "watch":
    startWatching(tabs: p["tabs"] as? Bool ?? true)
    reply(id, true)
  case "unwatch":
    stopWatching()
    reply(id, true)
  case "resample":
    // After a pause (idle, lock): report the current window even if it hasn't changed.
    emitSampleIfChanged(force: true)
    reply(id, true)
  case "calendar.status":
    reply(id, calendarStatus())
  case "calendar.request":
    store.requestFullAccessToEvents { _, error in
      DispatchQueue.main.async {
        // A store created before access was granted keeps seeing nothing.
        store = EKEventStore()
        if let error { FileHandle.standardError.write("calendar.request: \(error)\n".data(using: .utf8)!) }
        reply(id, calendarStatus())
      }
    }
  case "calendar.list":
    reply(id, calendarList())
  case "calendar.events":
    let from = (p["from"] as? NSNumber)?.doubleValue ?? 0
    let to = (p["to"] as? NSNumber)?.doubleValue ?? 0
    reply(id, calendarEvents(from: from, to: to, ids: p["ids"] as? [String] ?? []))
  case "ai.status":
    reply(id, aiStatus())
  case "ai.entry":
    aiEntry(id, instructions: p["instructions"] as? String ?? "", prompt: p["prompt"] as? String ?? "")
  case "ai.respond":
    aiRespond(id, instructions: p["instructions"] as? String ?? "", prompt: p["prompt"] as? String ?? "")
  default:
    fail(id, "unknown method \(method)")
  }
}

// MARK: - Main

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)

NSWorkspace.shared.notificationCenter.addObserver(
  forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main
) { _ in
  emit(["event": "activated"])
  if watching {
    observeFrontmostApp()
    scheduleSample(after: 0.15)
  }
}

NotificationCenter.default.addObserver(forName: .EKEventStoreChanged, object: nil, queue: .main) { _ in
  emit(["event": "calendarChanged"])
}

DispatchQueue.global(qos: .utility).async {
  while let line = readLine(strippingNewline: true) {
    DispatchQueue.main.async { handle(line) }
  }
  // Focus went away: so do we.
  exit(0)
}

emit(["event": "ready"])
app.run()
