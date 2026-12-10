import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BUTTON, GameBoy } from "../src/index";

/**
 * 端到端用例：直接跑仓库里那份演示 ROM（apps/web/public/demo.gb）。
 *
 * 它由 scripts/make-demo-rom.mjs 生成，覆盖 CPU → VRAM → PPU → 输入的完整链路：
 * 画面有竖条、方向键能滚动、A 键能换调色板。文件缺失时跳过。
 */
const demoPath = new URL("../../../apps/web/public/demo.gb", import.meta.url);
const available = existsSync(demoPath);

function load(): GameBoy {
  const gb = new GameBoy();
  gb.loadROM(new Uint8Array(readFileSync(demoPath)));
  return gb;
}

describe.skipIf(!available)("演示 ROM", () => {
  it("是可加载的 ROM ONLY 合成卡带", () => {
    const gb = load();

    expect(gb.cartridge?.header.title).toBe("GB DEMO");
    expect(gb.cartridge?.header.cartridgeType).toBe(0x00);
  });

  it("画出 8 像素竖条（至少两种色号）", () => {
    const gb = load();
    // 第一帧里前半部分还在填映射表，跑到第二帧才是完整画面
    gb.runFrame();
    gb.runFrame();

    const shades = new Set(gb.frameBuffer);
    expect(shades.has(0)).toBe(true);
    expect(shades.has(3)).toBe(true);

    // 每 8 像素一换：第 0 与第 8 像素不同色
    expect(gb.frameBuffer[0]).not.toBe(gb.frameBuffer[8]);
  });

  it("按住方向键会滚动背景", () => {
    const gb = load();
    gb.runFrame();

    const before = gb.ppu.scx;
    gb.joypad.state |= BUTTON.RIGHT;
    for (let frame = 0; frame < 10; frame++) gb.runFrame();

    expect(gb.ppu.scx).toBeGreaterThan(before);
  });

  it("按 A 切换调色板，且按住只切换一次", () => {
    const gb = load();
    gb.runFrame();

    const before = gb.ppu.bgp;
    gb.joypad.state |= BUTTON.A;
    for (let frame = 0; frame < 4; frame++) gb.runFrame();
    const changed = gb.ppu.bgp;

    expect(changed).not.toBe(before);

    // 继续按住不应该反复切换
    for (let frame = 0; frame < 4; frame++) gb.runFrame();
    expect(gb.ppu.bgp).toBe(changed);
  });
});
