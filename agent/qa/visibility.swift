// SPDX-License-Identifier: GPL-3.0-or-later
// Only target the isolated Dev instance. A human handoff must be explicit.
import AppKit

let args = CommandLine.arguments
guard args.count >= 3, ["hide", "handoff", "check", "watch"].contains(args[2]),
      let pid = Int32(args[1]), pid > 0,
      let app = NSRunningApplication(processIdentifier: pid),
      app.bundleIdentifier == "local.toskadev",
      app.executableURL?.path == NSHomeDirectory() + "/Applications/Toska Dev.app/Contents/MacOS/krita-app"
else { print("Expected the Toska Dev process and hide, check or handoff"); exit(2) }

// Opening a test document can unhide Qt. Scope the guard to the child test only.
if args[2] == "watch" {
    guard args.count >= 4 else { exit(2) }
    let task = Process()
    task.executableURL = URL(fileURLWithPath: args[3])
    task.arguments = Array(args.dropFirst(4))
    let observer = NSWorkspace.shared.notificationCenter
    let token = observer.addObserver(forName: NSWorkspace.didUnhideApplicationNotification,
                                     object: nil, queue: .main) { _ in
        if !app.isTerminated && !app.isHidden { app.hide() }
    }
    if !app.isHidden { app.hide() }
    try task.run()
    while task.isRunning {
        RunLoop.current.run(until: Date().addingTimeInterval(0.10))
        if !app.isTerminated && !app.isHidden { app.hide() }
    }
    observer.removeObserver(token)
    if task.terminationStatus != 0 { exit(task.terminationStatus) }
}
let hidden = args[2] != "handoff"
if (args[2] == "hide" || args[2] == "watch") && !app.isHidden { app.hide() }
if !hidden {
    app.unhide()
    app.activate(options: [])
}
// AppKit can report a pending hide as false. Check the observed state instead.
for _ in 0..<30 {
    if app.isTerminated { exit(1) }
    if app.isHidden == hidden {
        print(hidden ? "Toska Dev hidden" : "Toska Dev visible for user input")
        exit(0)
    }
    RunLoop.current.run(until: Date().addingTimeInterval(0.1))
}
print("Toska Dev visibility check failed")
exit(1)
