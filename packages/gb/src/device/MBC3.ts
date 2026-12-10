import { MBC } from "./MBC";
import { RTC } from "./RTC";
import { decodeSave, encodeSave, restoreRam } from "./save";

/**
 * MBC3：最多 2 MB ROM / 32 KB RAM，可选实时时钟（RTC）。
 *
 * 寄存器：
 *   0x0000–0x1FFF  RAM 与 RTC 使能（低 4 位 = 0xA）
 *   0x2000–0x3FFF  ROM bank（7 位，0 按 1 处理）
 *   0x4000–0x5FFF  0x00–0x03 = RAM bank；0x08–0x0C = RTC 寄存器
 *   0x6000–0x7FFF  写 0x00 再写 0x01 锁存 RTC
 */
export class MBC3 extends MBC {
  private ramEnabled = false;
  private romBank = 1;
  private ramBank = 0;
  private latchArmed = false;
  readonly rtc = new RTC();

  private get romBankCount(): number {
    return Math.max(1, this.cartridge.rom.length >> 14);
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
    if (address < 0x4000) {
      const bank = value & 0x7f;
      this.romBank = bank === 0 ? 1 : bank;
      return;
    }
    if (address < 0x6000) {
      this.ramBank = value;
      return;
    }

    // 0x6000–0x7FFF：先写 0 再写 1 才锁存
    if (value === 0x01 && this.latchArmed) this.rtc.latch();
    this.latchArmed = value === 0x00;
  }

  override readRAM(address: number): number {
    if (!this.ramEnabled) return 0xff;

    if (this.ramBank <= 0x03) {
      const ram = this.cartridge.ram;
      if (ram.length === 0) return 0xff;
      const banks = Math.max(1, ram.length >> 13);
      const index = (this.ramBank % banks) * 0x2000 + (address & 0x1fff);
      return ram[index] ?? 0xff;
    }

    if (this.ramBank >= 0x08 && this.ramBank <= 0x0c) {
      return this.rtc.read(this.ramBank - 0x08);
    }

    return 0xff;
  }

  override writeRAM(address: number, value: number): void {
    if (!this.ramEnabled) return;

    if (this.ramBank <= 0x03) {
      const ram = this.cartridge.ram;
      if (ram.length === 0) return;
      const banks = Math.max(1, ram.length >> 13);
      const index = (this.ramBank % banks) * 0x2000 + (address & 0x1fff);
      ram[index] = value;
      return;
    }

    if (this.ramBank >= 0x08 && this.ramBank <= 0x0c) {
      this.rtc.write(this.ramBank - 0x08, value);
    }
  }

  override tick(cycles: number): void {
    this.rtc.tick(cycles);
  }

  override getSaveData(now = Date.now()): Uint8Array {
    return encodeSave({ ram: this.cartridge.ram, rtc: this.rtc.export(), timestamp: now });
  }

  override setSaveData(data: Uint8Array, now = Date.now()): void {
    const snapshot = decodeSave(data);
    if (!snapshot) throw new Error("存档格式不正确");

    restoreRam(this.cartridge.ram, snapshot.ram);

    if (snapshot.rtc) {
      this.rtc.import(snapshot.rtc);
      // 补算停机期间流逝的时间（halt 时 RTC 本来就不走）
      const elapsed = Math.max(0, Math.floor((now - snapshot.timestamp) / 1000));
      if (elapsed > 0) this.rtc.addSeconds(elapsed);
    }
  }
}
