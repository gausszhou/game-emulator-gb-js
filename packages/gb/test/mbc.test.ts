import { describe, expect, it } from "vitest";
import { Cartridge, MBC0, MBC1, MBC2, MBC3, MBC5, createMBC } from "../src/index";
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

describe("MBC2", () => {
  function build(): Uint8Array {
    const rom = buildRom({ cartridgeType: 0x05, romSizeByte: 0x01 });
    rom[0x4000] = 0x11; // bank 1
    rom[0x8000] = 0x22; // bank 2
    return rom;
  }

  it("地址 bit8 区分 RAM 使能与 ROM bank", () => {
    const mbc = createMBC(new Cartridge(build())) as MBC2;

    mbc.write(0x2100, 0x02); // bit8 = 1 → ROM bank
    expect(mbc.read(0x4000)).toBe(0x22);

    mbc.write(0x2100, 0x00); // 0 按 1 处理
    expect(mbc.read(0x4000)).toBe(0x11);

    mbc.write(0x0000, 0x0a); // bit8 = 0 → RAM 使能
    mbc.writeRAM(0xa000, 0x05);
    expect(mbc.readRAM(0xa000)).toBe(0xf5); // 高 4 位恒为 1
  });

  it("RAM 默认关闭", () => {
    const mbc = createMBC(new Cartridge(build())) as MBC2;

    mbc.writeRAM(0xa000, 0x05);
    expect(mbc.readRAM(0xa000)).toBe(0xff);
  });

  it("存档只保存内部 512 字节", () => {
    const mbc = createMBC(new Cartridge(build())) as MBC2;
    mbc.write(0x0000, 0x0a);
    mbc.writeRAM(0xa001, 0x09);

    const data = mbc.getSaveData(1000);
    const restored = createMBC(new Cartridge(build())) as MBC2;
    restored.setSaveData(data);
    restored.write(0x0000, 0x0a); // 恢复后要重新使能 RAM

    expect(restored.readRAM(0xa001)).toBe(0xf9);
  });
});

describe("MBC3", () => {
  function build(): Uint8Array {
    const rom = buildRom({ cartridgeType: 0x13, romSizeByte: 0x01, ramSizeByte: 0x03 });
    rom[0x4000] = 0x11;
    rom[0x8000] = 0x22;
    return rom;
  }

  it("7 位 ROM bank 与 RAM bank", () => {
    const mbc = createMBC(new Cartridge(build())) as MBC3;

    mbc.write(0x2000, 0x02);
    expect(mbc.read(0x4000)).toBe(0x22);

    mbc.write(0x0000, 0x0a);
    mbc.write(0x4000, 0x01); // RAM bank 1
    mbc.writeRAM(0xa000, 0x77);
    expect(mbc.readRAM(0xa000)).toBe(0x77);

    mbc.write(0x4000, 0x00);
    expect(mbc.readRAM(0xa000)).toBe(0x00);
  });

  it("RTC 寄存器要锁存后才可读，并按 T-cycle 走秒", () => {
    const mbc = createMBC(new Cartridge(build())) as MBC3;
    mbc.write(0x0000, 0x0a);
    mbc.write(0x4000, 0x08); // 秒
    mbc.writeRAM(0xa000, 30);

    mbc.write(0x6000, 0x00);
    mbc.write(0x6000, 0x01); // 锁存
    expect(mbc.readRAM(0xa000)).toBe(30);

    mbc.tick(4_194_304);
    mbc.write(0x6000, 0x00);
    mbc.write(0x6000, 0x01);
    expect(mbc.readRAM(0xa000)).toBe(31);
  });

  it("halt 位让 RTC 停走", () => {
    const mbc = createMBC(new Cartridge(build())) as MBC3;
    mbc.write(0x0000, 0x0a);
    mbc.write(0x4000, 0x0c); // 日高
    mbc.writeRAM(0xa000, 0x40); // halt

    mbc.write(0x4000, 0x08);
    mbc.writeRAM(0xa000, 10);
    mbc.tick(4_194_304 * 3);

    mbc.write(0x6000, 0x00);
    mbc.write(0x6000, 0x01);
    expect(mbc.readRAM(0xa000)).toBe(10);
  });

  it("恢复存档时补算停机时间", () => {
    const mbc = createMBC(new Cartridge(build())) as MBC3;
    mbc.write(0x0000, 0x0a);
    mbc.write(0x4000, 0x08);
    mbc.writeRAM(0xa000, 0); // 秒
    mbc.write(0x4000, 0x09);
    mbc.writeRAM(0xa000, 0); // 分
    mbc.write(0x4000, 0x0a);
    mbc.writeRAM(0xa000, 0); // 时

    const savedAt = 1_000_000;
    const data = mbc.getSaveData(savedAt);

    const restored = createMBC(new Cartridge(build())) as MBC3;
    restored.setSaveData(data, savedAt + 3_600_000); // 停机一小时

    restored.write(0x0000, 0x0a);
    restored.write(0x4000, 0x0a); // 时
    restored.write(0x6000, 0x00);
    restored.write(0x6000, 0x01);
    expect(restored.readRAM(0xa000)).toBe(1);
  });
});

describe("MBC5", () => {
  it("允许 bank 0，并能切 RAM bank", () => {
    const rom = buildRom({ cartridgeType: 0x19, romSizeByte: 0x01, ramSizeByte: 0x03 });
    rom[0x0000] = 0x10;
    rom[0x4000] = 0x11;
    const mbc = createMBC(new Cartridge(rom)) as MBC5;

    mbc.write(0x2000, 0x00);
    expect(mbc.read(0x4000)).toBe(0x10); // bank 0 允许映射到 0x4000

    mbc.write(0x2000, 0x01);
    expect(mbc.read(0x4000)).toBe(0x11);

    mbc.write(0x0000, 0x0a);
    mbc.write(0x4000, 0x01);
    mbc.writeRAM(0xa000, 0x5a);
    expect(mbc.readRAM(0xa000)).toBe(0x5a);

    mbc.write(0x4000, 0x00);
    expect(mbc.readRAM(0xa000)).toBe(0x00);
  });

  it("第 9 位 bank 寄存器", () => {
    const rom = buildRom({ cartridgeType: 0x19, romSizeByte: 0x08 }); // 8 MB
    rom[0x100 * 0x4000] = 0xab;
    const mbc = createMBC(new Cartridge(rom)) as MBC5;

    mbc.write(0x2000, 0x00);
    mbc.write(0x3000, 0x01); // bank = 0x100
    expect(mbc.read(0x4000)).toBe(0xab);
  });
});
