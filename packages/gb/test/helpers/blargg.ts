import { existsSync, readFileSync } from "node:fs";
import { GameBoy } from "../../src/index";

/**
 * blargg 测试 ROM 的执行器。
 *
 * 这些 ROM 通过串口（0xFF01/0xFF02）输出文本，最后一行是 `Passed` 或 `Failed`；
 * 没有联机线，所以 `Bus` 把写出的字节收集进 `serialBytes`，这里轮询 `serialText`。
 *
 * 资产放在 `.tmp/gb-tests/`（由 `pnpm fetch:gb-tests` 下载，已 gitignore），
 * 缺失时调用方跳过。
 */
const ROOT = new URL("../../../../.tmp/gb-tests/", import.meta.url);

export interface BlarggResult {
  /** 串口输出全文。 */
  text: string;
  /** 是否通过（出现 Passed 且没有 Failed）。 */
  passed: boolean;
  /** 跑到结束用的帧数。 */
  frames: number;
  /** 是否因为帧数上限或 CPU 锁死而中止。 */
  timedOut: boolean;
}

export function hasTestRom(relative: string): boolean {
  return existsSync(new URL(relative, ROOT));
}

export function loadTestRom(relative: string): Uint8Array {
  return new Uint8Array(readFileSync(new URL(relative, ROOT)));
}

/** 逐帧推进，直到串口输出结果或超过帧数上限。 */
export function runBlargg(relative: string, maxFrames = 20000): BlarggResult {
  const gb = new GameBoy();
  gb.loadROM(loadTestRom(relative));

  for (let frames = 0; frames < maxFrames; frames++) {
    gb.runFrame();

    const text = gb.serialText;
    if (text.includes("Passed") || text.includes("Failed")) {
      return { text, passed: text.includes("Passed") && !text.includes("Failed"), frames, timedOut: false };
    }

    // 有的 ROM 不打印，而是把结果写进卡带 RAM：0xA000 状态 + 0xA001..3 的 DE B0 61 签名。
    // 0x80 表示「还在跑」，0x00 通过、0x80+n 失败。
    if (
      gb.bus.peek(0xa001) === 0xde &&
      gb.bus.peek(0xa002) === 0xb0 &&
      gb.bus.peek(0xa003) === 0x61
    ) {
      const status = gb.bus.peek(0xa000);
      if (status !== 0x80) return { text, passed: status === 0, frames, timedOut: false };
    }

    if (gb.cpu.locked) {
      return { text, passed: false, frames, timedOut: true };
    }
  }

  return { text: gb.serialText, passed: false, frames: maxFrames, timedOut: true };
}
