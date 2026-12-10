import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { GameBoy, SCREEN_HEIGHT, SCREEN_WIDTH } from "../src/index";
import { loadTestRom } from "./helpers/blargg";
import { decodePngRgb } from "./helpers/png";

/**
 * cgb-acid2：CGB 模式的像素级验收。
 *
 * 参考图是调色板 PNG，README 给出的 5-bit → 8-bit 公式是 `(r << 3) | (r >> 2)`，
 * 与 Web 端的扩展方式一致。逐像素比较 rgbBuffer。
 */
const ROM = "cgb-acid2/cgb-acid2.gbc";
const REFERENCE = "cgb-acid2/reference.png";
const referencePath = new URL(`../../../.tmp/gb-tests/${REFERENCE}`, import.meta.url);

function expand5(value: number): number {
  return (value << 3) | (value >> 2);
}

describe.skipIf(!existsSync(referencePath))("cgb-acid2", () => {
  it("CGB 模式像素级比对通过", { timeout: 120_000 }, () => {
    const gameBoy = new GameBoy({ model: "cgb" });
    gameBoy.loadROM(loadTestRom(ROM));
    expect(gameBoy.cgbMode).toBe(true);

    for (let frame = 0; frame < 180; frame++) gameBoy.runFrame();

    const reference = decodePngRgb(new Uint8Array(readFileSync(referencePath)));
    expect(reference.width).toBe(SCREEN_WIDTH);
    expect(reference.height).toBe(SCREEN_HEIGHT);

    let mismatches = 0;
    const samples: number[] = [];
    for (let index = 0; index < SCREEN_WIDTH * SCREEN_HEIGHT; index++) {
      const color = gameBoy.rgbBuffer[index];
      const red = expand5(color & 0x1f);
      const green = expand5((color >> 5) & 0x1f);
      const blue = expand5((color >> 10) & 0x1f);
      const expected = index * 3;
      if (
        reference.rgb[expected] !== red ||
        reference.rgb[expected + 1] !== green ||
        reference.rgb[expected + 2] !== blue
      ) {
        mismatches += 1;
        if (samples.length < 12) {
          samples.push(index, reference.rgb[expected], red, reference.rgb[expected + 1], green, reference.rgb[expected + 2], blue);
        }
      }
    }

    if (mismatches > 0) console.log(`### mismatches=${mismatches}`, samples.join(" "));
    expect(mismatches).toBe(0);
  });
});
