import { describe, expect, it } from "vitest";

import { GameBoy, PPU } from "../src/index";
import { buildRom } from "./helpers/rom";

/** 以 CGB 机型装载一张指定 header 标志的卡带。 */
function cgbMachine(cgbFlag: number): GameBoy {
  const gameBoy = new GameBoy({ model: "cgb" });
  gameBoy.loadROM(buildRom({ cgbFlag }));
  return gameBoy;
}

describe("机型与卡带路由", () => {
  it("默认机型是 DMG，且拒绝 0xC0 卡带", () => {
    const gameBoy = new GameBoy();
    expect(gameBoy.model).toBe("dmg");
    expect(() => gameBoy.loadROM(buildRom({ cgbFlag: 0xc0 }))).toThrow(/CGB 专用卡带/);
  });

  it("CGB 机型接受 0xC0 卡带并进入 CGB 模式", () => {
    const gameBoy = cgbMachine(0xc0);
    expect(gameBoy.cgbMode).toBe(true);
    expect(gameBoy.bus.read(0xff4c)).toBe(0x00);
    expect(gameBoy.bus.read(0xff4d)).toBe(0x7e);
    expect(gameBoy.bus.read(0xff70)).toBe(0xf9);
    expect(gameBoy.bus.read(0xff4f)).toBe(0xfe);
  });

  it("0x80 与 0x00 卡带在 CGB 机型上进入兼容模式", () => {
    for (const flag of [0x80, 0x00]) {
      const gameBoy = cgbMachine(flag);
      expect(gameBoy.cgbMode).toBe(false);
      expect(gameBoy.bus.read(0xff4c)).toBe(0x80);
      expect(gameBoy.bus.read(0xff4d)).toBe(0xff);
      expect(gameBoy.bus.read(0xff70)).toBe(0xff);
      expect(gameBoy.bus.read(0xff4f)).toBe(0xfe);
    }
  });

  it("CGB 兼容标志的解析", () => {
    const gameBoy = cgbMachine(0x80);
    expect(gameBoy.cartridge?.isCgbCompatible).toBe(true);
    expect(gameBoy.cartridge?.isColorOnly).toBe(false);
  });
});

describe("CGB 后置状态", () => {
  it("CPU 寄存器使用 CGB 的后置值", () => {
    const gameBoy = cgbMachine(0xc0);
    expect([gameBoy.cpu.a, gameBoy.cpu.f]).toEqual([0x11, 0x80]);
    expect([gameBoy.cpu.b, gameBoy.cpu.c]).toEqual([0x00, 0x00]);
    expect([gameBoy.cpu.d, gameBoy.cpu.e]).toEqual([0xff, 0x56]);
    expect([gameBoy.cpu.h, gameBoy.cpu.l]).toEqual([0x00, 0x0d]);
    expect(gameBoy.cpu.sp).toBe(0xfffe);
    expect(gameBoy.cpu.pc).toBe(0x0100);
  });

  it("调色板初始化为白色，VRAM bank 为 0", () => {
    const gameBoy = cgbMachine(0xc0);
    expect(gameBoy.ppu.vramBank).toBe(0);
    expect(Array.from(gameBoy.ppu.bgPalettes.slice(0, 2))).toEqual([0xff, 0x7f]);
    expect(Array.from(gameBoy.ppu.objPalettes.slice(0, 2))).toEqual([0xff, 0x7f]);
  });
});

describe("WRAM bank（SVBK）", () => {
  it("D000–DFFF 跟随 SVBK，C000–CFFF 固定", () => {
    const gameBoy = cgbMachine(0xc0);
    const bus = gameBoy.bus;

    bus.poke(0xc000, 0xaa);
    bus.poke(0xd000, 0x11);
    bus.write(0xff70, 0x02);
    expect(bus.peek(0xd000)).toBe(0x00);
    bus.poke(0xd000, 0x22);
    bus.write(0xff70, 0x01);
    expect(bus.peek(0xd000)).toBe(0x11);
    bus.write(0xff70, 0x02);
    expect(bus.peek(0xd000)).toBe(0x22);
    expect(bus.peek(0xc000)).toBe(0xaa);
  });

  it("写 0 会映射为 bank 1，读回带高位 1", () => {
    const gameBoy = cgbMachine(0xc0);
    gameBoy.bus.write(0xff70, 0x00);
    expect(gameBoy.bus.svbk).toBe(1);
    expect(gameBoy.bus.read(0xff70)).toBe(0xf9);
  });

  it("回显 RAM 跟随当前 bank", () => {
    const gameBoy = cgbMachine(0xc0);
    const bus = gameBoy.bus;
    bus.write(0xff70, 0x03);
    bus.poke(0xd000, 0x5a);
    expect(bus.peek(0xf000)).toBe(0x5a);
    bus.poke(0xe000, 0x77);
    expect(bus.peek(0xc000)).toBe(0x77);
  });

  it("DMG 机型忽略 SVBK，D000 与 C000 连续", () => {
    const gameBoy = new GameBoy();
    gameBoy.loadROM(buildRom());
    gameBoy.bus.write(0xff70, 0x07);
    expect(gameBoy.bus.read(0xff70)).toBe(0xff);
    gameBoy.bus.poke(0xd000, 0x33);
    expect(gameBoy.bus.peek(0xd000)).toBe(0x33);
  });
});

describe("VRAM bank（VBK）", () => {
  it("两个 bank 互相隔离", () => {
    const gameBoy = cgbMachine(0xc0);
    const bus = gameBoy.bus;

    bus.write(0xff4f, 0x00);
    bus.poke(0x8000, 0x12);
    bus.write(0xff4f, 0x01);
    bus.poke(0x8000, 0x34);
    expect(bus.peek(0x8000)).toBe(0x34);
    expect(bus.read(0xff4f)).toBe(0xff);
    bus.write(0xff4f, 0x00);
    expect(bus.peek(0x8000)).toBe(0x12);
    expect(bus.read(0xff4f)).toBe(0xfe);
  });

  it("兼容模式下 VBK 写入无效", () => {
    const gameBoy = cgbMachine(0x80);
    gameBoy.bus.write(0xff4f, 0x01);
    expect(gameBoy.bus.ppu.vramBank).toBe(0);
    expect(gameBoy.bus.read(0xff4f)).toBe(0xfe);
  });
});

describe("CGB 调色板", () => {
  it("BCPD 按索引读写，bit7 自动递增", () => {
    const gameBoy = cgbMachine(0xc0);
    const bus = gameBoy.bus;

    bus.write(0xff68, 0x80);
    expect(bus.read(0xff68)).toBe(0xc0);
    bus.write(0xff69, 0x12);
    expect(bus.read(0xff68)).toBe(0xc1);
    bus.write(0xff69, 0x34);
    expect(Array.from(gameBoy.ppu.bgPalettes.slice(0, 2))).toEqual([0x12, 0x34]);

    bus.write(0xff68, 0x00);
    expect(bus.read(0xff69)).toBe(0x12);
    bus.write(0xff68, 0x01);
    expect(bus.read(0xff69)).toBe(0x34);
  });

  it("OCPD 与 OBJ 调色板", () => {
    const gameBoy = cgbMachine(0xc0);
    const bus = gameBoy.bus;
    bus.write(0xff6a, 0x02);
    bus.write(0xff6b, 0xab);
    expect(gameBoy.ppu.objPalettes[2]).toBe(0xab);
    bus.write(0xff6a, 0x02);
    expect(bus.read(0xff6b)).toBe(0xab);
  });

  it("兼容模式与 DMG 机型读调色板返回 0xFF", () => {
    const compat = cgbMachine(0x80);
    expect(compat.bus.read(0xff69)).toBe(0xff);
    compat.bus.write(0xff69, 0x12);
    expect(compat.ppu.bgPalettes[0]).toBe(0xff);

    const dmg = new GameBoy();
    dmg.loadROM(buildRom());
    expect(dmg.bus.read(0xff69)).toBe(0xff);
  });
});

describe("CGB 其它寄存器", () => {
  it("KEY1 的预备位可写，DMG 读 0xFF", () => {
    const gameBoy = cgbMachine(0xc0);
    gameBoy.bus.write(0xff4d, 0x01);
    expect(gameBoy.bus.read(0xff4d)).toBe(0x7f);
    expect(gameBoy.bus.read(0xff4d) & 0x80).toBe(0);

    const dmg = new GameBoy();
    dmg.loadROM(buildRom());
    dmg.bus.write(0xff4d, 0x01);
    expect(dmg.bus.read(0xff4d)).toBe(0xff);
  });

  it("HDMA 源/目标寄存器只写，读回 0xFF", () => {
    const gameBoy = cgbMachine(0xc0);
    const bus = gameBoy.bus;
    bus.write(0xff51, 0x12);
    bus.write(0xff52, 0x30);
    bus.write(0xff53, 0x02);
    bus.write(0xff54, 0x40);
    expect(bus.read(0xff51)).toBe(0xff);
    expect(bus.read(0xff52)).toBe(0xff);
    expect(bus.read(0xff53)).toBe(0xff);
    expect(bus.read(0xff54)).toBe(0xff);
  });

  it("PCM12 / PCM34 在 CGB 模式下只读", () => {
    const gameBoy = cgbMachine(0xc0);
    gameBoy.bus.write(0xff76, 0xff);
    expect(gameBoy.bus.read(0xff76)).toBe(0x00);
  });
});

describe("启动 ROM", () => {
  it("CGB 机型接受 0x900 字节镜像，0x0000–0x08FF 被覆盖", () => {
    const gameBoy = new GameBoy({ model: "cgb" });
    gameBoy.loadROM(buildRom({ cgbFlag: 0xc0 }));
    const boot = new Uint8Array(0x900);
    for (let index = 0; index < boot.length; index++) boot[index] = index & 0xff;
    gameBoy.loadBootROM(boot);

    expect(gameBoy.cpu.pc).toBe(0x0000);
    expect(gameBoy.bus.peek(0x0000)).toBe(0x00);
    expect(gameBoy.bus.peek(0x0001)).toBe(0x01);
    // 0x0100–0x01FF 仍映射到卡带，boot ROM 从这里读 header
    expect(gameBoy.bus.peek(0x0100)).toBe(gameBoy.cartridge?.rom[0x0100]);
    expect(gameBoy.bus.peek(0x0200)).toBe(0x00);
    expect(gameBoy.bus.peek(0x08ff)).toBe(0xff);

    gameBoy.bus.poke(0xff50, 0x01);
    expect(gameBoy.bus.peek(0x0000)).toBe(gameBoy.cartridge?.rom[0]);
  });

  it("DMG 机型仍接受 256 字节镜像", () => {
    const gameBoy = new GameBoy();
    gameBoy.loadROM(buildRom());
    const boot = new Uint8Array(0x100).fill(0x3e);
    gameBoy.loadBootROM(boot);
    expect(gameBoy.cpu.pc).toBe(0x0000);
    expect(gameBoy.bus.peek(0x0000)).toBe(0x3e);
  });

  it("非法大小会抛错", () => {
    const gameBoy = new GameBoy();
    expect(() => gameBoy.loadBootROM(new Uint8Array(0x200))).toThrow(/启动 ROM/);
  });
});

describe("CGB 颜色输出", () => {
  it("CGB 模式下 rgbBuffer 用 BG 调色板 0 上色", () => {
    const ppu = new PPU();
    ppu.cgb = true;
    ppu.cgbMode = true;
    ppu.reset();
    ppu.bgPalettes[0] = 0x34;
    ppu.bgPalettes[1] = 0x12;
    ppu.lcdc = 0x91;

    for (let cycles = 0; cycles < 70224; cycles += 4) ppu.step(4);

    expect(ppu.frameReady).toBe(true);
    expect(ppu.rgbBuffer[0]).toBe(0x1234);
  });

  it("CGB 模式精灵使用 OBJ 调色板 0", () => {
    const ppu = new PPU();
    ppu.cgb = true;
    ppu.cgbMode = true;
    ppu.reset();
    ppu.bgPalettes[0] = 0x00;
    ppu.bgPalettes[1] = 0x00;
    ppu.objPalettes[2] = 0x1f; // OBJ 颜色 1 = 红
    ppu.objPalettes[3] = 0x00;
    ppu.vram[0] = 0x80; // 图块 0 的第 0 个像素 = 颜色 1
    ppu.oam[0] = 16; // Y：屏幕第 0 行
    ppu.oam[1] = 8; // X：屏幕第 0 列
    ppu.oam[2] = 0; // 图块 0
    ppu.oam[3] = 0; // 调色板 0
    ppu.lcdc = 0x93;

    for (let cycles = 0; cycles < 70224; cycles += 4) ppu.step(4);

    expect(ppu.rgbBuffer[0]).toBe(0x001f);
  });

  it("兼容模式不写 rgbBuffer，仍输出色号", () => {
    const ppu = new PPU();
    ppu.cgb = true;
    ppu.cgbMode = false;
    ppu.reset();
    ppu.lcdc = 0x91;

    for (let cycles = 0; cycles < 70224; cycles += 4) ppu.step(4);

    expect(ppu.rgbBuffer[0]).toBe(0);
    expect(ppu.frameBuffer[0]).toBe(0);
  });
});

describe("CGB 音频寄存器", () => {
  it("PCM12 / PCM34 返回 4 位数字输出", () => {
    const gameBoy = cgbMachine(0xc0);
    const apu = gameBoy.apu;
    apu.writeRegister(0xff12, 0xf0); // CH1：音量 15，DAC 开
    apu.writeRegister(0xff11, 0x80); // duty 2（0b10000111）
    apu.writeRegister(0xff14, 0x80); // trigger

    expect(gameBoy.bus.read(0xff76) & 0x0f).toBe(0x0f);
    expect(gameBoy.bus.read(0xff76) >> 4).toBe(0x00);
  });

  it("DMG 机型 PCM 寄存器读 0xFF", () => {
    const gameBoy = new GameBoy();
    gameBoy.loadROM(buildRom());
    expect(gameBoy.bus.read(0xff76)).toBe(0xff);
    expect(gameBoy.bus.read(0xff77)).toBe(0xff);
  });

  it("CGB 播放时任意地址返回当前 wave 字节", () => {
    const gameBoy = cgbMachine(0xc0);
    const bus = gameBoy.bus;
    for (let index = 0; index < 16; index++) bus.poke(0xff30 + index, 0xa0 + index);

    const apu = gameBoy.apu;
    apu.writeRegister(0xff1a, 0x80); // DAC 开
    apu.writeRegister(0xff1c, 0x20); // 100%
    apu.writeRegister(0xff1d, 0x00);
    apu.writeRegister(0xff1e, 0x80); // trigger：position = 0

    expect(bus.read(0xff30)).toBe(0xa0);
    expect(bus.read(0xff35)).toBe(0xa0);
  });

  it("DMG 播放时 wave RAM 读 0xFF", () => {
    const gameBoy = new GameBoy();
    gameBoy.loadROM(buildRom());
    const apu = gameBoy.apu;
    apu.writeRegister(0xff1a, 0x80);
    apu.writeRegister(0xff1c, 0x20);
    apu.writeRegister(0xff1e, 0x80);
    expect(gameBoy.bus.read(0xff30)).toBe(0xff);
  });
});
