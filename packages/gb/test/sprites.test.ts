import { describe, expect, it } from "vitest";
import { GameBoy, SCREEN_WIDTH } from "../src/index";
import { assemble } from "./helpers/asm";
import { buildRom } from "./helpers/rom";

function boot(): GameBoy {
  const gb = new GameBoy();
  gb.loadROM(buildRom({ program: assemble("halt", 0x0150) }));
  gb.bus.poke(0xff47, 0xe4); // BGP：恒等
  gb.bus.poke(0xff48, 0xe4); // OBP0：恒等
  gb.bus.poke(0xff49, 0xe4); // OBP1：恒等
  return gb;
}

/** 造一块纯色图块。 */
function fillTile(gb: GameBoy, tile: number, colorIndex: number): void {
  const low = colorIndex & 1 ? 0xff : 0x00;
  const high = colorIndex & 2 ? 0xff : 0x00;
  for (let row = 0; row < 8; row++) {
    gb.bus.poke(0x8000 + tile * 16 + row * 2, low);
    gb.bus.poke(0x8000 + tile * 16 + row * 2 + 1, high);
  }
}

/** 写一条 OAM 记录；屏幕坐标 (x, y) 是精灵左上角。 */
function setSprite(
  gb: GameBoy,
  index: number,
  x: number,
  y: number,
  tile: number,
  flags = 0,
): void {
  const base = index * 4;
  gb.bus.poke(0xfe00 + base, y + 16);
  gb.bus.poke(0xfe00 + base + 1, x + 8);
  gb.bus.poke(0xfe00 + base + 2, tile);
  gb.bus.poke(0xfe00 + base + 3, flags);
}

function pixel(gb: GameBoy, x: number, y: number): number {
  return gb.frameBuffer[y * SCREEN_WIDTH + x];
}

describe("PPU 精灵层", () => {
  it("把精灵画在指定位置，色 0 透明", () => {
    const gb = boot();
    gb.bus.poke(0xff40, 0x93); // LCD 开 + OBJ 使能
    fillTile(gb, 1, 3);

    // 图块 1 的第 0 行：低平面 11110000，高平面 11110000 → 左 4 像素色 3，右 4 像素色 0
    gb.bus.poke(0x8000 + 16, 0xf0);
    gb.bus.poke(0x8000 + 16 + 1, 0xf0);

    setSprite(gb, 0, 10, 10, 1);
    gb.runFrame();

    expect(pixel(gb, 10, 10)).toBe(3);
    expect(pixel(gb, 13, 10)).toBe(3);
    expect(pixel(gb, 14, 10)).toBe(0); // 透明，露出背景色 0
    expect(pixel(gb, 9, 10)).toBe(0); // 精灵左边
  });

  it("X 翻转", () => {
    const gb = boot();
    gb.bus.poke(0xff40, 0x93);
    gb.bus.poke(0x8000 + 16, 0xf0); // 左 4 像素不透明
    gb.bus.poke(0x8000 + 17, 0xf0);

    setSprite(gb, 0, 10, 10, 1, 0x20); // X 翻转
    gb.runFrame();

    expect(pixel(gb, 10, 10)).toBe(0);
    expect(pixel(gb, 14, 10)).toBe(3);
  });

  it("Y 翻转", () => {
    const gb = boot();
    gb.bus.poke(0xff40, 0x93);
    // 第 0 行不透明、其余行透明
    gb.bus.poke(0x8000 + 16, 0xff);
    gb.bus.poke(0x8000 + 17, 0xff);

    setSprite(gb, 0, 10, 10, 1, 0x40); // Y 翻转：第 0 行跑到最下面
    gb.runFrame();

    expect(pixel(gb, 10, 10)).toBe(0);
    expect(pixel(gb, 10, 17)).toBe(3);
  });

  it("8×16 模式用成对的两个图块", () => {
    const gb = boot();
    gb.bus.poke(0xff40, 0x97); // OBJ 8×16
    fillTile(gb, 2, 1);
    fillTile(gb, 3, 2);

    setSprite(gb, 0, 10, 10, 2);
    gb.runFrame();

    expect(pixel(gb, 10, 10)).toBe(1); // 上半：图块 2
    expect(pixel(gb, 10, 18)).toBe(2); // 下半：图块 3
  });

  it("X 更小的精灵优先", () => {
    const gb = boot();
    gb.bus.poke(0xff40, 0x93);
    fillTile(gb, 1, 1);
    fillTile(gb, 2, 2);

    setSprite(gb, 0, 20, 10, 1); // 后写、X 更大
    setSprite(gb, 1, 15, 10, 2); // X 更小，重叠区域应该赢
    gb.runFrame();

    expect(pixel(gb, 20, 10)).toBe(2); // 重叠：X 小者优先
    expect(pixel(gb, 24, 10)).toBe(1); // 只有 X 大的那个覆盖
  });

  it("BG 优先位：背景非 0 时盖住精灵", () => {
    const gb = boot();
    gb.bus.poke(0xff40, 0x93);
    fillTile(gb, 0, 3); // 背景整屏色 3
    fillTile(gb, 1, 1); // 精灵色 1

    setSprite(gb, 0, 10, 10, 1, 0x80); // 躲在背景后面
    gb.runFrame();
    expect(pixel(gb, 10, 10)).toBe(3);

    // 背景是色 0 时，精灵仍然可见
    fillTile(gb, 0, 0);
    gb.runFrame();
    expect(pixel(gb, 10, 10)).toBe(1);
  });

  it("每行最多 10 个精灵", () => {
    const gb = boot();
    gb.bus.poke(0xff40, 0x93);
    fillTile(gb, 1, 1);

    for (let index = 0; index < 11; index++) {
      setSprite(gb, index, index * 10, 10, 1);
    }
    gb.runFrame();

    expect(pixel(gb, 0, 10)).toBe(1);
    expect(pixel(gb, 90, 10)).toBe(1); // 第 10 个
    expect(pixel(gb, 100, 10)).toBe(0); // 第 11 个被丢弃
  });
});

describe("PPU 窗口层", () => {
  it("WX / WY 决定窗口起点", () => {
    const gb = boot();
    gb.bus.poke(0xff40, 0xf1); // 窗口使能 + 窗口映射 0x9C00 + 背景
    fillTile(gb, 0, 0);
    fillTile(gb, 1, 3);
    // 窗口映射表（0x9C00）用色 3，背景映射表（0x9800）用色 0
    for (let index = 0; index < 32 * 32; index++) gb.bus.poke(0x9c00 + index, 1);

    gb.bus.poke(0xff4a, 0); // WY
    gb.bus.poke(0xff4b, 50); // WX：屏幕 x=43 起
    gb.runFrame();

    expect(pixel(gb, 42, 0)).toBe(0); // 背景
    expect(pixel(gb, 43, 0)).toBe(3); // 窗口
    expect(pixel(gb, 43, 143)).toBe(3); // 整列都在窗口里
  });
});

describe("PPU 访问阻塞", () => {
  it("mode 3 读 VRAM 得 0xFF，mode 2 读 OAM 得 0xFF", () => {
    const gb = boot();

    // 推进到 mode 2（dot < 80）
    gb.ppu.step(10);
    expect(gb.ppu.mode).toBe(2);
    expect(gb.bus.read(0xfe00)).toBe(0xff);
    expect(gb.bus.read(0x8000)).toBe(gb.ppu.vram[0]); // mode 2 不挡 VRAM

    // 推进到 mode 3（80 ≤ dot < 252）
    gb.ppu.step(100);
    expect(gb.ppu.mode).toBe(3);
    expect(gb.bus.read(0x8000)).toBe(0xff);
  });
});
