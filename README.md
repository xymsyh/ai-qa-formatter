# AI 问答整理器（AI QA Formatter）

面向 Windows 的轻量级桌面工具：通过监听系统剪贴板，自动捕获并整理你与 AI（ChatGPT、Codex、Claude、Gemini 等）的连续问答，实时生成结构化 Markdown，支持一键复制或导出为 `.md` 文件。

![AI 问答整理器效果示例](assets/preview.jpg)

## 核心特性

- **剪贴板自动监听**：基于 Win32 `AddClipboardFormatListener` 实时捕获剪贴板变更，无需轮询；支持纯文本与富文本 HTML 自动转 Markdown。
- **问 / 答交替编排**：自动按 `Q1 / A1 / Q2 / A2 ...` 交替归类，支持手动指定下一条角色、向上合并、单条编辑、删除、撤销与清空。
- **4 种输出模板**：内置 **通用标题**、**紧凑问答**、**Callout**、**折叠问答** 四种 Markdown 模板，支持按需开关文档标题、分隔线与回答内标题自动降级。
- **源码 / 预览实时切换**：右侧双模式查看 Markdown 源码与渲染预览，一键复制全文（自动抑制回环触发）或导出 `.md` 文件。
- **多会话本地持久化**：支持历史会话抽屉切换与新建，数据保存在本地 `data/store.json`。
- **迷你浮窗与置顶**：支持一键切换紧凑浮窗模式、窗口置顶及提示音效，方便对照 AI 窗口边复制边整理。

## 环境要求

- Windows 10 / 11（依赖 Edge WebView2 运行时，系统通常已自带）
- Python 3.10+
- `pywebview`

## 快速开始

```bash
git clone https://github.com/xymsyh/ai-qa-formatter.git
cd ai-qa-formatter
pip install -r requirements.txt
```

启动方式（任选其一）：

- 双击运行 `start.bat`（优先使用 `pythonw` 无控制台窗口启动）
- 命令行运行：`python app.py`

## 使用流程

1. 打开本工具，保持顶部「监听中」状态（可点击置顶或切换迷你浮窗放在屏幕一侧）。
2. 在 AI 对话窗口依次复制「问题」与「回答」，工具会自动捕获并配对编号。
3. 在右侧选择需要的 Markdown 模板与选项，点击 **一键复制全文** 或 **导出** 即可粘贴到笔记软件（如 Obsidian、Notion、飞书等）。

## 项目结构

```text
.
├── app.py              # pywebview 桌面窗口与前后端桥接
├── win_clipboard.py    # Win32 剪贴板监听与 CF_HTML / Unicode 读写
├── storage.py          # 会话与配置的本地 JSON 原子化持久化
├── start.bat           # Windows 一键启动脚本
├── requirements.txt    # Python 依赖
├── assets/
│   └── preview.jpg     # 界面效果示例图
└── ui/
    ├── index.html      # 完整双栏 / 迷你浮窗界面结构
    ├── styles.css      # 深色主题样式
    ├── html_to_md.js   # 剪贴板 HTML 转 Markdown
    ├── formatter.js    # 模板渲染、标题降级与预览逻辑
    └── app.js          # 前端状态管理与交互逻辑
```
