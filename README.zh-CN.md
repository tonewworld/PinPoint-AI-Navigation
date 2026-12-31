<p align="center">
  <img src="resources/icon.png" width="76" alt="">
</p>
<h1 align="center">Pinpoint</h1>
<p align="center">
  <a href="https://github.com/tonewworld/PinPoint-AI-Navigation/blob/main/README.md"><strong>English</strong></a> &nbsp;|&nbsp; 简体中文
</p>
<p align="center">
  <strong>一个快捷键，在 VS Code 里跳定义、查引用。</strong><br>
  七种语言，按需检索，无需预建项目索引。
</p>
<p align="center">
  <a href="https://github.com/tonewworld/PinPoint-AI-Navigation/actions/workflows/ci.yml"><img src="https://github.com/tonewworld/PinPoint-AI-Navigation/actions/workflows/ci.yml/badge.svg" alt="构建与测试"></a>
  &nbsp; <a href="#安装">安装</a> · <a href="#从-lua-pinpoint-迁移">Lua 迁移</a> · <a href="https://github.com/tonewworld/PinPoint-AI-Navigation/blob/main/PRIVACY.md">隐私说明</a>
</p>

[![10,000 个 Lua 文件，跳转后空闲 20 秒。Pinpoint 组占用 91.9 MiB，EmmyLua 组占用 840.8 MiB，降低 89%。](docs/media/lua-memory-zh-CN.png)](#lua-实测对比)

解析进程空闲 15 秒后退出。在含 10,000 个 Lua 文件的模拟工程里，跳转后静置 20 秒，Pinpoint 组比 [EmmyLua](https://github.com/EmmyLua/VSCode-EmmyLua) 组**少占约 749 MiB**。两组都计入扩展宿主和语言进程。EmmyLua 建好索引后首次跳转更快。Pinpoint 重复跳到同一处的中位耗时为 **12.4 ms**。[查看测试条件和完整结果](#lua-实测对比)

[![Lua 跨目录查定义、查找两个调用位置、查看缓存注释。随后在 C# 中区分两个同名 Paint 方法，并复用查找结果。](docs/media/pinpoint-demo.gif)](https://github.com/tonewworld/PinPoint-AI-Navigation/raw/refs/heads/main/docs/media/pinpoint-demo.mp4)

<p align="center">
  <a href="https://github.com/tonewworld/PinPoint-AI-Navigation/raw/refs/heads/main/docs/media/pinpoint-demo.mp4"><strong>打开或下载高清 MP4</strong></a> · 22 秒 · Lua 和 C# · 无声
</p>

在调用处按 <kbd>⌘</kbd> <kbd>Enter</kbd> 跳到定义，在声明处再按一次就能看到谁调用了它。Windows 和 Linux 使用 <kbd>Ctrl</kbd> <kbd>Enter</kbd>。在引用列表中单击预览，双击或按回车打开目标。

- **本机能确定的位置，直接跳转。** 查局部变量、参数和绑定明确的调用，不必等模型返回结果。
- **同名方法难区分时，按需提供项目规则。** 例如，你可以说明框架怎样注入服务或分发事件。经你授权后，模型结合命中的规则，从本地找到的候选位置中选择。
- **重复跳转复用已验证的结果。** 把鼠标移到已缓存的符号上即可查看签名和注释，悬停不会触发检索或模型请求。

**Lua · Python · C# · JavaScript · TypeScript · C · C++** &nbsp; 也支持 JSX 和 TSX。高亮、补全、调试和重构继续使用你已有的工具。

## 安装

需要 VS Code 1.100 或更高版本和受信任的本地文件工作区。已有安装包时，在命令面板运行“扩展：从 VSIX 安装”。从源码构建需要 Node.js 22.18+ 或 24 和 npm。

```sh
git clone https://github.com/tonewworld/PinPoint-AI-Navigation.git
cd PinPoint-AI-Navigation
npm ci
npm run package
code --install-extension dist/pinpoint-ai-navigation-0.2.0.vsix
```

**先试一次纯本地跳转。** 将下面两行保存为 `sample.py`。在第一个 `count` 上查引用，再从第二个 `count` 跳回声明。

```python
def increment(count):
    return count + 1
```

## 从 Lua Pinpoint 迁移

Pinpoint 已内置 Lua 导航。新用户只需安装 Pinpoint，旧版用户可以保留原有设置并按以下步骤迁移。

1. 打开常用工作区，在命令面板运行 **Pinpoint：导入 Lua Pinpoint 设置**，核对设置的写入位置并确认。重复导入不会复制相同规则。
2. 禁用旧扩展，重载窗口。两版同时启用时，默认由 Lua Pinpoint 处理 Lua。
3. 在一个同名调用上运行 **Pinpoint：预览请求和项目语义**，检查候选位置、代码片段和命中的规则。

导入会保留已有的 Pinpoint 配置，在原设置层级合并规则。来自旧版的项目规则、目录限制和 F12 快捷键只用于 Lua。多根工作区可以为 Lua 开启跨目录检索。旧版停用后，已有的三个导航命令快捷键可以继续使用。原设置保留，密钥、模型授权及缓存彼此独立。

## 接入模型

运行 **Pinpoint：切换服务和模型**。首次发送请求前，可以仅预览、允许本次，或为这组源码目录、服务和模型记住授权。“重置模型授权”可随时撤销许可。

| 服务 | 如何配置 |
| --- | --- |
| Magpie | 默认地址 `http://127.0.0.1:3425/v1`。从网关列表选择完整模型 ID，保留路由前缀。 |
| DeepSeek | 设置服务密钥。Flash 预设关闭思考模式。 |
| OpenAI 兼容服务 | 填写包含 API 版本的服务地址，选择支持 Chat Completions JSON 输出的模型。 |
| Codex CLI | 在本机登录后选择模型。必要时用 `pinpoint.codexPath` 指定可执行文件绝对路径。 |

密钥按服务地址保存在 VS Code SecretStorage 中。使用“设置 API 密钥”和“删除 API 密钥”管理。回环地址以外的 HTTP 服务必须使用 HTTPS。本机网关也可能向外转发请求并产生费用。请先查看[请求内容、缓存与删除方式](PRIVACY.md)。

## 常用设置

| 你想做什么 | 命令或设置 |
| --- | --- |
| 只启用常用语言 | **选择启用的语言** |
| 在同一工作区内跨文件夹跳转 | **选择跨目录搜索的语言**。默认只查当前文件所在的工作区文件夹。 |
| 使用 ⌘ 或 Ctrl 加单击 | **选择修饰键单击跳转的语言**。默认仅 Lua 开启，其他定义提供程序也可能响应。 |
| 使用 F12 和 Shift+F12 | 将 `pinpoint.f12Languages` 设为 `["lua"]` 可只接管 Lua。`pinpoint.useF12` 可同时接管所有启用的语言。 |
| 保留原有的插入下一行 | 关闭 `pinpoint.smartShortcut`，运行 **配置快捷键** 自行绑定。 |
| 检查慢查询、截断或缓存 | **查看耗时**、**查看缓存用量**、**清空工作区缓存**。点击状态栏中的查询进度可取消。 |

### 项目语义

框架注入的对象有时很难从当前代码直接辨认。运行 **配置项目语义**，或编辑工作区设置，让模型只在命中条件时收到相应提示。

```json
{
  "pinpoint.projectSemantics": [
    {
      "name": "画布服务",
      "languages": ["typescript", "typescriptreact"],
      "mode": "definition",
      "file": "src/{feature}/**/*",
      "symbols": ["paint"],
      "receiver": ["currentCanvas"],
      "prompt": "{feature} 中的 currentCanvas 是 Canvas 实例，优先在该类型上查找 {symbol}。"
    }
  ]
}
```

路径相对源码根。文件名、标识符、调用对象、光标行、上下文和候选片段等条件要同时满足，每个列表内匹配任一项即可。`{symbol}` 可以精确匹配光标处的名字，`**` 可以跨层目录。提示词可引用 `{stem}` 和路径捕获值。省略 `languages` 会跨语言生效。`stop` 表示匹配后停止。

对 Lua 数据模型查引用，可在对应规则中增加 `"profile": "dataModel"`，让模型结合模块目录和调用对象筛选。最多配置 32 条规则，每批选取前两条不同的匹配提示，每条上限 768 个字符。共享设置和提示词中请勿填写密钥。

<details>
<summary><strong>搜索范围、缓存和精度限制</strong></summary>

- 每个文件夹可配置 `pinpoint.sourceRoots` 和 `pinpoint.exclude`。分语言限制见[路径配置](docs/ARCHITECTURE.md#workspace-scope)。检索会跳过隐藏目录、符号链接、常见构建目录和部分生成文件。
- 插件使用 ripgrep 和按需启动的解析进程，空闲 15 秒后退出。未保存内容优先。单文件上限 2 MiB，默认最多额外分析 160 个文件、合计 16 MiB。超限的未保存文件会跳过。
- 查定义最多提交 64 个候选。推荐结果置信度不足 85、缺少分数或搜索不完整时需手动选择。查引用独立保留已证实的位置，其余每批 80 个，默认最多三批。可调整 `pinpoint.maxFiles` 和 `pinpoint.maxBatches`。
- 工作区内存最多保留 96 条近期结果，磁盘最多保存 512 条判断和 256 条悬停记录，默认 30 天过期。重启后会重新核对候选再复用磁盘判断。
- JS 与 TS、C 与 C++ 可在各自语言组内检索。跨目录检索不包含 Lua 调用 C# 等运行时桥接。动态分派、反射、宏、重载或生成代码可能造成误跳或漏查。

</details>

## Lua 实测对比

如果你主要读代码，偶尔查定义和引用，Pinpoint 可以省去常驻的项目索引。这次从 `Main.lua` 跳到 `Palette.lua` 中的 `blendSwatch`，Pinpoint 用 ripgrep 检索工作区，只解析了调用和定义所在的两个文件。每轮后续 10 次跳转全部命中内存缓存，没有调用模型。

| 10,000 个 Lua 文件 | Pinpoint 0.2.0 | EmmyLua 0.9.41 |
| --- | ---: | ---: |
| 打开文件，尚未跳转 | **90.3 MiB** | 848.5 MiB |
| 连续跳转结束约 1 秒后 | **106.0 MiB** | 846.9 MiB |
| 空闲约 20 秒后 | **91.9 MiB** | 840.8 MiB |
| 其中，解析进程或语言服务器 | **已退出** | 680.9 MiB |
| 首次跨文件跳转 | 620.7 ms | **96.1 ms** |
| 同一位置重复跳转 | 12.4 ms | **8.5 ms** |

**怎么选？** 如果你依赖自动补全、实时诊断或调试，EmmyLua 提供这些功能，还能提前分析项目来加快首次跳转。Pinpoint 专注于导航，遇到同名候选时可经授权交给模型判断，等待时间另计。两个扩展同时运行时，EmmyLua 的语言服务器仍会占用内存。

测试使用 Apple M2、8 GB 内存和 VS Code 1.151.1。每组独立启动 3 次，表中取中位数。未加载这两款扩展时，空白对照宿主的空闲占用在 91.3 到 101.3 MiB 之间波动。表中内存计入宿主与语言进程，包括压缩页，未扣除对照值。编辑器窗口和其他进程未计入。实际结果会随项目和语言变化。

[完整数据、原始采样与复现步骤](docs/VALIDATION.md#lua-navigation-in-vs-code)

## 模型验证

在[七组公开样例](test/examples.cjs)上，一轮 Magpie Flash 测试的 **14 个查询全部命中**，每种语言各检查一次定义和一次完整引用集合。另外[六项 Lua 语义测试](scripts/benchmark-lua.mjs)也选中了预期位置。这些样例用于开发回归。演示使用独立的示例项目，片中耗时取自一次实测，画面经过剪辑。实际准确率和速度取决于代码与模型。详见[复现方法](docs/VALIDATION.md)。

[架构](docs/ARCHITECTURE.md) · [贡献指南](CONTRIBUTING.md) · [更新日志](CHANGELOG.md) · [MIT 许可证](LICENSE)
