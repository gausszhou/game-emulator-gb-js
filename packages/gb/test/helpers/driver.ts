import type { GameBoy } from "../../src/index";

/**
 * 统一测试驱动：跑帧直到命中哨兵 / 串口文本 / 超时。
 *
 * 哨兵可以是固定 PC，也可以是判断函数——哨兵通常是一个
 * `LD B,B`（0x40）后接 `JR -2` 的循环，帧边界可能落在循环里任意一条指令上。
 */
export interface RunUntilOptions {
  sentinel?: number | ((pc: number) => boolean);
  /** 串口输出里出现这个子串就停。 */
  serial?: string;
  maxFrames?: number;
}

export interface RunUntilResult {
  frames: number;
  pc: number;
  timedOut: boolean;
  serialText: string;
}

export function runUntil(gameBoy: GameBoy, options: RunUntilOptions = {}): RunUntilResult {
  const maxFrames = options.maxFrames ?? 20000;

  for (let frames = 0; frames < maxFrames; frames++) {
    gameBoy.runFrame();

    const pc = gameBoy.cpu.pc;
    const hitSentinel =
      options.sentinel !== undefined &&
      (typeof options.sentinel === "function" ? options.sentinel(pc) : pc === options.sentinel);
    const hitSerial = options.serial !== undefined && gameBoy.serialText.includes(options.serial);

    if (hitSentinel || hitSerial) {
      return { frames, pc, timedOut: false, serialText: gameBoy.serialText };
    }

    if (gameBoy.cpu.locked) {
      return { frames, pc, timedOut: true, serialText: gameBoy.serialText };
    }
  }

  return { frames: maxFrames, pc: gameBoy.cpu.pc, timedOut: true, serialText: gameBoy.serialText };
}

export interface MooneyeResult {
  /** mooneye 约定：哨兵停下时 B = 3 表示通过。 */
  pass: boolean;
  registers: { a: number; b: number; c: number; d: number; e: number; h: number; l: number; f: number };
}

/** 读 mooneye 的哨兵结果（先留接口，后续接 mooneye 套件时用）。 */
export function readMooneyeResult(gameBoy: GameBoy): MooneyeResult {
  const { a, b, c, d, e, h, l, f } = gameBoy.cpu;
  return { pass: b === 3, registers: { a, b, c, d, e, h, l, f } };
}
