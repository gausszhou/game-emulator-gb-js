import type { Cartridge } from "./Cartridge";

/**
 * MBC（Memory Bank Controller）抽象。
 *
 * 卡带把 ROM 的若干 16 KB 块映射进 CPU 的 0x0000–0x7FFF，
 * 并在需要时把外部 RAM 映射进 0xA000–0xBFFF。
 */
export abstract class MBC {
  readonly cartridge: Cartridge;

  constructor(cartridge: Cartridge) {
    this.cartridge = cartridge;
  }

  /** 读 0x0000–0x7FFF 的 ROM 窗口。 */
  abstract read(address: number): number;

  /** 写 0x0000–0x7FFF：对 MBC 是 bank 寄存器，对 ROM 则被忽略。 */
  abstract write(address: number, value: number): void;

  /** 读 0xA000–0xBFFF 的外部 RAM。 */
  readRAM(_address: number): number {
    return 0xff;
  }

  /** 写 0xA000–0xBFFF 的外部 RAM。 */
  writeRAM(_address: number, _value: number): void {
    // 默认没有外部 RAM
  }
}
