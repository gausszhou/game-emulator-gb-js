import { describe, expect, it } from "vitest";

import { BUTTON, GameBoy } from "../src/index";
import { buildRom } from "./helpers/rom";

/** `LD A,1; LDH (0x4D),A; STOP; NOP; JR -3`：切换一次双速后空转。 */
const SWITCH_ONCE = [0x3e, 0x01, 0xe0, 0x4d, 0x10, 0x00, 0x00, 0x18, 0xfd];
/** 连续两次 STOP：切到双速再切回单速。 */
const SWITCH_TWICE = [
  0x3e, 0x01, 0xe0, 0x4d, 0x10, 0x00,
  0x3e, 0x01, 0xe0, 0x4d, 0x10, 0x00,
  0x18, 0xfe,
];
/** 不置 KEY1 bit0：STOP 只停机等按键。 */
const STOP_ONLY = [0x3e, 0x00, 0xe0, 0x4d, 0x10, 0x00, 0x18, 0xfe];

function makeCgb(program: readonly number[]): GameBoy {
  const gameBoy = new GameBoy({ model: "cgb" });
  gameBoy.loadROM(buildRom({ cgbFlag: 0xc0, program }));
  return gameBoy;
}

function runUntil(gameBoy: GameBoy, predicate: () => boolean, maxFrames = 30): void {
  for (let frame = 0; frame < maxFrames && !predicate(); frame++) gameBoy.runFrame();
  expect(predicate()).toBe(true);
}

/** 逐条指令推进，直到条件成立（用于切换发生在同一帧内的情况）。 */
function stepUntil(gameBoy: GameBoy, predicate: () => boolean, maxSteps = 2_000_000): void {
  for (let step = 0; step < maxSteps && !predicate(); step++) gameBoy.cpu.step();
  expect(predicate()).toBe(true);
}

describe("CGB 双速模式", () => {
  it("STOP + KEY1 切换双速，KEY1 读回 bit7", () => {
    const gameBoy = makeCgb(SWITCH_ONCE);
    expect(gameBoy.bus.doubleSpeed).toBe(false);

    stepUntil(gameBoy, () => gameBoy.bus.doubleSpeed);
    expect(gameBoy.bus.key1).toBe(0x00);
    expect(gameBoy.bus.read(0xff4d)).toBe(0xfe);
    expect(gameBoy.bus.speedSwitchCycles).toBeGreaterThan(0);

    // 暂停结束后 CPU 才继续执行
    stepUntil(gameBoy, () => gameBoy.bus.speedSwitchCycles === 0);
  });

  it("双速下同一帧消耗约两倍 CPU 周期", () => {
    const normalMachine = makeCgb(STOP_ONLY);
    normalMachine.runFrame();
    const normal = normalMachine.cycles;

    const gameBoy = makeCgb(SWITCH_ONCE);
    runUntil(gameBoy, () => gameBoy.bus.doubleSpeed && gameBoy.bus.speedSwitchCycles === 0);
    gameBoy.runFrame();
    gameBoy.runFrame();
    const fast = gameBoy.cycles;

    expect(normal).toBeGreaterThan(65000);
    expect(normal).toBeLessThan(76000);
    expect(fast / normal).toBeGreaterThan(1.9);
    expect(fast / normal).toBeLessThan(2.1);
  });

  it("再次 STOP 切回单速", () => {
    const gameBoy = makeCgb(SWITCH_TWICE);
    stepUntil(gameBoy, () => gameBoy.bus.doubleSpeed);
    stepUntil(gameBoy, () => !gameBoy.bus.doubleSpeed);
    expect(gameBoy.bus.read(0xff4d)).toBe(0x7e);
  });

  it("未置位 KEY1 时 STOP 只停机，按键可唤醒", () => {
    const gameBoy = makeCgb(STOP_ONLY);
    runUntil(gameBoy, () => gameBoy.cpu.stopped);
    expect(gameBoy.bus.doubleSpeed).toBe(false);

    gameBoy.joypad.state = BUTTON.A;
    runUntil(gameBoy, () => !gameBoy.cpu.stopped, 5);
  });

  it("DMG 机型 STOP 行为不变", () => {
    const gameBoy = new GameBoy();
    gameBoy.loadROM(buildRom({ program: SWITCH_ONCE }));
    runUntil(gameBoy, () => gameBoy.cpu.stopped);
    expect(gameBoy.bus.doubleSpeed).toBe(false);
    expect(gameBoy.bus.read(0xff4d)).toBe(0xff);
  });

  it("双速下 DIV 计数减半", () => {
    const gameBoy = makeCgb(SWITCH_ONCE);
    runUntil(gameBoy, () => gameBoy.bus.doubleSpeed && gameBoy.bus.speedSwitchCycles === 0);

    const startCycles = gameBoy.bus.cycles;
    const startDiv = gameBoy.timer.div;
    while (gameBoy.bus.cycles - startCycles < 16384) gameBoy.cpu.step();
    const delta = (gameBoy.timer.div - startDiv + 256) % 256;

    // 16384 个 CPU 周期在双速下只有 8192 个硬件周期 → 32 次 DIV
    expect(delta).toBeGreaterThanOrEqual(31);
    expect(delta).toBeLessThanOrEqual(33);
  });
});
