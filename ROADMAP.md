# Roadmap 路线图

本路线图描述 Game Boy（DMG）模拟器从骨架到可玩的分阶段目标。每个阶段都以「能跑通某类 ROM」为验收标准，避免只堆代码而没有可验证成果。

- 图例：`[x]` 已完成 · `[ ]` 待办 · `[~]` 进行中
- 优先级：P0 必须 · P1 重要 · P2 增强
- 已决决策见 `docs/adr/`，术语见 `CONTEXT.md`

---

## 阶段 0：工程骨架（已完成）

基础架构、模块划分和文档。

- [x] 范围与验收决策：先只做 DMG；验收 = blargg 三件套 + dmg-acid2（ADR-0001，CGB 由 ADR-0005 扩展）
- [x] 术语表 `CONTEXT.md`、ADR-0001 ～ ADR-0004
- [x] pnpm workspace 初始化：根 `package.json`、`pnpm-workspace.yaml`（catalog）、`tsconfig.base.json`、`vitest.config.ts`
- [x] `packages/gb`（`@gausszhou/gb`）：无头核心，tsconfig **不含 DOM lib**
- [x] `apps/web`（`@gausszhou/gb-web`）：Vite 宿主，dev 端口 4291
- [x] 骨架类：`GameBoy` / `Bus` / `processor/{CPU,PPU,APU}` / `device/{Cartridge,MBC,Timer,Joypad}`
- [x] `scripts/fetch-gb-tests.mjs`：下载 c-sp/game-boy-test-roms 固定 release（v7.0）的 zip，只解压需要的套件到 `.tmp/gb-tests/`（gitignore），钉死 sha256；缺资产时用例 skip
- [x] `README.md`、`CHANGELOG.md`、`docs/Hardware.md`、`docs/Glossary.md`、`COMPATIBILITY.md` 骨架
- [x] CI：typecheck + test + build

**验收**：`pnpm typecheck` / `pnpm test` / `pnpm build` 全绿；核心包在 Node 中可实例化。

---

## 阶段 1：最小可运行（MVP，已完成）

目标：加载一张 MBC0 卡带，背景能出、方向键能操作。

### 1.1 卡带与总线 · P0

- [x] 解析卡带头（logo / 标题 / CGB 标志 / 类型 / ROM 大小 / RAM 大小 / 校验和），logo 与校验和只警告不拒绝
- [x] `Cartridge` 拆分 ROM / RAM；RTC 状态放在 MBC3 内部（`device/RTC.ts`），避免无 RTC 的卡带也背一份状态
- [x] MBC 工厂 + MBC0（无 bank 切换），不支持的类型加载时报错并列出已支持编号
- [x] `Bus` 地址映射：Boot ROM 窗口、ROM 0x0000–0x7FFF、VRAM、外部 RAM、WRAM 与 Echo、OAM、HRAM、I/O、IE/IF；未映射读 `0xFF`

### 1.2 CPU · P0

- [x] 跳过启动 ROM：按后置寄存器状态表置位（`AF=0x01B0`、`BC=0x0013`、`DE=0x00D8`、`HL=0x014D`、`SP=0xFFFE`、`PC=0x0100`、`DIV=0xAB`、`P1=0xCF`、`LCDC=0x91`、`BGP=0xFC`、`NR52=0xF1` 等）；另留 `loadBootROM()` 口子
- [x] 指令子集：`LD` / ALU / `JP` / `JR` / `CALL` / `RET` / `PUSH` / `POP` / `INC` / `DEC` / CB 位操作
- [x] 子指令级 tick：每次总线访问推进 4 T-cycle（ADR-0004）

### 1.3 Timer 与输入 · P0

- [x] `Timer`：16 位内部计数器 + 下降沿检测；DIV / TIMA / TMA / TAC，含写 DIV 的下降沿毛刺、TIMA 溢出延迟与写入取消
- [x] `Joypad`：P1 选择线（方向 / 按键两组），低电平表示按下

### 1.4 PPU · P0

- [x] LCDC 基本位、BG tile map 与 tile data 寻址、SCX/SCY 滚动、BGP
- [x] 模式 0/1/2/3 逐 dot 推进、LY、VBlank 中断（STAT 四个中断源与 LYC 已接）
- [x] 帧缓冲输出**色号**：`Uint8Array(160×144)`，取值 0–3；颜色映射交给宿主（DMG 绿 `#0F380F` / `#306230` / `#8BAC0F` / `#9BBC0F`，或灰度）

### 1.5 主循环与宿主 · P0

- [x] `GameBoy.runFrame()`：推进到 PPU 的帧边界（LY 绕回 0），关屏时退回固定 70224 T-cycle
- [x] Web：DMG 外壳、`ImageData` + 整数倍放大、键盘输入、拖放 `.gb`、POWER/RESET/SOUND、状态行
- [x] 测试基础设施：`buildRom()`（拼 header 与校验和）+ 微型汇编 DSL（`assemble(\`ld a,0x91\`)`，绝对地址、无 label）；BG 渲染、定时器边沿、中断时序用例

**验收**：合成 ROM 能画出滚动背景，方向键 / A / B 有响应；`pnpm dev` 可玩。

> 状态：**已完成**。`apps/web/public/demo.gb`（由 `pnpm demo:rom` 生成）能画出 8 像素竖条，
> 方向键滚动、A 换调色板、B 复位；`?rom=/demo.gb` 与「试玩演示」按钮都能直接加载。
> 精灵与窗口未实现，所以还不能跑带角色的游戏——那部分排在 M3。

---

## 阶段 2：CPU 完整性（已完成）

目标：指令语义与周期数全部正确。

- [x] 全部 256 条基础 opcode + 256 条 CB opcode（实现为按区间与掩码分派的结构化 switch，没有引入 512 项常量表；未定义 opcode 单独处理）
- [x] 周期精确：4/8/12/16/20/24 T-cycle，含条件分支与内部延时
- [x] 中断：IE / IF / IME、5 源优先级、20 T-cycle 中断延迟、EI 延迟一条指令、HALT 与 HALT bug、STOP
- [x] 未定义 opcode 按真机锁死处理（CPU 停机，不越界、不失步）
- [x] 测试基础设施：串口输出捕获（0xFF01 / 0xFF02），blargg ROM 执行器
- [x] 单元测试：中断 / 复位 / HALT bug / STOP 语义；周期表由 `instr_timing` 覆盖

**验收**：blargg `cpu_instrs` **11/11** 通过；`instr_timing` 通过。

> 状态：**已完成**。11 个单项 ROM 与合并 ROM（64 KB / MBC1）全部 Passed，`instr_timing` 通过；
> 顺带 `mem_timing`（v1）也通过。合并 ROM 需要 MBC1，所以 MBC1 提前到这里实现（0x01–0x03）。

---

## 阶段 3：完整画面（已完成）

目标：像素级正确，STAT 时序可信。

- [x] 模式 0/1/2/3 的 dot 级边界与 STAT 中断源（mode 0/1/2、LYC=LY）；STAT 中断按条件上升沿触发，写 STAT 只更新 bit3–6
- [x] 精灵：OAM 扫描、每行 10 个上限、8×8 / 8×16、X/Y 翻转、优先级（X 小者优先，同 X 时 OAM 索引小者优先）、OBP0/OBP1、色 0 透明、BG 优先位
- [x] 窗口：WX / WY 与行内起点，窗口行计数器在帧边界清零
- [x] VRAM / OAM 访问阻塞（VRAM 在 mode 3、OAM 在 mode 2/3 读得 `0xFF`，写被丢弃）
- [x] OAM DMA（`0xFF46`）：640 T-cycle（160 机器周期）逐字节搬运，期间 CPU 只能访问 HRAM
- [x] 渲染精度：模式逐 dot、像素逐行（ADR-0002）

**验收**：`dmg-acid2` 像素级比对通过（色号映射为 `0x00 / 0x55 / 0xAA / 0xFF` 后逐像素比对参考图）；blargg `mem_timing` 通过。

> 状态：**已完成**。`dmg-acid2` 逐像素 0 差异；`mem_timing` 与 `mem_timing-2` 都通过
> （后者不打印，结果写在卡带 RAM `0xA000` 的 `DE B0 61` 签名处，测试执行器已支持）。
> 精灵 / 窗口各有一条独立单测，覆盖透明、翻转、8×16、X 优先级、BG 优先位、每行 10 个上限。

---

## 阶段 4：MBC 与存档（已完成）

目标：真实卡带能插、进度能存。

- [x] MBC1：RAM 使能、bank 1 / bank 2、模式 0/1、大 ROM 的 bank 高位（M2 已提前完成）
- [x] MBC2：内置 512×4 位 RAM，bank 寄存器与 RAM 使能共用一个地址位
- [x] MBC3：RAM / RTC bank 选择、latch、RTC 寄存器（秒/分/时/日低/日高）与进位
- [x] MBC5：9 位 ROM bank、4 位 RAM bank，忽略 rumble 位
- [x] 存档快照 API：`getSaveData()` / `setSaveData()`（RAM + RTC 计数器 + 保存时的时间戳）
- [x] Web 持久化：按 ROM 名 + 字节大小存 localStorage，2 秒定时 + 页面隐藏时写回；恢复时补算停机流逝时间
- [x] `COMPATIBILITY.md`：支持矩阵、已知差异、自测清单

**验收**：五种 MBC 各有合成 ROM 单测；商业 DMG 卡带可加载运行；刷新页面后进度仍在。

> 状态：**已完成**。MBC0/1/2/3/5 各有单测（bank 切换、RAM 使能、MBC3 RTC 锁存/走秒/halt/停机补算）；
> 存档格式 `GBS1`（RAM + RTC + 时间戳）有编解码与恢复用例；Web 端接入 localStorage，
> 2 秒定时 + 页面隐藏写回，带电池卡带才会持久化。

---

## 阶段 5：音频（已完成）

目标：四个声道接近原声。

- [x] 方波 ×2：占空比、包络、扫频、长度计数
- [x] Wave：32 步波形表、音量档位、长度计数
- [x] Noise：LFSR（15 位 / 7 位）、包络、长度计数
- [x] 帧序列器 512 Hz（8 步）与长度 / 包络 / 扫频分频
- [x] 混音到 `sampleRate`（按 T-cycle 累积，不重采样），`drainSamples()` 输出
- [x] 宿主墙钟驱动：rAF 时间累加器固定步长，音频只做缓冲（2 秒环形缓冲，欠载补静音、溢出丢弃）
- [x] Web Audio：AudioWorklet + 环形缓冲，采样率对齐 `AudioContext`
- [x] 去直流 / 高通滤波 · P2

**验收**：合成 ROM 编程周期，实测音高与理论值误差 < 0.5%；BGM 可辨识、无持续爆音；帧耗时不超预算。

> 状态：**已完成**。440 Hz 方波实测 440.2 Hz（误差 0.05%）；60 帧耗时 78.5 ms（1.31 ms/帧，预算 16.7 ms）；
> 占空比、包络、长度、wave、noise、关电源静音各有单测。blargg `dmg_sound` 单测 12 项中通过 5 项
> （寄存器读写、长度计数、扫频、trigger 溢出、断电长度计数），其余依赖 DIV 相位与逐周期
> wave RAM 时序，已记入 `COMPATIBILITY.md` 的已知差异。

---

## 阶段 6：体验与工程化（已完成）

- [x] 暂停 / 重置 / 快进（2× / 3×）
- [x] 帧率与性能面板 · P2
- [x] 移动端触屏方向键 · P2
- [x] `.sav` 导入 / 导出 · P2
- [x] GitHub Pages 自动部署：`vite build --mode pages`，base `/game-emulator-gb-js/`
- [x] 单测覆盖 CPU / PPU / Timer / MBC / APU / 存档
- [x] `CHANGELOG.md` 按 Keep a Changelog 维护

> 状态：**已完成**。播放器支持暂停 / 继续 / 1×–3× 快进，每半秒汇报帧率；
> 界面加了播放控制、FPS、`.sav` 导入导出与快捷键（空格 / R / F）；
> 触屏按键加了 `touch-action: none`，长按不会触发浏览器手势。
> 浏览器端用 CDP 实测：暂停切到「继续」、快进 3× 时 FPS 显示 180 FPS · 3×。

---

## 阶段 7：CGB（已完成）

目标：在 CGB-E 基线上运行 GBC 专用卡带，画面、双速与 HDMA 均可用；DMG 行为与现有验收不回退。
决策见 [ADR-0005](docs/adr/0005-cgb-support.md)。

- [x] **C0 机型与总线骨架**：`GameBoy({ model })`、`0x80/0xC0` 卡带路由、CGB I/O
      （KEY0 / KEY1 / VBK / SVBK / BCPS / BCPD / OCPS / OCPD / OPRI / PCM）、VRAM 2 bank、
      WRAM 8 bank、0x900 启动 ROM、CGB 后置状态
      > 状态：已完成。新增 21 条 CGB 单测（机型路由、bank 切换、调色板、启动 ROM、后置状态）。
- [x] **C1 DMG 兼容模式 + 双缓冲输出**：CGB 机型跑 DMG 卡带仍逐像素等于 dmg-acid2；
      新增 BGR555 `rgbBuffer`，Web 端按机型选择渲染路径
      > 状态：已完成。dmg-acid2 在 DMG / CGB 兼容模式 / 0x80 卡带三种组合下逐像素一致；
      > CGB 模式已按 BG/OBJ 调色板 0 输出 BGR555（逐瓦片调色板留到 C2）。
- [x] **C2 CGB 色彩渲染**：瓦片属性（bank / X/Y 翻转 / 调色板 / 优先级）、8 组 BG 与 OBJ 调色板、
      OPRI、LCDC bit0 语义；cgb-acid2 逐像素通过
      > 状态：已完成。cgb-acid2 逐像素 0 差异；cgb-acid2 的 ROM 与参考图已加入下载脚本。
- [x] **C3 双速模式**：STOP + KEY1 切换（2050 T-cycle 延迟）、CPU 时钟域 2×、DIV / APU / PPU
      半速推进、串口快速时钟；时序单测 + mooneye 双速用例
      > 状态：已完成。切换后 CPU 周期加倍、硬件时钟减半；OAM DMA 按 CPU 周期计时自然快一倍。
      > 已知差异：切换暂停期间 DIV 不冻结（真机会冻结）。
- [x] **C4 HDMA / GDMA**：0xFF51–0xFF55 状态机、HBlank DMA、与 OAM DMA / VRAM 阻塞的交互；
      合成 ROM + 公开用例
      > 状态：已完成。GDMA 立即搬完并按 8 µs/块暂停 CPU；HDMA 每个 HBlank 搬一块，
      > 支持取消与 VBK 交互；FF51–FF54 为只写寄存器。
- [x] **C5 CGB 音频细节**：PCM12 / PCM34 只读寄存器、CGB 下 wave RAM 访问语义、双速下的采样；
      cgb_sound 子集
      > 状态：已完成。PCM12/PCM34 按声道数字输出实时计算；CGB 播放时 wave RAM 任意地址返回
      > 当前字节、写入落在当前字节、断电也可访问；cgb_sound 通过 7/12（01/02/04/06/08/11/12）。
- [x] **C6 宿主与文档**：`.gbc` 载入、CGB 色彩渲染、机型标识、COMPATIBILITY / README /
      CONTEXT / ADR 更新
      > 状态：已完成。Web 端按 header 自动选择机型，状态栏显示 DMG / CGB；
      > 文档与 ADR-0005 已同步。

**验收**：✅ `dmg-acid2` 在 DMG 与 CGB 兼容模式下都逐像素一致；`cgb-acid2` 在 CGB 模式下逐像素一致；
现有测试全绿且新增 CGB 用例独立成文件；双速与 HDMA 各有时序单测；`cgb_sound` 通过 7/12，
其余记录为已知差异。

---

## 里程碑总览

| 里程碑 | 内容 | 状态 |
|--------|------|------|
| M0 | 工程骨架 | ✅ 完成 |
| M1 | MVP：MBC0 + 背景 + 输入 | ✅ 完成（精灵 / 窗口在 M3） |
| M2 | CPU 全量 + 时序（blargg） | ✅ 完成 |
| M3 | PPU 完整（dmg-acid2 + mem_timing） | ✅ 完成 |
| M4 | MBC 1/2/3/5 + 存档 | ✅ 完成 |
| M5 | APU 音频 | ✅ 完成 |
| M6 | 体验与工程化 | ✅ 完成 |
| CGB | 色彩 + 双速 + HDMA（C0–C6） | ✅ 完成 |

## 决策记录

| ADR | 决策 |
| --- | --- |
| 0001 | 只实现 DMG，不做 CGB |
| 0002 | PPU 模式逐 dot、像素逐行 |
| 0003 | 默认跳过启动 ROM，保留可选真实镜像 |
| 0004 | 子指令级 tick：每次内存访问推进 4 T-cycle |
| 0005 | 支持 CGB（CGB-E 基线，完整实现） |

## 测试基础设施

- [x] 统一 driver：`runUntil(rom, { sentinel, maxFrames })`，命中哨兵（`0x40 LD B,B`）或超时后返回快照
- [x] blargg 协议：串口文本 + `0xA000` 状态字节（`0x80` 运行中 / `0x00` 通过 / 其他为错误码）
- [x] dmg-acid2 协议：色号映射为 `0x00 / 0x55 / 0xAA / 0xFF` 后与参考 PNG 逐像素比对（自写 2-bit 灰度 PNG 解码，未引入依赖）
- [x] mooneye 协议：哨兵停下后读寄存器（`readMooneyeResult`，先留接口）

## 已知偏差（将写入 COMPATIBILITY.md）

1. CGB 已实现（阶段 7），但仍有少量已知差异：`cgb_sound` 的 09/10 需要逐周期 wave RAM 时序，
   双速切换暂停期间 DIV 不冻结，HDMA 每块不额外暂停 CPU。
2. 默认不跑启动 ROM（可自备镜像），因此没有开机 logo 与启动音。
3. 同一扫描线内部修改 SCX/SCY 不会回写已画出的像素（逐行合成）。
4. 无联机线：Serial（`0xFF01` / `0xFF02`）为桩，联机玩法不可用。
5. 无 SGB（Super Game Boy）边框与调色板指令。
6. 不支持金手指（GameShark / Game Genie），也不支持直接加载 `.zip` 内的 ROM。
