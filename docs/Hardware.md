# Hardware 硬件

DMG（DMG-01，初代 Game Boy）的硬件规格速查，作为实现的对照。
数值以 [Pan Docs](https://gbdev.io/pandocs/) 为准。

## CPU

| 项目 | 值 |
| --- | --- |
| 型号 | Sharp LR35902（SM83），8 位 |
| 主频 | 4,194,304 Hz（2^22） |
| 寄存器 | A F B C D E H L SP PC；F 的低 4 位恒为 0 |
| 最短指令 | 4 T-cycle（1 个机器周期） |
| 中断源 | VBlank > STAT > Timer > Serial > Joypad，响应延迟 20 T-cycle |

与 6502 相比：没有十进制模式，指令集与寻址方式都不同（多了 `LD (HL),A` 这类 8 位传输与 `LDH` 快速 I/O 访问）。

## 内存映射

| 区间 | 大小 | 用途 |
| --- | --- | --- |
| 0x0000–0x7FFF | 32 KB 窗口 | 卡带 ROM；boot ROM 启用时覆盖 0x0000–0x00FF |
| 0x8000–0x9FFF | 8 KB | VRAM |
| 0xA000–0xBFFF | 可变 | 卡带外部 RAM（由 MBC 切换） |
| 0xC000–0xDFFF | 8 KB | WRAM |
| 0xE000–0xFDFF | 7.5 KB | WRAM 镜像 |
| 0xFE00–0xFE9F | 160 B | OAM（40 个精灵 × 4 字节） |
| 0xFEA0–0xFEFF | — | 未映射，读 0xFF |
| 0xFF00–0xFF7F | — | I/O 寄存器 |
| 0xFF80–0xFFFE | 127 B | HRAM |
| 0xFFFF | 1 B | IE（中断使能） |

## 显示（PPU）

| 项目 | 值 |
| --- | --- |
| 分辨率 | 160 × 144 |
| 颜色 | 4 档明暗（由 BGP / OBP0 / OBP1 映射） |
| 帧 | 154 行 × 456 dot = 70,224 T-cycle |
| 帧率 | 59.7275 Hz |
| 模式 2 | OAM 扫描，80 dot |
| 模式 3 | 像素传输，172–289 dot（取决于精灵） |
| 模式 0 | HBlank，模式 3 之后的剩余时间 |
| 模式 1 | VBlank，10 行（4560 dot） |
| 精灵 | 40 个，8×8 或 8×16，每行最多 10 个 |
| 窗口 | WX / WY 定位，背景用 SCX / SCY 滚动 |

调色板寄存器每 2 位对应一个色号：`BGP` 管背景与窗口，`OBP0` / `OBP1` 管精灵（色号 0 透明）。

## 定时器

| 项目 | 值 |
| --- | --- |
| DIV | 16 位内部计数器的高 8 位；每 256 T-cycle 加一（16384 Hz） |
| TAC | 两位选择内部位 bit 9 / 3 / 5 / 7 → 4096 / 262144 / 65536 / 16384 Hz |
| TIMA | 所选位的下降沿加一；溢出时重装 TMA 并请求中断 |
| 溢出延迟 | 溢出到重装之间有 4 T-cycle，期间 TIMA 读作 0，写 TIMA 会取消重装 |

## 音频（APU）

| 项目 | 值 |
| --- | --- |
| 声道 | 方波 ×2、wave（32 步波形表）、noise（15 位 / 7 位 LFSR） |
| 帧序列器 | 512 Hz，8 步 |
| 长度计数 | 256 Hz |
| 包络 | 64 Hz |
| 扫频 | 128 Hz |
| 混音 | 4 声道求和，NR51 控制左右声道 |

## 卡带 header（0x0100–0x014F）

| 偏移 | 内容 |
| --- | --- |
| 0x0100–0x0103 | 入口代码（通常是 `NOP; JP 0x0150`） |
| 0x0104–0x0133 | 任天堂 logo（48 字节） |
| 0x0134–0x0143 | 标题（CGB 卡带的 0x0143 是标志位） |
| 0x0147 | 卡带类型（选择 MBC） |
| 0x0148 | ROM 大小：0x00–0x08 → 32 KB–8 MB |
| 0x0149 | RAM 大小：0x00–0x05 → 无 / 2 KB / 8 KB / 32 KB / 128 KB / 64 KB |
| 0x014D | header 校验和（0x0134–0x014C） |
| 0x014E–0x014F | 全局校验和（整个 ROM，16 位大端） |

## 参考

- [Pan Docs](https://gbdev.io/pandocs/)
- [The Game Boy, a hardware autopsy](https://www.youtube.com/watch?v=RZUDEaLa5Nw)
