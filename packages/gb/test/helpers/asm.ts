/**
 * 极简 LR35902 汇编器，只覆盖测试用到的指令。
 *
 * 用法：
 *   const program = assemble(`
 *     ld a, 0x91
 *     ldh (0x40), a
 *     xor a
 *   `);
 *
 * 说明：
 * - 地址都是**绝对地址**：`jr 0x0150` 表示跳到 0x0150，汇编器自己算位移；
 * - `origin` 是这段代码的装载地址，默认 0x0100；
 * - 不支持 label，需要循环时直接写目标地址（配合 `origin` 计算）。
 */

const REGISTERS: Record<string, number> = {
  b: 0,
  c: 1,
  d: 2,
  e: 3,
  h: 4,
  l: 5,
  a: 7,
};

const PAIRS: Record<string, number> = { bc: 0, de: 1, hl: 2, sp: 3 };

const CONDITIONS: Record<string, number> = { nz: 0, z: 1, nc: 2, c: 3 };

const ALU: Record<string, { reg: number; imm: number }> = {
  add: { reg: 0x80, imm: 0xc6 },
  adc: { reg: 0x88, imm: 0xce },
  sub: { reg: 0x90, imm: 0xd6 },
  sbc: { reg: 0x98, imm: 0xde },
  and: { reg: 0xa0, imm: 0xe6 },
  xor: { reg: 0xa8, imm: 0xee },
  or: { reg: 0xb0, imm: 0xf6 },
  cp: { reg: 0xb8, imm: 0xfe },
};

type Operand =
  | { kind: "reg"; index: number }
  | { kind: "pair"; index: number }
  | { kind: "memPair"; index: number }
  | { kind: "mem"; address: number }
  | { kind: "cMem" }
  | { kind: "postInc" }
  | { kind: "postDec" }
  | { kind: "stackOffset"; value: number }
  | { kind: "af" }
  | { kind: "name"; name: string }
  | { kind: "imm"; value: number };

/** 把一段汇编翻成机器码。 */
export function assemble(source: string, origin = 0x0100): number[] {
  const bytes: number[] = [];

  for (const rawLine of source.split("\n")) {
    const line = rawLine.split(";")[0].trim();
    if (line === "") continue;

    const [mnemonic, ...rest] = line.split(/\s+/);
    const operandText = rest.join(" ");
    const operands = operandText === "" ? [] : operandText.split(",").map((item) => item.trim());

    const encoded = encode(mnemonic.toLowerCase(), operands.map(parseOperand), origin, bytes.length, line);
    bytes.push(...encoded);
  }

  return bytes;
}

function encode(
  mnemonic: string,
  operands: Operand[],
  origin: number,
  offset: number,
  line: string,
): number[] {
  if (mnemonic in ALU) return encodeALU(mnemonic, operands);

  switch (mnemonic) {
    case "nop":
      return [0x00];
    case "halt":
      return [0x76];
    case "stop":
      return [0x10, 0x00];
    case "di":
      return [0xf3];
    case "ei":
      return [0xfb];
    case "rlca":
      return [0x07];
    case "rrca":
      return [0x0f];
    case "rla":
      return [0x17];
    case "rra":
      return [0x1f];
    case "daa":
      return [0x27];
    case "cpl":
      return [0x2f];
    case "scf":
      return [0x37];
    case "ccf":
      return [0x3f];

    case "ld":
      return encodeLD(operands);

    case "ldh": {
      const [target, value] = operands;
      if (target?.kind === "reg" && target.index === 7 && value?.kind === "mem") {
        return [0xf0, value.address & 0xff];
      }
      if (target?.kind === "mem" && value?.kind === "reg" && value.index === 7) {
        return [0xe0, target.address & 0xff];
      }
      throw new Error(`不支持的 ldh 组合: ${line}`);
    }

    case "inc":
    case "dec": {
      const [operand] = operands;
      if (!operand) throw new Error(`缺少操作数: ${line}`);
      const base = mnemonic === "inc" ? 0x04 : 0x05;
      const block = mnemonic === "inc" ? 0x03 : 0x0b;
      if (operand.kind === "reg") return [base | (operand.index << 3)];
      if (operand.kind === "pair") return [block | (operand.index << 4)];
      throw new Error(`不支持的 ${mnemonic} 操作数: ${line}`);
    }

    case "jp": {
      if (operands.length === 1) {
        const [operand] = operands;
        if (operand.kind === "pair") {
          if (operand.index !== 2) throw new Error(`jp 只支持 (hl): ${line}`);
          return [0xe9];
        }
        const address = immediate(operand, line);
        return [0xc3, address & 0xff, (address >> 8) & 0xff];
      }
      const [condition, target] = operands;
      const address = immediate(target, line);
      return [0xc2 | (conditionIndex(condition, line) << 3), address & 0xff, (address >> 8) & 0xff];
    }

    case "jr": {
      if (operands.length === 1) {
        const [target] = operands;
        return [0x18, displacementOf(immediate(target, line), origin, offset, line)];
      }
      const [condition, target] = operands;
      const base = 0x20 | (conditionIndex(condition, line) << 3);
      return [base, displacementOf(immediate(target, line), origin, offset, line)];
    }

    case "call": {
      if (operands.length === 1) {
        const address = immediate(operands[0], line);
        return [0xcd, address & 0xff, (address >> 8) & 0xff];
      }
      const address = immediate(operands[1], line);
      const base = 0xc4 | (conditionIndex(operands[0], line) << 3);
      return [base, address & 0xff, (address >> 8) & 0xff];
    }

    case "ret":
      if (operands.length === 0) return [0xc9];
      return [0xc0 | (conditionIndex(operands[0], line) << 3)];

    case "reti":
      return [0xd9];

    case "push":
    case "pop": {
      const [operand] = operands;
      const index = operand?.kind === "af" ? 3 : operand?.kind === "pair" ? operand.index : -1;
      if (index < 0) throw new Error(`push/pop 需要寄存器对: ${line}`);
      const base = mnemonic === "push" ? 0xc5 : 0xc1;
      return [base | (index << 4)];
    }

    case "rlc":
    case "rrc":
    case "rl":
    case "rr":
    case "sla":
    case "sra":
    case "swap":
    case "srl": {
      const [operand] = operands;
      if (operand?.kind !== "reg") throw new Error(`${mnemonic} 需要寄存器: ${line}`);
      const group = ["rlc", "rrc", "rl", "rr", "sla", "sra", "swap", "srl"].indexOf(mnemonic);
      return [0xcb, (group << 3) | operand.index];
    }

    case "bit":
    case "res":
    case "set": {
      const [bitOperand, regOperand] = operands;
      const bitIndex = immediate(bitOperand, line);
      if (regOperand?.kind !== "reg") throw new Error(`${mnemonic} 需要寄存器: ${line}`);
      const group = mnemonic === "bit" ? 1 : mnemonic === "res" ? 2 : 3;
      return [0xcb, (group << 6) | (bitIndex << 3) | regOperand.index];
    }

    case "rst": {
      const [operand] = operands;
      const vector = immediate(operand, line) & 0x38;
      return [0xc7 | vector];
    }

    default:
      throw new Error(`不支持的指令 "${mnemonic}"（${line}）`);
  }
}

function encodeALU(mnemonic: string, operands: Operand[]): number[] {
  const entry = ALU[mnemonic];
  const [first, second] = operands;

  if (operands.length === 2 && first.kind === "pair" && second?.kind === "pair") {
    // add hl, rr
    if (mnemonic !== "add" || first.index !== 2) throw new Error("只有 add hl,rr 是双操作数对");
    return [0x09 | (second.index << 4)];
  }

  // add sp, e
  if (mnemonic === "add" && first?.kind === "pair" && first.index === 3 && second?.kind === "imm") {
    return [0xe8, second.value & 0xff];
  }

  // 单操作数写法（sub 0x01 / and b）默认作用于 A
  if (operands.length === 1) {
    const value = operands[0];
    if (value.kind === "reg") return [entry.reg | value.index];
    if (value.kind === "imm") return [entry.imm, value.value & 0xff];
    throw new Error(`不支持的 ${mnemonic} 操作数`);
  }

  const [destination, value] = operands;
  if (destination?.kind !== "reg" || destination.index !== 7) {
    throw new Error(`${mnemonic} 的第一个操作数必须是 a`);
  }

  if (value?.kind === "reg") return [entry.reg | value.index];
  if (value?.kind === "imm") return [entry.imm, value.value & 0xff];

  throw new Error(`不支持的 ${mnemonic} 操作数`);
}

function encodeLD(operands: Operand[]): number[] {
  const [destination, source] = operands;
  if (!destination || !source) throw new Error("ld 需要两个操作数");

  // ld r, r'（(hl) 是 6 号「寄存器」）
  if (destination.kind === "reg" && source.kind === "reg") {
    return [0x40 | (destination.index << 3) | source.index];
  }

  // ld (hl), n 与 ld r, n
  if (destination.kind === "reg" && source.kind === "imm") {
    return [0x06 | (destination.index << 3), source.value & 0xff];
  }

  // ld rr, nn
  if (destination.kind === "pair" && source.kind === "imm") {
    const value = source.value & 0xffff;
    return [0x01 | (destination.index << 4), value & 0xff, (value >> 8) & 0xff];
  }

  // ld (nn), a / ld a, (nn)
  if (destination.kind === "mem" && source.kind === "reg" && source.index === 7) {
    return [0xea, destination.address & 0xff, (destination.address >> 8) & 0xff];
  }
  if (destination.kind === "reg" && destination.index === 7 && source.kind === "mem") {
    return [0xfa, source.address & 0xff, (source.address >> 8) & 0xff];
  }

  // ld (bc), a / ld (de), a 与反向
  if (destination.kind === "memPair" && source.kind === "reg" && source.index === 7) {
    return [0x02 | (destination.index << 4)];
  }
  if (destination.kind === "reg" && destination.index === 7 && source.kind === "memPair") {
    return [0x0a | (source.index << 4)];
  }

  // ld (hl+), a / ld (hl-), a 与反向
  if (destination.kind === "postInc" && source.kind === "reg" && source.index === 7) return [0x22];
  if (destination.kind === "reg" && destination.index === 7 && source.kind === "postInc") {
    return [0x2a];
  }
  if (destination.kind === "postDec" && source.kind === "reg" && source.index === 7) return [0x32];
  if (destination.kind === "reg" && destination.index === 7 && source.kind === "postDec") {
    return [0x3a];
  }

  // ld (nn), sp
  if (destination.kind === "mem" && source.kind === "pair" && source.index === 3) {
    return [0x08, destination.address & 0xff, (destination.address >> 8) & 0xff];
  }

  // ld sp, hl
  if (destination.kind === "pair" && destination.index === 3 && source.kind === "pair") {
    if (source.index !== 2) throw new Error("ld sp, 只支持 hl");
    return [0xf9];
  }

  // ld hl, sp+n
  if (destination.kind === "pair" && destination.index === 2 && source.kind === "stackOffset") {
    return [0xf8, source.value & 0xff];
  }

  // ld (c), a / ld a, (c)
  if (destination.kind === "cMem" && source.kind === "reg" && source.index === 7) return [0xe2];
  if (destination.kind === "reg" && destination.index === 7 && source.kind === "cMem") {
    return [0xf2];
  }

  throw new Error("不支持的 ld 组合");
}

function parseOperand(text: string): Operand {
  const name = text.replace(/\s+/g, "").toLowerCase();

  if (name === "(hl)") return { kind: "reg", index: 6 };
  if (name === "(hl+)") return { kind: "postInc" };
  if (name === "(hl-)") return { kind: "postDec" };
  if (name === "(c)") return { kind: "cMem" };
  if (name === "(bc)") return { kind: "memPair", index: 0 };
  if (name === "(de)") return { kind: "memPair", index: 1 };

  const memory = /^\((.+)\)$/.exec(name);
  if (memory) {
    const address = parseNumber(memory[1]);
    if (address === null) throw new Error(`无法识别的地址: ${text}`);
    return { kind: "mem", address: address & 0xffff };
  }

  const register = REGISTERS[name];
  if (register !== undefined) return { kind: "reg", index: register };

  const pair = PAIRS[name];
  if (pair !== undefined) return { kind: "pair", index: pair };

  if (name === "af") return { kind: "af" };

  // 条件码里 nz / z / nc 不是寄存器，单独保留名字；c 同时是寄存器，按上下文处理
  if (CONDITIONS[name] !== undefined && name !== "c") return { kind: "name", name };

  const stack = /^sp([+-])(.+)$/.exec(name);
  if (stack) {
    const magnitude = parseNumber(stack[2]);
    if (magnitude === null) throw new Error(`无法识别的栈偏移: ${text}`);
    return { kind: "stackOffset", value: stack[1] === "+" ? magnitude : -magnitude };
  }

  const value = parseNumber(name);
  if (value !== null) return { kind: "imm", value };

  throw new Error(`无法识别的操作数: ${text}`);
}

function parseNumber(text: string): number | null {
  const match = /^(-?)(0x[0-9a-f]+|\d+)$/.exec(text);
  if (!match) return null;
  const magnitude = match[2].startsWith("0x") ? Number.parseInt(match[2], 16) : Number.parseInt(match[2], 10);
  return match[1] === "-" ? -magnitude : magnitude;
}

function immediate(operand: Operand | undefined, line: string): number {
  if (operand?.kind !== "imm") throw new Error(`需要立即数: ${line}`);
  return operand.value;
}

function conditionIndex(operand: Operand | undefined, line: string): number {
  if (operand?.kind === "name") {
    const index = CONDITIONS[operand.name];
    if (index !== undefined) return index;
  }
  // "c" 会被解析成寄存器 C，但在条件码位置表示「进位已置位」
  if (operand?.kind === "reg" && operand.index === 1) return 3;
  throw new Error(`需要条件码: ${line}`);
}

/** JR 的位移：目标 - (指令起始 + 2)。 */
function displacementOf(target: number, origin: number, offset: number, line: string): number {
  const displacement = target - (origin + offset + 2);
  if (displacement < -128 || displacement > 127) {
    throw new Error(`JR 目标超出范围（${displacement}）: ${line}`);
  }
  return displacement & 0xff;
}
