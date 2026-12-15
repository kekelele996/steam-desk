import AppKit

@main
@MainActor
final class App: NSObject, NSApplicationDelegate, NSMenuDelegate {
    private let server = LocalService(root: Bundle.main.bundleURL.deletingLastPathComponent())
    private let status = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    private let openItem = NSMenuItem(title: "打开游戏采购台", action: #selector(showSite), keyEquivalent: "o")
    private let quitItem = NSMenuItem(title: "退出启动器", action: #selector(quit), keyEquivalent: "q")
    private var starting = false

    static func main() {
        let app = NSApplication.shared
        let delegate = App()
        app.delegate = delegate
        withExtendedLifetime(delegate) { app.run() }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let menu = NSMenu()
        menu.delegate = self
        openItem.target = self
        quitItem.target = self
        menu.addItem(openItem)
        menu.addItem(.separator())
        menu.addItem(quitItem)
        status.button?.image = NSImage(systemSymbolName: "gamecontroller.fill", accessibilityDescription: "游戏采购台")
        status.button?.toolTip = "游戏采购台"
        status.menu = menu
        if CommandLine.arguments.contains("--background") {
            // 在已打开工作台的情况下启动菜单栏服务，避免再弹出一个浏览器窗口。
            starting = true
            Task {
                defer { starting = false }
                do { try await server.start() }
                catch { server.stop(); quit() }
            }
        } else {
            showSite()
        }
    }

    func menuNeedsUpdate(_ menu: NSMenu) {
        quitItem.title = server.ownsServer ? "停止服务并退出" : "退出启动器"
        openItem.title = starting ? "正在打开…" : "打开游戏采购台"
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        showSite()
        return true
    }

    @objc private func showSite() {
        guard !starting else { return }
        starting = true
        Task {
            defer { starting = false }
            do {
                try await server.start()
                if !NSWorkspace.shared.open(server.home) {
                    alert("请在浏览器中打开 \(server.home.absoluteString)")
                }
            } catch {
                server.stop()
                alert(error.localizedDescription)
                quit()
            }
        }
    }

    private func alert(_ message: String) {
        let panel = NSAlert()
        panel.messageText = "无法打开游戏采购台"
        panel.informativeText = message
        panel.addButton(withTitle: "知道了")
        NSApp.activate(ignoringOtherApps: true)
        panel.runModal()
    }

    @objc private func quit() { NSApp.terminate(nil) }
    func applicationWillTerminate(_ notification: Notification) { server.stop() }
}
