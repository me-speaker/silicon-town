# 桥埠茶栈 · M1 阶段 1–4 基线

单屏俯视取货关卡。使用 Node.js 22.12+，在仓库根目录运行：

```sh
npm ci
npm run dev
```

开发服务默认在 http://localhost:3000 启动。用 `?llm=mock` 进入离线模型模式，用 `?group=control` 进入对照组，用 `?preview=ui` 打开 UI 预览。方向键或 WASD 移动，两格内按 E 操作。单据第一次按 E 查看，第二次取联。实验组可右键物件输入自由行动，也可在栈规牌起草法则。

船工委托显示本轮货签。核验员见到匹配真联后让开，对应库门抬闩 15 秒。库内从门栓向外走可随时退出。交错货后可回库更换，正确交付后船工只收一次。

## 运行与验收

- 默认种子为 42。查询参数 `?seed=42&round=2&group=experimental` 可切到乙单、库门 B 和实验组标记。两组在阶段 1 共用原生交互。
- “重试本轮”保留历次事件，生成新的尝试编号。“存档”写入当前浏览器源的 IndexedDB 手动槽。“读档”按保存的操作和游戏刻度恢复该场次。
- “导出事件 JSON”下载全场次世界事件和当前尝试的回放输入。每次事件含组别、轮次、场次、尝试、种子、游戏刻度、发起者、来源、对象、前后值及上游事件 ID。可以从 `delivery.completed` 逆查茶包、入库、开门与所持真联。
- `npm test` 运行 E01–E09、轨二扩展及 UI 边界回归。真实 Gemini 冒烟另用 `npm run test:live`，需要本地 `GEMINI_API_KEY`。类型检查用 `npm run lint`，生产构建用 `npm run build`。
- 启动开发服务器后运行 `npx playwright install chromium` 和 `npm run test:browser`。也可以用环境变量 `BROWSER_CHANNEL=msedge` 指定本机 Edge，`GAME_URL` 指定开发服务器地址。脚本通过真实键盘操作，等待门闩许可到期，存读档、交付并校验下载文件能逐事件重演。验收文件写到 `artifacts/E01-world.json`。

## 工程入口

| 目录 | 职责 |
| --- | --- |
| `src/content/m1-validation-level/` | 地图、柜台站位、真联、茶签和两轮货单 |
| `src/engine/` | Phaser 场景、原生输入、碰撞、交付、事件和面板暂停 |
| `src/semantic/` | 事实、规则归属、确定性时钟、意图校验与举证必检链 |
| `src/platform/` | 模型传输接口、确定性 Mock、浏览器存档和日志下载 |
| `src/ui/` | 封版 Props 和 React 线框视图。输入框与确认卡通过引擎的 PanelHost 展示 |
| `server-proxy/` | Gemini 意图、条款和对话的服务端代理 |
| `src-tauri/` | Tauri 2 桌面宿主，复用 Web 构建产物 |

Windows 桌面构建需要 Rust MSVC 工具链、Visual C++ Build Tools 与 Windows SDK。先运行 `npm run build`，再运行 `cargo build --locked --manifest-path src-tauri/Cargo.toml --features custom-protocol`，生成内嵌 Web 页面的 `src-tauri/target/debug/qiaobu.exe`。

