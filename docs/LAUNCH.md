# Kada 候选版试用素材

本分支为 `0.8.2-rc.3`，尚未发布到 npm。当前 npm `latest` 为 `0.8.1`，缺少独立的会话授权。确认远程分支与本次验收提交一致后，再分享[候选版安装步骤](https://github.com/muzizhi7/kada/tree/fix/release-readiness#quickstart)。已有用户请先看[迁移说明](USAGE.md#upgrade-081)。

## GitHub 仓库简介

Local project memory for AI coding tools. Carry recent changes and next steps from Codex to Claude Code in the same Git repository.

## 中文介绍

在 Codex 修完接口，换到 Claude Code 补测试时，还要把文件路径、改动和下一步再交代一遍吗？

Kada 可以把最近的工作带到同一个 Git 仓库的新对话。选择允许读取的资料、检查要修改的配置并接入工具后，Kada 会在本机整理项目记录和 Git 状态。你可以在控制台查看最近的改动，核对后台为在线 Hook 生成了哪些上下文。

本机交接无需给 Kada 配置 API Key。接入的客户端可能将上下文发送给各自的模型，并沿用自己的登录与计费。请用测试仓库试一次，看看换工具后能否说对文件和下一步。

## English introduction

Going from a fix in Codex to tests in Claude Code? Kada can bring recent changes and next steps into a new conversation in the same Git repository. Choose what Kada may read, review the client configuration changes and connect your tools. Check the local console for project notes and online hook receipts.

Local handoffs require no Kada API key. Connected clients may send context to their own providers and use their own billing. Try the [source candidate](https://github.com/muzizhi7/kada/blob/fix/release-readiness/README.en.md#quick-start) in a test repository and check what the second tool actually recalls.

## 对外分享前

- 核对准备推广的 Git 提交、安装包、`kada --version` 和更新日志。只有在 npm 版本与文档一致并完成全新安装验证后，才将入口改为公开包命令。
- 核对官网清单中的提交、版本和下载文件校验值。不要覆盖已发布的标签或沿用旧构建的校验值。
- 第一次演示选用已验证的两款客户端，说明版本和授权步骤。展示交接回答时同时检查项目、文件和下一步。分享前遮盖私人资料、路径和密钥。
- [控制台示意图](../assets/readme/showcase.png) · [品牌素材](brand/) · [隐私说明](PRIVACY.md)
