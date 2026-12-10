import type { Cartridge } from "./device/Cartridge";
import type { Joypad } from "./device/Joypad";
import type { MBC } from "./device/MBC";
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

  readonly wram = new Uint8Array(0x2000);
  readonly hram = new Uint8Array(0x7f);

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
  }

  connectCPU(cpu: CPU): void {
    this.cpu = cpu;
  }

  loadCartridge(cartridge: Cartridge, mbc: MBC): void {
    this.cartridge = cartridge;
    this.mbc = mbc;
  }

  loadBootROM(data: Uint8Array): void {
    if (data.length !== 0x100) {
      throw new Error(`启动 ROM 必须是 256 字节，收到 ${data.length} 字节`);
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
    this.advanceDma(cycles);
    this.mbc?.tick(cycles);
    this.ppu.step(cycles);
    this.timer.step(cycles);
    this.apu.tick(cycles);
  }

  /** 不推进时间的读。 */
  peek(address: number): number {
    const addr = address & 0xffff;

    if (addr < 0x8000) {
      if (this.bootRomEnabled && addr < 0x100 && this.bootRom) return this.bootRom[addr];
      return this.mbc ? this.mbc.read(addr) : 0xff;
    }

    if (addr < 0xa000) return this.ppu.vram[addr - 0x8000];
    if (addr < 0xc000) return this.mbc ? this.mbc.readRAM(addr) : 0xff;
    if (addr < 0xe000) return this.wram[addr - 0xc000];
    if (addr < 0xfe00) return this.wram[addr - 0xe000];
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
      this.ppu.vram[addr - 0x8000] = value;
      return;
    }

    if (addr < 0xc000) {
      if (this.mbc) this.mbc.writeRAM(addr, value);
      return;
    }

    if (addr < 0xe000) {
      this.wram[addr - 0xc000] = value;
      return;
    }

    if (addr < 0xfe00) {
      this.wram[addr - 0xe000] = value;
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
    if (address === 0xff50) {
      this.bootRomEnabled = false;
      return;
    }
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
