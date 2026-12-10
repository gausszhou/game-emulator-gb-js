# Game Boy 模拟器

用 TypeScript 从零实现的 Game Boy 模拟器，组织为 pnpm workspace：无头核心 + 浏览器宿主。

## 语言

### 硬件

**机型（Model）**:
硬件型号。本项目只实现 DMG（DMG-01）的行为；CGB 明确不支持。
_避免使用_: 版本、世代、代号

**卡带（Cartridge）**:
插入式介质，包含 header 与 ROM（MBC1 起还可能有外部 RAM），启动时由 `GameBoy` 装载。
_避免使用_: 磁带、cart

**MBC（Memory Bank Controller）**:
卡带上的 bank 控制器，把选中的 ROM/RAM 块映射进 CPU 地址空间。
_避免使用_: Mapper、映射器（那是 NES 侧的叫法）

**启动 ROM（Boot ROM）**:
上电后先执行的 256 字节固件。本项目默认跳过它、直接置后置寄存器状态。
_避免使用_: BIOS、bootloader

**总线（Bus）**:
CPU 的 16 位地址空间分发器，同时负责在每次访问时推进时间。
_避免使用_: MMU

**色号（Shade）**:
PPU 的最终输出，0–3 档明暗索引，由 `BGP` / `OBP0` / `OBP1` 算出；具体显示成哪种颜色由宿主决定。
_避免使用_: 颜色、调色板（它们指色号到 RGB 的映射）

### 工程

**无头核心（Headless Core）**:
不依赖任何 DOM API、可在 Node 中直接实例化的模拟器包 `@gausszhou/gb`。
_避免使用_: 引擎、backend

**测试 ROM（Test ROM）**:
用于验收硬件行为的公开 ROM（blargg、dmg-acid2、mooneye），不进仓库。
_避免使用_: 样例 ROM、demo

**合成 ROM（Synthetic ROM）**:
测试内用 `buildRom()` 与微型汇编 DSL 生成的最小卡带镜像。
_避免使用_: 假 ROM、mock ROM

**哨兵（Sentinel）**:
测试 ROM 完成时执行的约定指令（`0x40 LD B,B`），测试驱动据此停下并判定。
_避免使用_: 断点、hook
