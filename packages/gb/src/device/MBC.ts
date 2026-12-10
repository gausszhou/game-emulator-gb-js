import type { Cartridge } from "./Cartridge";
import { decodeSave, encodeSave, restoreRam } from "./save";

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

  /** 按 T-cycle 推进卡带内部时钟（MBC3 RTC 用）。 */
  tick(_cycles: number): void {
    // 默认没有时钟
  }

  /** 存档快照；默认只有外部 RAM。 */
  getSaveData(now = Date.now()): Uint8Array {
    return encodeSave({ ram: this.cartridge.ram, rtc: null, timestamp: now });
  }

  /** 电池 RAM 的原始字节，供 `.sav` 导出。 */
  getBatteryRam(): Uint8Array {
    return this.cartridge.ram;
  }

  /** 从 `.sav` 导入电池 RAM；长度不匹配时按较小者拷贝。 */
  setBatteryRam(data: Uint8Array): void {
    restoreRam(this.cartridge.ram, data);
  }

  /** 从快照恢复；默认只恢复外部 RAM。 */
  setSaveData(data: Uint8Array, _now = Date.now()): void {
    const snapshot = decodeSave(data);
    if (!snapshot) throw new Error("存档格式不正确");
    restoreRam(this.cartridge.ram, snapshot.ram);
  }
}
