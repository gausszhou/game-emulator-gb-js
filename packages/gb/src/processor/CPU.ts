import type { Bus } from "../Bus";

const FLAG_Z = 0x80;
const FLAG_N = 0x40;
const FLAG_H = 0x20;
const FLAG_C = 0x10;

/** 五个中断源的服务入口。 */
const INTERRUPT_VECTORS = [0x40, 0x48, 0x50, 0x58, 0x60];

/**
 * LR35902（Sharp SM83）CPU。
 *
 * 周期推进由 `Bus` 在每次内存访问时完成（ADR-0004）：本类只负责「访问几次
 * 内存」与「中间插几个内部周期」，`step()` 返回本条指令消耗的总 T-cycle。
 *
 * 覆盖基本指令集与全部 CB 指令；未定义 opcode 按真机行为让 CPU 锁死（`locked`），
 * 而不是抛错，这样测试 ROM 一旦跑飞会表现为「停住」，便于用超时定位。
 */
export class CPU {
  a = 0;
  b = 0;
  c = 0;
  d = 0;
  e = 0;
  h = 0;
  l = 0;
  f = 0;
  sp = 0;
  pc = 0;

  ime = false;
  halted = false;

  /** STOP 之后等待按键唤醒。 */
  stopped = false;

  /** 执行到未定义 opcode 后 CPU 锁死（真机行为）。 */
  locked = false;

  /** HALT bug：IME=0 且有挂起中断时，HALT 之后那条指令会少前进一格。 */
  private haltBugArmed = false;

  /** EI 之后再执行一条指令才真正开中断；2 表示还要数两条（含 EI 自己）。 */
  private imeDelay = 0;

  private readonly bus: Bus;

  constructor(bus: Bus) {
    this.bus = bus;
  }

  reset(): void {
    this.halted = false;
    this.stopped = false;
    this.locked = false;
    this.haltBugArmed = false;
    this.ime = false;
    this.imeDelay = 0;

    if (this.bus.bootRomEnabled) {
      // 真实 boot ROM 路径：从 0x0000 开始，寄存器全清
      this.a = 0;
      this.f = 0;
      this.b = 0;
      this.c = 0;
      this.d = 0;
      this.e = 0;
      this.h = 0;
      this.l = 0;
      this.sp = 0;
      this.pc = 0;
      return;
    }

    // 跳过 boot ROM：直接置后置状态（Pan Docs）
    // DMG：AF=0x01B0 BC=0x0013 DE=0x00D8 HL=0x014D SP=0xFFFE PC=0x0100
    if (this.bus.model === "cgb") {
      // CGB：AF=0x1180 BC=0x0000 DE=0xFF56 HL=0x000D SP=0xFFFE PC=0x0100
      this.a = 0x11;
      this.f = 0x80;
      this.b = 0x00;
      this.c = 0x00;
      this.d = 0xff;
      this.e = 0x56;
      this.h = 0x00;
      this.l = 0x0d;
      this.sp = 0xfffe;
      this.pc = 0x0100;
      return;
    }

    this.a = 0x01;
    this.f = 0xb0;
    this.b = 0x00;
    this.c = 0x13;
    this.d = 0x00;
    this.e = 0xd8;
    this.h = 0x01;
    this.l = 0x4d;
    this.sp = 0xfffe;
    this.pc = 0x0100;
  }

  get af(): number {
    return (this.a << 8) | (this.f & 0xf0);
  }

  set af(value: number) {
    this.a = (value >> 8) & 0xff;
    this.f = value & 0xf0;
  }

  get bc(): number {
    return (this.b << 8) | this.c;
  }

  set bc(value: number) {
    this.b = (value >> 8) & 0xff;
    this.c = value & 0xff;
  }

  get de(): number {
    return (this.d << 8) | this.e;
  }

  set de(value: number) {
    this.d = (value >> 8) & 0xff;
    this.e = value & 0xff;
  }

  get hl(): number {
    return (this.h << 8) | this.l;
  }

  set hl(value: number) {
    this.h = (value >> 8) & 0xff;
    this.l = value & 0xff;
  }

  get zero(): boolean {
    return (this.f & FLAG_Z) !== 0;
  }

  get carry(): boolean {
    return (this.f & FLAG_C) !== 0;
  }

  /** 执行一条指令（或一次中断响应），返回它消耗的 T-cycle 数。 */
  step(): number {
    const start = this.bus.cycles;

    // 未定义 opcode：真机锁死，这里保持时间推进但不执行任何指令
    if (this.locked) {
      this.bus.tick(4);
      return this.bus.cycles - start;
    }

    // GDMA：传输期间 CPU 暂停（每块 8 µs）
    if (this.bus.vdmaPauseCycles > 0) {
      const cycles = Math.min(4, this.bus.vdmaPauseCycles);
      this.bus.vdmaPauseCycles -= cycles;
      this.bus.tick(cycles);
      return this.bus.cycles - start;
    }

    // 双速切换：STOP 之后 CPU 暂停 2050 M-cycle，期间不执行指令
    if (this.bus.speedSwitchCycles > 0) {
      const cycles = Math.min(4, this.bus.speedSwitchCycles);
      this.bus.speedSwitchCycles -= cycles;
      this.bus.tick(cycles);
      return this.bus.cycles - start;
    }

    if (this.stopped) {
      this.bus.tick(4);
      if (this.bus.joypad.state !== 0) this.stopped = false;
      return this.bus.cycles - start;
    }

    if (this.halted) {
      this.bus.tick(4);
      if (this.pendingInterrupts() !== 0) this.halted = false;
      return this.bus.cycles - start;
    }

    if (this.ime && this.pendingInterrupts() !== 0) {
      this.serviceInterrupt();
      this.updateIme();
      return this.bus.cycles - start;
    }

    // HALT bug：上一条是 HALT 时，本条指令结束后 PC 回退一格
    const haltBug = this.haltBugArmed;
    const opcode = this.fetch();
    this.execute(opcode);
    if (haltBug) {
      this.haltBugArmed = false;
      this.pc = (this.pc - 1) & 0xffff;
    }
    this.updateIme();
    return this.bus.cycles - start;
  }

  // ---------------------------------------------------------------- 中断

  private pendingInterrupts(): number {
    return this.bus.interruptEnable & this.bus.interruptFlag & 0x1f;
  }

  /** 中断响应：20 T-cycle（内部 12 + 压栈 8），优先级 bit0 最高。 */
  private serviceInterrupt(): void {
    const pending = this.pendingInterrupts();
    let bit = 0;
    while (((pending >> bit) & 1) === 0) bit += 1;

    this.bus.interruptFlag &= ~(1 << bit);
    this.ime = false;
    this.bus.tick(12);
    this.push16(this.pc);
    this.pc = INTERRUPT_VECTORS[bit];
  }

  private updateIme(): void {
    if (this.imeDelay === 0) return;
    this.imeDelay -= 1;
    if (this.imeDelay === 0) this.ime = true;
  }

  // ---------------------------------------------------------------- 执行

  private execute(opcode: number): void {
    // 0x40–0x7F：LD r,r'（0x76 是 HALT）
    if (opcode >= 0x40 && opcode <= 0x7f) {
      if (opcode === 0x76) {
        // IME=0 且已有挂起中断：不进入停机，触发 HALT bug
        if (this.ime || this.pendingInterrupts() === 0) this.halted = true;
        else this.haltBugArmed = true;
        return;
      }
      const destination = (opcode >> 3) & 0x07;
      const value = this.readReg(opcode & 0x07);
      this.writeReg(destination, value);
      return;
    }

    // 0x80–0xBF：ALU A,r
    if (opcode >= 0x80 && opcode <= 0xbf) {
      this.alu((opcode >> 3) & 0x07, this.readReg(opcode & 0x07));
      return;
    }

    // 0x04|r<<3 / 0x05|r<<3 / 0x06|r<<3：INC r / DEC r / LD r,n
    if ((opcode & 0xc7) === 0x04) {
      this.incReg((opcode >> 3) & 0x07);
      return;
    }
    if ((opcode & 0xc7) === 0x05) {
      this.decReg((opcode >> 3) & 0x07);
      return;
    }
    if ((opcode & 0xc7) === 0x06) {
      this.writeReg((opcode >> 3) & 0x07, this.fetch());
      return;
    }

    // 0x01|rr<<4：LD rr,nn
    if ((opcode & 0xcf) === 0x01) {
      this.setRR((opcode >> 4) & 0x03, this.fetch16());
      return;
    }
    // 0x03|rr<<4 / 0x0B|rr<<4：INC rr / DEC rr
    if ((opcode & 0xcf) === 0x03) {
      const index = (opcode >> 4) & 0x03;
      this.setRR(index, (this.getRR(index) + 1) & 0xffff);
      this.bus.tick(4);
      return;
    }
    if ((opcode & 0xcf) === 0x0b) {
      const index = (opcode >> 4) & 0x03;
      this.setRR(index, (this.getRR(index) - 1) & 0xffff);
      this.bus.tick(4);
      return;
    }

    // 条件码在 bit4:3
    if ((opcode & 0xe7) === 0xc0) {
      this.retConditional((opcode >> 3) & 0x03);
      return;
    }
    if ((opcode & 0xe7) === 0xc2) {
      this.jumpConditional((opcode >> 3) & 0x03);
      return;
    }
    if ((opcode & 0xe7) === 0xc4) {
      this.callConditional((opcode >> 3) & 0x03);
      return;
    }
    if ((opcode & 0xe7) === 0x20) {
      this.jumpRelativeConditional((opcode >> 3) & 0x03);
      return;
    }

    // 0xC5|rr<<4 / 0xC1|rr<<4：PUSH / POP
    if ((opcode & 0xcf) === 0xc5) {
      this.push((opcode >> 4) & 0x03);
      return;
    }
    if ((opcode & 0xcf) === 0xc1) {
      this.pop((opcode >> 4) & 0x03);
      return;
    }

    // 0xC6|op<<3：ALU A,n
    if ((opcode & 0xc7) === 0xc6) {
      this.alu((opcode >> 3) & 0x07, this.fetch());
      return;
    }
    // 0xC7|vector：RST
    if ((opcode & 0xc7) === 0xc7) {
      this.restart(opcode & 0x38);
      return;
    }

    switch (opcode) {
      case 0x00: // NOP
        return;

      case 0x02: // LD (BC),A
        this.bus.write(this.bc, this.a);
        return;
      case 0x12: // LD (DE),A
        this.bus.write(this.de, this.a);
        return;
      case 0x22: // LD (HL+),A
        this.bus.write(this.hl, this.a);
        this.hl = (this.hl + 1) & 0xffff;
        return;
      case 0x32: // LD (HL-),A
        this.bus.write(this.hl, this.a);
        this.hl = (this.hl - 1) & 0xffff;
        return;
      case 0x0a: // LD A,(BC)
        this.a = this.bus.read(this.bc);
        return;
      case 0x1a: // LD A,(DE)
        this.a = this.bus.read(this.de);
        return;
      case 0x2a: // LD A,(HL+)
        this.a = this.bus.read(this.hl);
        this.hl = (this.hl + 1) & 0xffff;
        return;
      case 0x3a: // LD A,(HL-)
        this.a = this.bus.read(this.hl);
        this.hl = (this.hl - 1) & 0xffff;
        return;

      case 0x07: // RLCA
        this.rotateLeftCarry();
        return;
      case 0x0f: // RRCA
        this.rotateRightCarry();
        return;
      case 0x17: // RLA
        this.rotateLeftThroughCarry();
        return;
      case 0x1f: // RRA
        this.rotateRightThroughCarry();
        return;

      case 0x08: {
        // LD (nn),SP
        const address = this.fetch16();
        this.bus.write(address, this.sp & 0xff);
        this.bus.write((address + 1) & 0xffff, (this.sp >> 8) & 0xff);
        return;
      }

      case 0x09: // ADD HL,BC
      case 0x19:
      case 0x29:
      case 0x39: {
        this.bus.tick(4);
        const value = this.getRR((opcode >> 4) & 0x03);
        const sum = this.hl + value;
        const half = (this.hl & 0x0fff) + (value & 0x0fff);
        this.setFlags(this.zero, false, half > 0x0fff, sum > 0xffff);
        this.hl = sum & 0xffff;
        return;
      }

      case 0x10: // STOP：吞掉填充字节；CGB 上可切换双速，否则等按键唤醒
        this.pc = (this.pc + 1) & 0xffff;
        if (!this.bus.requestSpeedSwitch()) this.stopped = true;
        return;

      case 0x18: // JR e
        this.jumpRelative();
        return;

      case 0x27: // DAA
        this.daa();
        return;
      case 0x2f: // CPL
        this.a = ~this.a & 0xff;
        this.f = (this.f & (FLAG_Z | FLAG_C)) | FLAG_N | FLAG_H;
        return;
      case 0x37: // SCF
        this.f = (this.f & FLAG_Z) | FLAG_C;
        return;
      case 0x3f: // CCF
        this.f = (this.f & FLAG_Z) | (this.carry ? 0 : FLAG_C);
        return;

      case 0xc3: // JP nn
        this.jump();
        return;
      case 0xc9: // RET
        this.pc = this.pop16();
        this.bus.tick(4);
        return;
      case 0xcd: // CALL nn
        this.call();
        return;
      case 0xd9: // RETI
        this.pc = this.pop16();
        this.ime = true;
        this.bus.tick(4);
        return;
      case 0xcb:
        this.executeCB();
        return;

      case 0xe0: // LDH (n),A
        this.bus.write(0xff00 | this.fetch(), this.a);
        return;
      case 0xe2: // LD (C),A
        this.bus.write(0xff00 | this.c, this.a);
        return;
      case 0xe8: // ADD SP,e
        this.addStackPointer();
        return;
      case 0xe9: // JP (HL)
        this.pc = this.hl;
        return;
      case 0xea: // LD (nn),A
        this.bus.write(this.fetch16(), this.a);
        return;

      case 0xf0: // LDH A,(n)
        this.a = this.bus.read(0xff00 | this.fetch());
        return;
      case 0xf1: // POP AF
        this.pop(3);
        return;
      case 0xf2: // LD A,(C)
        this.a = this.bus.read(0xff00 | this.c);
        return;
      case 0xf3: // DI
        this.ime = false;
        this.imeDelay = 0;
        return;
      case 0xf8: // LD HL,SP+e
        this.loadHLFromStackPointer();
        return;
      case 0xf9: // LD SP,HL
        this.sp = this.hl;
        this.bus.tick(4);
        return;
      case 0xfa: // LD A,(nn)
        this.a = this.bus.read(this.fetch16());
        return;
      case 0xfb: // EI
        this.imeDelay = 2;
        return;

      default:
        // 未定义 opcode（0xD3/0xDB/0xDD/0xE3/0xE4/0xEB/0xEC/0xED/0xF4/0xFC/0xFD）：
        // 真机会锁死，这里照做；PC 停在原地，方便调试时看出死在哪
        this.locked = true;
        return;
    }
  }

  // ---------------------------------------------------------------- 寄存器

  private readReg(index: number): number {
    switch (index) {
      case 0:
        return this.b;
      case 1:
        return this.c;
      case 2:
        return this.d;
      case 3:
        return this.e;
      case 4:
        return this.h;
      case 5:
        return this.l;
      case 6:
        return this.bus.read(this.hl);
      default:
        return this.a;
    }
  }

  private writeReg(index: number, value: number): void {
    switch (index) {
      case 0:
        this.b = value;
        return;
      case 1:
        this.c = value;
        return;
      case 2:
        this.d = value;
        return;
      case 3:
        this.e = value;
        return;
      case 4:
        this.h = value;
        return;
      case 5:
        this.l = value;
        return;
      case 6:
        this.bus.write(this.hl, value);
        return;
      default:
        this.a = value;
        return;
    }
  }

  /** 0=BC 1=DE 2=HL 3=SP。 */
  private getRR(index: number): number {
    switch (index) {
      case 0:
        return this.bc;
      case 1:
        return this.de;
      case 2:
        return this.hl;
      default:
        return this.sp;
    }
  }

  private setRR(index: number, value: number): void {
    switch (index) {
      case 0:
        this.bc = value;
        return;
      case 1:
        this.de = value;
        return;
      case 2:
        this.hl = value;
        return;
      default:
        this.sp = value;
        return;
    }
  }

  /** PUSH / POP 的寄存器对：0=BC 1=DE 2=HL 3=AF。 */
  private getStackPair(index: number): number {
    switch (index) {
      case 0:
        return this.bc;
      case 1:
        return this.de;
      case 2:
        return this.hl;
      default:
        return this.af;
    }
  }

  private setStackPair(index: number, value: number): void {
    switch (index) {
      case 0:
        this.bc = value;
        return;
      case 1:
        this.de = value;
        return;
      case 2:
        this.hl = value;
        return;
      default:
        this.af = value;
        return;
    }
  }

  // ---------------------------------------------------------------- 取指

  private fetch(): number {
    const value = this.bus.read(this.pc);
    this.pc = (this.pc + 1) & 0xffff;
    return value;
  }

  private fetch16(): number {
    const low = this.fetch();
    const high = this.fetch();
    return (high << 8) | low;
  }

  private push16(value: number): void {
    this.sp = (this.sp - 1) & 0xffff;
    this.bus.write(this.sp, (value >> 8) & 0xff);
    this.sp = (this.sp - 1) & 0xffff;
    this.bus.write(this.sp, value & 0xff);
  }

  private pop16(): number {
    const low = this.bus.read(this.sp);
    this.sp = (this.sp + 1) & 0xffff;
    const high = this.bus.read(this.sp);
    this.sp = (this.sp + 1) & 0xffff;
    return (high << 8) | low;
  }

  // ---------------------------------------------------------------- 控制流

  private jump(): void {
    this.pc = this.fetch16();
    this.bus.tick(4);
  }

  private jumpConditional(condition: number): void {
    const target = this.fetch16();
    if (!this.test(condition)) return;
    this.bus.tick(4);
    this.pc = target;
  }

  private jumpRelative(): void {
    const offset = signed(this.fetch());
    this.bus.tick(4);
    this.pc = (this.pc + offset) & 0xffff;
  }

  private jumpRelativeConditional(condition: number): void {
    const offset = signed(this.fetch());
    if (!this.test(condition)) return;
    this.bus.tick(4);
    this.pc = (this.pc + offset) & 0xffff;
  }

  private call(): void {
    const target = this.fetch16();
    this.bus.tick(4);
    this.push16(this.pc);
    this.pc = target;
  }

  private callConditional(condition: number): void {
    const target = this.fetch16();
    if (!this.test(condition)) return;
    this.bus.tick(4);
    this.push16(this.pc);
    this.pc = target;
  }

  private retConditional(condition: number): void {
    this.bus.tick(4);
    if (!this.test(condition)) return;
    this.pc = this.pop16();
    this.bus.tick(4);
  }

  private restart(vector: number): void {
    this.bus.tick(4);
    this.push16(this.pc);
    this.pc = vector;
  }

  private push(index: number): void {
    this.bus.tick(4);
    this.push16(this.getStackPair(index));
  }

  private pop(index: number): void {
    this.setStackPair(index, this.pop16());
  }

  private test(condition: number): boolean {
    switch (condition) {
      case 0:
        return !this.zero;
      case 1:
        return this.zero;
      case 2:
        return !this.carry;
      default:
        return this.carry;
    }
  }

  // ---------------------------------------------------------------- 算术

  private alu(operation: number, value: number): void {
    switch (operation) {
      case 0: {
        // ADD
        const sum = this.a + value;
        const half = (this.a & 0x0f) + (value & 0x0f);
        this.a = sum & 0xff;
        this.setFlags(this.a === 0, false, half > 0x0f, sum > 0xff);
        return;
      }
      case 1: {
        // ADC
        const carry = this.carry ? 1 : 0;
        const sum = this.a + value + carry;
        const half = (this.a & 0x0f) + (value & 0x0f) + carry;
        this.a = sum & 0xff;
        this.setFlags(this.a === 0, false, half > 0x0f, sum > 0xff);
        return;
      }
      case 2: {
        // SUB
        const difference = this.a - value;
        const half = (this.a & 0x0f) - (value & 0x0f);
        this.a = difference & 0xff;
        this.setFlags(this.a === 0, true, half < 0, difference < 0);
        return;
      }
      case 3: {
        // SBC
        const carry = this.carry ? 1 : 0;
        const difference = this.a - value - carry;
        const half = (this.a & 0x0f) - (value & 0x0f) - carry;
        this.a = difference & 0xff;
        this.setFlags(this.a === 0, true, half < 0, difference < 0);
        return;
      }
      case 4: // AND
        this.a &= value;
        this.setFlags(this.a === 0, false, true, false);
        return;
      case 5: // XOR
        this.a ^= value;
        this.setFlags(this.a === 0, false, false, false);
        return;
      case 6: // OR
        this.a |= value;
        this.setFlags(this.a === 0, false, false, false);
        return;
      default: {
        // CP：只影响标志，不改 A
        const difference = this.a - value;
        const half = (this.a & 0x0f) - (value & 0x0f);
        this.setFlags((difference & 0xff) === 0, true, half < 0, difference < 0);
        return;
      }
    }
  }

  private incReg(index: number): void {
    const result = (this.readReg(index) + 1) & 0xff;
    this.setFlags(result === 0, false, (result & 0x0f) === 0, this.carry);
    this.writeReg(index, result);
  }

  private decReg(index: number): void {
    const value = this.readReg(index);
    const result = (value - 1) & 0xff;
    this.setFlags(result === 0, true, (value & 0x0f) === 0, this.carry);
    this.writeReg(index, result);
  }

  private addStackPointer(): void {
    const offset = this.fetch();
    const delta = signed(offset);
    const half = (this.sp & 0x0f) + (offset & 0x0f);
    const carry = (this.sp & 0xff) + offset;
    this.setFlags(false, false, half > 0x0f, carry > 0xff);
    this.sp = (this.sp + delta) & 0xffff;
    this.bus.tick(8);
  }

  private loadHLFromStackPointer(): void {
    const offset = this.fetch();
    const delta = signed(offset);
    const half = (this.sp & 0x0f) + (offset & 0x0f);
    const carry = (this.sp & 0xff) + offset;
    this.setFlags(false, false, half > 0x0f, carry > 0xff);
    this.hl = (this.sp + delta) & 0xffff;
    this.bus.tick(4);
  }

  private daa(): void {
    let correction = 0;
    let carry = this.carry;

    if ((this.f & FLAG_H) !== 0 || ((this.f & FLAG_N) === 0 && (this.a & 0x0f) > 9)) {
      correction |= 0x06;
    }
    if (carry || ((this.f & FLAG_N) === 0 && this.a > 0x99)) {
      correction |= 0x60;
      carry = true;
    }

    this.a = (this.f & FLAG_N) !== 0 ? (this.a - correction) & 0xff : (this.a + correction) & 0xff;
    this.setFlags(this.a === 0, (this.f & FLAG_N) !== 0, false, carry);
  }

  private rotateLeftCarry(): void {
    const carry = (this.a >> 7) & 1;
    this.a = ((this.a << 1) | carry) & 0xff;
    this.setFlags(false, false, false, carry === 1);
  }

  private rotateRightCarry(): void {
    const carry = this.a & 1;
    this.a = ((this.a >> 1) | (carry << 7)) & 0xff;
    this.setFlags(false, false, false, carry === 1);
  }

  private rotateLeftThroughCarry(): void {
    const carry = this.carry ? 1 : 0;
    const overflow = (this.a >> 7) & 1;
    this.a = ((this.a << 1) | carry) & 0xff;
    this.setFlags(false, false, false, overflow === 1);
  }

  private rotateRightThroughCarry(): void {
    const carry = this.carry ? 1 : 0;
    const overflow = this.a & 1;
    this.a = ((this.a >> 1) | (carry << 7)) & 0xff;
    this.setFlags(false, false, false, overflow === 1);
  }

  private setFlags(zero: boolean, negative: boolean, half: boolean, carry: boolean): void {
    this.f =
      (zero ? FLAG_Z : 0) |
      (negative ? FLAG_N : 0) |
      (half ? FLAG_H : 0) |
      (carry ? FLAG_C : 0);
  }

  // ---------------------------------------------------------------- CB

  private executeCB(): void {
    const opcode = this.fetch();
    const register = opcode & 0x07;
    const bitIndex = (opcode >> 3) & 0x07;
    const group = opcode >> 6;

    if (group === 1) {
      // BIT：只影响 Z / N / H，C 保持不变
      const value = this.readReg(register);
      this.setFlags(((value >> bitIndex) & 1) === 0, false, true, this.carry);
      return;
    }

    const value = this.readReg(register);
    let result: number;
    let carry = this.carry ? 1 : 0;

    if (group === 0) {
      switch (bitIndex) {
        case 0: // RLC
          carry = (value >> 7) & 1;
          result = ((value << 1) | carry) & 0xff;
          break;
        case 1: // RRC
          carry = value & 1;
          result = ((value >> 1) | (carry << 7)) & 0xff;
          break;
        case 2: // RL
          result = ((value << 1) | carry) & 0xff;
          carry = (value >> 7) & 1;
          break;
        case 3: // RR
          result = ((value >> 1) | (carry << 7)) & 0xff;
          carry = value & 1;
          break;
        case 4: // SLA
          carry = (value >> 7) & 1;
          result = (value << 1) & 0xff;
          break;
        case 5: // SRA
          carry = value & 1;
          result = (value >> 1) | (value & 0x80);
          break;
        case 6: // SWAP
          carry = 0;
          result = ((value << 4) | (value >> 4)) & 0xff;
          break;
        default: // SRL
          carry = value & 1;
          result = value >> 1;
          break;
      }
      this.writeReg(register, result);
      this.setFlags(result === 0, false, false, carry === 1);
      return;
    }

    // SET / RES 不影响标志
    result = group === 2 ? value & ~(1 << bitIndex) : value | (1 << bitIndex);
    this.writeReg(register, result);
  }
}

/** 把 8 位立即数按有符号解释，供 JR / ADD SP,e 使用。 */
function signed(value: number): number {
  return value < 0x80 ? value : value - 0x100;
}
