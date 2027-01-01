# Third-Party Notices

**灵犀（Lingxi）** 是基于以下开源项目进行独立二次开发与系统整合的桌面助手项目。在此向各上游开源项目的作者与维护者致谢，并严格保留其原有许可证声明。

## 上游开源基座与许可证

| 组件 | 仓库 / 来源 | 许可证 | 用途 |
| :--- | :--- | :--- | :--- |
| **Pi**（`@earendil-works/pi-coding-agent`） | https://github.com/earendil-works/pi | MIT License | 底层 Agent 会话与工具调度运行时 |
| **agent-desktop** | https://github.com/vercel-labs/agent-desktop | Apache-2.0 License | 桌面无障碍 API（UIA）操控底座 |
| **MiniSkydive**（设计参考） | https://github.com/MiG-NJU/MiniSkydive | Apache-2.0 License | Realtime WebSocket 视觉闭环与 Win32 `KEYEVENTF_UNICODE` 注入参考 |
| **Three.js** | https://github.com/mrdoob/three.js | MIT License | 三维 WebGL 场景渲染（`ui/public/vendor/lib/`） |
| **camera-controls** | https://github.com/yomotsu/camera-controls | MIT License | 三维镜头轨道控制 |
| **ws** | https://github.com/websockets/ws | MIT License | 后端 WebSocket 实时双工中继 |
| **typebox** | https://github.com/sinclairzx81/typebox | MIT License | 工具参数 Schema 定义 |
| **sherpa-onnx**（`sherpa-onnx-node`） | https://github.com/k2-fsa/sherpa-onnx | Apache-2.0 License | 本机离线语音识别与 VAD 推理引擎 |
| **SenseVoice-Small**（权重本地隔离） | https://github.com/FunAudioLLM/SenseVoice | Apache-2.0 License | 本机离线中英混说语音识别模型（`models/` 不入库） |
| **Silero VAD**（权重本地隔离） | https://github.com/snakers4/silero-vad | MIT License | 本机语音活动检测与断句模型（`models/` 不入库） |
| **OpenStreetMap data** | https://www.openstreetmap.org/copyright | ODbL 1.0 | 城市脉络地理参考数据（艺术化估算） |
| **Electron**（仅 `devDependencies`） | https://github.com/electron/electron | MIT License | 无边框系统级透明原生桌面灵动岛悬浮壳 |

> 本项目仅在上述开源基座之上构建自己的产品交互、实时双工工作流、桌面权限总控与多代理编排体系。各第三方组件版权仍归其原作者所有；`ui/public/vendor/lib/` 中已随库保留原有许可证文本。
