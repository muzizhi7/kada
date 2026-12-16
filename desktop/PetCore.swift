import Foundation

/// Places auxiliary panels without covering the draggable desktop companion.
enum PetWindowLayout {
    static func clamped(_ rect: CGRect, to bounds: CGRect) -> CGRect {
        CGRect(x: max(bounds.minX, min(rect.minX, bounds.maxX - rect.width)),
               y: max(bounds.minY, min(rect.minY, bounds.maxY - rect.height)),
               width: rect.width, height: rect.height)
    }

    /// Keep the grabbed window under the pointer. Its companion can slide along the
    /// edge, and only changes sides if it would cover the grabbed window.
    static func dragged(pet: CGRect, panel: CGRect, byTitle: Bool, origin: CGPoint,
                        visible: CGRect) -> (pet: CGRect, panel: CGRect) {
        let leader = byTitle ? panel : pet, follower = byTitle ? pet : panel
        let moved = clamped(CGRect(origin: origin, size: leader.size), to: visible)
        let shifted = follower.offsetBy(dx: moved.minX - leader.minX, dy: moved.minY - leader.minY)
        var other = clamped(shifted, to: visible)
        if moved.insetBy(dx: -8, dy: -8).intersects(other) || !visible.contains(other) {
            other = bubble(pet: moved, visible: visible, desired: follower.size)
            // A narrow display may not fit the pair at this location. Keep the pet full size.
            if byTitle && other.size != pet.size {
                let fixedPet = clamped(pet, to: visible)
                return (fixedPet, bubble(pet: fixedPet, visible: visible, desired: panel.size))
            }
        }
        return byTitle ? (other, moved) : (moved, other)
    }

    static func bubble(pet: CGRect, visible: CGRect, desired: CGSize, gap: CGFloat = 8) -> CGRect {
        let bounds = visible.insetBy(dx: 4, dy: 4)
        let width = min(desired.width, bounds.width)
        let height = min(desired.height, bounds.height)
        let above = max(0, bounds.maxY - pet.maxY - gap)
        let below = max(0, pet.minY - gap - bounds.minY)
        let left = max(0, pet.minX - gap - bounds.minX)
        let right = max(0, bounds.maxX - pet.maxX - gap)
        let centeredX = min(max(pet.midX - width / 2, bounds.minX), bounds.maxX - width)
        let centeredY = min(max(pet.midY - height / 2, bounds.minY), bounds.maxY - height)

        if above >= height { return CGRect(x: centeredX, y: pet.maxY + gap, width: width, height: height) }
        if max(left, right) >= width {
            let x = left >= width ? pet.minX - gap - width : pet.maxX + gap
            return CGRect(x: x, y: centeredY, width: width, height: height)
        }
        if below >= height { return CGRect(x: centeredX, y: pet.minY - gap - height, width: width, height: height) }
        if max(above, below) > 0 {
            let panelHeight = min(height, max(above, below))
            let y = above >= below ? pet.maxY + gap : pet.minY - gap - panelHeight
            return CGRect(x: centeredX, y: y, width: width, height: panelHeight)
        }
        let panelWidth = min(width, max(left, right))
        let x = left >= right ? pet.minX - gap - panelWidth : pet.maxX + gap
        return CGRect(x: x, y: centeredY, width: panelWidth, height: height)
    }

    static func status(pet: CGRect, visible: CGRect, desired: CGSize, gap: CGFloat = 8) -> CGRect {
        let bounds = visible.insetBy(dx: 4, dy: 4)
        let left = max(0, pet.minX - gap - bounds.minX)
        let right = max(0, bounds.maxX - pet.maxX - gap)
        let available = max(left, right)
        guard available >= 180 else { return bubble(pet: pet, visible: visible, desired: desired, gap: gap) }
        let width = min(desired.width, available)
        let height = min(desired.height, bounds.height)
        let x = left >= right ? pet.minX - gap - width : pet.maxX + gap
        let y = min(max(pet.midY - height / 2, bounds.minY), bounds.maxY - height)
        return CGRect(x: x, y: y, width: width, height: height)
    }
}

struct LaunchConfiguration: Decodable {
    let dataDir: String
    let port: Int
    let version: String
    var buildId: String?
    var apiToken: String?
    var smokeDirectory: String?
    var appearanceSmokeVerifyOnly: Bool?
    var defaultsKey: String { "pet." + Data(dataDir.utf8).base64EncodedString() }
}

struct PetBudget: Codable, Equatable {
    let maxEstimatedCostUsd: Double
    let maxDurationMs: Double
    var maxTotalTokens: Int?
    var label: String {
        let minutes = max(1, Int(ceil(maxDurationMs / 60000)))
        return "最多 $\(Self.money(maxEstimatedCostUsd)) · \(minutes) 分钟"
    }
    static func money(_ amount: Double) -> String { String(format: amount > 0 && amount < 0.01 ? "%.4f" : "%.2f", amount) }
}

struct PetVerification: Codable, Equatable { let command: String; let inputs: [String]; let outputs: [String] }
struct PetCriterion: Codable, Equatable { let text: String; let method: String; var verification: PetVerification? }
struct PetBrief: Decodable, Equatable {
    let revision: Int
    let outcome: String
    let deliverables: [String]
    let inputs: [String]
    let criteria: [PetCriterion]
    let scope: [String]
    let assumptions: [String]
    let questions: [String]
    let budget: PetBudget
}
struct PetUsage: Decodable, Equatable {
    let estimatedCostUsd: Double
    let costLimit: Double?
    let unknownCostBuckets: [String]?
    var hasUnknownCosts: Bool { !(unknownCostBuckets ?? []).isEmpty }
    var cannotCheckCostLimit: Bool { costLimit != nil && hasUnknownCosts }
}
struct PetDelivery: Decodable, Equatable {
    let summary: String
    let artifacts: [String]
    let verification: String
    let assumptions: [String]
}
struct PetResumeBudget: Decodable, Equatable {
    let maxEstimatedCostUsd: Double?
    let maxDurationMs: Double
    let maxTotalTokens: Int?
}
struct PetReply: Decodable, Equatable { let timestamp: Double; let text: String }
struct PetTask: Decodable, Equatable {
    let id: String
    let objective: String
    let workspace: String
    let status: String
    let brief: PetBrief?
    let briefDigest: String?
    let confirmed: Bool
    let question: String?
    let reason: String?
    let budget: PetUsage
    let resumeBudget: PetResumeBudget
    let delivery: PetDelivery?
    var interaction: String?
    var reply: PetReply?

    enum Mode: String { case chat, working, clarify, confirm, delivered, paused, budget, attention, cancelled }
    var mode: Mode {
        if interaction == "chat", ["running", "pending", "answered"].contains(status) { return .chat }
        switch status {
        case "running", "pending", "verifying": return .working
        case "clarifying", "waiting_user": return .clarify
        case "awaiting_confirmation": return .confirm
        case "completed": return delivery == nil ? .attention : .delivered
        case "paused": return .paused
        case "budget_limited": return .budget
        case "cancelled": return .cancelled
        default: return .attention
        }
    }
    var attentionKey: String {
        "\(id):\(mode.rawValue):\(brief?.revision ?? 0):\(question ?? ""):\(reason ?? ""):\(reply?.timestamp ?? 0)"
    }
    var confirmation: [String: Any]? {
        guard mode == .confirm, !confirmed, let brief = brief, brief.questions.isEmpty,
              let digest = briefDigest, digest.count == 64 else { return nil }
        return ["revision": brief.revision, "digest": digest]
    }
}
struct PetTaskItem: Decodable { let id: String; let objective: String; let status: String }
struct PetCreated: Decodable { let id: String }
struct PetOK: Decodable { let ok: Bool }
struct PetHealth: Decodable { let status: String; let version: String; var buildId: String?; var capabilities: [String]? }
struct PetEnvironment: Decodable { let enabled: Bool; let agents: Int; let skills: Int; let plugins: Int; let overview: String?; let memory: String? }
struct PetMemoryCitation: Decodable, Hashable {
    let path: String
    let quote: String
    let sha256: String
    let observedAt: Double
}
struct PetMemoryFact: Decodable, Identifiable, Equatable {
    let id: String
    let text: String
    let category: String
    let domain: String?
    let scope: String
    let project: String?
    let certainty: String
    let evidence: [PetMemoryCitation]
    let provider: String?
    let origin: String?
    let overview: Bool?
    var domainKey: String { ["general", "work", "life"].contains(domain ?? "") ? domain! : "unknown" }
    static func domainLabel(_ key: String) -> String {
        switch key { case "general": return "通用"; case "work": return "工作"; case "life": return "个人生活"; default: return "待分类" }
    }
    var sourceLabel: String {
        let name = evidence.first.map { $0.path.hasPrefix("pi-task:") ? "你的对话" : $0.path.hasPrefix("user:") ? "你已确认 · " + String($0.path.dropFirst(5)) : ($0.path as NSString).lastPathComponent } ?? "来源"
        return name + " · " + (scope == "project" ? "项目线索" : "全局线索") + (certainty == "inferred" ? " · 待核实" : "")
    }
}
struct PetMemoryItem: Decodable, Identifiable {
    let id: String
    let agent: String
    let text: String
    let project: String?
    let domain: String?
    let target: String?
    let handoff: Bool?
}
struct PetMemoryConnection: Decodable {
    let agent: String
    let project: String
    let write: Bool
    let life: Bool
    let handoff: Bool
}
struct PetUnderstanding: Decodable {
    struct Section: Decodable {
        let project: String?
        let domain: String?
        let text: String
        let refs: [String]
    }
    let text: String
    let count: Int
    let sections: [Section]
}
struct PetMemoryView: Decodable {
    let understanding: PetUnderstanding?
    let pending: [PetMemoryItem]?
    let handoffs: [PetMemoryItem]?
    let connections: [PetMemoryConnection]?
    let archiveOriginals: Bool?
    let enabled: Bool
    let updatedAt: Double?
    let profile: String?
    let facts: [PetMemoryFact]
    let notices: [String]
    var organizedFacts: [PetMemoryFact] { facts.filter { $0.origin == "organized" } }
    var summaries: [PetMemoryFact] { organizedFacts.filter { $0.overview == true }.sorted {
        if $0.scope != $1.scope { return $0.scope == "global" }
        return $0.domainKey == "general" && $1.domainKey != "general"
    } }
    var sourceFacts: [PetMemoryFact] { facts.filter { $0.origin != "organized" } }
}

enum PetBriefEdit {
    /// The existing Pi preparation session revises the brief; the client never edits or confirms a Goal itself.
    static func message(_ text: String, cost: String, minutes: String) throws -> String {
        guard let amount = Double(cost.replacingOccurrences(of: ",", with: ".")), amount.isFinite, amount > 0,
              let duration = Int(minutes), duration >= 1 else {
            throw PetError.message("费用上限必须大于 0，执行时限请填写至少 1 分钟的整数。")
        }
        return [text.trimmingCharacters(in: .whitespacesAndNewlines),
            "请更新这次任务说明：总费用上限为 USD \(amount)（含准备消耗），执行时限为 \(duration) 分钟（从确认开始）。未提及的标准与范围保持原样，展示新版约定供我确认，确认前不要执行。"].filter { !$0.isEmpty }.joined(separator: "\n\n")
    }
}
struct PetAPIError: Decodable { let error: String }

enum PetError: LocalizedError {
    case message(String)
    var errorDescription: String? { if case let .message(text) = self { return text }; return nil }
}

final class PetAPI {
    let configuration: LaunchConfiguration
    private let session: URLSession
    init(_ configuration: LaunchConfiguration) {
        self.configuration = configuration
        let options = URLSessionConfiguration.ephemeral
        options.timeoutIntervalForRequest = 15
        options.timeoutIntervalForResource = 20
        options.urlCache = nil
        session = URLSession(configuration: options)
    }
    func request<T: Decodable>(_ path: String, method: String = "GET", body: [String: Any]? = nil) async throws -> T {
        guard (1...65535).contains(configuration.port), path.hasPrefix("/"), !path.contains(".."),
              let url = URL(string: "http://127.0.0.1:\(configuration.port)\(path)") else { throw PetError.message("本地连接地址无效。") }
        var request = URLRequest(url: url)
        request.httpMethod = method
        let token: String
        if let supplied = configuration.apiToken { token = supplied }
        else { token = try String(contentsOf: URL(fileURLWithPath: configuration.dataDir).appendingPathComponent("token"), encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines) }
        guard token.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil else { throw PetError.message("本地连接凭据无效，请重新启动桌面伙伴。") }
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let body = body { request.httpBody = try JSONSerialization.data(withJSONObject: body) }
        let (data, response) = try await session.data(for: request)
        guard let response = response as? HTTPURLResponse else { throw PetError.message("没有收到本地后台的回复。") }
        guard (200..<300).contains(response.statusCode) else {
            let detail = (try? JSONDecoder().decode(PetAPIError.self, from: data))?.error
            throw PetError.message(detail ?? "本地后台暂时不可用（\(response.statusCode)）。")
        }
        return try JSONDecoder().decode(T.self, from: data)
    }
    func checkHealth() async throws {
        let health: PetHealth = try await request("/health")
        guard health.status == "ok", health.version == configuration.version, health.capabilities?.contains("ordinary-chat") == true,
              configuration.buildId == nil || health.buildId == configuration.buildId else {
            throw PetError.message("后台版本已更新，请关闭旧后台后重新启动桌面伙伴。")
        }
    }
    func task(_ id: String) async throws -> PetTask { try await request("/v1/tasks/\(id)/view") }
}

enum PetFiles {
    static func artifact(_ path: String, workspace: String) throws -> URL {
        guard !path.isEmpty, !path.contains("\0"), !path.contains("://") else { throw PetError.message("产物路径无效，请打开输出文件夹查看。") }
        let root = URL(fileURLWithPath: workspace, isDirectory: true).standardizedFileURL.resolvingSymlinksInPath()
        let target = ((path as NSString).isAbsolutePath ? URL(fileURLWithPath: path) : root.appendingPathComponent(path)).standardizedFileURL.resolvingSymlinksInPath()
        guard target.path == root.path || target.path.hasPrefix(root.path + "/") else { throw PetError.message("产物不在当前输出目录中。") }
        var isDirectory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: target.path, isDirectory: &isDirectory) else {
            throw PetError.message("这个产物已移动或不存在，可以打开输出文件夹查看。")
        }
        let values = try target.resourceValues(forKeys: [.isRegularFileKey, .isDirectoryKey])
        guard values.isRegularFile == true || values.isDirectory == true else { throw PetError.message("产物类型不支持，请在输出文件夹中查看。") }
        return target
    }
    static func opensAsDocument(_ url: URL) -> Bool {
        if (try? url.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true { return false }
        return ["pdf", "txt", "md", "markdown", "csv", "tsv", "json", "png", "jpg", "jpeg", "webp", "gif", "heic", "docx", "xlsx", "pptx"].contains(url.pathExtension.lowercased())
    }
    static func objective(_ text: String, attachments: [URL]) -> String {
        guard !attachments.isEmpty else { return text }
        return text + "\n\n用户提供的本地资料（可读取，保留原文件）：\n" + attachments.map { $0.path }.joined(separator: "\n")
    }
}
