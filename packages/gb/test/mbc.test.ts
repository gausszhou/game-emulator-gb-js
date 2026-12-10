import { describe, expect, it } from "vitest";
import { Cartridge, MBC0, MBC1, createMBC } from "../src/index";
import { buildRom } from "./helpers/rom";

describe("MBC0", () => {
  it("把 32 KB ROM 铺满 0x0000–0x7FFF", () => {
    const rom = buildRom({ program: [0xaa, 0xbb] });
    const mbc = createMBC(new Cartridge(rom)) as MBC0;

    expect(mbc.read(0x0150)).toBe(0xaa);
    expect(mbc.read(0x0151)).toBe(0xbb);
    expect(mbc.read(0x7fff)).toBe(rom[0x7fff]);
  });

  it("ROM 区写入被忽略", () => {
    const rom = buildRom({ program: [0x00, 0x00] });
    const mbc = new MBC0(new Cartridge(rom));

    mbc.write(0x0150, 0xff);
    expect(mbc.read(0x0150)).toBe(0x00);
  });

  it("没有外部 RAM 时读 0xFF、写入无副作用", () => {
    const mbc = new MBC0(new Cartridge(buildRom()));

    mbc.writeRAM(0xa000, 0x12);
    expect(mbc.readRAM(0xa000)).toBe(0xff);
  });

  it("带外部 RAM 时可读写", () => {
    const mbc = new MBC0(new Cartridge(buildRom({ ramSizeByte: 0x02 })));

    mbc.writeRAM(0xa123, 0x5a);
    expect(mbc.readRAM(0xa123)).toBe(0x5a);
  });
});

describe("MBC1", () => {
  /** 64 KB ROM：每个 bank 开头放一个可区分的字节。 */
  function build64k(): Uint8Array {
    const rom = buildRom({ cartridgeType: 0x01, romSizeByte: 0x01, ramSizeByte: 0x03 });
    rom[0x0000] = 0x10;
    rom[0x4000] = 0x11;
    rom[0x8000] = 0x22;
    rom[0xc000] = 0x33;
    return rom;
  }

  it("默认把 bank 1 放在 0x4000", () => {
    const mbc = createMBC(new Cartridge(build64k())) as MBC1;

    expect(mbc.read(0x0000)).toBe(0x10);
    expect(mbc.read(0x4000)).toBe(0x11);
  });

  it("写 0x2000 切换 ROM bank，写 0 按 1 处理", () => {
    const mbc = createMBC(new Cartridge(build64k())) as MBC1;

    mbc.write(0x2000, 0x02);
    expect(mbc.read(0x4000)).toBe(0x22);

    mbc.write(0x2000, 0x00);
    expect(mbc.read(0x4000)).toBe(0x11);
  });

  it("RAM 默认关闭，写 0x0A 后可用", () => {
    const mbc = createMBC(new Cartridge(build64k())) as MBC1;

    mbc.writeRAM(0xa000, 0x5a);
    expect(mbc.readRAM(0xa000)).toBe(0xff);

    mbc.write(0x0000, 0x0a);
    mbc.writeRAM(0xa000, 0x5a);
    expect(mbc.readRAM(0xa000)).toBe(0x5a);
  });

  it("模式 1 下 0x4000 的高 2 位同时切换 RAM bank", () => {
    const mbc = createMBC(new Cartridge(build64k())) as MBC1;

    mbc.write(0x0000, 0x0a);
    mbc.write(0x6000, 0x01);
    mbc.write(0x4000, 0x01); // RAM bank 1（0xA000 起 8 KB）
    mbc.writeRAM(0xa000, 0x77);

    mbc.write(0x4000, 0x00);
    expect(mbc.readRAM(0xa000)).toBe(0x00); // bank 0 里没有写过的内容
  });
});
