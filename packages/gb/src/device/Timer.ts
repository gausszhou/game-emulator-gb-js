/** TAC 的低两位选择内部计数器的哪一位作为 TIMA 的时钟（单位：T-cycle）。 */
const CLOCK_BITS = [9, 3, 5, 7] as const;

/**
 * 定时器：DIV / TIMA / TMA / TAC。
 *
 * 采用真机的边沿模型：TIMA 在所选内部位的**下降沿**自增；写 DIV 会清零计数器
 * 并可能制造一次额外下降沿；TIMA 溢出后先停在 0，过 4 个 T-cycle 才重装 TMA
 * 并请求中断（这期间写 TIMA 会取消重装）。
 *
 * 这两个行为都会被真实游戏用到：读 DIV 做伪随机、在中断里写 TIMA。
 */
export class Timer {
  /** 16 位内部计数器；DIV 是它的高 8 位。 */
  private counter = 0xab00;

  tima = 0;
  tma = 0;
  tac = 0xf8;

  /** 由 GameBoy 接到 Bus.requestInterrupt。 */
  onInterrupt: (bit: number) => void = () => {};

  /** 溢出后还要等几个 T-cycle 才重装。 */
  private reloadDelay = 0;

  reset(): void {
    // 跳过启动 ROM 后的 DIV 应为 0xAB（Pan Docs 的后置状态表）
    this.counter = 0xab00;
    this.tima = 0;
    this.tma = 0;
    this.tac = 0xf8;
    this.reloadDelay = 0;
  }

  step(cycles: number): void {
    // 先让已经排队的重装到期（溢出后 4 个 T-cycle）
    const reloaded = this.expireReload(cycles);

    const old = this.counter;
    const end = old + cycles;
    this.counter = end & 0xffff;

    // 重装发生的这一步不再计数：延迟期间的边沿在真机上会被丢弃，
    // 而 4 T-cycle 的步长不足以区分「同一周期重装」与「紧接着的边沿」。
    if (reloaded) return;

    if ((this.tac & 0x04) === 0) return;

    const bit = CLOCK_BITS[this.tac & 0x03];
    const period = 1 << (bit + 1);
    // 选定位的下降沿发生在计数器到达 period 的整数倍时
    const edges = Math.floor(end / period) - Math.floor(old / period);
    if (edges > 0) this.incrementTima(edges);
  }

  /** DIV 寄存器值：内部计数器的高 8 位。 */
  get div(): number {
    return (this.counter >> 8) & 0xff;
  }

  read(address: number): number {
    switch (address) {
      case 0xff04:
        return this.div;
      case 0xff05:
        return this.tima;
      case 0xff06:
        return this.tma;
      case 0xff07:
        return this.tac | 0xf8;
      default:
        return 0xff;
    }
  }

  write(address: number, value: number): void {
    switch (address) {
      case 0xff04:
        this.resetDivider();
        break;
      case 0xff05:
        this.tima = value;
        // 溢出延迟期间写 TIMA 会取消重装，也不产生中断
        this.reloadDelay = 0;
        break;
      case 0xff06:
        this.tma = value;
        break;
      case 0xff07:
        this.tac = value & 0x07;
        break;
      default:
        break;
    }
  }

  /**
   * 写 DIV：计数器清零。若所选位之前为 1，清零本身构成一次下降沿，
   * 会让 TIMA 额外加一。
   */
  private resetDivider(): void {
    const bit = CLOCK_BITS[this.tac & 0x03];
    const wasHigh = ((this.counter >> bit) & 1) === 1;
    this.counter = 0;

    if ((this.tac & 0x04) !== 0 && wasHigh) this.incrementTima(1);
  }

  private incrementTima(edges: number): void {
    if (this.reloadDelay > 0) return; // 溢出后的延迟期间不再计数

    const total = this.tima + edges;
    if (total <= 0xff) {
      this.tima = total;
      return;
    }

    // 溢出：TIMA 先停在 0，4 个 T-cycle 后才重装并请求中断
    this.tima = 0;
    this.reloadDelay = 4;
  }

  private expireReload(cycles: number): boolean {
    if (this.reloadDelay === 0) return false;

    this.reloadDelay -= cycles;
    if (this.reloadDelay > 0) return false;

    this.reloadDelay = 0;
    this.tima = this.tma;
    this.onInterrupt(2);
    return true;
  }
}
