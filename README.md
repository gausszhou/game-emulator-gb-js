# Game Boy Emulator (TypeScript)

用 TypeScript + Vite 从零手写的 Game Boy（DMG / CGB）模拟器，组织为 pnpm workspace。

> 当前进度：**M0–M6 与 CGB C0–C6 全部完成**——CPU / PPU / APU / Timer / Joypad、
> MBC0/1/2/3/5、CGB 色彩渲染 / 双速 / HDMA、电池存档与 `.sav` 导入导出、
> 暂停 / 快进 / FPS 面板都已就绪。
> 进度与验收记录见 [ROADMAP.md](./ROADMAP.md)，兼容性见 [COMPATIBILITY.md](./COMPATIBILITY.md)，
> 变更见 [CHANGELOG.md](./CHANGELOG.md)。

本仓库不附带任何商业 ROM。测试用的公开 ROM 由脚本按固定版本下载到 `.tmp/`。

## 包结构

| 包 | 路径 | 职责 |
|---|---|---|
| `@gausszhou/gb` | `packages/gb` | 模拟器核心：CPU / PPU / APU / Timer / Joypad / 卡带与 MBC。**零 DOM 依赖**，可在 Node 中直接实例化 |
| `@gausszhou/gb-web` | `apps/web` | 浏览器宿主：DMG 外壳、Canvas 渲染、键盘与音频 |

依赖方向只能是 `apps/web → packages/gb`。core 的 tsconfig **不含 DOM lib**，所以 `document` / `window` / `AudioContext` 一旦出现在 `packages/gb` 里，`pnpm typecheck` 会直接报错——这条边界由编译器保证，不靠约定。

## 快速开始

```bash
pnpm install

pnpm dev         # 开发服务器（apps/web）→ http://localhost:4291
pnpm typecheck   # 两个包的类型检查
pnpm test        # 单元测试（Vitest）
pnpm build       # core 类型产物 + web 静态站点
pnpm preview     # 预览 web 构建产物（端口同为 4291）
```

验收用的公开测试 ROM（blargg、dmg-acid2）不进仓库，按固定版本下载：

```bash
pnpm fetch:gb-tests   # 解压到 .tmp/gb-tests（已 gitignore）
pnpm demo:rom         # 重新生成内置演示 ROM
```

## 试玩

没有卡带时点界面上的 **试玩演示**，或直接访问 `http://localhost:4291/?rom=/demo.gb`。
演示 ROM（`apps/web/public/demo.gb`）是脚本合成的 32 KB 卡带（ROM ONLY），不含任何商业内容：

- 方向键：滚动背景（左/右改 SCX，上/下改 SCY）
- A：切换调色板（按一次换一次）
- B：把滚动复位

`?rom=<站点内路径>` 也可以加载任意放在 `apps/web/public/` 下的 ROM，方便分享与自动化验证。
`.gbc`（标志 `0xC0`）会自动切换到 CGB 机型，其余卡带仍用 DMG 机型运行。

## 目录结构

```
apps/web/                # @gausszhou/gb-web —— 浏览器宿主
├── index.html           # DMG 机身外壳
├── public/
└── src/
    ├── main.ts          # 入口：装配 GameBoy + Screen + Player
    ├── model.ts         # 按卡带 header 选择 DMG / CGB 机型
    ├── player.ts        # 帧循环（requestAnimationFrame，固定步长）
    ├── screen.ts        # 色号 / BGR555 → Canvas
    ├── input.ts         # 键盘 → 按键位掩码
    ├── audio.ts         # AudioWorklet 环形缓冲
    ├── audio-worklet.js
    └── save-store.ts    # 存档持久化（localStorage）

packages/gb/             # @gausszhou/gb —— 无头模拟器核心
├── src/
│   ├── index.ts         # 公共出口
│   ├── GameBoy.ts       # 顶层编排：驱动 CPU 与周边芯片
│   ├── Bus.ts           # 地址分发 + 时间推进（每次访问 4 T-cycle）
│   ├── device/          # 卡带、MBC、Timer、Joypad
│   └── processor/       # CPU（LR35902）、PPU、APU
└── test/                # 单元测试与合成 ROM helper

docs/                    # 硬件规格、术语表与 ADR
scripts/                 # 仓库级脚本（测试 ROM 下载）
```

## 设计要点

- **帧循环**：一帧固定 70224 T-cycle（154 行 × 456 dot），`GameBoy.runFrame()` 推进到帧末。
- **时钟粒度**：CPU 每次总线读/写推进 4 T-cycle 并驱动 PPU / Timer / APU，见 [ADR-0004](./docs/adr/0004-subinstruction-tick.md)。
- **PPU**：模式逐 dot、像素逐行；帧缓冲输出 0–3 的**色号**，颜色映射由宿主负责，见 [ADR-0002](./docs/adr/0002-ppu-mode-dot-pixel-line.md)。
- **启动 ROM**：默认跳过，直接写后置寄存器状态；保留 `loadBootROM()` 口子，见 [ADR-0003](./docs/adr/0003-skip-boot-rom.md)。
- **机型**：DMG 与 CGB（CGB-E 基线），`new GameBoy({ model: "cgb" })` 显式选择；
  CGB 卡带按 `0x80` / `0xC0` 进入兼容模式或 CGB 模式，见 [ADR-0005](./docs/adr/0005-cgb-support.md)。
- **CGB 输出**：`frameBuffer` 保留 0–3 色号（DMG / 兼容模式），`rgbBuffer` 输出 BGR555（CGB 模式）。

## 文档

- [路线图 ROADMAP](./ROADMAP.md)
- [更新日志 CHANGELOG](./CHANGELOG.md)
- [硬件规格 Hardware](./docs/Hardware.md)
- [术语表 Glossary](./docs/Glossary.md)
- [项目语言 CONTEXT](./CONTEXT.md) · [架构决策 ADR](./docs/adr/)

## 参考

- [Pan Docs](https://gbdev.io/pandocs/) —— Game Boy 硬件的事实标准
- [gbdev.io](https://gbdev.io/) —— 文档与工具索引
- [blargg's test ROMs](https://github.com/retrio/gb-test-roms)
- [dmg-acid2](https://github.com/mattcurrie/dmg-acid2)
- [cgb-acid2](https://github.com/mattcurrie/cgb-acid2)
- [c-sp/game-boy-test-roms](https://github.com/c-sp/game-boy-test-roms) —— 测试 ROM 的统一编译包

## License

[Apache-2.0](./LICENSE)
