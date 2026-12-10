import { describe, expect, it } from "vitest";
import { GameBoy } from "../src/index";
import { buildRom } from "./helpers/rom";

function boot(): GameBoy {
  const gb = new GameBoy();
  gb.loadROM(buildRom({ program: [0x00] }));
  return gb;
}

describe("Bus 地址映射", () => {
  it("WRAM 读写与 0xE000 镜像", () => {
    const gb = boot();

    gb.bus.write(0xc123, 0x5a);
    expect(gb.bus.read(0xc123)).toBe(0x5a);
    expect(gb.bus.read(0xe123)).toBe(0x5a);
  });

  it("HRAM 读写", () => {
    const gb = boot();

    gb.bus.write(0xff80, 0x77);
    expect(gb.bus.read(0xff80)).toBe(0x77);
  });

  it("未映射区读 0xFF", () => {
    expect(boot().bus.read(0xfea0)).toBe(0xff);
  });

  it("ROM 区读卡带内容", () => {
    const gb = boot();
    // header 里的类型字节
    expect(gb.bus.read(0x0147)).toBe(0x00);
  });

  it("IE 位于 0xFFFF", () => {
    const gb = boot();

    gb.bus.write(0xffff, 0x1f);
    expect(gb.bus.read(0xffff)).toBe(0x1f);
  });

  it("IF 高位读 1，写入只保留低 5 位", () => {
    const gb = boot();

    gb.bus.write(0xff0f, 0xff);
    expect(gb.bus.read(0xff0f)).toBe(0xff);
    expect(gb.bus.interruptFlag).toBe(0x1f);
  });

  it("boot ROM 覆盖 0x0000–0x00FF，写 0xFF50 后解除", () => {
    const gb = boot();
    const bootRom = new Uint8Array(0x100).fill(0x11);
    gb.loadBootROM(bootRom);

    expect(gb.bus.read(0x0000)).toBe(0x11);
    expect(gb.cpu.pc).toBe(0x0000);

    gb.bus.write(0xff50, 0x01);
    expect(gb.bus.read(0x0000)).toBe(gb.cartridge?.rom[0x0000]);
  });

  it("启动 ROM 长度必须是 256 字节", () => {
    const gb = boot();
    expect(() => gb.loadBootROM(new Uint8Array(0x100).subarray(1))).toThrow(/256/);
  });
});

describe("OAM DMA", () => {
  it("写 0xFF46 启动 640 T-cycle 的拷贝", () => {
    const gb = boot();

    for (let index = 0; index < 0xa0; index++) {
      gb.bus.poke(0xc000 + index, (index + 1) & 0xff);
    }
    gb.bus.write(0xff46, 0xc0);

    expect(gb.bus.dmaActive).toBe(true);
    expect(gb.ppu.oam[0]).toBe(0x01); // 第一个字节已经搬了

    gb.bus.tick(636);
    expect(gb.bus.dmaActive).toBe(false);
    expect(gb.ppu.oam[0]).toBe(0x01);
    expect(gb.ppu.oam[0x9f]).toBe(0xa0);
  });

  it("DMA 期间 CPU 只能访问 HRAM", () => {
    const gb = boot();
    gb.bus.write(0xff46, 0xc0);

    gb.bus.poke(0xff80, 0x42);
    expect(gb.bus.read(0xff80)).toBe(0x42);
    expect(gb.bus.read(0xc000)).toBe(0xff); // WRAM 被挡住
    expect(gb.bus.read(0x0150)).toBe(0xff); // ROM 也被挡住
  });
});
