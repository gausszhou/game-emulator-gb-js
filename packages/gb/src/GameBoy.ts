import { Bus } from "./Bus";
import { Cartridge } from "./device/Cartridge";
import { createMBC } from "./device/factory";
import { Joypad } from "./device/Joypad";
import type { MBC } from "./device/MBC";
import { Timer } from "./device/Timer";
import { APU } from "./processor/APU";
import { CPU } from "./processor/CPU";
import { PPU } from "./processor/PPU";
import type { Model } from "./model";

/** 一帧的 T-cycle 总数：154 行 × 456 dot。 */
export const CYCLES_PER_FRAME = 70224;

export interface GameBoyOptions {
  /** 硬件机型，默认 DMG。CGB 机型才能运行 0xC0 卡带。 */
  model?: Model;
}

/**
 * Game Boy 顶层编排：驱动 CPU 与周边芯片同步运行。
 *
 * 本类不依赖任何 DOM API，可以在 Node 中直接实例化（单元测试与 CI 不加载
 * 浏览器环境）。屏幕绘制、键盘与音频输出由宿主应用（apps/web）负责。
 */
export class GameBoy {
  readonly ppu: PPU;
  readonly apu: APU;
  readonly timer: Timer;
  readonly joypad: Joypad;
  readonly bus: Bus;
  readonly cpu: CPU;

  cartridge: Cartridge | null = null;
  mbc: MBC | null = null;
  /** 硬件机型。 */
  readonly model: Model;
  /** 自上一帧以来累计的 T-cycle，用于固定步长推进。 */
  cycles = 0;

  constructor(options: GameBoyOptions = {}) {
    this.model = options.model ?? "dmg";
    this.ppu = new PPU();
    this.ppu.cgb = this.model === "cgb";
    this.apu = new APU();
    this.apu.cgb = this.model === "cgb";
    this.timer = new Timer();
    this.joypad = new Joypad();
    this.bus = new Bus(this.ppu, this.apu, this.timer, this.joypad);
    this.bus.model = this.model;
    this.cpu = new CPU(this.bus);
    this.bus.connectCPU(this.cpu);

    // 芯片通过回调请求中断，避免 PPU / Timer 反向依赖 Bus
    this.ppu.onInterrupt = (bit) => this.bus.requestInterrupt(bit);
    this.timer.onInterrupt = (bit) => this.bus.requestInterrupt(bit);
    this.joypad.onInterrupt = (bit) => this.bus.requestInterrupt(bit);

    this.reset();
  }

  /**
   * 装载卡带并复位机器。
   *
   * DMG 机型拒绝 0xC0 卡带；CGB 机型按 header 决定进入 CGB 模式还是兼容模式（ADR-0005）。
   */
  loadROM(data: Uint8Array): void {
    const cartridge = new Cartridge(data);
    if (cartridge.isColorOnly && this.model === "dmg") {
      throw new Error('这是 CGB 专用卡带（标志 0xC0），DMG 机型无法运行；请用 model: "cgb"');
    }

    this.cartridge = cartridge;
    this.mbc = createMBC(cartridge);
    this.bus.loadCartridge(cartridge, this.mbc);
    this.reset();
  }

  /**
   * 装载用户自备的启动 ROM：DMG 为 256 字节，CGB 为 0x900 字节。
   *
   * 默认不加载：跳过时 CPU 直接置为 boot 结束态（ADR-0003）。
   */
  loadBootROM(data: Uint8Array): void {
    this.bus.loadBootROM(data);
    this.reset();
  }

  reset(): void {
    this.cpu.reset();
    this.ppu.reset();
    this.apu.reset();
    this.timer.reset();
    this.joypad.reset();
    this.bus.reset();
    this.bus.cgbMode = this.model === "cgb" && (this.cartridge?.isColorOnly ?? false);
    this.ppu.cgbMode = this.bus.cgbMode;
    this.cycles = 0;
  }

  /**
   * 导出存档快照（卡带 RAM + RTC + 时间戳）。
   *
   * 没有卡带时返回 null；存档格式见 `device/save.ts`。
   */
  getSaveData(now = Date.now()): Uint8Array | null {
    return this.mbc ? this.mbc.getSaveData(now) : null;
  }

  /** 导出电池 RAM（`.sav` 文件的内容）；没有卡带时返回 null。 */
  exportSaveRam(): Uint8Array | null {
    return this.mbc ? this.mbc.getBatteryRam().slice() : null;
  }

  /** 导入 `.sav` 的电池 RAM；数据长度不匹配时按较小者拷贝。 */
  importSaveRam(data: Uint8Array): void {
    if (!this.mbc) throw new Error("还没有插入卡带");
    this.mbc.setBatteryRam(data);
  }

  /** 恢复存档快照；格式不对会抛错，由宿主决定怎么提示。 */
  setSaveData(data: Uint8Array, now = Date.now()): void {
    if (!this.mbc) throw new Error("还没有插入卡带");
    this.mbc.setSaveData(data, now);
  }

  /** 当前帧的色号缓冲：160×144，取值 0–3，由宿主查表转成颜色。 */
  /** 串口输出（字节）对应的文本；测试 ROM 用它报告结果。 */
  get serialText(): string {
    let text = "";
    for (const byte of this.bus.serialBytes) text += String.fromCharCode(byte & 0xff);
    return text;
  }

  get frameBuffer(): Uint8Array {
    return this.ppu.frameBuffer;
  }

  /** CGB 模式的 BGR555 颜色缓冲；DMG 模式下内容无意义。 */
  get rgbBuffer(): Uint16Array {
    return this.ppu.rgbBuffer;
  }

  /** 当前卡带是否以 CGB 模式运行。 */
  get cgbMode(): boolean {
    return this.bus.cgbMode;
  }

  /**
   * 跑一帧：推进到 PPU 的帧边界（LY 从 153 绕回 0），即 VBlank 结束。
   *
   * 正常情况下一帧正好 70224 T-cycle；但帧边界由 PPU 决定，CPU 只会在指令
   * 边界上停下，所以实际消耗可能比 70224 多出不到一条指令的时间。
   *
   * 关屏时 PPU 不再产生帧边界，退回固定步长。
   */
  runFrame(): void {
    const start = this.bus.cycles;

    this.ppu.clearFrameFlag();
    while (!this.ppu.frameReady) {
      if (!this.ppu.lcdEnabled) {
        // 中途关屏：按固定步长补齐这一帧
        while (this.bus.cycles - start < CYCLES_PER_FRAME) this.stepCPU();
        break;
      }

      this.stepCPU();

      if (this.bus.cycles - start > CYCLES_PER_FRAME * 3) {
        throw new Error("PPU 在两帧时间内没有产生帧边界");
      }
    }

    this.cycles = this.bus.cycles - start;
  }

  private stepCPU(): void {
    const elapsed = this.cpu.step();
    if (elapsed <= 0) {
      throw new Error("CPU 没有推进时间，模拟器状态已经不一致");
    }
  }
}
