import AppKit
import SwiftUI
import UniformTypeIdentifiers

/// Shared by the handoff and existing appearance controls; the C6 artwork keeps its original colors.
enum Palette {
    static func native(_ light: UInt32, _ dark: UInt32) -> NSColor {
        NSColor(name: nil) { appearance in
            let value = appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? dark : light
            return NSColor(calibratedRed: CGFloat((value >> 16) & 255) / 255, green: CGFloat((value >> 8) & 255) / 255, blue: CGFloat(value & 255) / 255, alpha: 1)
        }
    }
    static let textColor = native(0x282430, 0xf2eef7)
    static let actionColor = native(0x69518e, 0xc2a9e9)
    static let ink = Color(nsColor: textColor)
    static let muted = Color(nsColor: native(0x706879, 0xbdb3c8))
    static let blue = Color(nsColor: actionColor)
    static let onBlue = Color(nsColor: native(0xffffff, 0x281d36))
    static let surface = Color(nsColor: native(0xfdfcfe, 0x28242f))
    static let wash = Color(nsColor: native(0xf3f0f7, 0x342e3e))
    static let line = Color(nsColor: native(0xe5dfea, 0x4a4057))
    static let inputLine = Color(nsColor: native(0x9a8da6, 0x8e7d9f))
    static let error = Color(nsColor: native(0x923d36, 0xf2b8af))
    static let shadow = Color(nsColor: native(0x302139, 0x08040d))
}

struct PetButton: ButtonStyle {
    var primary = true
    @Environment(\.isEnabled) private var enabled
    @Environment(\.accessibilityReduceMotion) private var reduced
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.font(.system(size: 14, weight: .medium))
            .padding(.horizontal, 15).frame(minHeight: 42)
            .foregroundColor(primary ? Palette.onBlue : Palette.ink)
            .background(primary ? Palette.blue : Palette.wash, in: RoundedRectangle(cornerRadius: 10))
            .contentShape(RoundedRectangle(cornerRadius: 10))
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .animation(reduced ? nil : .easeOut(duration: 0.08), value: configuration.isPressed)
            .opacity(enabled ? 1 : 0.42)
    }
}

/// Both windows use screen coordinates, so moving the window cannot change the drag delta.
class PetDragView: NSView {
    var drag: ((_ origin: NSPoint, _ pointer: NSPoint, _ finished: Bool) -> Void)?
    var press: (() -> Void)?
    private var start: (point: NSPoint, origin: NSPoint)?
    private var dragging = false

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override var mouseDownCanMoveWindow: Bool { false }
    override func mouseDown(with event: NSEvent) {
        guard let window else { return }
        start = (window.convertPoint(toScreen: event.locationInWindow), window.frame.origin)
        dragging = false
    }
    private func track(_ event: NSEvent, finished: Bool) {
        guard let start, let window else { return }
        let point = window.convertPoint(toScreen: event.locationInWindow)
        let dx = point.x - start.point.x, dy = point.y - start.point.y
        if !dragging && hypot(dx, dy) >= 4 { dragging = true }
        if dragging {
            drag?(NSPoint(x: start.origin.x + dx, y: start.origin.y + dy), point, finished)
        } else if finished {
            press?()
        }
    }
    override func mouseDragged(with event: NSEvent) { track(event, finished: false) }
    override func mouseUp(with event: NSEvent) {
        track(event, finished: true)
        start = nil
    }
    override func resetCursorRects() { addCursorRect(bounds, cursor: .openHand) }
}

private struct PetTitleHandle: NSViewRepresentable {
    let drag: (NSPoint, NSPoint, Bool) -> Void
    func makeNSView(context: Context) -> PetDragView { PetDragView() }
    func updateNSView(_ view: PetDragView, context: Context) { view.drag = drag }
}

final class PetCollapseButton: NSButton {
    var collapse: (() -> Void)?
    override var alignmentRectInsets: NSEdgeInsets { NSEdgeInsetsZero }
    override var intrinsicContentSize: NSSize { NSSize(width: 44, height: 44) }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override var mouseDownCanMoveWindow: Bool { false }
    override func mouseDown(with event: NSEvent) { highlight(true) }
    override func mouseDragged(with event: NSEvent) { highlight(mouseInside(event)) }
    override func mouseUp(with event: NSEvent) {
        highlight(false)
        if isEnabled && mouseInside(event) { sendAction(action, to: target) }
    }
    private func mouseInside(_ event: NSEvent) -> Bool {
        bounds.contains(convert(event.locationInWindow, from: nil))
    }
    @objc func performCollapse() { collapse?() }
}

private struct CollapseControl: NSViewRepresentable {
    let close: () -> Void
    func makeNSView(context: Context) -> PetCollapseButton {
        let button = PetCollapseButton()
        button.title = ""
        button.bezelStyle = .regularSquare
        button.isBordered = false
        button.imagePosition = .imageOnly
        button.imageScaling = .scaleNone
        button.image = NSImage(systemSymbolName: "minus", accessibilityDescription: "收起气泡")
        button.contentTintColor = Palette.textColor
        button.toolTip = "收起，当前输入和任务会保留"
        button.setAccessibilityLabel("收起气泡")
        button.target = button
        button.action = #selector(PetCollapseButton.performCollapse)
        return button
    }
    func updateNSView(_ button: PetCollapseButton, context: Context) { button.collapse = close }
}

struct PetBubble: View {
    @ObservedObject var model: PetModel
    var close: () -> Void
    var menu: () -> Void
    var drag: (NSPoint, NSPoint, Bool) -> Void = { _, _, _ in }
    @Environment(\.accessibilityReduceMotion) private var reduced
    @State private var focused = false
    @State private var focusRequest = 0
    @State private var entered = false
    @State private var dropTarget = false
    @State private var memoryQuery = ""
    @State private var memoryEdit: String?
    @State private var memoryText = ""
    @State private var memoryDomain = "unknown"
    @State private var forgetting: String?

    var body: some View {
        VStack(spacing: 0) {
            header
            if let error = model.error, !model.overlay {
                HStack(alignment: .top, spacing: 10) {
                    Text(error).fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 0)
                    Button("重试") { model.retry() }.buttonStyle(.plain).accessibilityLabel("保留当前输入并重试")
                }.font(.system(size: 13)).foregroundColor(Palette.error)
                    .padding(12).background(RoundedRectangle(cornerRadius: 10).strokeBorder(Palette.error.opacity(0.5)))
                    .padding(.horizontal, 22).padding(.bottom, 14)
            }
            ZStack(alignment: .topLeading) {
                content.opacity(model.overlay ? 0 : 1)
                    .allowsHitTesting(!model.overlay).accessibilityHidden(model.overlay)
                    .disabled(model.overlay)
                if model.showingMemory { memoryContent.transition(.opacity) }
                if let page = model.portraitPage { PortraitPanel(model: model, page: page) }

            }.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            if model.showProgress { PortraitProgress(model: model) }
        }
        .foregroundColor(Palette.ink).font(.system(size: 14))
        .background(Palette.surface, in: RoundedRectangle(cornerRadius: 20))
        .overlay(RoundedRectangle(cornerRadius: 20).strokeBorder(Palette.line, lineWidth: 1).allowsHitTesting(false))
        .compositingGroup()
        .shadow(color: Palette.shadow.opacity(0.07), radius: 15, y: 8)
        .shadow(color: Palette.shadow.opacity(0.05), radius: 3, y: 1)
        .padding(12)
        .onAppear { entered = true; focusInput() }
        .onChange(of: model.task?.status) { _ in focusInput() }
        .onChange(of: model.editing) { _ in focusInput() }
        .onChange(of: model.overlay) { showing in if !showing { focusInput() } }
        .onExitCommand {
            if let editor = NSApp.keyWindow?.firstResponder as? NSTextView, editor.hasMarkedText() { return }
            if model.overlay { model.exitOverlay() }
            else if model.resumePrompt { model.resumePrompt = false }
            else if model.editing { model.editing = false }
            else { close() }
        }
    }
    private func focusInput() {
        if !model.overlay && (model.mode == nil || model.mode == .chat || model.mode == .clarify || model.mode == .attention || model.editing) { focusRequest += 1 }
    }
    private var header: some View {
        HStack(spacing: 8) {
            if model.overlay && (model.portraitPage != .welcome || model.portrait?.decision != "pending") {
                Button { model.exitOverlay() } label: { Image(systemName: "arrow.left").frame(width: 32, height: 40).contentShape(Rectangle()) }
                    .buttonStyle(.plain).accessibilityLabel("返回当前工作")
            }
            HStack(spacing: 8) {
                Text(model.appearance.name).font(.system(size: 15, weight: .medium))
                Text(model.stateLabel).font(.system(size: 13)).foregroundColor(Palette.muted)
                Spacer(minLength: 4)
            }.lineLimit(1).frame(height: 56).overlay(PetTitleHandle(drag: drag))
            Button(action: menu) { Image(systemName: "ellipsis").frame(width: 40, height: 40).contentShape(Rectangle()) }
                .buttonStyle(.plain).help("最近对话、记忆与设置").accessibilityLabel("更多")
            CollapseControl(close: close).frame(width: 44, height: 44)
        }.foregroundColor(Palette.ink).padding(.leading, 22).padding(.trailing, 12).frame(height: 60)
    }
    @ViewBuilder private var content: some View {
        switch model.mode {
        case nil: compose
        case .chat: conversation
        case .confirm: if model.editing { editBrief } else { confirmation }
        case .clarify: clarification
        case .working: working
        case .delivered: delivery
        case .paused, .budget, .attention: attention
        case .cancelled: cancelled
        }
    }
    private var compose: some View {
        VStack(spacing: 0) {
            if model.showProgress {
                Text("今天想做点什么？").font(.system(size: 21, weight: .semibold)).frame(maxWidth: .infinity, alignment: .leading)
            }
            HStack(alignment: .top, spacing: 12) {
                VStack(spacing: 12) {
                    editor("想到什么，直接说。\n要做的事也可以交给我。", height: 88)
                    attachments
                    HStack {
                        addFilesButton
                        Spacer(minLength: 4)
                        sendButton("交给 " + model.appearance.name)
                    }
                }.opacity(entered ? 1 : 0)
                    .animation(reduced ? nil : .easeOut(duration: 0.26).delay(0.05), value: entered)
            }.padding(.top, 14)
            Spacer(minLength: 20)
            if !model.showProgress {
            Button { model.openMemory() } label: {
                HStack(spacing: 8) {
                    RoundedRectangle(cornerRadius: 2).fill(Palette.blue).frame(width: 5, height: 5)
                    Text("我对你的了解")
                    Spacer()
                    Text("查看记忆")
                    Image(systemName: "chevron.right").font(.system(size: 11))
                }.font(.system(size: 13)).foregroundColor(Palette.muted).padding(.vertical, 18)
                    .contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityLabel("查看我对你的了解与来源")
                .overlay(alignment: .top) { Rectangle().fill(Palette.line).frame(height: 1) }
            }
        }.padding(.horizontal, 22)
            .onDrop(of: [UTType.fileURL.identifier], isTargeted: $dropTarget, perform: acceptDrop)
            .background(dropTarget ? Palette.wash : Color.clear)
    }
    private var conversation: some View {
        VStack(alignment: .leading, spacing: 20) {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    Text(model.task?.reply?.text ?? "正在回复…").font(.system(size: 15)).lineSpacing(7)
                        .frame(maxWidth: .infinity, alignment: .leading).textSelection(.enabled)
                    if ["running", "pending"].contains(model.task?.status ?? ""), model.task?.reply != nil {
                        Text("正在回复…").font(.system(size: 13)).foregroundColor(Palette.muted)
                    }
                }.frame(maxWidth: .infinity, alignment: .leading)
            }
            editor("接着聊，或交给我一件事…", height: 66)
            attachments
            HStack { addFilesButton; Spacer(); sendButton("发送") }
        }.padding([.horizontal, .bottom], 24).padding(.top, 10)
    }
    private var confirmation: some View {
        VStack(alignment: .leading, spacing: 18) {
            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    heading(model.taskTitle)
                    if let brief = model.task?.brief {
                        briefRow("交付", brief.deliverables)
                        VStack(alignment: .leading, spacing: 10) {
                            ForEach(Array(brief.criteria.enumerated()), id: \.offset) { index, criterion in
                                briefRow(index == 0 ? "标准" : "", [criterion.text, criterion.method == "check" ? "以约定命令核验" : "内容采用自检"])
                                if let check = criterion.verification {
                                    Text("核对命令：\(check.command)\n固定输入：\(check.inputs.joined(separator: "、"))\n核对产物：\(check.outputs.joined(separator: "、"))")
                                        .font(.system(size: 13)).foregroundColor(Palette.muted).textSelection(.enabled)
                                }
                            }
                        }
                        briefRow("范围", brief.inputs + brief.scope)
                        if !brief.assumptions.isEmpty { briefRow("限制", brief.assumptions) }
                    }
                }.frame(maxWidth: .infinity, alignment: .leading).padding(.trailing, 5)
            }
            if let budget = model.task?.brief?.budget { budgetSummary(budget) }
            HStack {
                Button("调整约定") { model.beginEdit() }.buttonStyle(.plain).foregroundColor(Palette.muted)
                Spacer()
                Button { model.confirm() } label: { Label("确认并开始", systemImage: "arrow.right") }
                    .buttonStyle(PetButton()).disabled(model.busy || model.task?.confirmation == nil)
            }.font(.system(size: 13))
        }.padding([.horizontal, .bottom], 24).padding(.top, 10)
    }
    private var editBrief: some View {
        VStack(alignment: .leading, spacing: 18) {
            heading("调整这一次交付")
            Text("想调整哪些目标或标准？").font(.system(size: 13)).foregroundColor(Palette.muted)
            editor("写下要调整的地方，其他约定保留。", height: 114)
            HStack(alignment: .top, spacing: 14) {
                VStack(alignment: .leading, spacing: 8) {
                    Text("总费用上限（美元）").font(.system(size: 13)).foregroundColor(Palette.muted)
                    TextField("0.25", text: $model.editCost).font(.system(size: 16)).textFieldStyle(.roundedBorder).accessibilityLabel("总费用上限（美元）")
                }
                VStack(alignment: .leading, spacing: 8) {
                    Text("执行时限（分钟）").font(.system(size: 13)).foregroundColor(Palette.muted)
                    TextField("15", text: $model.editMinutes).font(.system(size: 16)).textFieldStyle(.roundedBorder).accessibilityLabel("执行时限（分钟）")
                }
            }
            Text("更新后会展示新版约定，确认前不会开始执行。").font(.system(size: 13)).foregroundColor(Palette.muted)
            attachments
            Spacer(minLength: 0)
            HStack {
                Button("保留原约定") { model.editing = false }.buttonStyle(.plain).foregroundColor(Palette.muted)
                Spacer()
                sendButton("更新约定")
            }
        }.padding([.horizontal, .bottom], 24).padding(.top, 10)
    }
    private var clarification: some View {
        VStack(alignment: .leading, spacing: 18) {
            heading("还差一项资料")
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    let questions = model.task?.brief?.questions ?? []
                    if questions.isEmpty { Text(model.task?.question ?? "请补充影响结果的必要信息。") }
                    else { ForEach(Array(questions.enumerated()), id: \.offset) { _, text in Text(text) } }
                }.lineSpacing(6).frame(maxWidth: .infinity, alignment: .leading).textSelection(.enabled)
            }
            editor("补充说明，或添加所需资料…", height: 88)
            attachments
            HStack { addFilesButton; Spacer(); sendButton("补充并继续") }
        }.padding([.horizontal, .bottom], 24).padding(.top, 10)
    }
    private var working: some View {
        VStack(alignment: .leading, spacing: 18) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 7) {
                    Text(model.taskTitle).font(.system(size: 18, weight: .medium)).lineLimit(2).help(model.taskTitle)
                    Text(model.task?.confirmed == false ? "正在整理交付约定" : "正在推进任务").font(.system(size: 13)).foregroundColor(Palette.muted)
                }
            }
            Text("你可以先忙别的。完成后，文件会留在这里。").foregroundColor(Palette.muted).lineSpacing(5)
            Spacer(minLength: 0)
            HStack {
                Button("暂停") { model.control("pause") }.buttonStyle(.plain).foregroundColor(Palette.muted).disabled(model.busy)
                Spacer()
                Button("收起，等结果", action: close).buttonStyle(PetButton())
            }
        }.padding([.horizontal, .bottom], 24).padding(.top, 10)
    }
    private var delivery: some View {
        VStack(alignment: .leading, spacing: 18) {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    heading(model.taskTitle)
                    if model.task?.delivery?.artifacts.isEmpty == true {
                        Text(model.task?.delivery?.summary ?? "").font(.system(size: 15)).lineSpacing(7).textSelection(.enabled)
                    }
                    VStack(spacing: 8) {
                        ForEach(Array((model.task?.delivery?.artifacts ?? []).enumerated()), id: \.offset) { index, path in
                            artifactRow(path, primary: index == 0)
                        }
                    }
                    DisclosureGroup("核验范围与交付说明") {
                        VStack(alignment: .leading, spacing: 12) {
                            if model.task?.delivery?.artifacts.isEmpty == false { Text(model.task?.delivery?.summary ?? "") }
                            Text(model.task?.delivery?.verification ?? "")
                            ForEach(model.task?.delivery?.assumptions ?? [], id: \.self) { Text($0) }
                        }.font(.system(size: 13)).lineSpacing(5).padding(.top, 10)
                            .frame(maxWidth: .infinity, alignment: .leading).textSelection(.enabled)
                    }.font(.system(size: 13)).foregroundColor(Palette.muted).tint(Palette.muted)
                }.frame(maxWidth: .infinity, alignment: .leading).padding(.trailing, 3)
            }
            HStack {
                Button("新的目标") { model.newGoal() }.buttonStyle(.plain).foregroundColor(Palette.muted)
                Spacer()
                Text("本次估算 $\(PetBudget.money(model.task?.budget.estimatedCostUsd ?? 0))\(model.task?.budget.hasUnknownCosts == true ? "（部分费用未知）" : "")").foregroundColor(Palette.muted)
            }.font(.system(size: 13))
        }.padding([.horizontal, .bottom], 24).padding(.top, 10)
    }
    private var attention: some View {
        VStack(alignment: .leading, spacing: 18) {
            heading(model.resumePrompt ? "这次追加多少" : model.taskTitle)
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if let detail = model.task?.question ?? model.task?.reason { Text(detail) }
                    else if model.mode == .attention { Text("请补充影响结果的必要说明。") }
                    if model.mode != .attention {
                        Text(model.resumeMessage).foregroundColor(Palette.muted)
                        if !model.resumePrompt && model.mode == .budget { Text("继续前，先确认要追加的预算。").foregroundColor(Palette.muted) }
                    }
                }.lineSpacing(6).frame(maxWidth: .infinity, alignment: .leading).textSelection(.enabled)
            }
            if model.mode == .attention {
                editor("补充材料或调整要求…", height: 88)
                attachments
                HStack { addFilesButton; Spacer(); sendButton("发送说明") }
            } else if model.resumePrompt {
                HStack {
                    Button("保持暂停") { model.resumePrompt = false }.buttonStyle(.plain).foregroundColor(Palette.muted)
                    Spacer()
                    Button("追加并继续") { model.control("resume", refill: true) }.buttonStyle(PetButton()).disabled(model.busy || model.task?.budget.cannotCheckCostLimit == true)
                }
            } else {
                HStack {
                    Button("新的目标") { model.newGoal() }.buttonStyle(.plain).foregroundColor(Palette.muted)
                    Spacer()
                    if model.mode == .paused { Button("继续") { model.control("resume") }.buttonStyle(PetButton()).disabled(model.busy || model.task?.budget.cannotCheckCostLimit == true) }
                    Button("查看追加预算") { model.resumePrompt = true }.buttonStyle(PetButton()).disabled(model.busy || model.task?.budget.cannotCheckCostLimit == true)
                }
            }
        }.padding([.horizontal, .bottom], 24).padding(.top, 10)
    }
    private var cancelled: some View {
        VStack(alignment: .leading, spacing: 18) {
            heading(model.taskTitle)
            Text("已有文件保留在原来的位置。").foregroundColor(Palette.muted)
            Spacer()
            HStack {
                Button("打开文件夹") { model.openFolder() }.buttonStyle(.plain).foregroundColor(Palette.muted)
                Spacer()
                Button("新的目标") { model.newGoal() }.buttonStyle(PetButton())
            }
        }.padding([.horizontal, .bottom], 24).padding(.top, 10)
    }
    private func memoryControls(_ memory: PetMemoryView) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            if let pending = memory.pending, !pending.isEmpty {
                Text("等待你确认（\(pending.count)）").font(.headline)
                ForEach(pending) { item in
                    VStack(alignment: .leading, spacing: 7) {
                        Text(item.agent + " · " + (item.handoff == true ? "任务交接" : PetMemoryFact.domainLabel(item.domain ?? "")))
                        Text(item.project ?? "全局共享").font(.caption).foregroundColor(Palette.muted)
                        if let target = item.target {
                            Text("原记忆  " + (memory.facts.first { $0.id == target }?.text ?? "已变化，请重新核对")).foregroundColor(Palette.muted)
                        }
                        Text(item.text).textSelection(.enabled)
                        HStack {
                            Button("接受") { model.updateMemory("approve", ["id": item.id]) }.buttonStyle(PetButton())
                                .disabled(item.target.map { id in !memory.facts.contains { $0.id == id } } ?? false)
                            Button("拒绝") { model.updateMemory("reject", ["id": item.id]) }.buttonStyle(PetButton(primary: false))
                        }
                    }.padding(10).background(Palette.wash, in: RoundedRectangle(cornerRadius: 10))
                }
            }
            if let handoffs = memory.handoffs, !handoffs.isEmpty {
                DisclosureGroup("已共享的交接（\(handoffs.count)）") {
                    ForEach(handoffs) { item in
                        VStack(alignment: .leading, spacing: 6) {
                            Text(item.agent + " · " + (item.project ?? "")).font(.caption)
                            Text(item.text).textSelection(.enabled)
                            Button("撤回交接") { model.updateMemory("withdraw", ["id": item.id]) }
                        }.padding(.vertical, 6)
                    }
                }
            }
            if let archive = memory.archiveOriginals {
                DisclosureGroup("连接与隐私") {
                    VStack(alignment: .leading, spacing: 10) {
                        ForEach(memory.connections ?? [], id: \.agent) { connection in
                            Text(connection.agent + (connection.write ? " · 可提议" : " · 只读") + (connection.life ? " · 生活" : "") + (connection.handoff ? " · 交接" : ""))
                            Text(connection.project).font(.caption).textSelection(.enabled)
                            Button("撤销连接") { model.updateMemory("revoke", ["agent": connection.agent]) }
                        }
                        Toggle("归档来源原文", isOn: Binding(get: { archive }, set: { model.updateMemory("archive", ["enabled": $0]) }))
                        Text("原文可能包含敏感信息。关闭后停止新增，保留历史版本。").font(.caption).foregroundColor(Palette.muted)
                    }.padding(.top, 8)
                }
            }
            TextField("搜索记忆", text: $memoryQuery).textFieldStyle(.roundedBorder)
        }.disabled(model.memoryLoading)
    }
    private func matchesMemory(_ fact: PetMemoryFact) -> Bool {
        memoryQuery.isEmpty || fact.text.localizedCaseInsensitiveContains(memoryQuery)
    }
    @ViewBuilder private func sections(_ items: [PetUnderstanding.Section], _ title: String) -> some View {
        if !items.isEmpty {
            DisclosureGroup("\(title)（\(items.count)）") {
                LazyVStack(alignment: .leading, spacing: 14) {
                    ForEach(items.indices, id: \.self) { index in
                        let item = items[index]
                        VStack(alignment: .leading, spacing: 8) {
                            Text(item.project.map { ($0 as NSString).lastPathComponent } ?? PetMemoryFact.domainLabel(item.domain ?? "unknown"))
                                .fontWeight(.semibold).foregroundColor(Palette.blue)
                            Text(item.text).lineSpacing(5).textSelection(.enabled)
                        }.frame(maxWidth: .infinity, alignment: .leading)
                            .padding(12).background(Palette.wash, in: RoundedRectangle(cornerRadius: 10))
                    }
                }.padding(.top, 10)
            }
        }
    }
    private func details(_ memory: PetMemoryView) -> some View {
        LazyVStack(alignment: .leading, spacing: 16) {
            if memory.enabled {
                ForEach(memory.summaries.filter(matchesMemory)) { fact in
                    VStack(alignment: .leading, spacing: 9) {
                        Text((fact.project.map { ($0 as NSString).lastPathComponent + " · " } ?? "") + PetMemoryFact.domainLabel(fact.domainKey) + " · 个人概括")
                            .font(.system(size: 13, weight: .medium)).foregroundColor(Palette.blue)
                        memoryFact(fact)
                    }.padding(14).background(Palette.wash, in: RoundedRectangle(cornerRadius: 12))
                }
                memoryControls(memory)
            }
            if !memory.enabled {
                Text("用户记忆已关闭").font(.system(size: 16, weight: .medium))
                Text("在本机配置中开启 discovery 后重启后台，即可读取已有记忆线索。").foregroundColor(Palette.muted)
            } else if memory.facts.isEmpty {
                Text("还没有可用的记忆线索。").foregroundColor(Palette.muted)
                Text("你可以直接开始，后续交流中的明确偏好会逐步整理进来。").foregroundColor(Palette.muted)
            } else {
                Text("根据本地智能体的记录整理。你可以在对话中补充或纠正；标记为待核实的内容保留原文来源。")
                    .font(.system(size: 13)).foregroundColor(Palette.muted).lineSpacing(5)
                if memory.understanding == nil && memory.organizedFacts.isEmpty {
                    Text("暂时还没有整理好的画像，原始线索保留在下方。")
                        .foregroundColor(Palette.muted)
                }
                ForEach(["general", "work", "life", "unknown"], id: \.self) { domain in
                    let facts = memory.organizedFacts.filter { $0.overview != true && $0.domainKey == domain && matchesMemory($0) }
                    if !facts.isEmpty {
                        Text(PetMemoryFact.domainLabel(domain)).font(.system(size: 16, weight: .semibold))
                        ForEach(facts) { fact in
                            memoryFact(fact)
                            Rectangle().fill(Palette.line).frame(height: 1)
                        }
                    }
                }
                if memory.understanding == nil && !memory.organizedFacts.contains(where: { $0.domainKey == "life" }) {
                    Text("个人生活 · 尚未整理").font(.system(size: 13)).foregroundColor(Palette.muted)
                }
                if !memory.sourceFacts.isEmpty {
                    DisclosureGroup("来源线索（\(memory.sourceFacts.count)）") {
                        LazyVStack(alignment: .leading, spacing: 14) {
                            Text("这些是自动提取的原文片段，尚未全部整理成画像。")
                                .font(.system(size: 13)).foregroundColor(Palette.muted)
                            ForEach(memory.sourceFacts.filter(matchesMemory)) { fact in
                                memoryFact(fact)
                                Rectangle().fill(Palette.line).frame(height: 1)
                            }

                        }.padding(.top, 10)
                    }.tint(Palette.blue)
                }
                if let path = memory.profile {
                    Button("打开完整记忆文件") { NSWorkspace.shared.open(URL(fileURLWithPath: path)) }
                        .buttonStyle(.plain).foregroundColor(Palette.blue)
                }
            }
        }
    }
    private var memoryContent: some View {
        VStack(alignment: .leading, spacing: 20) {
            heading("我对你的理解")
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 18) {
                    if let error = model.memoryError {
                        Text(error).foregroundColor(Palette.error)
                        Button("重新读取") { model.openMemory() }.buttonStyle(PetButton())
                    } else if let memory = model.memory {
                        if let summary = memory.understanding {
                            Text(summary.text).font(.system(size: 17)).lineSpacing(7).textSelection(.enabled)
                                .fixedSize(horizontal: false, vertical: true)
                            Text("根据 \(summary.count) 条记忆整理 · AI 生成").font(.caption).foregroundColor(Palette.muted)
                            Divider()
                            sections(summary.sections.filter { $0.project != nil }, "各项目的理解")
                            sections(summary.sections.filter { $0.project == nil }, "习惯与偏好")
                            DisclosureGroup("记忆与来源") { details(memory) }
                        } else { details(memory) }
                        if memory.enabled {
                            HStack {
                                Button("浏览原文") { model.presentPortrait(.library) }
                                Spacer()
                                if model.portrait?.state == "idle" {
                                    Button(memory.understanding == nil ? "开始了解我" : "更新理解") { model.presentPortrait(.welcome) }
                                } else {
                                    Button("查看整理进度") { model.presentPortrait(.progress) }
                                }
                            }.buttonStyle(.plain).foregroundColor(Palette.blue)
                        }
                        ForEach(memory.notices, id: \.self) { Text($0).font(.system(size: 13)).foregroundColor(Palette.muted) }
                    }
                    if model.memoryLoading { HStack(spacing: 8) { ProgressView().controlSize(.small); Text("正在读取用户记忆…") }.foregroundColor(Palette.muted) }
                }.frame(maxWidth: .infinity, alignment: .leading).padding(.trailing, 5)
            }
            HStack { Spacer(); Button("回到当前工作") { model.showingMemory = false }.buttonStyle(PetButton()) }
        }.padding([.horizontal, .bottom], 24).padding(.top, 10)
            .background(Palette.surface)
    }
    private func memoryFact(_ fact: PetMemoryFact) -> some View {
        VStack(alignment: .leading, spacing: 9) {
            Text(fact.text).font(.system(size: fact.overview == true ? 17 : 15)).lineSpacing(6).textSelection(.enabled)
            if memoryEdit == fact.id {
                TextField("修改记忆", text: $memoryText, axis: .vertical).textFieldStyle(.roundedBorder)
                if fact.overview != true {
                    Picker("适用范围", selection: $memoryDomain) {
                        ForEach(["general", "work", "life", "unknown"], id: \.self) { key in
                            Text(PetMemoryFact.domainLabel(key)).tag(key)
                        }
                    }
                }
                Text(fact.project ?? "全局记忆，保存后可供已授权的连接使用").font(.caption).foregroundColor(Palette.muted)
                HStack {
                    Button("保存") {
                        model.updateMemory("edit", ["id": fact.id, "text": memoryText, "domain": memoryDomain])
                        memoryEdit = nil
                    }.disabled(memoryText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || memoryText.utf16.count > 640)
                    Button("取消") { memoryEdit = nil }
                }
            } else if forgetting == fact.id {
                Text("将停止使用和重新导入同范围同文记忆。原文件和历史快照保留。").font(.caption)
                HStack {
                    Button("确认忘记") { model.updateMemory("forget", ["id": fact.id]); forgetting = nil }
                    Button("取消") { forgetting = nil }
                }
            } else {
                HStack {
                    Button("编辑") { memoryText = fact.text; memoryDomain = fact.domainKey; memoryEdit = fact.id; forgetting = nil }
                    Button("忘记") { forgetting = fact.id; memoryEdit = nil }
                }.buttonStyle(.plain).foregroundColor(Palette.blue)
            }
            DisclosureGroup(fact.sourceLabel) {
                VStack(alignment: .leading, spacing: 12) {
                    if let project = fact.project { Text("项目：" + project).textSelection(.enabled) }
                    ForEach(Array(fact.evidence.enumerated()), id: \.offset) { _, source in
                        VStack(alignment: .leading, spacing: 8) {
                            Text(source.quote).lineSpacing(5)
                            Text(source.path).textSelection(.enabled)
                            Text("观察于 " + Date(timeIntervalSince1970: source.observedAt / 1000).formatted(date: .abbreviated, time: .shortened))
                        }.textSelection(.enabled)
                    }
                }.padding(.top, 8)
            }.font(.system(size: 13)).foregroundColor(Palette.muted).tint(Palette.muted)
        }
    }
    private func heading(_ title: String) -> some View {
        Text(title).font(.system(size: 22, weight: .medium)).lineSpacing(3)
            .fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading)
    }
    private func briefRow(_ label: String, _ values: [String]) -> some View {
        HStack(alignment: .top, spacing: 14) {
            Text(label).font(.system(size: 13)).foregroundColor(Palette.muted).frame(width: 30, alignment: .leading).padding(.top, 1)
            VStack(alignment: .leading, spacing: 7) {
                ForEach(Array(values.enumerated()), id: \.offset) { _, value in Text(value).fixedSize(horizontal: false, vertical: true).textSelection(.enabled) }
            }.lineSpacing(5).frame(maxWidth: .infinity, alignment: .leading)
        }
    }
    private func budgetSummary(_ budget: PetBudget) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Rectangle().fill(Palette.line).frame(height: 1)
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 5) { Text("总费用上限").font(.system(size: 13)).foregroundColor(Palette.muted); Text("$" + PetBudget.money(budget.maxEstimatedCostUsd)).font(.system(size: 22)).monospacedDigit() }.frame(maxWidth: .infinity, alignment: .leading)
                VStack(alignment: .leading, spacing: 5) { Text("执行时限").font(.system(size: 13)).foregroundColor(Palette.muted); Text("\(max(1, Int(ceil(budget.maxDurationMs / 60000)))) 分钟").font(.system(size: 22)).monospacedDigit() }.frame(maxWidth: .infinity, alignment: .leading)
            }.padding(.top, 5)
            Text("费用含准备消耗，已用约 $\(PetBudget.money(model.task?.budget.estimatedCostUsd ?? 0))。时限从确认起计，到上限会暂停，追加前会请你确认。")
                .font(.system(size: 13)).foregroundColor(Palette.muted).lineSpacing(4).fixedSize(horizontal: false, vertical: true)
            if let tokens = budget.maxTotalTokens { Text("累计 token 上限 \(tokens)").font(.system(size: 13)).foregroundColor(Palette.muted) }
        }
    }
    private func artifactRow(_ path: String, primary: Bool) -> some View {
        Button { model.openArtifact(path) } label: {
            HStack(spacing: 14) {
                Image(systemName: "doc.text").font(.system(size: 25, weight: .light)).foregroundColor(Palette.blue).frame(width: 32)
                VStack(alignment: .leading, spacing: 5) {
                    Text((path as NSString).lastPathComponent).font(.system(size: 15, weight: .medium)).fixedSize(horizontal: false, vertical: true)
                    if path != (path as NSString).lastPathComponent {
                        Text(path).font(.system(size: 13)).foregroundColor(Palette.muted).lineLimit(2)
                    }
                }.frame(maxWidth: .infinity, alignment: .leading)
                Image(systemName: "chevron.right").font(.system(size: 12)).foregroundColor(Palette.blue)
            }.padding(14).frame(maxWidth: .infinity, alignment: .leading)
                .background(primary ? Palette.wash : Color.clear, in: RoundedRectangle(cornerRadius: 10))
                .contentShape(RoundedRectangle(cornerRadius: 10))
        }.buttonStyle(.plain).help(path).accessibilityLabel("打开产物 \(path)")
    }
    private func editor(_ placeholder: String, height: CGFloat) -> some View {
        ZStack(alignment: .topLeading) {
            if model.draft.isEmpty { Text(placeholder).font(.system(size: 17)).lineSpacing(7).foregroundColor(Palette.muted).padding(.top, 2).allowsHitTesting(false) }
            PetDraftInput(text: $model.draft, focused: $focused, label: placeholder, focusRequest: focusRequest, submit: { model.submit() })
        }.frame(height: height)
            .overlay(alignment: .bottom) { Rectangle().fill(focused ? Palette.blue : Palette.inputLine).frame(height: 1) }
    }
    private var addFilesButton: some View {
        Button { model.addFiles() } label: { Label("资料", systemImage: "plus").font(.system(size: 13)).frame(minHeight: 32) }
            .buttonStyle(.plain).foregroundColor(Palette.muted)
    }
    private var attachments: some View {
        Group {
            if !model.attachments.isEmpty {
                ScrollView {
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(model.attachments, id: \.path) { url in
                            HStack(spacing: 8) {
                                Text(url.lastPathComponent).lineLimit(1).help(url.path)
                                Spacer(minLength: 0)
                                Button { model.attachments.removeAll { $0 == url } } label: { Image(systemName: "xmark").frame(width: 24, height: 24) }
                                    .buttonStyle(.plain).accessibilityLabel("移除 \(url.lastPathComponent)")
                            }.font(.system(size: 13)).padding(.horizontal, 8).background(Palette.wash, in: RoundedRectangle(cornerRadius: 6))
                        }
                    }
                }.frame(height: min(64, CGFloat(model.attachments.count) * 30))
            }
        }
    }
    private func sendButton(_ label: String) -> some View {
        Button { model.submit() } label: {
            HStack(spacing: 8) { Text(model.busy ? "正在发送…" : model.error == nil ? label : "重试"); Image(systemName: "arrow.up").font(.system(size: 12)) }
        }.buttonStyle(PetButton()).disabled(model.busy || (!model.editing && model.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty))
            .keyboardShortcut(.return, modifiers: .command).help("⌘ ↵")
    }
    private func acceptDrop(_ providers: [NSItemProvider]) -> Bool {
        for provider in providers {
            provider.loadItem(forTypeIdentifier: UTType.fileURL.identifier, options: nil) { value, _ in
                let url = (value as? URL) ?? (value as? Data).flatMap { URL(dataRepresentation: $0, relativeTo: nil) }
                if let url = url, url.isFileURL { DispatchQueue.main.async { if !model.attachments.contains(url) { model.attachments.append(url) } } }
            }
        }
        return !providers.isEmpty
    }
}

struct PetDock: View {
    @ObservedObject var model: PetModel
    let expand: () -> Void
    var body: some View {
        HStack(spacing: 10) {
            Button(action: expand) {
                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 5) {
                        Text(model.task == nil ? model.appearance.name : model.taskTitle).font(.system(size: 14, weight: .medium)).lineLimit(2)
                        Text(model.dockStatus).font(.system(size: 13)).foregroundColor(Palette.muted)
                    }.frame(maxWidth: .infinity, alignment: .leading)
                    Text(model.mode == .delivered ? "查看交付" : "展开").font(.system(size: 13)).foregroundColor(Palette.blue)
                }.contentShape(Rectangle())
            }.buttonStyle(.plain).help(model.taskTitle).accessibilityLabel("展开 \(model.taskTitle)，\(model.dockStatus)")
        }.padding(.horizontal, 16).padding(.vertical, 12)
            .foregroundColor(Palette.ink).background(Palette.surface, in: RoundedRectangle(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(Palette.line, lineWidth: 1))
            .compositingGroup()
            .shadow(color: Palette.shadow.opacity(0.09), radius: 10, y: 5).padding(10)
    }
}
