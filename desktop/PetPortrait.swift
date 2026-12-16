import SwiftUI
import AppKit

enum PortraitPage {
    case welcome, library, setup, progress
    var title: String {
        switch self {
        case .welcome: return "初次见面"
        case .progress: return "正在了解你"
        case .setup: return "模型设置"
        case .library: return "本机记忆"
        }
    }
    var height: CGFloat {
        switch self {
        case .welcome: return 464
        case .progress: return 370
        case .setup: return 412
        case .library: return 582
        }
    }
}
struct PortraitStatus: Decodable, Equatable {
    let decision: String
    let models: [String]
    let model: String?
    let state: String
    let error: String?
    let completed: Int?
    let summarizing: Bool?
    let total: Int?
    let count: Int?
    let processed: Int?
    let reused: Int?
}
extension PetMemoryFact {
    var agent: String {
        let key = provider ?? "other"
        return ["codex":"Codex", "claude":"Claude Code", "shared":"共享文件", "workbuddy":"WorkBuddy",
                "antigravity":"Antigravity", "kimi-code":"Kimi Code", "zcode":"ZCode", "other":"本机文件"][key] ?? key.capitalized
    }
}
extension PetModel {
    var snippets: [PetMemoryFact] { memory?.sourceFacts.filter { $0.category != "environment" } ?? [] }
    func pollPortrait(first: Bool) async {
        guard !portraitBusy else { return }
        let revision = portraitRevision
        do {
            let status: PortraitStatus = try await api.request("/v1/portrait")
            guard revision == portraitRevision else { return }
            let welcome = first && portrait == nil && status.decision == "pending"
            if portrait != status { portrait = status }
            if status.state == "ready" && (portraitPage == .progress || showingMemory) && !memoryLoading {
                openMemory()
            } else if status.state == "idle" && portraitPage == .progress {
                presentPortrait(.welcome)
                portraitError = "后台已重启。再次开始时会复用已保存的进度。"
            }
            if error?.hasPrefix("无法读取本机设置") == true { error = nil }
            if welcome && mode == nil && draft.isEmpty && !overlay {
                presentPortrait(.welcome)
                showBubble?(false)
            }
        } catch { if portrait == nil { self.error = "无法读取本机设置，请检查后台版本和连接。" } }
    }
    func presentPortrait(_ page: PortraitPage) {
        NSApp.keyWindow?.makeFirstResponder(nil)
        showingMemory = false
        portraitError = nil
        inlineSetup = false
        portraitPage = page
    }
    func exitOverlay() {
        portraitPage = nil
        showingMemory = false
        portraitError = nil
    }
    func beginUnderstanding() {
        guard let model = portrait?.model else { inlineSetup = true; return }
        portraitAction("understand", ["model":model])
    }
    func portraitAction(_ action: String, _ values: [String: Any] = [:]) {
        guard !portraitBusy else { return }
        portraitBusy = true; portraitError = nil; portraitRevision += 1
        let page = portraitPage
        Task {
            defer { portraitBusy = false }
            do {
                var body = values
                if action == "connectAndStart" {
                    body["action"] = "test"
                    portrait = try await api.request("/v1/portrait", method: "POST", body: body)
                    body = ["model":values["model"] as? String ?? ""]
                }
                body["action"] = action == "connectAndStart" ? "understand" : action
                portrait = try await api.request("/v1/portrait", method: "POST", body: body)
                if portraitPage == page {
                    if action == "understand" || action == "connectAndStart" { presentPortrait(.progress) }
                    else if action == "discard" { presentPortrait(.welcome) }
                    else if action == "skip" || action == "test" { exitOverlay() }
                }
            } catch {
                portraitError = (error as? PetError)?.localizedDescription ?? "连接中断，请刷新后重试。"
                portrait = (try? await api.request("/v1/portrait")) ?? portrait
                if portrait?.state == "running" && portraitPage == .welcome { presentPortrait(.progress) }
            }
        }
    }
}

/// The same small book appears in the invitation and in the background progress strip.
private struct MemoryBook: View {
    var body: some View {
        Canvas { context, size in
            let u = min(size.width / 46, size.height / 20)
            func block(_ x: Int, _ y: Int, _ w: Int, _ h: Int, _ color: Color) {
                context.fill(Path(CGRect(x: (size.width - 46*u)/2 + CGFloat(x)*u, y: CGFloat(y)*u,
                                         width: CGFloat(w)*u, height: CGFloat(h)*u)), with: .color(color))
            }
            let purple = Color(red: 0.62, green: 0.47, blue: 0.83)
            let lilac = Color(red: 0.86, green: 0.79, blue: 0.98)
            let mint = Color(red: 0.38, green: 0.8, blue: 0.69)
            for side in [0, 1] {
                let x = side == 0 ? 1 : 39, y = side == 0 ? 4 : 1
                block(x, y, 6, 7, lilac); block(x+1, y+1, 4, 5, .white)
                for i in [2,4] { block(x+2, y+i, 2, 1, purple) }
                for i in 0..<3 { block(side == 0 ? 6+i*2 : 39-i*2, y+8+i, 1, 1, purple) }
                for i in 0..<10 {
                    let col = side == 0 ? 22-i : 23+i, dy = i < 2 ? 2-i : 0
                    block(col, 5+dy, 1, 12, purple); block(col, 4+dy, 1, 11, lilac)
                    if i > 0 && i < 9 { block(col, 5+dy, 1, 9, .white) }
                    if i > 1 && i < 8 { for j in [7,10] { block(col, j, 1, 1, lilac) } }
                }
            }
            for (x,y) in [(12,1),(34,3),(39,15)] { block(x,y,1,3,mint); block(x-1,y+1,3,1,mint) }
        }.accessibilityHidden(true)
    }
}

struct PortraitPanel: View {
    @ObservedObject var model: PetModel
    let page: PortraitPage
    @State private var selected = ""
    @State private var key = ""
    @State private var reveal = false
    @State private var replace = false
    @State private var query = ""
    @State private var expanded: String?
    @State private var exporting = Set<String>()
    @State private var message = ""
    private var snippets: [PetMemoryFact] { model.snippets }
    private var configure: Bool { page == .setup || (model.inlineSetup && model.portrait?.model == nil) }
    private var needsKey: Bool { replace || selected != model.portrait?.model }
    private var target: String { configure ? selected : model.portrait?.model ?? "所选模型" }
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if let error = model.portraitError { Text(error).foregroundColor(Palette.error).lineLimit(2) }
            switch page {
            case .welcome, .setup: welcome
            case .library: library
            case .progress:
                Spacer()
                MemoryBook().frame(height: 68)
                PortraitProgress(model: model)
                Text("收起窗口后，整理仍会在后台继续。").font(.callout).foregroundColor(Palette.muted)
                Spacer()
                HStack { Spacer(); Button("回到当前工作") { model.exitOverlay() }.buttonStyle(.plain).foregroundColor(Palette.blue) }
            }
        }.padding(.horizontal, 24).padding(.bottom, 22).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(Palette.surface).tint(Palette.blue).disabled(model.portraitBusy)
            .onAppear { selected = model.portrait?.model ?? model.portrait?.models.first ?? "" }
    }
    private func heading(_ title: String) -> some View {
        Text(title).font(.system(size: 22, weight: .semibold)).fixedSize(horizontal: false, vertical: true)
    }
    private var welcome: some View {
        let setup = page == .setup
        let allowed = model.portrait?.decision == "allowed"
        return Group {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if !configure {
                        MemoryBook().frame(height: 78).padding(.vertical, 8)
                        heading("你好，我是 \(model.appearance.name)。")
                        Text("我会从不同助手的记忆里，了解你在做什么、习惯怎样工作，以及怎样和你配合。").font(.system(size: 16)).lineSpacing(5)
                        Divider()
                    } else {
                        heading(setup ? "对话模型" : "连接模型，开始了解你")
                        Picker("模型", selection: $selected) {
                            ForEach(model.portrait?.models ?? [], id: \.self) { Text($0).tag($0) }
                        }.disabled(model.portrait?.state != "idle")
                        if needsKey { keyEntry }
                        else {
                            Label("已配置", systemImage: "checkmark.circle.fill").foregroundColor(Palette.blue)
                            Button("更新 API Key") { replace = true }.disabled(model.portrait?.state != "idle")
                        }
                    }
                    if !setup {
                        Label("本机助手记忆与规则（含个人和项目内容）会分批发给 \(target) 分析，可能按用量计费。已分析的批次会尽量复用，可随时暂停。", systemImage: "arrow.up.circle")
                            .font(.system(size: 14)).lineSpacing(4).foregroundColor(Palette.muted).fixedSize(horizontal: false, vertical: true)
                    } else {
                        Text("新对话和记忆整理使用此模型。测试连接不会发送记忆，可能产生少量费用。").foregroundColor(Palette.muted)
                    }
                }.padding(.trailing, 4).padding(.vertical, 6)
            }
            HStack {
                Button(setup || allowed || configure ? "返回" : "暂时跳过") {
                    if setup { model.exitOverlay() }
                    else if configure { model.inlineSetup = false; key = "" }
                    else if allowed { model.openMemory() }
                    else { model.portraitAction("skip") }
                }.buttonStyle(.plain).foregroundColor(Palette.blue)
                Spacer()
                if model.portraitBusy { ProgressView().controlSize(.small) }
                if !setup || needsKey {
                    Button(setup ? "测试并保存" : configure ? "连接并开始" : "开始了解我") {
                        if configure {
                            model.portraitAction(setup ? "test" : "connectAndStart", ["model":selected, "apiKey":key])
                            key = ""; reveal = false
                        } else { model.beginUnderstanding() }
                    }.buttonStyle(PetButton()).disabled(model.portrait?.state != "idle" || (configure && (selected.isEmpty || key.isEmpty)))
                }
            }
        }
    }
    private func snippet(_ fact: PetMemoryFact) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Button { expanded = expanded == fact.id ? nil : fact.id } label: {
                HStack {
                    VStack(alignment: .leading, spacing: 7) {
                        Text("“" + fact.text + "”").font(.system(size: 16)).lineLimit(expanded == fact.id ? nil : 2).multilineTextAlignment(.leading)
                        Label(fact.agent + " · " + (fact.evidence.first.map { ($0.path as NSString).lastPathComponent } ?? ""),
                              systemImage: fact.provider == "codex" ? "terminal.fill" : "doc.text").foregroundColor(Palette.muted).font(.system(size: 13))
                    }
                    Spacer()
                    Image(systemName: expanded == fact.id ? "chevron.down" : "chevron.right").foregroundColor(Palette.muted)
                }.contentShape(Rectangle())
            }.buttonStyle(.plain)
            if expanded == fact.id {
                ForEach(fact.evidence, id: \.path) { e in Text(e.path).textSelection(.enabled).font(.caption).foregroundColor(Palette.muted) }
            }
        }
    }
    private var library: some View {
        Group {
            heading("我的记忆")
            Label("仅在本机浏览，无需配置模型", systemImage: "lock").foregroundColor(Palette.muted)
            TextField("搜索原文或助手", text: $query).textFieldStyle(.roundedBorder)
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 13) {
                    ForEach(snippets.filter { query.isEmpty || $0.text.localizedCaseInsensitiveContains(query) || $0.agent.localizedCaseInsensitiveContains(query) }) { fact in
                        HStack(alignment: .top, spacing: 12) {
                            Toggle("选择原文", isOn: Binding(get: { exporting.contains(fact.id) }, set: { on in
                                if on { exporting.insert(fact.id) } else { exporting.remove(fact.id) }
                            })).labelsHidden()
                            snippet(fact)
                        }
                        Divider()
                    }
                }.padding(.vertical, 8)
            }
            if !message.isEmpty { Text(message).font(.caption) }
            HStack {
                Button("返回") { model.openMemory() }.buttonStyle(.plain).foregroundColor(Palette.blue)
                Spacer()
                Button("导出所选原文（\(exporting.count)）") {
                    let panel = NSSavePanel()
                    panel.nameFieldStringValue = "Kada 记忆摘录.txt"
                    if panel.runModal() == .OK, let url = panel.url {
                        do {
                            try snippets.filter { exporting.contains($0.id) }.map { $0.agent + "\n" + $0.text }.joined(separator: "\n\n").write(to: url, atomically: true, encoding: .utf8)
                            message = "已导出到 " + url.lastPathComponent
                        } catch { message = "无法写入，请重新选择位置。" }
                    }
                }.buttonStyle(PetButton()).disabled(exporting.isEmpty)
            }
        }
    }
    private var keyEntry: some View {
        Group {
            HStack {
                Image(systemName: "lock")
                if reveal { TextField("粘贴 API Key", text: $key) }
                else { SecureField("粘贴 API Key", text: $key) }
                Button { reveal.toggle() } label: { Image(systemName: reveal ? "eye.slash" : "eye") }
                    .buttonStyle(.plain).accessibilityLabel(reveal ? "隐藏密钥" : "显示密钥")
            }.textFieldStyle(.plain).padding(12).overlay(RoundedRectangle(cornerRadius: 9).stroke(Palette.line))
            Text("测试成功后，密钥以明文保存在本机数据目录。请避免同步该目录。").font(.system(size: 13)).foregroundColor(Palette.muted)
        }
    }
}

struct PortraitProgress: View {
    @ObservedObject var model: PetModel
    var body: some View {
        if let status = model.portrait {
            let done = status.completed ?? 0, total = status.total ?? 0
            let running = status.state == "running"
            let title = status.state == "ready" ? "我对你的理解已整理好" : status.state == "paused" ? "整理已暂停" :
                status.state == "failed" ? "暂未完成整理" : total == 0 ? "正在读取本机记忆" :
                status.summarizing == true ? "正在写下对你的理解" : (status.reused ?? 0) > 0 ? "正在更新记忆" : "正在分析记忆"
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    Text(title).fontWeight(.semibold)
                    Spacer()
                    if total > 0 { Text("\(done)/\(total) 步").monospacedDigit().foregroundColor(Palette.muted) }
                }
                if total > 0 {
                    ProgressView(value: Double(done), total: Double(total))
                } else if running { ProgressView().progressViewStyle(.linear) }
                if let reused = status.reused, reused > 0, running {
                    Text("已复用 \(reused) 条记忆的分析结果").font(.callout).foregroundColor(Palette.muted)
                }
                if let error = status.error { Text(error).font(.callout) }
                HStack {
                    if status.state == "ready" {
                        Button("查看结果") { model.openMemory() }.buttonStyle(PetButton())
                    } else if running {
                        Text(total > 0 ? "已读 \(status.processed ?? 0) / \(status.count ?? 0) 条" : "收起后仍会继续").foregroundColor(Palette.muted)
                        Spacer()
                        Button("暂停") { model.portraitAction("pause") }
                    } else {
                        Button("返回首页") { model.portraitAction("discard") }
                        Spacer()
                        if status.state == "paused" || status.state == "failed" {
                            Button("继续") { model.portraitAction("resume") }
                        }
                    }
                }.buttonStyle(.plain).foregroundColor(Palette.blue).disabled(model.portraitBusy)
            }.padding(16).background(Palette.wash, in: RoundedRectangle(cornerRadius: 12))
                .padding(.horizontal, model.portraitPage == .progress ? 0 : 22).padding(.bottom, 16).tint(Palette.blue)
        }
    }
}
