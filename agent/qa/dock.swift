// SPDX-License-Identifier: GPL-3.0-or-later
// Target only the Dev process. No screen coordinates, global keys, or document operations.
import AppKit
import ApplicationServices

func attribute(_ element: AXUIElement, _ key: String) -> AnyObject? {
    var value: CFTypeRef?
    AXUIElementCopyAttributeValue(element, key as CFString, &value)
    return value
}
func children(_ item: AXUIElement) -> [AXUIElement] {
    attribute(item, "AXChildren") as? [AXUIElement] ?? []
}
func named(_ menu: AXUIElement, _ title: String) -> AXUIElement? {
    children(menu).first { attribute($0, "AXTitle") as? String == title }
}
func fail(_ message: String) -> Never {
    print("Dev UI check failed: " + message)
    exit(1)
}
guard AXIsProcessTrusted(), let pid = Int32(CommandLine.arguments[1]),
      let process = NSRunningApplication(processIdentifier: pid),
      process.bundleIdentifier == "local.toskadev",
      process.executableURL?.path == NSHomeDirectory()+"/Applications/Toska Dev.app/Contents/MacOS/krita-app"
else { fail("Check Accessibility permission and the Dev process") }
let app = AXUIElementCreateApplication(pid)
guard let bar = children(app).first(where: { attribute($0, "AXRole") as? String == "AXMenuBar" }),
      let settings = named(bar, "Settings").flatMap({ children($0).first }),
      let dockers = named(settings, "Dockers").flatMap({ children($0).first }),
      let agent = named(dockers, "Creative Agent"),
      attribute(agent, "AXEnabled") as? Bool == true
else { fail("Missing or disabled Creative Agent menu item (English UI required)") }
func marked() -> Bool {
    !((attribute(agent, "AXMenuItemMarkChar") as? String ?? "").isEmpty)
}
func toggle(to expected: Bool) -> Bool {
    guard AXUIElementPerformAction(agent, kAXPressAction as CFString) == .success else { return false }
    for _ in 0..<40 {
        Thread.sleep(forTimeInterval: 0.1)
        if attribute(agent, "AXEnabled") as? Bool == true && marked() == expected { return true }
    }
    return false
}
let initial = marked()
let changed = toggle(to: !initial)
if marked() != initial && !toggle(to: initial) { fail("Could not restore the Creative Agent dock") }
guard changed && marked() == initial else { fail("Dock did not toggle and restore") }
print("Live Dev Creative Agent dock toggled and restored (initially checked: \(initial))")
