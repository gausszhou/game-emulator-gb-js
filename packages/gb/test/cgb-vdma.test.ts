import { describe, expect, it } from "vitest";

import { GameBoy } from "../src/index";
import { buildRom } from "./helpers/rom";

function makeCgb(): GameBoy {
  const gameBoy = new GameBoy({ model: "cgb" });
  gameBoy.loadROM(buildRom({ cgbFlag: 0xc0 }));
  return gameBoy;
}

/** 在 WRAM 0xC000 起写入一段可识别的数据。 */
function fillWram(gameBoy: GameBoy, length: number): void {
  for (let index = 0; index < length; index++) {
    gameBoy.bus.poke(0xc000 + index, (index + 1) & 0xff);
  }
}

function setSource(gameBoy: GameBoy, source: number): void {
  gameBoy.bus.poke(0xff51, source >> 8);
  gameBoy.bus.poke(0xff52, source & 0xff);
}

function setDest(gameBoy: GameBoy, dest: number): void {
  gameBoy.bus.poke(0xff53, (dest - 0x8000) >> 8);
  gameBoy.bus.poke(0xff54, dest & 0xff);
}

describe("CGB VRAM DMA", () => {
  it("GDMA 一次搬完，FF55 读回 0xFF", () => {
    const gameBoy = makeCgb();
    const bus = gameBoy.bus;
    fillWram(gameBoy, 32);

    setSource(gameBoy, 0xc000);
    setDest(gameBoy, 0x8000);
    bus.poke(0xff55, 0x01); // 2 块，GDMA

    for (let index = 0; index < 32; index++) {
      expect(bus.peek(0x8000 + index)).toBe((index + 1) & 0xff);
    }
    expect(bus.read(0xff55)).toBe(0xff);
    // 2 块 × 8 µs = 64 个 T-cycle 的 CPU 暂停
    expect(bus.vdmaPauseCycles).toBe(64);
  });

  it("HDMA 每个 HBlank 搬一块", () => {
    const gameBoy = makeCgb();
    const bus = gameBoy.bus;
    fillWram(gameBoy, 64);

    setSource(gameBoy, 0xc000);
    setDest(gameBoy, 0x8000);
    bus.poke(0xff55, 0x83); // 4 块，HDMA
    expect(bus.read(0xff55)).toBe(0x03); // 进行中：bit7 = 0

    gameBoy.runFrame();

    for (let index = 0; index < 64; index++) {
      expect(bus.peek(0x8000 + index)).toBe((index + 1) & 0xff);
    }
    expect(bus.read(0xff55)).toBe(0xff);
  });

  it("HDMA 进行中可以取消，剩余块数保留", () => {
    const gameBoy = makeCgb();
    const bus = gameBoy.bus;
    fillWram(gameBoy, 128);

    setSource(gameBoy, 0xc000);
    setDest(gameBoy, 0x8000);
    bus.poke(0xff55, 0x87); // 8 块，HDMA

    // 走到第一个 HBlank：第一块已搬完
    while (gameBoy.ppu.mode !== 0) gameBoy.cpu.step();
    expect(bus.hdmaLength).toBe(7);

    bus.poke(0xff55, 0x00); // 取消
    expect(bus.hdmaActive).toBe(false);
    expect(bus.read(0xff55)).toBe(0x80 | 6);

    gameBoy.runFrame();
    for (let index = 16; index < 32; index++) {
      expect(bus.peek(0x8000 + index)).toBe(0);
    }
  });

  it("源地址低 4 位被忽略", () => {
    const gameBoy = makeCgb();
    const bus = gameBoy.bus;
    fillWram(gameBoy, 16);

    bus.poke(0xff51, 0xc0);
    bus.poke(0xff52, 0x05); // 实际是 0xC000
    setDest(gameBoy, 0x8000);
    bus.poke(0xff55, 0x00); // 1 块，GDMA

    expect(bus.peek(0x8000)).toBe(1);
    expect(bus.peek(0x800f)).toBe(16);
  });

  it("写入 VBK 选中的 VRAM bank", () => {
    const gameBoy = makeCgb();
    const bus = gameBoy.bus;
    fillWram(gameBoy, 16);

    bus.poke(0xff4f, 0x01);
    setSource(gameBoy, 0xc000);
    setDest(gameBoy, 0x8000);
    bus.poke(0xff55, 0x00);

    expect(gameBoy.ppu.vram[0x2000]).toBe(1);
    expect(gameBoy.ppu.vram[0x0000]).toBe(0);
  });
});
