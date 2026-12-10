import { describe, expect, it } from "vitest";
import { Cartridge, createMBC, MBC0, MBC1 } from "../src/index";
import { buildRom } from "./helpers/rom";

describe("卡带 header", () => {
  it("解析标题、ROM / RAM 大小与校验和", () => {
    const rom = buildRom({ title: "POKEMON", ramSizeByte: 0x02 });
    const cartridge = new Cartridge(rom);

    expect(cartridge.header.title).toBe("POKEMON");
    expect(cartridge.header.romSize).toBe(0x8000);
    expect(cartridge.header.ramSize).toBe(0x2000);
    expect(cartridge.header.headerChecksumValid).toBe(true);
    expect(cartridge.header.globalChecksumValid).toBe(true);
    expect(cartridge.header.logoValid).toBe(true);
    expect(cartridge.rom).toHaveLength(0x8000);
    expect(cartridge.ram).toHaveLength(0x2000);
  });

  it("header 不规范时只报告，不阻止加载", () => {
    const rom = buildRom({ logo: false, headerChecksum: false, globalChecksum: false });
    const cartridge = new Cartridge(rom);

    expect(cartridge.header.logoValid).toBe(false);
    expect(cartridge.header.headerChecksumValid).toBe(false);
    expect(cartridge.header.globalChecksumValid).toBe(false);
  });

  it("拒绝被截断的卡带", () => {
    const rom = buildRom().subarray(0, 0x4000);
    expect(() => new Cartridge(rom)).toThrow(/截断/);
  });

  it("识别 CGB 专用标志", () => {
    expect(new Cartridge(buildRom({ cgbFlag: 0xc0 })).isColorOnly).toBe(true);
    expect(new Cartridge(buildRom({ cgbFlag: 0x80 })).isColorOnly).toBe(false);
    expect(new Cartridge(buildRom()).isColorOnly).toBe(false);
  });
});

describe("MBC 工厂", () => {
  it("ROM ONLY 走 MBC0", () => {
    const cartridge = new Cartridge(buildRom());
    expect(createMBC(cartridge)).toBeInstanceOf(MBC0);
  });

  it("MBC1 走 MBC1 实现", () => {
    const cartridge = new Cartridge(buildRom({ cartridgeType: 0x01 }));
    expect(createMBC(cartridge)).toBeInstanceOf(MBC1);
  });

  it("尚未支持的类型给出明确报错", () => {
    const cartridge = new Cartridge(buildRom({ cartridgeType: 0x20 })); // MBC6，未实现
    expect(() => createMBC(cartridge)).toThrow(/未知的卡带类型/);
  });

  it("未知类型列出已支持的类型", () => {
    const cartridge = new Cartridge(buildRom({ cartridgeType: 0xfe }));
    expect(() => createMBC(cartridge)).toThrow(/ROM ONLY/);
  });
});
