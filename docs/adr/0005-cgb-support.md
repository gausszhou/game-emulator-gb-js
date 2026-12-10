# 支持 CGB（CGB-E 基线）

## Status

accepted（C0–C6 已实施）

取代 [ADR-0001](0001-dmg-only.md)。在保持 DMG 行为与现有验收不变的前提下，加入 CGB 硬件模式。

## 决策

- **机型由构造参数选择**：`new GameBoy({ model: "dmg" })`（默认）或 `new GameBoy({ model: "cgb" })`。
  不根据卡带 header 自动切换机型，避免同一 ROM 在不同调用点行为漂移；宿主可以显式选择。
- **卡带路由**：CGB 机型上，`0x80` 卡带进入 DMG 兼容模式，`0xC0` 卡带进入 CGB 模式；
  `0x00` 卡带仍按兼容模式运行。DMG 机型遇到 `0xC0` 继续拒绝加载。
- **行为基线**：以 CGB-E（后期修订）为准，不模拟 CGB-CPU-02 的双速/HDMA 时序怪癖。
  需要早期修订的测试 ROM 记为已知差异，不引入 revision 开关。
- **显示输出**：保留现有 0–3 色号 `frameBuffer`，新增 `rgbBuffer: Uint16Array`
  （BGR555，CGB 模式下有效）。宿主按机型选择渲染路径，DMG 路径与现有测试不受影响。
- **启动 ROM**：继续默认跳过；`loadBootROM` 同时接受 256 字节 DMG 与 0x900 字节 CGB 镜像。
  跳过时直接置后置状态（含 CGB 调色板、KEY0、SVBK/VBK 等）。
- **范围**：CGB 色彩渲染、双速模式、HDMA/GDMA、CGB 音频细节、8×4 KB WRAM、2×8 KB VRAM、
  8 组 BG / OBJ 调色板。不做 AGB/GBA、SGB、红外（RP）、卡带震动。

## 后果

- PPU 变成「DMG 兼容 / CGB」两条渲染路径，但共用逐 dot 时序与逐行合成骨架；
  瓦片属性、调色板、优先级只在 CGB 路径生效。
- 双速模式引入时钟域：CPU 以 8.388 MHz 运行，PPU / APU / DIV 仍按 4.194 MHz 推进。
  总线推进时间的入口需要区分「CPU 周期」与「硬件周期」。
- HDMA 与 OAM DMA、VRAM 阻塞、HBlank 中断存在交互，需要单独状态机与测试。
- 测试增加 cgb-acid2（像素比对）、cgb_sound（音频子集）与 mooneye CGB 用例；
  `dmg-acid2` 需要在 DMG 与 CGB 兼容模式两种机型下都通过，防止回退。
- 默认跳过启动 ROM 时，部分 CGB 游戏依赖的后置寄存器初值必须由模拟器兜底，
  否则会出现「能启动但画面/调色板不对」的兼容问题。

## 分期

见 [ROADMAP](../../ROADMAP.md) 阶段 7（C0–C6）。每个里程碑单独验收、单独提交。
