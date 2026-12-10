import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GameBoy, SCREEN_HEIGHT, SCREEN_WIDTH } from "../src/index";
import { loadTestRom } from "./helpers/blargg";
import { decodePng } from "./helpers/png";

/**
 * dmg-acid2：把参考 PNG 解码成 2-bit 色号，和帧缓冲逐像素比对。
 *
 * 参考图是 2-bit 灰度（0 = 黑、3 = 白），我们的色号 0 = 最浅，
 * 所以映射关系是 `shade = 3 - pngValue`。
 */
const ROM = "dmg-acid2/dmg-acid2.gb";
const REFERENCE = "dmg-acid2/dmg-acid2-dmg.png";
const referencePath = new URL(`../../../.tmp/gb-tests/${REFERENCE}`, import.meta.url);

describe.skipIf(!existsSync(referencePath))("dmg-acid2", () => {
  it("像素级比对通过", { timeout: 120_000 }, () => {
    const gb = new GameBoy();
    gb.loadROM(loadTestRom(ROM));

    // 前几帧在初始化，等画面稳定后再取
    for (let frame = 0; frame < 120; frame++) gb.runFrame();

    const reference = decodePng(new Uint8Array(readFileSync(referencePath)));
    expect(reference.width).toBe(SCREEN_WIDTH);
    expect(reference.height).toBe(SCREEN_HEIGHT);

    let mismatches = 0;
    for (let index = 0; index < reference.pixels.length; index++) {
      const expected = 3 - reference.pixels[index];
      if (gb.frameBuffer[index] !== expected) mismatches += 1;
    }

    expect(mismatches).toBe(0);
  });
});
