import type { Cartridge } from "./device/Cartridge";
import type { Joypad } from "./device/Joypad";
import type { MBC } from "./device/MBC";
import type { Model } from "./model";
import type { Timer } from "./device/Timer";
import type { APU } from "./processor/APU";
import type { CPU } from "./processor/CPU";
import type { PPU } from "./processor/PPU";

/** HRAM（0xFF80–0xFFFE）与 IE（0xFFFF）在 OAM DMA 期间仍可访问。 */
function isHram(address: number): boolean {
  const addr = address & 0xffff;
  return addr >= 0xff80;
}

/**
 * 总线（MMU）：把 LR35902 的 16 位地址空间分发到实际硬件。
 *
 *   0x0000–0x7FFF  卡带 ROM（boot ROM 启用时 0x0000–0x00FF 由它覆盖）
 *   0x8000–0x9FFF  VRAM
 *   0xA000–0xBFFF  卡带外部 RAM
 *   0xC000–0xDFFF  WRAM
 *   0xE000–0xFDFF  WRAM 镜像
 *   0xFE00–0xFE9F  OAM
 *   0xFEA0–0xFEFF  未映射（读 0xFF）
 *   0xFF00–0xFF7F  I/O
 *   0xFF80–0xFFFE  HRAM
 *   0xFFFF         IE
 *
 * 每次公开的 read / write 都会推进 4 T-cycle（ADR-0004）；`peek` / `poke`
 * 是不推进时间的直接访问，供 DMA 与测试使用。
 */
export class Bus {
  readonly ppu: PPU;
  readonly apu: APU;
  readonly timer: Timer;
  readonly joypad: Joypad;

  /** 8 个 4 KB bank：CGB 用满，DMG 只用前两个。 */
  readonly wram = new Uint8Array(0x8000);
  readonly hram = new Uint8Array(0x7f);

  /** 硬件机型，由 GameBoy 在构造时设置。 */
  model: Model = "dmg";
  /** 当前卡带是否以 CGB 模式运行（0xC0 卡带 + CGB 机型）。 */
  cgbMode = false;

  /** CGB 的 WRAM bank（1–7）；写 0 会映射为 1。 */
  svbk = 1;
  /** KEY0（0xFF4C）：bit7 = DMG 兼容模式。 */
  key0 = 0;
  /** KEY1（0xFF4D）bit0：切换双速的预备位。 */
  key1 = 0;
  /** STOP 切换双速时的 CPU 暂停剩余 T-cycle（2050 M-cycle = 8200 T-cycle）。 */
  speedSwitchCycles = 0;
  /** 双速下 CPU 与硬件时钟的余数（硬件每 2 个 CPU 周期走 1 个）。 */
  private speedRemainder = 0;
  /** KEY1 bit7：当前是否处于双速模式。 */
  doubleSpeed = false;
  /** HDMA 源地址（0xFF51 / 0xFF52）。 */
  hdmaSource = 0;
  /** HDMA 目标地址（0xFF53 / 0xFF54）。 */
  hdmaDest = 0;
  /** HDMA 剩余块数（0xFF55），1 块 = 16 字节。 */
  hdmaLength = 0;
  hdmaActive = false;
  /** GDMA 期间 CPU 的剩余暂停 T-cycle。 */
  vdmaPauseCycles = 0;
  /** PCM12 / PCM34：声道采样快照，C0 先置 0。 */
  pcm12 = 0;
  pcm34 = 0;
  /** FF72–FF75 未文档化寄存器。 */
  private io72 = 0;
  private io73 = 0;
  private io74 = 0;
  private io75 = 0;

  cartridge: Cartridge | null = null;
  mbc: MBC | null = null;

  bootRom: Uint8Array | null = null;
  bootRomEnabled = false;

  interruptEnable = 0;
  interruptFlag = 0;
  dmaSource = 0;

  /** OAM DMA 进行中：640 T-cycle（160 字节 × 4），期间 CPU 只能碰 HRAM。 */
  dmaActive = false;
  private dmaElapsed = 0;

  /** 串口：0xFF01 数据、0xFF02 控制。测试 ROM 用它输出结果。 */
  serialData = 0;
  serialControl = 0x7e;
  readonly serialBytes: number[] = [];

  /** 单调递增的 T-cycle 计数，CPU 用它算单条指令周期。 */
  cycles = 0;

  private cpu: CPU | null = null;

  constructor(ppu: PPU, apu: APU, timer: Timer, joypad: Joypad) {
    this.ppu = ppu;
    this.apu = apu;
    this.timer = timer;
    this.joypad = joypad;
    // HDMA 在每行进入 HBlank 时搬一块
    this.ppu.onHBlank = () => this.hdmaHBlank();
  }

  connectCPU(cpu: CPU): void {
    this.cpu = cpu;
  }

  loadCartridge(cartridge: Cartridge, mbc: MBC): void {
    this.cartridge = cartridge;
    this.mbc = mbc;
    this.cgbMode = this.model === "cgb" && cartridge.isColorOnly;
    this.ppu.cgbMode = this.cgbMode;
    this.key0 = this.cgbMode ? 0x00 : this.model === "cgb" ? 0x80 : 0x00;
  }

  loadBootROM(data: Uint8Array): void {
    if (data.length !== 0x100 && data.length !== 0x900) {
      throw new Error(`启动 ROM 必须是 256 或 0x900 字节，收到 ${data.length} 字节`);
    }
    this.bootRom = data;
    this.bootRomEnabled = true;
  }

  reset(): void {
    this.wram.fill(0);
    this.hram.fill(0);
    this.interruptEnable = 0;
    // 后置状态的 IF 读到 0xE1，即 VBlank 标志已置位
    this.interruptFlag = 0x01;
    this.dmaSource = 0;
    this.dmaActive = false;
    this.dmaElapsed = 0;
    this.serialData = 0;
    this.serialControl = 0x7e;
    this.serialBytes.length = 0;
    this.cycles = 0;
    this.svbk = 1;
    // 卡带标志决定兼容位：0xC0 → CGB 模式，其余（含 0x80）→ 兼容模式
    this.cgbMode = this.model === "cgb" && (this.cartridge?.isColorOnly ?? false);
    this.key0 = this.model === "cgb" ? (this.cgbMode ? 0x00 : 0x80) : 0x00;
    this.key1 = 0;
    this.doubleSpeed = false;
    this.speedSwitchCycles = 0;
    this.speedRemainder = 0;
    this.hdmaSource = 0;
    this.hdmaDest = 0;
    this.hdmaLength = 0;
    this.hdmaActive = false;
    this.vdmaPauseCycles = 0;
    this.pcm12 = 0;
    this.pcm34 = 0;
    this.io72 = 0;
    this.io73 = 0;
    this.io74 = 0;
    this.io75 = 0;
  }

  /** 请求中断：bit 0 VBlank、1 STAT、2 Timer、3 Serial、4 Joypad。 */
  requestInterrupt(bit: number): void {
    this.interruptFlag = (this.interruptFlag | (1 << bit)) & 0x1f;
  }

  read(address: number): number {
    // OAM DMA 期间只有 HRAM（与 IE）可访问，其余读到 0xFF
    if (this.dmaActive && !isHram(address)) {
      this.tick(4);
      return 0xff;
    }

    const addr = address & 0xffff;
    if (addr >= 0x8000 && addr <= 0x9fff && this.ppu.vramBlocked) {
      this.tick(4);
      return 0xff;
    }
    if (addr >= 0xfe00 && addr <= 0xfe9f && this.ppu.oamBlocked) {
      this.tick(4);
      return 0xff;
    }

    const value = this.peek(address);
    this.tick(4);
    return value;
  }

  write(address: number, value: number): void {
    if (this.dmaActive && !isHram(address)) {
      this.tick(4);
      return;
    }

    const addr = address & 0xffff;
    if (addr >= 0x8000 && addr <= 0x9fff && this.ppu.vramBlocked) {
      this.tick(4);
      return;
    }
    if (addr >= 0xfe00 && addr <= 0xfe9f && this.ppu.oamBlocked) {
      this.tick(4);
      return;
    }

    this.poke(address, value);
    this.tick(4);
  }

  tick(cycles: number): void {
    this.cycles += cycles;
    // OAM DMA 在双速下也「快一倍」：按 CPU 周期计时，实时耗时自然减半
    this.advanceDma(cycles);

    let hardwareCycles = cycles;
    if (this.doubleSpeed) {
      const total = cycles + this.speedRemainder;
      hardwareCycles = total >> 1;
      this.speedRemainder = total & 1;
    }

    this.mbc?.tick(hardwareCycles);
    this.ppu.step(hardwareCycles);
    this.timer.step(hardwareCycles);
    this.apu.tick(hardwareCycles);
  }

  /**
   * STOP 触发双速切换：只有 CGB 模式且 KEY1 bit0 已置位时生效。
   *
   * 切换后 CPU 暂停 8200 T-cycle（2050 M-cycle），由 CPU 的暂停分支倒计时。
   */
  requestSpeedSwitch(): boolean {
    if (!this.cgbMode || (this.key1 & 0x01) === 0) return false;
    this.key1 = 0;
    this.doubleSpeed = !this.doubleSpeed;
    this.speedRemainder = 0;
    this.speedSwitchCycles = 8200;
    return true;
  }

  /** 不推进时间的读。 */
  peek(address: number): number {
    const addr = address & 0xffff;

    if (addr < 0x8000) {
      if (this.bootRomEnabled && this.bootRom) {
        // DMG：256 字节线性映射；CGB：0x0000–0x00FF + 0x0200–0x08FF，
        // 中间 0x0100–0x01FF 留给卡带 header（CGB boot ROM 要从这里读 header）。
        if (addr < 0x100) return this.bootRom[addr];
        if (this.bootRom.length === 0x900 && addr >= 0x200 && addr < 0x900) {
          return this.bootRom[addr];
        }
      }
      return this.mbc ? this.mbc.read(addr) : 0xff;
    }

    if (addr < 0xa000) return this.ppu.readVram(addr - 0x8000);
    if (addr < 0xc000) return this.mbc ? this.mbc.readRAM(addr) : 0xff;
    if (addr < 0xe000) return this.readWram(addr);
    if (addr < 0xfe00) return this.readWram(addr - 0x2000);
    if (addr < 0xfea0) return this.ppu.oam[addr - 0xfe00];
    if (addr < 0xff00) return 0xff;
    if (addr < 0xff80) return this.readIO(addr);
    if (addr < 0xffff) return this.hram[addr - 0xff80];

    return this.interruptEnable;
  }

  /** 不推进时间的写。 */
  poke(address: number, value: number): void {
    const addr = address & 0xffff;

    if (addr < 0x8000) {
      if (this.mbc) this.mbc.write(addr, value);
      return;
    }

    if (addr < 0xa000) {
      this.ppu.writeVram(addr - 0x8000, value);
      return;
    }

    if (addr < 0xc000) {
      if (this.mbc) this.mbc.writeRAM(addr, value);
      return;
    }

    if (addr < 0xe000) {
      this.writeWram(addr, value);
      return;
    }

    if (addr < 0xfe00) {
      this.writeWram(addr - 0x2000, value);
      return;
    }

    if (addr < 0xfea0) {
      this.ppu.oam[addr - 0xfe00] = value;
      return;
    }

    if (addr < 0xff00) return;
    if (addr < 0xff80) {
      this.writeIO(addr, value);
      return;
    }
    if (addr < 0xffff) {
      this.hram[addr - 0xff80] = value;
      return;
    }

    this.interruptEnable = value;
  }

  private readIO(address: number): number {
    if (address === 0xff00) return this.joypad.read();
    // Serial（0xFF01 / 0xFF02）：没有联机线，但要把写出的字节收集起来
    if (address === 0xff01) return this.serialData;
    if (address === 0xff02) return this.serialControl | 0x7e;
    if (address >= 0xff04 && address <= 0xff07) return this.timer.read(address);
    if (address === 0xff0f) return this.interruptFlag | 0xe0;
    if (address >= 0xff10 && address <= 0xff3f) return this.apu.readRegister(address);
    // 0xFF46 落在 PPU 寄存器区间里，必须先于区间判断
    if (address === 0xff46) return this.dmaSource;
    if (address >= 0xff40 && address <= 0xff4b) return this.ppu.readRegister(address);
    if (address === 0xff4c) return this.model === "cgb" ? this.key0 : 0xff;
    if (address === 0xff4d) return this.readKey1();
    if (address === 0xff4f) return this.ppu.readVramBank();
    if (address >= 0xff51 && address <= 0xff55) return this.readHdma(address);
    if (address >= 0xff68 && address <= 0xff6c) return this.ppu.readRegister(address);
    if (address === 0xff70) return this.readSvbk();
    if (address === 0xff72) return this.model === "cgb" ? this.io72 : 0xff;
    if (address === 0xff73) return this.model === "cgb" ? this.io73 : 0xff;
    if (address === 0xff74) return this.cgbMode ? this.io74 : 0xff;
    if (address === 0xff75) return this.model === "cgb" ? this.io75 | 0x8f : 0xff;
    if (address === 0xff76) return this.cgbMode ? this.pcm12 : 0xff;
    if (address === 0xff77) return this.cgbMode ? this.pcm34 : 0xff;
    if (address === 0xff50) return this.bootRomEnabled ? 0x00 : 0x01;
    return 0xff;
  }

  private writeIO(address: number, value: number): void {
    if (address === 0xff00) {
      this.joypad.write(value);
      return;
    }
    if (address === 0xff01) {
      this.serialData = value & 0xff;
      return;
    }
    if (address === 0xff02) {
      this.serialControl = value & 0xff;
      // bit7 置位 = 发起一次传输：立刻「完成」，把数据交给宿主
      if ((value & 0x80) !== 0) {
        this.serialBytes.push(this.serialData);
        this.serialData = 0xff;
        this.serialControl &= 0x7f;
        this.requestInterrupt(3);
      }
      return;
    }
    if (address >= 0xff04 && address <= 0xff07) {
      this.timer.write(address, value);
      return;
    }
    if (address === 0xff0f) {
      this.interruptFlag = value & 0x1f;
      return;
    }
    if (address >= 0xff10 && address <= 0xff3f) {
      this.apu.writeRegister(address, value);
      return;
    }
    // 0xFF46 落在 PPU 寄存器区间里，必须先于区间判断
    if (address === 0xff46) {
      this.startOamDma(value);
      return;
    }
    if (address >= 0xff40 && address <= 0xff4b) {
      this.ppu.writeRegister(address, value);
      return;
    }
    if (address === 0xff4c) {
      if (this.model === "cgb") this.key0 = value;
      return;
    }
    if (address === 0xff4d) {
      if (this.cgbMode) this.key1 = value & 0x01;
      return;
    }
    if (address === 0xff4f) {
      this.ppu.writeVramBank(value);
      return;
    }
    if (address >= 0xff51 && address <= 0xff55) {
      this.writeHdma(address, value);
      return;
    }
    if (address >= 0xff68 && address <= 0xff6c) {
      this.ppu.writeRegister(address, value);
      return;
    }
    if (address === 0xff70) {
      if (this.cgbMode) this.svbk = (value & 0x07) || 1;
      return;
    }
    if (address === 0xff72) {
      if (this.model === "cgb") this.io72 = value;
      return;
    }
    if (address === 0xff73) {
      if (this.model === "cgb") this.io73 = value;
      return;
    }
    if (address === 0xff74) {
      if (this.cgbMode) this.io74 = value;
      return;
    }
    if (address === 0xff75) {
      if (this.model === "cgb") this.io75 = value & 0x70;
      return;
    }
    if (address === 0xff76 || address === 0xff77) return; // PCM 只读
    if (address === 0xff50) {
      this.bootRomEnabled = false;
      return;
    }
  }

  /** 0xC000–0xDFFF 与 0xE000–0xFDFF 镜像的 WRAM 读。 */
  private readWram(address: number): number {
    if (address < 0xd000) return this.wram[address - 0xc000];
    const bank = this.model === "cgb" ? this.svbk : 1;
    return this.wram[bank * 0x1000 + (address - 0xd000)];
  }

  private writeWram(address: number, value: number): void {
    if (address < 0xd000) {
      this.wram[address - 0xc000] = value;
      return;
    }
    const bank = this.model === "cgb" ? this.svbk : 1;
    this.wram[bank * 0x1000 + (address - 0xd000)] = value;
  }

  private readKey1(): number {
    if (!this.cgbMode) return 0xff;
    return 0x7e | (this.doubleSpeed ? 0x80 : 0x00) | (this.key1 & 0x01);
  }

  private readSvbk(): number {
    if (!this.cgbMode) return 0xff;
    return 0xf8 | this.svbk;
  }

  /** FF51–FF54 只写；FF55 读回传输状态。 */
  private readHdma(address: number): number {
    if (!this.cgbMode) return 0xff;
    if (address !== 0xff55) return 0xff;
    return (this.hdmaActive ? 0x00 : 0x80) | ((this.hdmaLength - 1) & 0x7f);
  }

  private writeHdma(address: number, value: number): void {
    if (!this.cgbMode) return;
    switch (address) {
      case 0xff51:
        this.hdmaSource = (value << 8) | (this.hdmaSource & 0x00ff);
        break;
      case 0xff52:
        this.hdmaSource = (this.hdmaSource & 0xff00) | (value & 0xf0);
        break;
      case 0xff53:
        this.hdmaDest = ((value & 0x1f) << 8) | (this.hdmaDest & 0x00ff);
        break;
      case 0xff54:
        this.hdmaDest = (this.hdmaDest & 0xff00) | (value & 0xf0);
        break;
      default:
        this.startVdma(value);
        break;
    }
  }

  /** 写 FF55：启动 GDMA / HDMA，或在 HDMA 进行中取消。 */
  private startVdma(value: number): void {
    // 进行中的 HDMA：写 bit7 = 0 表示取消，剩余块数保留
    if (this.hdmaActive && (value & 0x80) === 0) {
      this.hdmaActive = false;
      return;
    }

    const blocks = (value & 0x7f) + 1;
    this.hdmaLength = blocks;

    if ((value & 0x80) === 0) {
      // GDMA：一次搬完，CPU 按每块 8 µs 暂停
      this.hdmaActive = true;
      while (this.hdmaLength > 0) this.vdmaCopyBlock();
      this.hdmaActive = false;
      this.vdmaPauseCycles = blocks * (this.doubleSpeed ? 64 : 32);
      return;
    }

    this.hdmaActive = true;
    // HBlank 中启动立即搬一块；LCD 关闭时也先搬一块
    if (this.ppu.mode === 0 || !this.ppu.lcdEnabled) this.vdmaCopyBlock();
  }

  /** PPU 进入 HBlank 时调用：搬一块（16 字节）。 */
  private hdmaHBlank(): void {
    if (!this.hdmaActive || !this.ppu.lcdEnabled) return;
    this.vdmaCopyBlock();
  }

  /** 搬一块 16 字节；目标超出 0x9FFF 时中止。 */
  private vdmaCopyBlock(): void {
    if (this.hdmaLength === 0) return;
    if (this.hdmaDest > 0x1ff0) {
      this.hdmaActive = false;
      return;
    }

    const source = this.hdmaSource & 0xfff0;
    const dest = 0x8000 + (this.hdmaDest & 0x1ff0);
    for (let index = 0; index < 16; index++) {
      // 数据写入拷贝时 VBK 选中的 bank
      this.ppu.writeVram(dest + index - 0x8000, this.peek(source + index));
    }

    this.hdmaSource = (this.hdmaSource + 16) & 0xffff;
    this.hdmaDest += 16;
    this.hdmaLength -= 1;
    if (this.hdmaLength === 0) this.hdmaActive = false;
  }

  /**
   * OAM DMA：把 source << 8 起的 160 字节搬进 OAM。
   *
   * 真机要 160 机器周期（640 T-cycle），每 4 cycle 搬一个字节；
   * 期间 CPU 只能访问 HRAM，其余读写被挡住（本类的 read / write）。
   */
  private startOamDma(source: number): void {
    this.dmaSource = source & 0xff;
    this.dmaActive = true;
    this.dmaElapsed = 0;
  }

  /** 按 T-cycle 推进 DMA：每满 4 cycle 拷一个字节。 */
  private advanceDma(cycles: number): void {
    if (!this.dmaActive) return;

    let remaining = cycles;
    while (remaining > 0 && this.dmaActive) {
      const step = Math.min(remaining, 4 - (this.dmaElapsed % 4));
      this.dmaElapsed += step;
      remaining -= step;

      if (this.dmaElapsed % 4 === 0) {
        const index = this.dmaElapsed / 4 - 1;
        this.ppu.oam[index] = this.peek(((this.dmaSource << 8) + index) & 0xffff);
        if (this.dmaElapsed >= 640) this.dmaActive = false;
      }
    }
  }

  /** CPU 供 OAM DMA 扣周期用的入口，M3 接入。 */
  get connectedCPU(): CPU | null {
    return this.cpu;
  }
}
