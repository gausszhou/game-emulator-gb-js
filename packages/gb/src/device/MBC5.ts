import { MBC } from "./MBC";

/**
 * MBC5：最多 8 MB ROM / 128 KB RAM。
 *
 * 寄存器：
 *   0x0000–0x1FFF  RAM 使能（低 4 位 = 0xA）
 *   0x2000–0x2FFF  ROM bank 低 8 位
 *   0x3000–0x3FFF  ROM bank 第 9 位
 *   0x4000–0x5FFF  RAM bank（低 4 位；带震动的卡带 bit3 是马达，这里忽略）
 *
 * 与 MBC1 不同：0x4000 窗口允许 bank 0，且没有「写 0 变 1」的怪癖。
 */
export class MBC5 extends MBC {
  private ramEnabled = false;
  private romBank = 1;
  private ramBank = 0;

  private get romBankCount(): number {
    return Math.max(1, this.cartridge.rom.length >> 14);
  }

  private get ramBankCount(): number {
    return Math.max(1, this.cartridge.ram.length >> 13);
  }

  read(address: number): number {
    const offset = address & 0x3fff;
    const bank = address < 0x4000 ? 0 : this.romBank % this.romBankCount;
    return this.cartridge.rom[bank * 0x4000 + offset] ?? 0xff;
  }

  write(address: number, value: number): void {
    if (address < 0x2000) {
      this.ramEnabled = (value & 0x0f) === 0x0a;
      return;
    }
    if (address < 0x3000) {
      this.romBank = (this.romBank & 0x100) | (value & 0xff);
      return;
    }
    if (address < 0x4000) {
      this.romBank = (this.romBank & 0xff) | ((value & 0x01) << 8);
      return;
    }
    if (address < 0x6000) {
      this.ramBank = value & 0x0f;
    }
  }

  override readRAM(address: number): number {
    const ram = this.cartridge.ram;
    if (!this.ramEnabled || ram.length === 0) return 0xff;
    const index = (this.ramBank % this.ramBankCount) * 0x2000 + (address & 0x1fff);
    return ram[index] ?? 0xff;
  }

  override writeRAM(address: number, value: number): void {
    const ram = this.cartridge.ram;
    if (!this.ramEnabled || ram.length === 0) return;
    const index = (this.ramBank % this.ramBankCount) * 0x2000 + (address & 0x1fff);
    ram[index] = value;
  }
}
