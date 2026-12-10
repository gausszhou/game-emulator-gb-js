import { describe, expect, it } from "vitest";
import { assemble } from "./helpers/asm";

describe("测试用汇编器", () => {
  it("常见指令编码正确", () => {
    expect(assemble("ld a, 0x12")).toEqual([0x3e, 0x12]);
    expect(assemble("ld (hl), 0x12")).toEqual([0x36, 0x12]);
    expect(assemble("ld (0xc000), a")).toEqual([0xea, 0x00, 0xc0]);
    expect(assemble("ldh (0x40), a")).toEqual([0xe0, 0x40]);
    expect(assemble("ld hl, sp+8")).toEqual([0xf8, 0x08]);
    expect(assemble("push af")).toEqual([0xf5]);
    expect(assemble("pop af")).toEqual([0xf1]);
  });

  it("条件码与 JR 位移", () => {
    expect(assemble("jp nz, 0x1234")).toEqual([0xc2, 0x34, 0x12]);
    expect(assemble("call c, 0x1234")).toEqual([0xdc, 0x34, 0x12]);
    expect(assemble("ret nc")).toEqual([0xd0]);
    expect(assemble("jr 0x0102")).toEqual([0x18, 0x00]);
    expect(assemble("jr c, 0x00fe")).toEqual([0x38, 0xfc]);
  });

  it("CB 指令", () => {
    expect(assemble("rlc b")).toEqual([0xcb, 0x00]);
    expect(assemble("bit 7, (hl)")).toEqual([0xcb, 0x7e]);
    expect(assemble("set 0, a")).toEqual([0xcb, 0xc7]);
    expect(assemble("res 3, b")).toEqual([0xcb, 0x98]);
  });

  it("注释与空行会被忽略", () => {
    expect(assemble("  ; 只有注释\n\n  nop ; 尾注释\n")).toEqual([0x00]);
  });
});
