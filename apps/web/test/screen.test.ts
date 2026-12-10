import { describe, expect, it } from "vitest";
import { bgr555ToAbgr } from "../src/screen";

/** 结果按小端 RGBA 打包：alpha 在最高字节。 */
describe("bgr555ToAbgr", () => {
  it("黑色与白色", () => {
    expect(bgr555ToAbgr(0x0000)).toBe(0xff000000);
    expect(bgr555ToAbgr(0x7fff)).toBe(0xffffffff);
  });

  it("三原色", () => {
    expect(bgr555ToAbgr(0x001f)).toBe(0xff0000ff); // 红
    expect(bgr555ToAbgr(0x03e0)).toBe(0xff00ff00); // 绿
    expect(bgr555ToAbgr(0x7c00)).toBe(0xffff0000); // 蓝
  });

  it("5 位通道按位复制扩展到 8 位", () => {
    // R = 0b10001 → 0b10001100 = 0x8c
    expect(bgr555ToAbgr(0x0011) & 0xff).toBe(0x8c);
  });
});
