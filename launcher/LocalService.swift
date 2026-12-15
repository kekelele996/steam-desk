import Foundation

// 只接受本机工作台的健康检查结果，其他站点或重定向均视为端口冲突。
private final class LocalOnly: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest,
                    completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

struct LaunchFailure: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

@MainActor
final class LocalService {
    let home: URL
    private let root: URL
    private let session: URLSession
    private var child: Process?
    var ownsServer: Bool { child?.isRunning == true }

    init(root: URL, port: Int = 17658) {
        self.root = root
        home = URL(string: "http://127.0.0.1:\(port)/")!
        let config = URLSessionConfiguration.ephemeral
        config.connectionProxyDictionary = [:]
        config.httpShouldSetCookies = false
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.urlCache = nil
        config.timeoutIntervalForResource = 2
        session = URLSession(configuration: config, delegate: LocalOnly(), delegateQueue: nil)
    }

    private func ready() async throws -> Bool {
        let conflict = LaunchFailure("本机端口 \(home.port!) 被其他服务占用，或工作台暂时无响应。请检查端口后重试。")
        do {
            let (data, response) = try await session.data(from: home.appendingPathComponent("health"))
            guard (response as? HTTPURLResponse)?.statusCode == 200,
                  let info = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  info["service"] as? String == "steam-desk" else { throw conflict }
            return true
        } catch let error as URLError where error.code == .cannotConnectToHost {
            return false
        } catch { throw conflict }
    }

    func start() async throws {
        if try await ready() { return }
        if !ownsServer {
            let script = root.appendingPathComponent("server.mjs")
            let node = "/opt/homebrew/bin/node"
            guard FileManager.default.isReadableFile(atPath: script.path) else {
                throw LaunchFailure("找不到 server.mjs。请把「游戏采购台」和 server.mjs 放在同一个文件夹中。")
            }
            guard FileManager.default.isExecutableFile(atPath: node) else {
                throw LaunchFailure("找不到 \(node)。请先恢复本机的 Node.js 24。")
            }
            let process = Process()
            process.executableURL = URL(fileURLWithPath: node)
            process.arguments = [script.path]
            process.currentDirectoryURL = root
            process.standardInput = FileHandle.nullDevice
            process.standardOutput = FileHandle.nullDevice
            process.standardError = FileHandle.nullDevice
            do { try process.run() } catch {
                throw LaunchFailure("无法启动本机服务。\(error.localizedDescription)")
            }
            child = process
        }
        for _ in 0..<50 {
            try await Task.sleep(nanoseconds: 150_000_000)
            if try await ready() { return }
            if !ownsServer { break }
        }
        throw LaunchFailure("本机服务未能启动。请检查项目文件是否齐全，以及 Node.js 版本是否为 24。")
    }

    func stop() {
        // 永远不按端口或进程名关闭程序，只停止本实例启动的子进程。
        if ownsServer { child?.terminate() }
        child = nil
    }
}
