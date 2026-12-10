import { MBC } from "./MBC";

/**
 * MBC0 / ROM ONLY：没有 bank 切换，32 KB ROM 直接铺满
 * 0x0000–0x7FFF；没有外部 RAM 时 0xA000 起的读恒为 0xFF。
 */
export class MBC0 extends MBC {
  read(address: number): number {
    return this.cartridge.rom[address & 0x7fff] ?? 0xff;
  }

  write(_address: number, _value: number): void {
    // ROM 区不可写；MBC0 没有 bank 寄存器
  }

  override readRAM(address: number): number {
    const ram = this.cartridge.ram;
    if (ram.length === 0) return 0xff;
    return ram[address & 0x1fff] ?? 0xff;
  }

  override writeRAM(address: number, value: number): void {
    const ram = this.cartridge.ram;
    if (ram.length === 0) return;
    ram[address & 0x1fff] = value;
  }
}
