/**
 * APU：4 个声道（方波 ×2、wave、noise）与帧序列器。
 *
 * M0 只保留寄存器与采样接口；声音生成在 M5（见 ROADMAP 阶段 5）。
 * `sampleRate` 由宿主在拿到 AudioContext 的实际采样率后写入，核心不碰
 * 任何音频 API。
 */
export class APU {
  /** 0xFF10–0xFF3F 的寄存器影子。 */
  readonly registers = new Uint8Array(0x30);

  sampleRate = 48000;

  private readonly empty = new Float32Array(0);

  reset(): void {
    this.registers.fill(0);
    // 跳过启动 ROM 后的 NR52：bit7 电源开 + 4 个声道状态位
    this.registers[0x26] = 0xf1;
  }

  tick(_cycles: number): void {
    // TODO(M5)：按 T-cycle 推进帧序列器与各声道、累积到 sampleRate
  }

  /** 取走自上次调用以来生成的采样；M0 为空。 */
  drainSamples(): Float32Array {
    return this.empty;
  }

  readRegister(address: number): number {
    const index = address - 0xff10;
    if (index < 0 || index >= this.registers.length) return 0xff;

    // NR52 的高位是只读状态
    if (address === 0xff26) return this.registers[index] | 0x70;
    // 未使用的寄存器读 0xFF
    if ((address >= 0xff27 && address <= 0xff2f) || address === 0xff03) return 0xff;
    return this.registers[index] | 0x00;
  }

  writeRegister(address: number, value: number): void {
    const index = address - 0xff10;
    if (index < 0 || index >= this.registers.length) return;
    if (address >= 0xff30 && address <= 0xff3f) {
      this.registers[index] = value;
      return;
    }
    // TODO(M5)：长度计数器 / 包络 / 扫频的写入语义
    this.registers[index] = value;
  }
}
