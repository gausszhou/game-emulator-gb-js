import { describe, expect, it } from "vitest";

import { GameBoy } from "../src/index";
import { hasTestRom, loadTestRom } from "./helpers/blargg";

/** 读取 blargg 写进卡带 RAM（0xA000 起）的结果文本。 */
function ramText(gameBoy: GameBoy, length = 0x300): string {
  let text = "";
  for (let address = 0xa000; address < 0xa000 + length; address++) {
    const byte = gameBoy.bus.peek(address);
    text += byte >= 0x20 && byte < 0x7f ? String.fromCharCode(byte) : byte === 0 ? "" : ".";
  }
  return text.replace(/\s+/g, " ").trim();
}

/**
 * cgb_sound 的 `rom_singles` 里已经通过的用例。
 *
 * 03 / 05 / 07 与 dmg_sound 的失败项同源（DIV 相位对齐的帧序列器、negate 模式细节）；
 * 09 / 10 需要逐周期精确的 wave RAM 访问时序（当前 APU 按采样边界分块推进）。
 * 见 COMPATIBILITY.md 的已知差异。
 */
const PASSING_SINGLES = [
  "01-registers",
  "02-len ctr",
  "04-sweep",
  "06-overflow on trigger",
  "08-len ctr during power",
  "11-regs after power",
  "12-wave",
];

const ROM = "blargg/cgb_sound/rom_singles";

describe.skipIf(!hasTestRom(`${ROM}/01-registers.gb`))("blargg cgb_sound 单测", () => {
  for (const name of PASSING_SINGLES) {
    it(name, { timeout: 120_000 }, () => {
      const gameBoy = new GameBoy({ model: "cgb" });
      gameBoy.loadROM(loadTestRom(`${ROM}/${name}.gb`));

      let text = "";
      for (let frame = 0; frame < 2000; frame++) {
        gameBoy.runFrame();
        text = ramText(gameBoy);
        if (text.includes("Passed") || text.includes("Failed")) break;
      }

      expect(text).toContain("Passed");
    });
  }
});
