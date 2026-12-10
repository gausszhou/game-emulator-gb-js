# Glossary 词汇表

这些术语常用于关于 Game Boy（DMG）的技术讨论中。项目内约定见 [CONTEXT.md](../CONTEXT.md)，
本文件只收硬件词汇。

## A

### APU 音频处理单元
Audio Processing Unit。DMG 内产生声音的硬件，含 4 个声道与一个 512 Hz 的帧序列器。
_对应寄存器_: 0xFF10–0xFF3F、0xFF26（NR52）

### Address bus 地址总线
CPU 输出 16 位地址、由总线分发到 ROM / RAM / I/O 的通道。

## B

### BG map 背景图块映射
Background map。32×32 个图块索引组成的背景层，由 LCDC 选择映射到 VRAM 的两块之一（0x9800 / 0x9C00）。

### Boot ROM 启动 ROM
上电后先执行的 256 字节固件，负责滚动 logo、校验卡带并初始化寄存器；跑完跳到 0x0100。
本项目默认跳过（见 ADR-0003）。

## C

### Cartridge 卡带
插入式介质，含 header 与 ROM（MBC1 起还可能有外部 RAM 与电池）。

### CGB 彩色 Game Boy
Game Boy Color。本项目明确不支持（见 ADR-0001）。

## D

### DIV 分频寄存器
0xFF04。真实硬件里是 16 位内部计数器的高 8 位，每 256 T-cycle 加一；写它会清零计数器。

### DMA 直接内存访问
Direct Memory Access。DMG 上指 OAM DMA（0xFF46）：把源页的 160 字节搬进 OAM，期间阻塞 CPU。

### DMG 初代 Game Boy
Dot Matrix Game，型号 DMG-01。本项目唯一支持的机型。

## F

### Frame 帧
一次完整的屏幕刷新。DMG 一帧 70,224 T-cycle（154 行 × 456 dot），约 59.7275 Hz。

## H

### HRAM 高地址 RAM
0xFF80–0xFFFE 的 127 字节，可被 `LDH` 快速访问。

## L

### LCDC 液晶控制寄存器
0xFF40。控制 LCD 开关、背景 / 窗口 / 精灵使能、图块数据与映射区选择、精灵尺寸。

### LY 当前扫描行
0xFF44。只读，取值 0–153；144–153 是 VBlank。

## M

### MBC 存储器 bank 控制器
Memory Bank Controller。卡带上的 bank 切换芯片，把选中的 ROM / RAM 块映射进 CPU 地址空间。
常见类型：MBC1、MBC2、MBC3（含 RTC）、MBC5。
_避免使用_: Mapper（那是 NES 侧叫法）

## O

### OAM 对象属性存储器
Object Attribute Memory。0xFE00–0xFE9F 的 160 字节，40 个精灵各 4 字节（Y、X、图块号、属性）。

## P

### PPU 像素处理单元
Pixel Processing Unit。DMG 的显示控制器，按 dot 推进模式 0/1/2/3 并合成 160×144 画面。

## S

### SCX / SCY 滚动寄存器
0xFF43 / 0xFF42。背景层在 256×256 图块空间里的取景偏移。

### STAT 状态寄存器
0xFF41。LCD 当前模式、LYC 比较结果与中断使能位。

## T

### T-cycle 时钟周期
CPU 主频的一个周期（约 238 ns）。指令长度以 4 的倍数计。

### Tile 图块
8×8 像素的图案，每个像素 2 位（4 档色号）。VRAM 里每块 16 字节。

### TIMA / TMA / TAC
定时器的计数器 / 重装值 / 控制寄存器（0xFF05 / 0xFF06 / 0xFF07）。

## V

### VRAM 显存
0x8000–0x9FFF 的 8 KB，存图块数据与两张 32×32 背景映射。

## W

### WRAM 工作 RAM
0xC000–0xDFFF 的 8 KB；0xE000–0xFDFF 是它的镜像。
