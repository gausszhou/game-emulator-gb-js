import { describe, expect, it } from "vitest";
import { GameBoy } from "../src/index";
import { assemble } from "./helpers/asm";
import { buildRom } from "./helpers/rom";

const ORIGIN = 0x0150;

/** 把程序装进 0x0150 并把 PC 直接指过去，跳过入口的 NOP; JP。 */
function machine(source: string): GameBoy {
  const gb = new GameBoy();
  gb.loadROM(buildRom({ program: assemble(source, ORIGIN) }));
  gb.cpu.pc = ORIGIN;
  return gb;
}

function step(gb: GameBoy, count = 1): void {
  for (let index = 0; index < count; index++) gb.cpu.step();
}

describe("LR35902 指令", () => {
  it("8 位传送", () => {
    const gb = machine(`
      ld a, 0x12
      ld b, a
      ld (0xc000), a
      ld a, (0xc000)
      ld c, (hl)
    `);

    step(gb, 4);
    expect(gb.cpu.a).toBe(0x12);
    expect(gb.cpu.b).toBe(0x12);
  });

  it("ADD 与 SUB 的半进位 / 进位 / 零标志", () => {
    const gb = machine(`
      ld a, 0x0f
      add a, 0x01
    `);
    step(gb, 2);
    expect(gb.cpu.a).toBe(0x10);
    expect(gb.cpu.f).toBe(0x20); // 只有 H

    const carry = machine(`
      ld a, 0xff
      add a, 0x01
    `);
    step(carry, 2);
    expect(carry.cpu.a).toBe(0x00);
    expect(carry.cpu.f).toBe(0xb0); // Z + H + C

    const borrow = machine(`
      ld a, 0x10
      sub 0x01
    `);
    step(borrow, 2);
    expect(borrow.cpu.a).toBe(0x0f);
    expect(borrow.cpu.f).toBe(0x60); // N + H
  });

  it("AND / OR / XOR 的清标志行为", () => {
    const gb = machine(`
      ld a, 0xf0
      and 0x0f
      or 0x03
      xor 0x03
    `);
    step(gb, 4);
    expect(gb.cpu.a).toBe(0x00);
    expect(gb.cpu.f).toBe(0x80); // Z
  });

  it("16 位加法只影响 H / C", () => {
    const gb = machine(`
      ld hl, 0x0fff
      ld bc, 0x0001
      add hl, bc
    `);
    step(gb, 3);
    expect(gb.cpu.hl).toBe(0x1000);
    expect(gb.cpu.f & 0x20).toBe(0x20); // H
    expect(gb.cpu.f & 0x10).toBe(0x00); // 无 C
  });

  it("INC 保留进位，DEC 设置 N", () => {
    const gb = machine(`
      ld a, 0x00
      scf
      inc a
    `);
    step(gb, 3);
    expect(gb.cpu.a).toBe(0x01);
    expect(gb.cpu.f & 0x10).toBe(0x10); // C 保留

    const dec = machine(`
      ld b, 0x01
      dec b
    `);
    step(dec, 2);
    expect(dec.cpu.b).toBe(0x00);
    // 后置状态 AF=0x01B0 里 C=1，DEC 保留进位，所以是 Z + N + C
    expect(dec.cpu.f).toBe(0xd0);
  });

  it("PUSH / POP 按高字节先入栈", () => {
    const gb = machine(`
      ld sp, 0xdffe
      ld bc, 0x1234
      push bc
      pop de
    `);
    step(gb, 4);

    expect(gb.cpu.de).toBe(0x1234);
    expect(gb.cpu.sp).toBe(0xdffe);
    // 入栈顺序：SP-1 放高字节，SP-2 放低字节
    expect(gb.bus.peek(0xdffd)).toBe(0x12);
    expect(gb.bus.peek(0xdffc)).toBe(0x34);
  });

  it("CALL 压入返回地址，RET 回到原地", () => {
    // 0x150 ld sp,0xdffe（3）· 0x153 call 0x0159（3）· 0x156~0x158 nop（3）
    const gb = machine(`
      ld sp, 0xdffe
      call 0x0159
      nop
      nop
      nop
      ld a, 0x42
      ret
    `);

    step(gb, 2); // ld sp, call
    expect(gb.cpu.pc).toBe(0x0159);
    expect(gb.bus.peek(0xdffc)).toBe(0x56);
    expect(gb.bus.peek(0xdffd)).toBe(0x01);

    step(gb); // ld a, 0x42
    step(gb); // ret
    expect(gb.cpu.a).toBe(0x42);
    expect(gb.cpu.pc).toBe(0x0156);
  });

  it("JR 取有符号位移", () => {
    const gb = machine(`
      jr 0x0154
      ld a, 0xff
      ld a, 0x01
    `);

    step(gb);
    expect(gb.cpu.pc).toBe(0x0154);
    step(gb);
    expect(gb.cpu.a).toBe(0x01);
  });

  it("条件跳转依据标志位", () => {
    const taken = machine(`
      xor a
      jr z, 0x0155
      ld a, 0xff
      ld b, 0x01
    `);
    step(taken, 3); // xor、jr 跳转、ld b
    expect(taken.cpu.b).toBe(0x01);

    const skipped = machine(`
      xor a
      jr nz, 0x0155
      ld a, 0xff
      ld b, 0x01
    `);
    step(skipped, 4); // xor、jr 不跳、ld a、ld b
    expect(skipped.cpu.b).toBe(0x01);
  });

  it("CB 位操作与旋转", () => {
    const gb = machine(`
      ld b, 0x81
      rlc b
      ld c, 0x00
      swap c
      ld d, 0xff
      bit 0, d
    `);

    step(gb); // ld b
    step(gb); // rlc b
    expect(gb.cpu.b).toBe(0x03);
    expect(gb.cpu.f & 0x10).toBe(0x10); // C

    step(gb); // ld c
    step(gb); // swap c
    expect(gb.cpu.c).toBe(0x00);
    expect(gb.cpu.f).toBe(0x80); // Z

    step(gb); // ld d
    step(gb); // bit 0, d
    expect(gb.cpu.f & 0x80).toBe(0x00); // bit0 为 1，Z=0
    expect(gb.cpu.f & 0x20).toBe(0x20); // H=1
  });

  it("RST 跳到向量表", () => {
    const gb = machine(`
      ld sp, 0xdffe
      rst 0x08
    `);
    step(gb, 2);

    expect(gb.cpu.pc).toBe(0x0008);
    expect(gb.cpu.sp).toBe(0xdffc);
  });

  it("DAA 按 BCD 修正", () => {
    const gb = machine(`
      ld a, 0x99
      add a, 0x01
      daa
    `);
    step(gb, 3);

    expect(gb.cpu.a).toBe(0x00);
    expect(gb.cpu.f & 0x10).toBe(0x10); // 进位
  });

  it("E8 / F8 的栈偏移带 H / C 标志", () => {
    const gb = machine(`
      ld sp, 0xdfff
      add sp, 0x01
      ld sp, 0xdfff
      ld hl, sp+0x02
    `);
    step(gb, 4);

    expect(gb.cpu.hl).toBe(0xe001);
    expect(gb.cpu.f & 0x20).toBe(0x20); // 低半字节进位
    expect(gb.cpu.f & 0x10).toBe(0x10); // 低字节进位
  });
});

describe("中断", () => {
  it("EI 之后要执行一条指令才开中断", () => {
    const gb = machine(`
      ei
      nop
      nop
    `);
    gb.bus.interruptEnable = 0x01;
    gb.bus.interruptFlag = 0x01;

    step(gb); // EI
    expect(gb.cpu.ime).toBe(false);

    step(gb); // NOP 照常执行
    expect(gb.cpu.ime).toBe(true);

    step(gb); // 这时才响应中断
    expect(gb.cpu.pc).toBe(0x0040);
    expect(gb.bus.interruptFlag & 0x01).toBe(0);
    expect(gb.bus.peek(0xfffd)).toBe(0x01); // 压入的返回地址高字节 0x0152
    expect(gb.bus.peek(0xfffc)).toBe(0x52);
  });

  it("HALT 在 IF & IE 命中时唤醒", () => {
    const gb = machine("halt");
    gb.bus.interruptEnable = 0x01;
    gb.bus.interruptFlag = 0x00;

    step(gb);
    expect(gb.cpu.halted).toBe(true);

    gb.bus.interruptFlag = 0x01;
    step(gb);
    expect(gb.cpu.halted).toBe(false);
    expect(gb.cpu.pc).toBe(0x0151); // HALT 之后的下一条
  });
});

describe("指令周期", () => {
  const cases: Array<[string, number]> = [
    ["nop", 4],
    ["ld a, 0x12", 8],
    ["ld b, c", 4],
    ["ld a, (hl)", 8],
    ["ld (hl), 0x12", 12],
    ["inc (hl)", 12],
    ["ld (0xc000), a", 16],
    ["ld a, (0xc000)", 16],
    ["jr 0x0152", 12],
    ["jp 0x0150", 16],
    ["push bc", 16],
    ["pop bc", 12],
    ["call 0x0150", 24],
    ["ret", 16],
    ["add hl, bc", 8],
    ["add sp, 0x01", 16],
    ["rlca", 4],
    ["bit 0, b", 8],
    ["bit 0, (hl)", 12],
    ["rlc b", 8],
  ];

  for (const [source, expected] of cases) {
    it(`${source} = ${expected} T-cycle`, () => {
      const gb = machine(source);
      const before = gb.bus.cycles;
      gb.cpu.step();

      expect(gb.bus.cycles - before).toBe(expected);
    });
  }
});

describe("M2 语义", () => {
  /** 直接装原始字节，用于未定义 opcode 这类汇编器不认的用例。 */
  function raw(program: readonly number[]): GameBoy {
    const gb = new GameBoy();
    gb.loadROM(buildRom({ program }));
    gb.cpu.pc = ORIGIN;
    return gb;
  }

  it("未定义 opcode 让 CPU 锁死，只推进时间", () => {
    const gb = raw([0xd3, 0x00]);
    gb.cpu.step();

    expect(gb.cpu.locked).toBe(true);
    const pc = gb.cpu.pc;
    const before = gb.bus.cycles;
    gb.cpu.step();

    expect(gb.bus.cycles - before).toBe(4);
    expect(gb.cpu.pc).toBe(pc);
  });

  it("HALT bug：IME=0 且有挂起中断时，下一条指令执行两次", () => {
    const gb = raw([0x76, 0x3c, 0x3c]); // HALT; INC A; INC A
    gb.cpu.a = 0; // 后置状态 A=0x01，这里从 0 数起
    gb.bus.interruptEnable = 0x01;
    gb.bus.interruptFlag = 0x01;

    step(gb, 1); // HALT：不进入停机，而是埋下 bug
    expect(gb.cpu.halted).toBe(false);

    step(gb, 1); // INC A，执行完 PC 回退一格
    expect(gb.cpu.a).toBe(1);

    step(gb, 1); // 同一条 INC A 再来一次
    expect(gb.cpu.a).toBe(2);
  });

  it("STOP 停到按键唤醒", () => {
    const gb = raw([0x10, 0x00, 0x3c]); // STOP 0x00; INC A
    gb.cpu.a = 0;

    gb.cpu.step();
    expect(gb.cpu.stopped).toBe(true);
    expect(gb.cpu.pc).toBe(ORIGIN + 2);
    expect(gb.bus.cycles).toBe(4);

    gb.cpu.step(); // 没有按键，继续停
    expect(gb.cpu.stopped).toBe(true);

    gb.joypad.state = 0x10; // RIGHT
    gb.cpu.step(); // 唤醒
    expect(gb.cpu.stopped).toBe(false);

    gb.cpu.step(); // INC A
    expect(gb.cpu.a).toBe(1);
  });
});
