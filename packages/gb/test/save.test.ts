import { describe, expect, it } from "vitest";
import { Cartridge, GameBoy } from "../src/index";
import { decodeSave, encodeSave } from "../src/device/save";
import { buildRom } from "./helpers/rom";

describe("存档快照格式", () => {
  it("编码 / 解码往返", () => {
    const ram = Uint8Array.of(1, 2, 3, 4);
    const rtc = Uint8Array.of(5, 6, 7, 8, 9);
    const encoded = encodeSave({ ram, rtc, timestamp: 1_700_000_000_000 });
    const decoded = decodeSave(encoded);

    expect(decoded).not.toBeNull();
    expect([...(decoded?.ram ?? [])]).toEqual([1, 2, 3, 4]);
    expect([...(decoded?.rtc ?? [])]).toEqual([5, 6, 7, 8, 9]);
    expect(decoded?.timestamp).toBe(1_700_000_000_000);
  });

  it("拒绝损坏的数据", () => {
    expect(decodeSave(Uint8Array.of(1, 2, 3))).toBeNull();
    expect(decodeSave(new Uint8Array(32))).toBeNull();
  });
});

describe("GameBoy 存档 API", () => {
  function buildSaveRom(): Uint8Array {
    return buildRom({ cartridgeType: 0x03, ramSizeByte: 0x02 }); // MBC1+RAM+电池
  }

  it("卡带 RAM 能导出并恢复到新实例", () => {
    const rom = buildSaveRom();
    const gb = new GameBoy();
    gb.loadROM(rom);
    gb.mbc?.write(0x0000, 0x0a);
    gb.mbc?.writeRAM(0xa000, 0x5a);

    const data = gb.getSaveData(1000);
    expect(data).not.toBeNull();

    const other = new GameBoy();
    other.loadROM(rom);
    other.setSaveData(data as Uint8Array, 1000);
    other.mbc?.write(0x0000, 0x0a);

    expect(other.mbc?.readRAM(0xa000)).toBe(0x5a);
  });

  it("没有卡带时导出为 null", () => {
    expect(new GameBoy().getSaveData()).toBeNull();
  });

  it("电池标志来自卡带类型", () => {
    expect(new Cartridge(buildSaveRom()).header.battery).toBe(true);
    expect(new Cartridge(buildRom()).header.battery).toBe(false);
  });
});

describe(".sav 导入导出", () => {
  it("导出电池 RAM 并能导入到新实例", () => {
    const rom = buildRom({ cartridgeType: 0x03, ramSizeByte: 0x02 });
    const gb = new GameBoy();
    gb.loadROM(rom);
    gb.mbc?.write(0x0000, 0x0a);
    gb.mbc?.writeRAM(0xa000, 0x42);

    const sav = gb.exportSaveRam();
    expect(sav?.length).toBe(0x2000);

    const other = new GameBoy();
    other.loadROM(rom);
    other.importSaveRam(sav as Uint8Array);
    other.mbc?.write(0x0000, 0x0a);

    expect(other.mbc?.readRAM(0xa000)).toBe(0x42);
  });

  it("MBC2 导出内部 512 字节", () => {
    const gb = new GameBoy();
    gb.loadROM(buildRom({ cartridgeType: 0x05, romSizeByte: 0x01 }));
    gb.mbc?.write(0x0000, 0x0a);
    gb.mbc?.writeRAM(0xa000, 0x07);

    expect(gb.exportSaveRam()?.length).toBe(512);
  });
});
