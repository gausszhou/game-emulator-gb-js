import { describe, expect, it } from "vitest";
import { GameBoy } from "../src/index";
import { buildRom } from "./helpers/rom";

function boot(): GameBoy {
  const gb = new GameBoy();
  gb.loadROM(buildRom());
  return gb;
}

describe("Timer（DIV）", () => {
  it("跳过启动 ROM 后 DIV 为 0xAB", () => {
    expect(boot().bus.read(0xff04)).toBe(0xab);
  });

  it("每 256 个 T-cycle DIV 加一", () => {
    const gb = boot();
    // 用 peek 读，避免 read 自带的那 4 个 T-cycle 干扰计数
    const start = gb.bus.peek(0xff04);
    expect(start).toBe(0xab);

    gb.bus.tick(256);
    expect(gb.bus.peek(0xff04)).toBe(0xac);

    gb.bus.tick(255);
    expect(gb.bus.peek(0xff04)).toBe(0xac);

    gb.bus.tick(1);
    expect(gb.bus.peek(0xff04)).toBe(0xad);
  });

  it("写 DIV 会把它清零", () => {
    const gb = boot();
    gb.bus.write(0xff04, 0xff);
    expect(gb.bus.read(0xff04)).toBe(0x00);
  });

  it("TIMA / TMA 可读写，TAC 高位读 1", () => {
    const gb = boot();

    gb.bus.write(0xff05, 0x12);
    gb.bus.write(0xff06, 0x34);
    gb.bus.write(0xff07, 0x05);

    expect(gb.bus.read(0xff05)).toBe(0x12);
    expect(gb.bus.read(0xff06)).toBe(0x34);
    expect(gb.bus.read(0xff07)).toBe(0xfd);
  });
});

describe("Timer（TIMA / 边沿）", () => {
  it("在所选位的下降沿自增", () => {
    const gb = boot();
    gb.bus.write(0xff07, 0x05); // 启用，bit3 → 每 16 T-cycle
    gb.bus.write(0xff05, 0x00);

    gb.bus.tick(16);
    expect(gb.bus.peek(0xff05)).toBe(0x01);

    gb.bus.tick(32);
    expect(gb.bus.peek(0xff05)).toBe(0x03);
  });

  it("溢出后延迟 4 个 T-cycle 才重装并请求中断", () => {
    const gb = boot();
    gb.bus.interruptFlag = 0;
    gb.bus.write(0xff06, 0x42); // TMA
    gb.bus.write(0xff07, 0x05);
    gb.bus.write(0xff05, 0xff);

    expect(gb.bus.peek(0xff05)).toBe(0xff);

    gb.bus.tick(16); // 下一次下降沿 → 溢出
    expect(gb.bus.peek(0xff05)).toBe(0x00);
    expect(gb.bus.interruptFlag & 0x04).toBe(0x00); // 中断还没来

    gb.bus.tick(4); // 延迟结束 → 重装
    expect(gb.bus.peek(0xff05)).toBe(0x42);
    expect(gb.bus.interruptFlag & 0x04).toBe(0x04);
  });

  it("延迟期间写 TIMA 会取消重装", () => {
    const gb = boot();
    gb.bus.interruptFlag = 0;
    gb.bus.write(0xff06, 0x42);
    gb.bus.write(0xff07, 0x05);
    gb.bus.write(0xff05, 0xff);
    gb.bus.tick(16);

    expect(gb.bus.peek(0xff05)).toBe(0x00);

    gb.bus.write(0xff05, 0x10);
    gb.bus.tick(8);

    expect(gb.bus.peek(0xff05)).toBeGreaterThanOrEqual(0x10);
    expect(gb.bus.interruptFlag & 0x04).toBe(0x00);
  });

  it("写 DIV 时若所选位为 1，会多自增一次", () => {
    const gb = boot();
    gb.bus.write(0xff07, 0x07); // 启用，bit7 → 每 256 T-cycle
    gb.bus.write(0xff05, 0x00);
    gb.bus.tick(128); // 0xAB88：bit7 为 1

    expect(gb.bus.peek(0xff04) & 0x80).toBe(0x80);
    expect(gb.bus.peek(0xff05)).toBe(0x00);

    gb.bus.write(0xff04, 0x01); // 清零同时制造下降沿
    expect(gb.bus.peek(0xff05)).toBe(0x01);
  });

  it("关闭计时器时 TIMA 不动", () => {
    const gb = boot();
    gb.bus.write(0xff07, 0x00);
    gb.bus.write(0xff05, 0x00);
    gb.bus.tick(256);

    expect(gb.bus.peek(0xff05)).toBe(0x00);
  });
});
