import { MBC } from "./MBC";
import { decodeSave, encodeSave, restoreRam } from "./save";

/**
 * MBC2：内置 512×4 位 RAM（不在卡带外部 RAM 里），最多 256 KB ROM。
 *
 * 寄存器与其它 MBC 不同：写 0x0000–0x3FFF 时用地址的 bit8 区分——
 * bit8 = 0 是 RAM 使能，bit8 = 1 是 ROM bank。RAM 只有 4 位宽，
 * 读出的高 4 位恒为 1。
 */
export class MBC2 extends MBC {
  private ramEnabled = false;
  private romBank = 1;
  /** 512 个半字节，按字节存低 4 位。 */
  private readonly internalRam = new Uint8Array(512);

  private get romBankCount(): number {
    return Math.max(1, this.cartridge.rom.length >> 14);
  }

  read(address: number): number {
    const offset = address & 0x3fff;
    const bank = address < 0x4000 ? 0 : this.romBank % this.romBankCount;
    return this.cartridge.rom[bank * 0x4000 + offset] ?? 0xff;
  }

  write(address: number, value: number): void {
    if (address >= 0x4000) return;

    if ((address & 0x0100) === 0) {
      this.ramEnabled = (value & 0x0f) === 0x0a;
      return;
    }

    const bank = value & 0x0f;
    this.romBank = bank === 0 ? 1 : bank;
  }

  override readRAM(address: number): number {
    if (!this.ramEnabled) return 0xff;
    return (this.internalRam[address & 0x1ff] ?? 0) | 0xf0;
  }

  override writeRAM(address: number, value: number): void {
    if (!this.ramEnabled) return;
    this.internalRam[address & 0x1ff] = value & 0x0f;
  }

  override getBatteryRam(): Uint8Array {
    return this.internalRam;
  }

  override setBatteryRam(data: Uint8Array): void {
    restoreRam(this.internalRam, data);
  }

  override getSaveData(now = Date.now()): Uint8Array {
    return encodeSave({ ram: this.internalRam, rtc: null, timestamp: now });
  }

  override setSaveData(data: Uint8Array): void {
    const snapshot = decodeSave(data);
    if (!snapshot) throw new Error("存档格式不正确");
    restoreRam(this.internalRam, snapshot.ram);
  }
}
