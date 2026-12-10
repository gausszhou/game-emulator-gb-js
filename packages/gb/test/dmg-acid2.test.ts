import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GameBoy, SCREEN_HEIGHT, SCREEN_WIDTH } from "../src/index";
import type { Model } from "../src/index";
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

function expectMatchesReference(gameBoy: GameBoy): void {
  const reference = decodePng(new Uint8Array(readFileSync(referencePath)));
  expect(reference.width).toBe(SCREEN_WIDTH);
  expect(reference.height).toBe(SCREEN_HEIGHT);

  let mismatches = 0;
  for (let index = 0; index < reference.pixels.length; index++) {
    const expected = 3 - reference.pixels[index];
    if (gameBoy.frameBuffer[index] !== expected) mismatches += 1;
  }

  expect(mismatches).toBe(0);
}

function runDmgAcid2(model: Model, cgbFlag?: number): GameBoy {
  const gameBoy = new GameBoy({ model });
  const rom = loadTestRom(ROM).slice();
  if (cgbFlag !== undefined) rom[0x0143] = cgbFlag;
  gameBoy.loadROM(rom);

  // 前几帧在初始化，等画面稳定后再取
  for (let frame = 0; frame < 120; frame++) gameBoy.runFrame();
  return gameBoy;
}

describe.skipIf(!existsSync(referencePath))("dmg-acid2", () => {
  it("DMG 机型像素级比对通过", { timeout: 120_000 }, () => {
    expectMatchesReference(runDmgAcid2("dmg"));
  });

  it("CGB 机型（兼容模式）像素级比对通过", { timeout: 120_000 }, () => {
    const gameBoy = runDmgAcid2("cgb");
    expect(gameBoy.cgbMode).toBe(false);
    expectMatchesReference(gameBoy);
  });

  it("CGB 机型 + 0x80 卡带（兼容模式）像素级比对通过", { timeout: 120_000 }, () => {
    const gameBoy = runDmgAcid2("cgb", 0x80);
    expect(gameBoy.cgbMode).toBe(false);
    expectMatchesReference(gameBoy);
  });
});
