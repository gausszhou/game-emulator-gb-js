import { describe, expect, it } from "vitest";
import { CYCLES_PER_FRAME, GameBoy, SCREEN_HEIGHT, SCREEN_WIDTH } from "../src/index";
import { buildRom } from "./helpers/rom";

describe("GameBoy 骨架", () => {
  it("在 Node 中可实例化，且核心不依赖 DOM", () => {
    const gb = new GameBoy();

    expect(gb.frameBuffer).toHaveLength(SCREEN_WIDTH * SCREEN_HEIGHT);
    // 跳过 boot ROM 后的后置状态：AF=0x01B0 PC=0x0100 SP=0xFFFE
    expect(gb.cpu.af).toBe(0x01b0);
    expect(gb.cpu.pc).toBe(0x0100);
    expect(gb.cpu.sp).toBe(0xfffe);
  });

  it("装载 ROM 后从 0x0100 开始执行", () => {
    const gb = new GameBoy();
    gb.loadROM(buildRom({ program: [0x00] }));

    expect(gb.cartridge?.header.title).toBe("TEST");
    expect(gb.cpu.pc).toBe(0x0100);
  });

  it("跑一帧推进到 PPU 的帧边界（VBlank 结束）", () => {
    const gb = new GameBoy();
    gb.loadROM(buildRom());
    gb.runFrame();

    // 帧边界由 PPU 决定，CPU 只在指令边界停下，所以最多多出不到一条指令的时间
    expect(gb.bus.cycles).toBeGreaterThanOrEqual(CYCLES_PER_FRAME);
    expect(gb.bus.cycles).toBeLessThan(CYCLES_PER_FRAME + 24);
    expect(gb.cycles).toBe(gb.bus.cycles);
  });

  it("帧缓冲输出色号（0–3），而不是 RGBA", () => {
    const gb = new GameBoy();
    gb.loadROM(buildRom());
    gb.runFrame();

    for (const shade of gb.frameBuffer) {
      expect(shade).toBeGreaterThanOrEqual(0);
      expect(shade).toBeLessThanOrEqual(3);
    }
  });

  it("拒绝 CGB 专用卡带", () => {
    const gb = new GameBoy();
    const rom = buildRom({ cgbFlag: 0xc0 });

    expect(() => gb.loadROM(rom)).toThrow(/CGB/);
  });
});
