import { describe, expect, it } from "vitest";
import { GameBoy } from "../src/index";
import { buildRom } from "./helpers/rom";
import { readMooneyeResult, runUntil } from "./helpers/driver";

function buildSentinelRom(): Uint8Array {
  const rom = buildRom();
  // 0x0100: JP 0x0150
  rom[0x0100] = 0xc3;
  rom[0x0101] = 0x50;
  rom[0x0102] = 0x01;
  // 0x0150: LD B,B（哨兵）; 0x0151: JR -2
  rom[0x0150] = 0x40;
  rom[0x0151] = 0x18;
  rom[0x0152] = 0xfe;
  return rom;
}

describe("测试驱动", () => {
  it("命中哨兵后返回", () => {
    const gb = new GameBoy();
    gb.loadROM(buildSentinelRom());

    const result = runUntil(gb, {
      sentinel: (pc) => pc === 0x0150 || pc === 0x0151,
      maxFrames: 5,
    });

    expect(result.timedOut).toBe(false);
    expect(result.frames).toBeLessThan(5);
  });

  it("哨兵不命中时超时", () => {
    const gb = new GameBoy();
    gb.loadROM(buildSentinelRom());

    const result = runUntil(gb, { sentinel: 0x1234, maxFrames: 3 });

    expect(result.timedOut).toBe(true);
    expect(result.frames).toBe(3);
  });

  it("mooneye 结果：B = 3 为通过", () => {
    const gb = new GameBoy();
    gb.loadROM(buildSentinelRom());

    gb.cpu.b = 3;
    expect(readMooneyeResult(gb).pass).toBe(true);

    gb.cpu.b = 2;
    expect(readMooneyeResult(gb).pass).toBe(false);
  });
});
