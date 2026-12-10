/**
 * 按键：P1（0xFF00）的两个选择线。
 *
 * `state` 的位为 1 表示按下，位序与宿主键盘映射共用；读 P1 时把对应组
 * 的低四位取反（硬件是低电平有效）。
 */
export const BUTTON = {
  A: 1 << 0,
  B: 1 << 1,
  SELECT: 1 << 2,
  START: 1 << 3,
  RIGHT: 1 << 4,
  LEFT: 1 << 5,
  UP: 1 << 6,
  DOWN: 1 << 7,
} as const;

export const BUTTON_LABELS: Readonly<Record<number, string>> = {
  [BUTTON.A]: "A",
  [BUTTON.B]: "B",
  [BUTTON.SELECT]: "SELECT",
  [BUTTON.START]: "START",
  [BUTTON.RIGHT]: "RIGHT",
  [BUTTON.LEFT]: "LEFT",
  [BUTTON.UP]: "UP",
  [BUTTON.DOWN]: "DOWN",
};

export class Joypad {
  /** 选择位：bit4 = 方向键组，bit5 = 动作键组；1 表示未选中。后置状态为两组都选中。 */
  private select = 0x00;

  private _state = 0;

  /** 由 GameBoy 接到 Bus.requestInterrupt。 */
  onInterrupt: (bit: number) => void = () => {};

  reset(): void {
    this._state = 0;
    this.select = 0x00;
  }

  /** 按键位掩码，1 表示按下；写入时检查是否产生新的低电平（按下）。 */
  get state(): number {
    return this._state;
  }

  set state(value: number) {
    const before = this.readLine(this._state, this.select);
    this._state = value & 0xff;
    const after = this.readLine(this._state, this.select);

    // 任一所选位的 1 → 0 表示有新按下，请求 Joypad 中断
    if ((before & ~after & 0x0f) !== 0) this.onInterrupt(4);
  }

  /** 读 P1：高两位恒为 1，低四位对选中的组取反。 */
  read(): number {
    return 0xc0 | (this.select & 0x30) | this.readLine(this._state, this.select);
  }

  write(value: number): void {
    const before = this.readLine(this._state, this.select);
    this.select = value & 0x30;
    const after = this.readLine(this._state, this.select);

    // 切换选择线同样可能制造下降沿
    if ((before & ~after & 0x0f) !== 0) this.onInterrupt(4);
  }

  private readLine(state: number, select: number): number {
    let low = 0x0f;

    if ((select & 0x10) === 0) {
      if (state & BUTTON.RIGHT) low &= ~0x1;
      if (state & BUTTON.LEFT) low &= ~0x2;
      if (state & BUTTON.UP) low &= ~0x4;
      if (state & BUTTON.DOWN) low &= ~0x8;
    }

    if ((select & 0x20) === 0) {
      if (state & BUTTON.A) low &= ~0x1;
      if (state & BUTTON.B) low &= ~0x2;
      if (state & BUTTON.SELECT) low &= ~0x4;
      if (state & BUTTON.START) low &= ~0x8;
    }

    return low;
  }
}
