import { describe, expect, it } from "vitest";
import { APU } from "../src/index";

const SECONDS = 4_194_304;

/** 打开电源、把声道 1 接到左右声道并拉满音量。 */
function boot(): APU {
  const apu = new APU();
  apu.sampleRate = 48000;
  apu.reset();
  apu.writeRegister(0xff26, 0x80); // 电源开
  apu.writeRegister(0xff24, 0x77); // 左右音量 7
  apu.writeRegister(0xff25, 0x11); // 声道 1 → 左右
  return apu;
}

function setupSquare(apu: APU, frequency: number, envelope = 0xf0, sweep = 0): void {
  apu.writeRegister(0xff10, sweep);
  apu.writeRegister(0xff11, 0x80 | 0x3f); // 50% 占空比，长度 1
  apu.writeRegister(0xff12, envelope);
  apu.writeRegister(0xff13, frequency & 0xff);
  apu.writeRegister(0xff14, 0x80 | ((frequency >> 8) & 0x07));
}

/** 数上升过零点，用来估算方波频率。 */
function countRisingEdges(samples: Float32Array): number {
  let edges = 0;
  let previous = 0;
  for (const sample of samples) {
    if (previous <= 0 && sample > 0) edges += 1;
    previous = sample;
  }
  return edges;
}

function peak(samples: Float32Array): number {
  let max = 0;
  for (const sample of samples) max = Math.max(max, Math.abs(sample));
  return max;
}

describe("APU", () => {
  it("方波频率与理论值一致（440 Hz）", () => {
    const apu = boot();
    // 周期 = 8 步 × (2048 - f) × 4 cycle，取 f = 1750 → ≈ 440.2 Hz
    setupSquare(apu, 1750);

    apu.tick(SECONDS);
    const samples = apu.drainSamples();
    expect(samples.length).toBeGreaterThanOrEqual(47990);

    expect(countRisingEdges(samples)).toBeGreaterThanOrEqual(438);
    expect(countRisingEdges(samples)).toBeLessThanOrEqual(442);
  });

  it("占空比影响高电平占比", () => {
    const narrow = boot();
    narrow.writeRegister(0xff11, 0x00 | 0x3f); // 12.5%
    narrow.writeRegister(0xff12, 0xf0);
    narrow.writeRegister(0xff13, 1750 & 0xff);
    narrow.writeRegister(0xff14, 0x80 | ((1750 >> 8) & 7));
    narrow.tick(SECONDS / 10);
    const narrowSamples = narrow.drainSamples();

    const half = boot();
    setupSquare(half, 1750);
    half.tick(SECONDS / 10);
    const halfSamples = half.drainSamples();

    const ratio = (samples: Float32Array): number => {
      let high = 0;
      for (const sample of samples) if (sample > 0) high += 1;
      return high / samples.length;
    };

    expect(ratio(narrowSamples)).toBeLessThan(0.2);
    expect(ratio(halfSamples)).toBeGreaterThan(0.4);
  });

  it("包络把音量降到 0", () => {
    const apu = boot();
    setupSquare(apu, 1750, 0xf7); // 音量 15，每 7 个 tick 减 1

    apu.tick(SECONDS / 10);
    expect(peak(apu.drainSamples())).toBeGreaterThan(0.1);

    apu.tick(SECONDS * 4); // 包络走完，声道静音
    apu.drainSamples(); // 丢掉音量变化时的瞬态
    apu.tick(SECONDS / 4);
    expect(peak(apu.drainSamples())).toBeLessThan(0.05);
  });

  it("长度计数器到期后关闭声道", () => {
    const apu = boot();
    apu.writeRegister(0xff11, 0x80 | 0x3f); // 长度 = 1
    apu.writeRegister(0xff12, 0xf0);
    apu.writeRegister(0xff13, 1750 & 0xff);
    apu.writeRegister(0xff14, 0x40 | 0x80 | ((1750 >> 8) & 7)); // 长度使能 + 触发

    apu.tick(20_000); // 先走掉声道还开着的部分
    apu.drainSamples();
    apu.tick(20_000); // 长度 256 Hz 递减，16384 cycle 后归零
    apu.drainSamples();
    apu.tick(SECONDS / 2); // 让一阶高通把直流衰减掉
    apu.drainSamples();
    apu.tick(SECONDS / 4);
    expect(peak(apu.drainSamples())).toBeLessThan(0.05);
  });

  it("wave 声道按波形表输出", () => {
    const apu = boot();
    apu.writeRegister(0xff25, 0x44); // 声道 3 → 左右
    for (let index = 0; index < 16; index++) apu.writeRegister(0xff30 + index, 0x0f);
    apu.writeRegister(0xff1a, 0x80); // DAC 开
    apu.writeRegister(0xff1c, 0x20); // 100%
    apu.writeRegister(0xff1d, 1750 & 0xff);
    apu.writeRegister(0xff1e, 0x80 | ((1750 >> 8) & 7));

    apu.tick(SECONDS / 10);
    const samples = apu.drainSamples();

    let positive = 0;
    let negative = 0;
    for (const sample of samples) {
      if (sample > 0.05) positive += 1;
      if (sample < -0.05) negative += 1;
    }
    expect(positive).toBeGreaterThan(0);
    expect(negative).toBeGreaterThan(0);
  });

  it("noise 声道输出非恒定波形", () => {
    const apu = boot();
    apu.writeRegister(0xff25, 0x88); // 声道 4 → 左右
    apu.writeRegister(0xff21, 0xf0);
    apu.writeRegister(0xff22, 0x00); // 15 位、分频 8
    apu.writeRegister(0xff23, 0x80);

    apu.tick(SECONDS / 10);
    const samples = apu.drainSamples();

    const unique = new Set(samples.map((sample) => Math.sign(sample)));
    expect(unique.size).toBeGreaterThan(1);
    expect(peak(samples)).toBeGreaterThan(0.1);
  });

  it("关电源后输出静音", () => {
    const apu = boot();
    setupSquare(apu, 1750);
    apu.writeRegister(0xff26, 0x00);

    apu.tick(SECONDS / 10);
    expect(peak(apu.drainSamples())).toBe(0);
  });

  it("寄存器读回带固定 1 位", () => {
    const apu = new APU();
    apu.reset();

    expect(apu.readRegister(0xff10)).toBe(0x80);
    expect(apu.readRegister(0xff26) & 0x70).toBe(0x70);
    expect(apu.readRegister(0xff27)).toBe(0xff);
  });
});
