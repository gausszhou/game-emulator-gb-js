import { describe, expect, it } from "vitest";
import { hasTestRom, runBlargg } from "./helpers/blargg";

/**
 * blargg 的测试 ROM 验收（阶段 2）。
 *
 * 资产在 `.tmp/gb-tests/`，用 `pnpm fetch:gb-tests` 下载；没有资产时整组跳过。
 * 这些用例比较慢（每条要跑几千帧），所以单独放宽超时。
 */

const INDIVIDUAL = [
  "01-special",
  "02-interrupts",
  "03-op sp,hl",
  "04-op r,imm",
  "05-op rp",
  "06-ld r,r",
  "07-jr,jp,call,ret,rst",
  "08-misc instrs",
  "09-op r,r",
  "10-bit ops",
  "11-op a,(hl)",
];

const ROOT = "blargg/cpu_instrs/individual/";

describe.skipIf(!hasTestRom("blargg/cpu_instrs/cpu_instrs.gb"))("blargg cpu_instrs", () => {
  for (const name of INDIVIDUAL) {
    it(name, { timeout: 120_000 }, () => {
      const result = runBlargg(`${ROOT}${name}.gb`);

      expect(result.text).toContain("Passed");
      expect(result.passed).toBe(true);
    });
  }

  it("合并 ROM 全部通过", { timeout: 300_000 }, () => {
    const result = runBlargg("blargg/cpu_instrs/cpu_instrs.gb");

    expect(result.text).toContain("Passed");
  });
});

describe.skipIf(!hasTestRom("blargg/mem_timing-2/mem_timing.gb"))("blargg mem_timing-2", () => {
  it("通过（结果写在 0xA000）", { timeout: 120_000 }, () => {
    const result = runBlargg("blargg/mem_timing-2/mem_timing.gb");

    expect(result.passed).toBe(true);
  });
});

describe.skipIf(!hasTestRom("blargg/instr_timing/instr_timing.gb"))("blargg instr_timing", () => {
  it("通过", { timeout: 120_000 }, () => {
    const result = runBlargg("blargg/instr_timing/instr_timing.gb");

    expect(result.text).toContain("Passed");
    expect(result.passed).toBe(true);
  });
});
