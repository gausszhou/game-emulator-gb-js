import { describe, expect, it } from "vitest";
import { GameBoy, SCREEN_WIDTH } from "../src/index";
import { assemble } from "./helpers/asm";
import { buildRom } from "./helpers/rom";

function boot(): GameBoy {
  const gb = new GameBoy();
  gb.loadROM(buildRom({ program: assemble("halt", 0x0150) }));
  return gb;
}

/** 把图块号写到 0x9800 起的背景映射表。 */
function setMap(gb: GameBoy, index: number, tile: number): void {
  gb.bus.poke(0x9800 + index, tile);
}

/** 造一块纯色图块（colorIndex 全部相同）。 */
function fillTile(gb: GameBoy, tile: number, colorIndex: number): void {
  const base = tile * 16;
  const low = colorIndex & 1 ? 0xff : 0x00;
  const high = colorIndex & 2 ? 0xff : 0x00;
  for (let row = 0; row < 8; row++) {
    gb.bus.poke(0x8000 + base + row * 2, low);
    gb.bus.poke(0x8000 + base + row * 2 + 1, high);
  }
}

describe("PPU 背景层", () => {
  it("图块位平面按位合成色号", () => {
    const gb = boot();
    gb.bus.poke(0xff47, 0xe4); // BGP：0→0 1→1 2→2 3→3
    // 图块 0 第 0 行：低平面 10101010，高平面 0
    gb.bus.poke(0x8000, 0xaa);
    gb.bus.poke(0x8001, 0x00);
    setMap(gb, 0, 0);

    gb.runFrame();

    expect(gb.frameBuffer[0]).toBe(1);
    expect(gb.frameBuffer[1]).toBe(0);
    expect(gb.frameBuffer[8]).toBe(1); // 下一个图块
    expect(gb.frameBuffer[SCREEN_WIDTH]).toBe(0); // 第 1 行是全 0
  });

  it("SCX 横向滚动", () => {
    const gb = boot();
    gb.bus.poke(0xff47, 0xe4);
    fillTile(gb, 0, 0);
    fillTile(gb, 1, 1);
    setMap(gb, 0, 0);
    setMap(gb, 1, 1);

    gb.bus.poke(0xff43, 8); // 向右滚 8 像素
    gb.runFrame();

    expect(gb.frameBuffer[0]).toBe(1); // 左边变成 tile 1
    expect(gb.frameBuffer[8]).toBe(0); // 再回到 tile 0
  });

  it("SCY 纵向滚动", () => {
    const gb = boot();
    gb.bus.poke(0xff47, 0xe4);
    fillTile(gb, 0, 0);
    fillTile(gb, 1, 1);
    setMap(gb, 0, 0);
    setMap(gb, 32, 1); // 映射表第 1 行

    gb.bus.poke(0xff42, 8);
    gb.runFrame();

    expect(gb.frameBuffer[0]).toBe(1);
  });

  it("BGP 决定色号到明暗的映射", () => {
    const gb = boot();
    gb.bus.poke(0xff47, 0x1b); // 反色：色号 1 → 明暗 2
    fillTile(gb, 0, 1);
    setMap(gb, 0, 0);

    gb.runFrame();
    expect(gb.frameBuffer[0]).toBe(2);
  });

  it("背景关闭时整屏是 BGP 的 0 号色", () => {
    const gb = boot();
    gb.bus.poke(0xff47, 0x1b);
    gb.bus.poke(0xff40, 0x80); // LCD 开、BG 关

    gb.runFrame();
    expect(gb.frameBuffer[0]).toBe(3); // 0x1b 的 0 号色是 3
  });
});

describe("PPU 时序", () => {
  it("模式按 dot 依次切换", () => {
    const gb = boot();
    expect(gb.ppu.mode).toBe(2);

    gb.bus.tick(80);
    expect(gb.ppu.mode).toBe(3);

    gb.bus.tick(172); // 到 dot 252
    expect(gb.ppu.mode).toBe(0);

    gb.bus.tick(204); // 走完这一行
    expect(gb.ppu.ly).toBe(1);
    expect(gb.ppu.mode).toBe(2);
  });

  it("进入第 144 行时请求 VBlank 中断", () => {
    const gb = boot();
    gb.bus.interruptFlag = 0;
    gb.bus.tick(456 * 144);

    expect(gb.ppu.ly).toBe(144);
    expect(gb.ppu.mode).toBe(1);
    expect(gb.bus.interruptFlag & 0x01).toBe(0x01);
  });

  it("LYC=LY 置 STAT 位并触发 STAT 中断", () => {
    const gb = boot();
    gb.bus.poke(0xff45, 10); // LYC = 10
    gb.bus.poke(0xff41, 0x40); // 打开 LYC 中断
    gb.bus.interruptFlag = 0;

    gb.bus.tick(456 * 10);

    expect(gb.bus.peek(0xff41) & 0x04).toBe(0x04);
    expect(gb.bus.interruptFlag & 0x02).toBe(0x02);
  });

  it("一帧之后 LY 回到 0 并置位帧标志", () => {
    const gb = boot();
    gb.runFrame();

    expect(gb.ppu.ly).toBeLessThan(10);
    expect(gb.ppu.frameReady).toBe(true);
  });
});
