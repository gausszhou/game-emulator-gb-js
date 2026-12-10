/**
 * MBC3 的实时时钟（RTC）。
 *
 * 5 个寄存器与真机一致：秒 / 分 / 时 / 日低 8 位 / 日高（bit0 日第 9 位、
 * bit6 halt、bit7 进位）。写入后要 `latch()` 才会出现在读取窗口里，
 * 所以这里维护一份锁存副本。
 *
 * 时间基准是 T-cycle：4 194 304 cycle = 1 秒。
 */
const CYCLES_PER_SECOND = 4_194_304;
const SECONDS_PER_DAY = 24 * 60 * 60;
const DAYS_PER_CARRY = 512;

export class RTC {
  seconds = 0;
  minutes = 0;
  hours = 0;
  daysLow = 0;
  /** bit0 = 日第 9 位，bit6 = halt，bit7 = 进位。 */
  dayHigh = 0;

  private cycles = 0;
  private latched = new Uint8Array(5);

  get halted(): boolean {
    return (this.dayHigh & 0x40) !== 0;
  }

  private get days(): number {
    return this.daysLow | ((this.dayHigh & 0x01) << 8);
  }

  private setDays(value: number): void {
    this.daysLow = value & 0xff;
    this.dayHigh = (this.dayHigh & 0xfe) | ((value >> 8) & 0x01);
  }

  /** 把当前时间锁存进读取窗口。 */
  latch(): void {
    this.latched[0] = this.seconds;
    this.latched[1] = this.minutes;
    this.latched[2] = this.hours;
    this.latched[3] = this.daysLow;
    this.latched[4] = this.dayHigh;
  }

  /** 读锁存后的寄存器（index 0–4）。 */
  read(index: number): number {
    return this.latched[index] ?? 0xff;
  }

  /** 写寄存器（index 0–4）；halt 与进位位按真机语义处理。 */
  write(index: number, value: number): void {
    switch (index) {
      case 0:
        this.seconds = value % 60;
        return;
      case 1:
        this.minutes = value % 60;
        return;
      case 2:
        this.hours = value % 24;
        return;
      case 3:
        this.daysLow = value;
        return;
      default:
        // bit7 写 1 清除进位；halt 位保留
        this.dayHigh = value & 0xc1;
        return;
    }
  }

  /** 按 T-cycle 推进；halt 时停表。 */
  tick(cycles: number): void {
    if (this.halted) return;

    this.cycles += cycles;
    while (this.cycles >= CYCLES_PER_SECOND) {
      this.cycles -= CYCLES_PER_SECOND;
      this.addSeconds(1);
    }
  }

  /** 恢复存档时补算停机时间。 */
  addSeconds(count: number): void {
    if (count <= 0) return;

    let total = this.seconds + this.minutes * 60 + this.hours * 3600 + this.days * SECONDS_PER_DAY;
    total += count;

    const days = Math.floor(total / SECONDS_PER_DAY);
    const rest = total % SECONDS_PER_DAY;
    this.seconds = rest % 60;
    this.minutes = Math.floor(rest / 60) % 60;
    this.hours = Math.floor(rest / 3600);
    this.setDays(days);

    if (days >= DAYS_PER_CARRY) {
      this.setDays(days % DAYS_PER_CARRY);
      this.dayHigh |= 0x80; // 进位标志
    }
  }

  /** 导出 5 个寄存器（存档用）。 */
  export(): Uint8Array {
    return Uint8Array.of(this.seconds, this.minutes, this.hours, this.daysLow, this.dayHigh);
  }

  /** 从存档恢复；非法长度时忽略。 */
  import(data: Uint8Array): void {
    if (data.length < 5) return;
    this.seconds = data[0] % 60;
    this.minutes = data[1] % 60;
    this.hours = data[2] % 24;
    this.daysLow = data[3];
    this.dayHigh = data[4] & 0xc1;
    this.cycles = 0;
    this.latch();
  }
}
