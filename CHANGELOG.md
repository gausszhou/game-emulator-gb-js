# Changelog 更新日志

本项目所有重要变更都记录在此文件。

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

## [Unreleased] 未发布

### Added 新增

- CPU 覆盖 M1 指令集：全部传送、ALU、控制流、栈、CB 位操作与中断响应（配合 bus 的 4 T-cycle 访问模型，周期数与真机表一致）
- 中断链路：PPU / Timer / Joypad 通过回调请求 IF，CPU 处理 IME、`EI` 延迟一条指令、HALT 唤醒与优先级
- Timer 边沿模型：TIMA 在所选内部位的下降沿自增；写 DIV 的下降沿毛刺；溢出后 4 T-cycle 重装并请求中断，期间写 TIMA 可取消
- PPU：模式 0/1/2/3 逐 dot 推进、LY/LYC、STAT 四个中断源（mode 0/1/2 与 LYC=LY）、VBlank 中断
- PPU 背景渲染：LCDC 位 0/3/4、SCX/SCY 滚动、BGP 映射，逐行在 mode 3 结束时合成
- `GameBoy.runFrame()` 改为同步 PPU 帧边界（LY 绕回 0），关屏时退回固定 70224 T-cycle
- 测试汇编器 `assemble()`：绝对地址、条件码、CB 指令，用于写合成 ROM 用例
- 新增 55 条测试：CPU 指令与周期表、中断时序、PPU 渲染与时序、Timer 边沿/溢出/毛刺、Joypad 中断
- 演示 ROM：`scripts/make-demo-rom.mjs` 生成 32 KB 合成卡带（竖条背景、方向键滚动、A 换调色板、B 复位），带端到端测试
- Web：卡带区新增「试玩演示」按钮；支持 `?rom=<站点内路径>` 直接加载并开机
- MBC1（0x01–0x03）：RAM 使能、ROM bank 低 5 位与高 2 位、模式 0/1、32 KB RAM bank 切换
- 串口：0xFF01 / 0xFF02 的字节输出与串口中断，`GameBoy.serialText` 暴露文本，供 blargg 报告结果
- 未定义 opcode 按真机锁死（`CPU.locked`），不再抛错
- HALT bug（IME=0 且中断挂起时后一条指令执行两次）与 STOP 停机/按键唤醒
- blargg 执行器与验收用例：`cpu_instrs` 11/11、合并 ROM、`instr_timing`，以及顺带通过的 `mem_timing`（v1）
- PPU 精灵层：OAM 扫描、每行 10 个上限、8×8 / 8×16、X/Y 翻转、X 优先级、BG 优先位、OBP0/OBP1、色 0 透明
- PPU 窗口层：LCDC 位 5/6、WX/WY 起点、窗口行计数器
- VRAM / OAM 访问阻塞（VRAM mode 3、OAM mode 2/3），OAM DMA 改为 640 T-cycle 逐字节搬运，期间 CPU 只能访问 HRAM
- 测试：精灵 / 窗口 9 条用例；`dmg-acid2` 像素级比对；`mem_timing-2` 结果协议（`0xA000` 签名）
- MBC2（0x05–0x06）：内置 512×4 位 RAM、地址 bit8 区分 RAM 使能 / ROM bank、高 4 位读出为 1
- MBC3（0x0F–0x13）：7 位 ROM bank、RAM/RTC bank 选择、RTC 锁存、走秒 / halt / 进位、停机补算
- MBC5（0x19–0x1E）：9 位 ROM bank（含 bank 0）、4 位 RAM bank
- 存档快照 `getSaveData()` / `setSaveData()`：`GBS1` 格式（RAM + RTC + 时间戳），带电池卡带自动启用
- Web 持久化：localStorage 每 2 秒 + 页面隐藏时写回，加载时恢复并按时间戳补算 RTC
- APU 四声道：方波 ×2（占空比 / 包络 / 扫频 / 长度）、wave（32 步波形表 / 音量档位）、noise（15/7 位 LFSR）
- 帧序列器 512 Hz（长度 256 Hz、扫频 128 Hz、包络 64 Hz），混音按采样边界分块推进
- 输出一阶高通去直流；`drainSamples()` 交给宿主 AudioWorklet 环形缓冲
- 测试：方波频率 440.2 Hz（误差 0.05%）、占空比、包络、长度、wave、noise、静音
- 播放控制：暂停 / 继续 / 1×–3× 快进，每半秒汇报帧率；空格 / R / F 快捷键
- `.sav` 导入导出：`GameBoy.exportSaveRam()` / `importSaveRam()`，MBC2 走内部 512 字节
- 界面：FPS 面板、播放控制按钮、`.sav` 按钮；触屏按键加 `touch-action: none`
- 测试基础设施：统一 `runUntil` 驱动、mooneye 结果接口

- pnpm workspace：`@gausszhou/gb`（无头核心）与 `@gausszhou/gb-web`（浏览器宿主），共享依赖走 catalog
- core 的 tsconfig 不含 DOM lib：核心一旦引用 `document` / `AudioContext` 即编译失败
- `GameBoy` 顶层编排：装载卡带、复位、按帧推进 70224 T-cycle
- `Bus` 地址分发与时间推进：每次读/写 4 T-cycle，未映射区读 `0xFF`，Echo RAM、HRAM、IE/IF、OAM DMA
- `CPU` 骨架：LR35902 寄存器、跳过 boot ROM 的后置状态、`NOP` / `JR` / `JP`
- `PPU` 骨架：LCDC / STAT / SCY / SCX / LY / LYC / BGP / OBP 寄存器、逐 dot 行推进、160×144 色号帧缓冲
- `APU` 骨架：0xFF10–0xFF3F 寄存器影子、`drainSamples()` 接口
- `Timer`：16 位内部计数器与 DIV（边沿检测留给 M1）
- `Joypad`：P1 两组选择线，低电平有效
- `Cartridge`：header 解析（标题、CGB 标志、类型、ROM / RAM 大小、header 与全局校验和、logo）
- `MBC` 抽象与 `MBC0`（ROM ONLY）；其它类型的错误信息列出计划与已支持项
- `createMBC` 工厂
- DMG 外壳宿主：Canvas 色号渲染、键盘与屏幕按键、POWER / RESET / SOUND、拖放 `.gb`
- favicon：DMG 轮廓矢量图标（`favicon.svg`）+ ICO（16/32/48）与 iOS 主屏图标
- `Player`：rAF + 时间累加器固定步长，模拟抛错时停机并显示原因
- `Audio`：AudioWorklet + 2 秒环形缓冲，采样率对齐 `AudioContext`
- `save-store`：localStorage 存档 key 与 base64 编解码
- 合成 ROM helper `buildRom()`（header + 校验和）与 39 条单元测试
- `scripts/fetch-gb-tests.mjs`：按固定版本与 sha256 下载 c-sp 测试 ROM 包，只解压需要的套件
- CI：类型检查 + 测试 + 构建；GitHub Pages 自动部署
- 文档：README、ROADMAP、COMPATIBILITY、Hardware、Glossary、CONTEXT 与 ADR-0001 ～ 0005
- CGB 骨架（C0）：`GameBoy({ model })` 机型选择、`0x80/0xC0` 卡带路由、CGB 后置状态
- CGB I/O：KEY0 / KEY1 / VBK / SVBK / BCPS / BCPD / OCPS / OCPD / OPRI / HDMA 寄存器 / PCM12 / PCM34
- CGB 内存：VRAM 2 bank（`0xFF4F`）、WRAM 8 bank（`0xFF70`，含回显镜像）、0x900 字节启动 ROM
- 新增 21 条 CGB 单测：机型路由、bank 隔离、调色板读写、启动 ROM 映射与后置寄存器

- CGB 双缓冲输出（C1）：PPU 新增 BGR555 `rgbBuffer`，CGB 模式按 BG/OBJ 调色板 0 上色
- Web：`Screen.renderColor()` 按机型渲染 CGB 颜色，`Player` 在 `cgbMode` 时走 rgbBuffer
- dmg-acid2 增加 CGB 兼容模式（含 0x80 卡带）逐像素回归
- 新增 9 条测试：CGB 颜色输出、dmg-acid2 双机型、BGR555 转换、Player CGB 渲染路径

- CGB 色彩渲染（C2）：瓦片属性（VRAM bank / X/Y 翻转 / 调色板 / BG-to-OAM 优先级）、
  8 组 BG 与 OBJ 调色板、OPRI 精灵排序、LCDC bit0 主优先级
- cgb-acid2 逐像素验收；ROM 与参考图加入 `scripts/fetch-gb-tests.mjs`（钉版本与 sha256）
- PNG 解码器支持调色板 / RGB PNG，用于 CGB 参考图

- CGB 双速模式（C3）：STOP + KEY1 切换、CPU 暂停 2050 M-cycle、CPU 与 PPU/APU/DIV 时钟域分离
- 双速下 OAM DMA 按 CPU 周期计时，实时耗时自然减半
- 新增 6 条双速测试：切换/切回、KEY1 读值、帧周期约 2×、DIV 计数减半、DMG STOP 不变

- CGB VRAM DMA（C4）：FF51–FF55 状态机、GDMA 立即搬运 + CPU 暂停、HDMA 每 HBlank 一块、
  取消与剩余块数、源/目标地址掩码、VBK 选中的 bank
- FF51–FF54 改为只写（读回 0xFF），FF55 读回活动位与剩余块数
- 新增 5 条 VDMA 测试：GDMA、HDMA、取消、源地址掩码、VBK

- CGB 音频细节（C5）：PCM12 / PCM34 按 CH1–CH4 的 4 位数字输出实时计算
- CGB wave RAM：播放时任意地址返回当前字节、写入落在当前字节；断电时仍可读写
- 电源关闭时 CGB 的其余寄存器保持只读（DMG 的长度寄存器例外）
- `cgb_sound` 加入下载脚本；7/12 单测通过（01/02/04/06/08/11/12）
- 新增 4 条 CGB 音频单测：PCM 输出、DMG 读 0xFF、当前字节语义

- C6 宿主：Web 端按卡带 header 自动选择 DMG / CGB 机型，状态栏显示机型，文件选择与拖放接受 `.gbc`
- README / ROADMAP / COMPATIBILITY / ADR-0005 同步 CGB 完成状态
- 新增 3 条 `detectModel` 单测

### Fixed 修复

- APU 扫频：补上影子频率副本、trigger 时的溢出检查（shift = 0 不计算）、period = 0 按 8 重装、
  写回新频率后的二次计算；`dmg_sound` 的 `04-sweep` 与 `06-overflow on trigger` 通过
- APU 寄存器读取掩码补上 0xFF15 / 0xFF1F / 0xFF27–0xFF2F，`01-registers` 通过
- APU 断电：清 DAC 与声道内部状态、保留长度计数器、断电时长度寄存器仍可写，
  `08-len ctr during power` 通过
- APU 长度：`NRx4` 长度使能 0→1 且帧序列器处于偶数步时补一次长度时钟
- APU wave RAM：CH3 播放时读回 0xFF、写入忽略（DMG 行为）

### Changed 变更

- 规划 CGB 支持：ADR-0005（CGB-E 基线、双缓冲输出）与 ROADMAP 阶段 7（C0–C6）

- 新增 `dmg_sound` 单测回归（5 项通过）；其余用例依赖 DIV 相位与逐周期 wave RAM 时序，记入已知差异
- 测试 ROM 与 [retrio/gb-test-roms](https://github.com/retrio/gb-test-roms) 逐字节一致（`dmg_sound` 主 ROM md5 已核对）

### 决策

- 范围：只做 DMG，CGB 不做（ADR-0001）
- PPU：模式逐 dot、像素逐行（ADR-0002）
- 启动 ROM：默认跳过，保留可选真实镜像（ADR-0003）
- 时钟：子指令级 tick，每次内存访问推进 4 T-cycle（ADR-0004）
