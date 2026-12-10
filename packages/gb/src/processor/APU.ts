/**
 * APU：4 个声道（方波 ×2、wave、noise）+ 帧序列器 + 混音。
 *
 * 所有推进都以 T-cycle 为单位：4 194 304 cycle = 1 秒，帧序列器 512 Hz
 * （每 8192 cycle 一步），采样按 `sampleRate` 累积生成。
 *
 * 寄存器 0xFF10–0xFF3F；电源关（NR52 bit7 = 0）时除 NR52 与 wave RAM 外
 * 的写入都被忽略。
 */
const CYCLES_PER_SECOND = 4_194_304;
const FRAME_SEQUENCER_PERIOD = 8192;

/** 四种占空比，按「先输出最高位」解释。 */
const DUTY_PATTERNS = [0b00000001, 0b10000001, 0b10000111, 0b01111110];

/** noise 的分频系数。 */
const NOISE_DIVISORS = [8, 16, 32, 48, 64, 80, 96, 112];

/** 寄存器读取时恒为 1 的位。 */
const READ_MASKS: Readonly<Record<number, number>> = {
  0xff10: 0x80,
  0xff11: 0x3f,
  0xff12: 0x00,
  0xff13: 0xff,
  0xff14: 0xbf,
  0xff15: 0xff,
  0xff16: 0x3f,
  0xff17: 0x00,
  0xff18: 0xff,
  0xff19: 0xbf,
  0xff1a: 0x7f,
  0xff1b: 0xff,
  0xff1c: 0x9f,
  0xff1d: 0xff,
  0xff1e: 0xbf,
  0xff1f: 0xff,
  0xff20: 0xff,
  0xff21: 0x00,
  0xff22: 0x00,
  0xff23: 0xbf,
  0xff24: 0x00,
  0xff25: 0x00,
  0xff26: 0x70,
};

/** 长度计数器的公共形状，便于在 NRx4 写入时统一处理。 */
interface LengthChannel {
  enabled: boolean;
  lengthEnabled: boolean;
  clockLength(): void;
}

/** 方波声道：占空比 + 包络 + 长度；声道 1 还带扫频。 */
class SquareChannel {
  enabled = false;
  dacEnabled = false;
  duty = 0;
  dutyPosition = 0;
  frequency = 0;
  timer = 0;

  initialVolume = 0;
  volume = 0;
  envelopePeriod = 0;
  envelopeTimer = 0;
  envelopeIncrease = false;

  lengthCounter = 0;
  lengthEnabled = false;

  sweepPeriod = 0;
  sweepTimer = 0;
  sweepDirection = 0;
  sweepShift = 0;
  sweepEnabled = false;
  /** 扫频用的私有频率副本，只在 trigger 与扫频迭代时更新。 */
  sweepShadow = 0;

  private readonly hasSweep: boolean;

  constructor(hasSweep: boolean) {
    this.hasSweep = hasSweep;
  }

  step(cycles: number): void {
    if (!this.enabled) return;

    const period = (2048 - this.frequency) * 4;
    this.timer -= cycles;
    while (this.timer <= 0) {
      this.timer += period;
      this.dutyPosition = (this.dutyPosition + 1) & 7;
    }
  }

  output(): number {
    if (!this.enabled) return 0;
    const high = ((DUTY_PATTERNS[this.duty] ?? 0) >> (7 - this.dutyPosition)) & 1;
    return high !== 0 ? this.volume : 0;
  }

  trigger(): void {
    this.enabled = this.dacEnabled;
    if (this.lengthCounter === 0) this.lengthCounter = 64;

    this.timer = (2048 - this.frequency) * 4;
    this.dutyPosition = 0;
    this.volume = this.initialVolume;
    this.envelopeTimer = this.envelopePeriod;

    if (this.hasSweep) {
      this.sweepShadow = this.frequency;
      this.sweepTimer = this.sweepPeriod === 0 ? 8 : this.sweepPeriod;
      this.sweepEnabled = this.sweepPeriod !== 0 || this.sweepShift !== 0;
      // trigger 时做一次溢出检查，但 shift = 0 时不计算。
      if (this.sweepShift !== 0 && this.sweepOverflows()) this.enabled = false;
    }
  }

  clockLength(): void {
    if (!this.lengthEnabled || this.lengthCounter === 0) return;
    this.lengthCounter -= 1;
    if (this.lengthCounter === 0) this.enabled = false;
  }

  clockEnvelope(): void {
    if (this.envelopePeriod === 0) return;
    if (this.envelopeTimer > 0) this.envelopeTimer -= 1;
    if (this.envelopeTimer !== 0) return;

    this.envelopeTimer = this.envelopePeriod;
    if (this.envelopeIncrease) {
      if (this.volume < 15) this.volume += 1;
    } else if (this.volume > 0) {
      this.volume -= 1;
    }
  }

  /** 加法方向上周期超过 0x7FF 就是溢出；减法方向不会溢出。 */
  private sweepOverflows(): boolean {
    if (this.sweepDirection !== 0) return false;
    return this.sweepShadow + (this.sweepShadow >> this.sweepShift) > 2047;
  }

  clockSweep(): void {
    if (!this.hasSweep) return;

    // 扫频计时器一直跑；period = 0 时按 8 重装（DMG 行为）。
    if (this.sweepTimer > 0) this.sweepTimer -= 1;
    if (this.sweepTimer !== 0) return;
    this.sweepTimer = this.sweepPeriod === 0 ? 8 : this.sweepPeriod;

    // 内部使能位由 trigger 设置；period = 0 时不做计算。
    if (!this.sweepEnabled || this.sweepPeriod === 0) return;

    const delta = this.sweepShadow >> this.sweepShift;
    const next = this.sweepDirection === 0 ? this.sweepShadow + delta : this.sweepShadow - delta;
    if (next < 0 || next > 2047) {
      this.enabled = false;
      return;
    }
    // 只有 shift != 0 时才把新频率写回；随后再算一次（不写回）。
    if (this.sweepShift === 0) return;

    this.sweepShadow = next;
    this.frequency = next;

    const delta2 = next >> this.sweepShift;
    const again = this.sweepDirection === 0 ? next + delta2 : next - delta2;
    if (again < 0 || again > 2047) this.enabled = false;
  }
}

/** Wave 声道：32 个 4 位采样，音量只有 0 / 100% / 50% / 25%。 */
class WaveChannel {
  enabled = false;
  dacEnabled = false;
  frequency = 0;
  timer = 0;
  position = 0;
  volumeShift = 0;
  lengthCounter = 0;
  lengthEnabled = false;

  step(cycles: number): void {
    if (!this.enabled) return;

    const period = (2048 - this.frequency) * 2;
    this.timer -= cycles;
    while (this.timer <= 0) {
      this.timer += period;
      this.position = (this.position + 1) & 31;
    }
  }

  output(waveRam: Uint8Array): number {
    if (!this.enabled || this.volumeShift === 0) return 0;
    const byte = waveRam[(this.position >> 1) & 15] ?? 0;
    const sample = (this.position & 1) === 0 ? byte >> 4 : byte & 0x0f;
    return sample >> (this.volumeShift - 1);
  }

  trigger(): void {
    this.enabled = this.dacEnabled;
    if (this.lengthCounter === 0) this.lengthCounter = 256;
    this.timer = (2048 - this.frequency) * 2;
    this.position = 0;
  }

  clockLength(): void {
    if (!this.lengthEnabled || this.lengthCounter === 0) return;
    this.lengthCounter -= 1;
    if (this.lengthCounter === 0) this.enabled = false;
  }
}

/** Noise 声道：15 位 / 7 位 LFSR + 包络 + 长度。 */
class NoiseChannel {
  enabled = false;
  dacEnabled = false;
  initialVolume = 0;
  volume = 0;
  envelopePeriod = 0;
  envelopeTimer = 0;
  envelopeIncrease = false;

  lengthCounter = 0;
  lengthEnabled = false;

  divisorCode = 0;
  shift = 0;
  width7 = false;

  timer = 0;
  lfsr = 0x7fff;

  step(cycles: number): void {
    if (!this.enabled) return;

    const period = (NOISE_DIVISORS[this.divisorCode] ?? 8) << this.shift;
    this.timer -= cycles;
    while (this.timer <= 0) {
      this.timer += period;

      const bit = (this.lfsr ^ (this.lfsr >> 1)) & 1;
      this.lfsr >>= 1;
      if (this.width7) {
        this.lfsr = (this.lfsr & ~0x40) | (bit << 6);
      } else {
        this.lfsr = (this.lfsr & ~0x4000) | (bit << 14);
      }
    }
  }

  output(): number {
    if (!this.enabled) return 0;
    return (this.lfsr & 1) === 0 ? this.volume : 0;
  }

  trigger(): void {
    this.enabled = this.dacEnabled;
    if (this.lengthCounter === 0) this.lengthCounter = 64;

    this.timer = (NOISE_DIVISORS[this.divisorCode] ?? 8) << this.shift;
    this.lfsr = 0x7fff;
    this.volume = this.initialVolume;
    this.envelopeTimer = this.envelopePeriod;
  }

  clockLength(): void {
    if (!this.lengthEnabled || this.lengthCounter === 0) return;
    this.lengthCounter -= 1;
    if (this.lengthCounter === 0) this.enabled = false;
  }

  clockEnvelope(): void {
    if (this.envelopePeriod === 0) return;
    if (this.envelopeTimer > 0) this.envelopeTimer -= 1;
    if (this.envelopeTimer !== 0) return;

    this.envelopeTimer = this.envelopePeriod;
    if (this.envelopeIncrease) {
      if (this.volume < 15) this.volume += 1;
    } else if (this.volume > 0) {
      this.volume -= 1;
    }
  }
}

export class APU {
  /** 0xFF10–0xFF3F 的寄存器影子。 */
  readonly registers = new Uint8Array(0x30);

  sampleRate = 48000;

  /** 硬件是否为 CGB：CGB 的 wave RAM 在 CH3 播放时仍可读写。 */
  cgb = false;

  private readonly channel1 = new SquareChannel(true);
  private readonly channel2 = new SquareChannel(false);
  private readonly channel3 = new WaveChannel();
  private readonly channel4 = new NoiseChannel();

  private powered = false;
  private frameStep = 0;
  private frameCounter = 0;
  private sampleAccumulator = 0;
  private samples: number[] = [];

  /** 混音后的一阶高通，去掉直流偏置。 */
  private dcInput = 0;
  private dcOutput = 0;

  reset(): void {
    this.registers.fill(0);
    this.registers[0x26] = 0xf1; // 后置状态：电源开，四个声道状态位为 1
    this.powered = true;

    this.channel1.enabled = false;
    this.channel2.enabled = false;
    this.channel3.enabled = false;
    this.channel4.enabled = false;

    this.frameStep = 0;
    this.frameCounter = 0;
    this.sampleAccumulator = 0;
    this.samples = [];
    this.dcInput = 0;
    this.dcOutput = 0;
  }

  tick(cycles: number): void {
    // 按采样边界分块推进：先让各声道走到采样时刻，再取值混音，
    // 否则一大段 tick 会让所有采样落在同一个相位上。
    const cyclesPerSample = CYCLES_PER_SECOND / this.sampleRate;
    let remaining = cycles;

    while (remaining > 0) {
      const untilSample = Math.max(1, cyclesPerSample - this.sampleAccumulator);
      const step = Math.min(remaining, Math.max(1, Math.ceil(untilSample)));

      if (this.powered) {
        this.frameCounter += step;
        while (this.frameCounter >= FRAME_SEQUENCER_PERIOD) {
          this.frameCounter -= FRAME_SEQUENCER_PERIOD;
          this.frameSequencer();
        }

        this.channel1.step(step);
        this.channel2.step(step);
        this.channel3.step(step);
        this.channel4.step(step);
      }

      this.sampleAccumulator += step;
      remaining -= step;

      if (this.sampleAccumulator >= cyclesPerSample) {
        this.sampleAccumulator -= cyclesPerSample;
        this.samples.push(this.mix());
      }
    }
  }

  /** 取走自上次调用以来生成的采样（单声道，[-1, 1]）。 */
  drainSamples(): Float32Array {
    if (this.samples.length === 0) return new Float32Array(0);
    const output = Float32Array.from(this.samples);
    this.samples = [];
    return output;
  }

  private mix(): number {
    if (!this.powered) return 0;

    const nr50 = this.registers[0x14] ?? 0;
    const nr51 = this.registers[0x15] ?? 0;
    const leftVolume = ((nr50 >> 4) & 0x07) + 1;
    const rightVolume = (nr50 & 0x07) + 1;

    const values = [
      this.channel1.output(),
      this.channel2.output(),
      this.channel3.output(this.registers.subarray(0x20, 0x30)),
      this.channel4.output(),
    ];
    const dacs = [
      this.channel1.dacEnabled,
      this.channel2.dacEnabled,
      this.channel3.dacEnabled,
      this.channel4.dacEnabled,
    ];

    let left = 0;
    let right = 0;
    for (let index = 0; index < 4; index++) {
      if (!dacs[index]) continue;
      const value = ((values[index] ?? 0) - 7.5) / 7.5;
      if ((nr51 & (1 << index)) !== 0) right += value;
      if ((nr51 & (0x10 << index)) !== 0) left += value;
    }

    left = (left / 4) * (leftVolume / 8);
    right = (right / 4) * (rightVolume / 8);

    const raw = (left + right) / 2;
    this.dcOutput = raw - this.dcInput + 0.9995 * this.dcOutput;
    this.dcInput = raw;
    return this.dcOutput;
  }

  private frameSequencer(): void {
    const step = this.frameStep;

    if (step % 2 === 0) {
      // 长度 256 Hz：帧序列器 512 Hz，每两步一次
      this.channel1.clockLength();
      this.channel2.clockLength();
      this.channel3.clockLength();
      this.channel4.clockLength();
    }
    if (step === 2 || step === 6) {
      this.channel1.clockSweep();
    }
    if (step === 7) {
      this.channel1.clockEnvelope();
      this.channel2.clockEnvelope();
      this.channel4.clockEnvelope();
    }

    this.frameStep = (step + 1) & 7;
  }

  /** CGB 播放时 wave RAM 的「当前字节」下标（相对 registers）。 */
  private waveRamIndex(): number {
    return 0x20 + ((this.channel3.position >> 1) & 15);
  }

  /** PCM12（0xFF76）：CH1 / CH2 的 4 位数字输出。 */
  pcm12(): number {
    return (this.channel1.output() & 0x0f) | ((this.channel2.output() & 0x0f) << 4);
  }

  /** PCM34（0xFF77）：CH3 / CH4 的 4 位数字输出。 */
  pcm34(): number {
    const waveRam = this.registers.subarray(0x20, 0x30);
    return (this.channel3.output(waveRam) & 0x0f) | ((this.channel4.output() & 0x0f) << 4);
  }

  readRegister(address: number): number {
    const index = address - 0xff10;
    if (index < 0 || index >= this.registers.length) return 0xff;

    if (address >= 0xff30) {
      // CGB：CH3 播放时任意地址都返回当前播放的字节
      if (this.cgb && this.channel3.enabled) return this.registers[this.waveRamIndex()] ?? 0xff;
      // DMG：CH3 正在播放时，非同周期的 wave RAM 访问返回 0xFF
      if (!this.cgb && this.channel3.enabled) return 0xff;
      return this.registers[index] ?? 0xff;
    }
    if (address === 0xff26) {
      return (
        0x70 |
        (this.powered ? 0x80 : 0x00) |
        (this.channel1.enabled ? 0x01 : 0x00) |
        (this.channel2.enabled ? 0x02 : 0x00) |
        (this.channel3.enabled ? 0x04 : 0x00) |
        (this.channel4.enabled ? 0x08 : 0x00)
      );
    }
    if (address >= 0xff27 && address <= 0xff2f) return 0xff;

    return (this.registers[index] ?? 0) | (READ_MASKS[address] ?? 0);
  }

  writeRegister(address: number, value: number): void {
    const index = address - 0xff10;
    if (index < 0 || index >= this.registers.length) return;

    // Wave RAM 始终可写（电源关也一样）；CGB 播放时写到当前字节，DMG 忽略
    if (address >= 0xff30) {
      if (this.cgb && this.channel3.enabled) {
        this.registers[this.waveRamIndex()] = value;
        return;
      }
      if (!this.cgb && this.channel3.enabled) return;
      this.registers[index] = value;
      return;
    }

    if (address === 0xff26) {
      this.setPower((value & 0x80) !== 0);
      return;
    }

    // 电源关时其余寄存器只读；只有 DMG 的长度寄存器例外
    if (!this.powered) {
      if (this.cgb) return;
      if (address === 0xff11) this.channel1.lengthCounter = 64 - (value & 0x3f);
      else if (address === 0xff16) this.channel2.lengthCounter = 64 - (value & 0x3f);
      else if (address === 0xff1b) this.channel3.lengthCounter = 256 - value;
      else if (address === 0xff20) this.channel4.lengthCounter = 64 - (value & 0x3f);
      return;
    }
    this.registers[index] = value;

    switch (address) {
      case 0xff10:
        this.channel1.sweepPeriod = (value >> 4) & 0x07;
        this.channel1.sweepDirection = (value >> 3) & 0x01;
        this.channel1.sweepShift = value & 0x07;
        break;
      case 0xff11:
        this.channel1.duty = (value >> 6) & 0x03;
        this.channel1.lengthCounter = 64 - (value & 0x3f);
        break;
      case 0xff12:
        this.channel1.initialVolume = (value >> 4) & 0x0f;
        this.channel1.envelopeIncrease = (value & 0x08) !== 0;
        this.channel1.envelopePeriod = value & 0x07;
        this.channel1.dacEnabled = (value & 0xf8) !== 0;
        if (!this.channel1.dacEnabled) this.channel1.enabled = false;
        break;
      case 0xff13:
        this.channel1.frequency = (this.channel1.frequency & 0x700) | value;
        break;
      case 0xff14:
        this.channel1.frequency = (this.channel1.frequency & 0xff) | ((value & 0x07) << 8);
        this.setLengthEnable(this.channel1, value);
        if ((value & 0x80) !== 0) this.channel1.trigger();
        break;

      case 0xff16:
        this.channel2.duty = (value >> 6) & 0x03;
        this.channel2.lengthCounter = 64 - (value & 0x3f);
        break;
      case 0xff17:
        this.channel2.initialVolume = (value >> 4) & 0x0f;
        this.channel2.envelopeIncrease = (value & 0x08) !== 0;
        this.channel2.envelopePeriod = value & 0x07;
        this.channel2.dacEnabled = (value & 0xf8) !== 0;
        if (!this.channel2.dacEnabled) this.channel2.enabled = false;
        break;
      case 0xff18:
        this.channel2.frequency = (this.channel2.frequency & 0x700) | value;
        break;
      case 0xff19:
        this.channel2.frequency = (this.channel2.frequency & 0xff) | ((value & 0x07) << 8);
        this.setLengthEnable(this.channel2, value);
        if ((value & 0x80) !== 0) this.channel2.trigger();
        break;

      case 0xff1a:
        this.channel3.dacEnabled = (value & 0x80) !== 0;
        if (!this.channel3.dacEnabled) this.channel3.enabled = false;
        break;
      case 0xff1b:
        this.channel3.lengthCounter = 256 - value;
        break;
      case 0xff1c:
        this.channel3.volumeShift = (value >> 5) & 0x03;
        break;
      case 0xff1d:
        this.channel3.frequency = (this.channel3.frequency & 0x700) | value;
        break;
      case 0xff1e:
        this.channel3.frequency = (this.channel3.frequency & 0xff) | ((value & 0x07) << 8);
        this.setLengthEnable(this.channel3, value);
        if ((value & 0x80) !== 0) this.channel3.trigger();
        break;

      case 0xff20:
        this.channel4.lengthCounter = 64 - (value & 0x3f);
        break;
      case 0xff21:
        this.channel4.initialVolume = (value >> 4) & 0x0f;
        this.channel4.envelopeIncrease = (value & 0x08) !== 0;
        this.channel4.envelopePeriod = value & 0x07;
        this.channel4.dacEnabled = (value & 0xf8) !== 0;
        if (!this.channel4.dacEnabled) this.channel4.enabled = false;
        break;
      case 0xff22:
        this.channel4.divisorCode = value & 0x07;
        this.channel4.width7 = (value & 0x08) !== 0;
        this.channel4.shift = (value >> 4) & 0x0f;
        break;
      case 0xff23:
        this.setLengthEnable(this.channel4, value);
        if ((value & 0x80) !== 0) this.channel4.trigger();
        break;

      default:
        break;
    }
  }

  /** 写 NRx4：长度使能 0→1 时，若帧序列器处于偶数步，就补一次长度时钟。 */
  private setLengthEnable(channel: LengthChannel, value: number): void {
    const enable = (value & 0x40) !== 0;
    if (enable && !channel.lengthEnabled && channel.enabled && this.frameStep % 2 === 0) {
      channel.clockLength();
    }
    channel.lengthEnabled = enable;
  }

  private setPower(on: boolean): void {
    if (!on) {
      // 关电源：清掉除 wave RAM 与 NR52 之外的寄存器
      for (let index = 0; index <= 0x16; index++) this.registers[index] = 0;
      this.powered = false;
      // 寄存器清零后，声道内部与寄存器相关的状态也要复位；
      // 长度计数器是例外，DMG 断电不清它。
      for (const channel of [this.channel1, this.channel2]) {
        channel.enabled = false;
        channel.dacEnabled = false;
        channel.duty = 0;
        channel.dutyPosition = 0;
        channel.frequency = 0;
        channel.timer = 0;
        channel.initialVolume = 0;
        channel.volume = 0;
        channel.envelopePeriod = 0;
        channel.envelopeTimer = 0;
        channel.envelopeIncrease = false;
        channel.sweepPeriod = 0;
        channel.sweepTimer = 0;
        channel.sweepDirection = 0;
        channel.sweepShift = 0;
        channel.sweepEnabled = false;
        channel.sweepShadow = 0;
      }
      this.channel3.enabled = false;
      this.channel3.dacEnabled = false;
      this.channel3.frequency = 0;
      this.channel3.timer = 0;
      this.channel3.position = 0;
      this.channel3.volumeShift = 0;
      this.channel4.enabled = false;
      this.channel4.dacEnabled = false;
      this.channel4.initialVolume = 0;
      this.channel4.volume = 0;
      this.channel4.envelopePeriod = 0;
      this.channel4.envelopeTimer = 0;
      this.channel4.envelopeIncrease = false;
      this.channel4.divisorCode = 0;
      this.channel4.shift = 0;
      this.channel4.width7 = false;
      this.channel4.timer = 0;
      this.channel4.lfsr = 0x7fff;
      return;
    }

    if (!this.powered) {
      this.powered = true;
      this.registers[0x26] = 0x80;
    }
  }
}
