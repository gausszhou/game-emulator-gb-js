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
 * dmg_sound 的 `rom_singles` 里已经通过的用例。
 *
 * 其余用例（03-trigger、05-sweep details、07-len sweep period sync、
 * 09/10/12-wave*）依赖 DIV 相位对齐的帧序列器与逐周期 wave RAM 访问时序，
 * 目前仍是已知差异，见 COMPATIBILITY.md。
 */
const PASSING_SINGLES = [
  "01-registers",
  "02-len ctr",
  "04-sweep",
  "06-overflow on trigger",
  "08-len ctr during power",
];

const ROM = "blargg/dmg_sound/rom_singles";

describe.skipIf(!hasTestRom(`${ROM}/01-registers.gb`))("blargg dmg_sound 单测", () => {
  for (const name of PASSING_SINGLES) {
    it(name, { timeout: 120_000 }, () => {
      const gameBoy = new GameBoy();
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
