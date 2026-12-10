import { describe, expect, it } from "vitest";
import { BUTTON, GameBoy } from "../src/index";
import { buildRom } from "./helpers/rom";

function boot(): GameBoy {
  const gb = new GameBoy();
  gb.loadROM(buildRom());
  return gb;
}

describe("Joypad（P1）", () => {
  it("默认读出 0xCF：两组都未选中，低四位为 1", () => {
    expect(boot().bus.read(0xff00)).toBe(0xcf);
  });

  it("选中动作键组后，按下的键对应位为 0", () => {
    const gb = boot();
    // bit5 = 0 选中动作键组（A / B / Select / Start）
    gb.bus.write(0xff00, 0x10);

    expect(gb.bus.read(0xff00) & 0x0f).toBe(0x0f);

    gb.joypad.state = BUTTON.A;
    expect(gb.bus.read(0xff00) & 0x0f).toBe(0x0e);

    gb.joypad.state = BUTTON.A | BUTTON.START;
    expect(gb.bus.read(0xff00) & 0x0f).toBe(0x06);
  });

  it("选中方向键组后，方向对应位为 0", () => {
    const gb = boot();
    // bit4 = 0 选中方向键组
    gb.bus.write(0xff00, 0x20);

    gb.joypad.state = BUTTON.RIGHT;
    expect(gb.bus.read(0xff00) & 0x0f).toBe(0x0e);

    gb.joypad.state = BUTTON.RIGHT | BUTTON.UP;
    expect(gb.bus.read(0xff00) & 0x0f).toBe(0x0a);
  });

  it("两组同时选中时低四位是两组结果的与", () => {
    const gb = boot();
    gb.bus.write(0xff00, 0x00);

    gb.joypad.state = BUTTON.A | BUTTON.LEFT;
    // A 把 bit0 拉低，LEFT 把 bit1 拉低，其余为 1
    expect(gb.bus.read(0xff00) & 0x0f).toBe(0x0c);
  });

  it("复位清空按键与选择位", () => {
    const gb = boot();
    gb.joypad.state = 0xff;
    gb.bus.write(0xff00, 0x00);
    gb.reset();

    expect(gb.joypad.state).toBe(0);
    expect(gb.bus.read(0xff00)).toBe(0xcf);
  });
});

describe("Joypad 中断", () => {
  it("按下会在 IF 上置位 Joypad 中断", () => {
    const gb = new GameBoy();
    gb.loadROM(buildRom());
    gb.bus.interruptFlag = 0;
    gb.bus.write(0xff00, 0x20); // 选中方向键组（bit4=0）

    gb.joypad.state |= BUTTON.RIGHT;

    expect(gb.bus.peek(0xff00) & 0x01).toBe(0x00); // 低电平有效
    expect(gb.bus.interruptFlag & 0x10).toBe(0x10);
  });

  it("松开不会请求中断", () => {
    const gb = new GameBoy();
    gb.loadROM(buildRom());
    gb.bus.write(0xff00, 0x20);
    gb.joypad.state = BUTTON.RIGHT;
    gb.bus.interruptFlag = 0;

    gb.joypad.state &= ~BUTTON.RIGHT;

    expect(gb.bus.interruptFlag & 0x10).toBe(0x00);
  });
});
