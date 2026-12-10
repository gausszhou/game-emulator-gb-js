import { MBC } from "./MBC";

/**
 * MBC1：最常见的卡带控制器，最多 2 MB ROM、32 KB 外部 RAM。
 *
 * 四个寄存器（按写入地址区分）：
 *   0x0000–0x1FFF  RAM 使能（低 4 位 = 0xA）
 *   0x2000–0x3FFF  ROM bank 低 5 位（写 0 按 1 处理）
 *   0x4000–0x5FFF  bank 高 2 位；模式 1 下同时是 RAM bank
 *   0x6000–0x7FFF  模式：0 = ROM banking，1 = RAM banking
 *
 * 32 KB 的「MBC1」卡带（不少测试 ROM 是这种）没有真正的 bank 切换，
 * 这里统一按 bank 数取模，越界访问落到 0xFF 而不是读出错位的代码。
 */
export class MBC1 extends MBC {
  private ramEnabled = false;
  private romBankLow = 1;
  private bankHigh = 0;
  private mode = 0;

  private get romBankCount(): number {
    return Math.max(1, this.cartridge.rom.length >> 14);
  }

  private get selectedBank(): number {
    const bank = (this.bankHigh << 5) | this.romBankLow;
    return bank % this.romBankCount;
  }

  read(address: number): number {
    const offset = address & 0x3fff;
    const bank = address < 0x4000 ? this.lowerBank() : this.selectedBank;
    return this.cartridge.rom[bank * 0x4000 + offset] ?? 0xff;
  }

  /** 0x0000–0x3FFF 的 bank：模式 1 下会切到高 2 位选择的块。 */
  private lowerBank(): number {
    if (this.mode === 0) return 0;
    return ((this.bankHigh << 5) % this.romBankCount) as number;
  }

  write(address: number, value: number): void {
    if (address < 0x2000) {
      this.ramEnabled = (value & 0x0f) === 0x0a;
      return;
    }
    if (address < 0x4000) {
      const bank = value & 0x1f;
      this.romBankLow = bank === 0 ? 1 : bank;
      return;
    }
    if (address < 0x6000) {
      this.bankHigh = value & 0x03;
      return;
    }
    this.mode = value & 0x01;
  }

  private get ramBank(): number {
    return this.mode === 1 ? this.bankHigh : 0;
  }

  override readRAM(address: number): number {
    const ram = this.cartridge.ram;
    if (!this.ramEnabled || ram.length === 0) return 0xff;
    const index = (this.ramBank * 0x2000 + (address & 0x1fff)) % ram.length;
    return ram[index] ?? 0xff;
  }

  override writeRAM(address: number, value: number): void {
    const ram = this.cartridge.ram;
    if (!this.ramEnabled || ram.length === 0) return;
    const index = (this.ramBank * 0x2000 + (address & 0x1fff)) % ram.length;
    ram[index] = value;
  }
}
