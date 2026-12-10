import { describe, expect, it } from "vitest";
import { detectModel } from "../src/model";

function header(cgbFlag: number, size = 0x150): Uint8Array {
  const rom = new Uint8Array(size);
  rom[0x0143] = cgbFlag;
  return rom;
}

describe("detectModel", () => {
  it("0xC0 选择 CGB 机型", () => {
    expect(detectModel(header(0xc0))).toBe("cgb");
  });

  it("0x80 与 0x00 仍用 DMG 机型", () => {
    expect(detectModel(header(0x80))).toBe("dmg");
    expect(detectModel(header(0x00))).toBe("dmg");
  });

  it("过短的镜像按 DMG 处理", () => {
    expect(detectModel(new Uint8Array(0x100))).toBe("dmg");
  });
});
