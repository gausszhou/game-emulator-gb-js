#!/usr/bin/env node
/**
 * 生成演示 ROM：apps/web/public/demo.gb
 *
 * 这是一个合成的 32 KB ROM（类型 0x00），不依赖任何商业内容，用来验证
 * 「CPU → VRAM → PPU → 输入」整条链路：
 *
 *   - 画 8 像素宽的竖条（图块 0 = 最浅，图块 1 = 最深）
 *   - 方向键滚动背景（左/右改 SCX，上/下改 SCY）
 *   - A 键切换调色板（按一次换一次）
 *   - B 键把滚动复位
 *
 * 脚本自带一个只支持上述指令的迷你汇编器（带标签），所以它是自包含的，
 * 不需要 TypeScript 工具链。跑 `pnpm demo:rom` 重新生成。
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

const ORIGIN = 0x0150;
const ROM_SIZE = 0x8000;
const OUTPUT = resolve(process.argv[2] ?? "apps/web/public/demo.gb");

// 任天堂 logo，让 header 与真实卡带一致（我们的解析器只把它当诊断信息）
const NINTENDO_LOGO = [
  0xce, 0xed, 0x66, 0x66, 0xcc, 0x0d, 0x00, 0x0b, 0x03, 0x73, 0x00, 0x83, 0x00, 0x0c, 0x00, 0x0d,
  0x00, 0x08, 0x11, 0x1f, 0x88, 0x89, 0x00, 0x0e, 0xdc, 0xcc, 0x6e, 0xe6, 0xdd, 0xdd, 0xd9, 0x99,
  0xbb, 0xbb, 0x67, 0x63, 0x6e, 0x0e, 0xec, 0xcc, 0xdd, 0xdc, 0x99, 0x9f, 0xbb, 0xb9, 0x33, 0x3e,
];

const bytes = [];
const labels = new Map();
const fixups = [];

const ldA = (value) => emit(0x3e, value & 0xff);
const ldhTo = (address) => emit(0xe0, address & 0xff);
const ldhFrom = (address) => emit(0xf0, address & 0xff);
const ldHL = (value) => emit(0x21, value & 0xff, (value >> 8) & 0xff);
const ldBC = (value) => emit(0x01, value & 0xff, (value >> 8) & 0xff);
const ldBM = (value) => emit(0x06, value & 0xff);
const ldAddrHL = () => emit(0x77);
const ldAddrHLFrom = (value) => emit(0x36, value & 0xff);
const incHL = () => emit(0x23);
const incA = () => emit(0x3c);
const decA = () => emit(0x3d);
const decB = () => emit(0x05);
const decBC = () => emit(0x0b);
const xorA = () => emit(0xaf);
const xorWith = (value) => emit(0xee, value & 0xff);
const ldAB = () => emit(0x78);
const ldBA = () => emit(0x47);
const ldAD = () => emit(0x7a);
const ldDA = () => emit(0x57);
const orC = () => emit(0xb1);
const cpHL = () => emit(0xbe);
const bitA = (index) => emit(0xcb, 0x47 | (index << 3));
const bitB = (index) => emit(0xcb, 0x40 | (index << 3));

function emit(...values) {
  bytes.push(...values);
}

function defineLabel(name) {
  labels.set(name, bytes.length);
}

function jr(label, condition = null) {
  emit(condition === null ? 0x18 : 0x20 | (condition << 3), 0);
  fixups.push({ at: bytes.length - 1, label, base: bytes.length, kind: "rel" });
}

function jp(label) {
  emit(0xc3, 0, 0);
  fixups.push({ at: bytes.length - 2, label, kind: "abs" });
}

// ---------------------------------------------------------------- 程序

// 先关屏再写 VRAM：mode 3 期间 VRAM 写入会被 PPU 挡住
ldA(0x00);
ldhTo(0x40); // LCDC off

// 调色板：色号 0→0，1→1，2→2，3→3
ldA(0xe4);
ldhTo(0x47);

// 图块数据全部清零（4 块 × 16 字节）
ldHL(0x8000);
ldBM(0x40);
xorA();
defineLabel("clearTiles");
ldAddrHL();
incHL();
decB();
jr("clearTiles", 0); // NZ

// 图块 1（0x8010 起）填满，画成最深色
ldHL(0x8010);
ldBM(0x10);
ldA(0xff);
defineLabel("fillTile1");
ldAddrHL();
incHL();
decB();
jr("fillTile1", 0);

// 背景映射：逐格交替写 0 / 1，得到 8 像素竖条
ldHL(0x9800);
ldBC(0x0400);
ldA(0x01);
defineLabel("fillMap");
ldAddrHL();
incHL();
xorWith(0x01);
ldDA(); // 切换值存进 D，腾出 A 检查计数器
decBC();
ldAB();
orC();
ldAD();
jr("fillMap", 0); // NZ（检查 BC 是否为 0）

// 开屏
ldA(0x91);
ldhTo(0x40); // LCDC on

// 初始滚动位置
xorA();
ldhTo(0x43); // SCX
ldhTo(0x42); // SCY

defineLabel("loop");

// 读方向键（P1 bit4=0 选中方向键）
ldA(0x20);
ldhTo(0x00);
ldhFrom(0x00);
ldBA();

bitB(0); // 右
jr("noRight", 0);
ldhFrom(0x43);
incA();
ldhTo(0x43);
defineLabel("noRight");

bitB(1); // 左
jr("noLeft", 0);
ldhFrom(0x43);
decA();
ldhTo(0x43);
defineLabel("noLeft");

bitB(2); // 上
jr("noUp", 0);
ldhFrom(0x42);
decA();
ldhTo(0x42);
defineLabel("noUp");

bitB(3); // 下
jr("noDown", 0);
ldhFrom(0x42);
incA();
ldhTo(0x42);
defineLabel("noDown");

// 读动作键（P1 bit5=0）
ldA(0x10);
ldhTo(0x00);
ldhFrom(0x00);
ldBA();

// A：按下沿切换调色板（用 0xC000 记住上一次状态）
bitB(0);
jr("aReleased", 0);
ldA(0x01);
ldHL(0xc000);
cpHL();
jr("afterA", 1); // Z：已经按住，不重复切换
emit(0x36, 0x01); // ld (hl), 1
ldhFrom(0x47);
xorWith(0x04);
ldhTo(0x47);
jr("afterA", 0);
defineLabel("aReleased");
xorA();
ldHL(0xc000);
ldAddrHL();
defineLabel("afterA");

// B：按住时把滚动复位
bitB(1);
jr("noB", 0);
xorA();
ldhTo(0x43);
ldhTo(0x42);
defineLabel("noB");

// 延时，避免滚动飞快
ldBC(0x0800);
defineLabel("delay");
decBC();
ldAB();
orC();
jr("delay", 0);

jp("loop");

// ---------------------------------------------------------------- 链接

const program = new Uint8Array(bytes.length);
program.set(bytes);

for (const fixup of fixups) {
  const target = labels.get(fixup.label);
  if (target === undefined) throw new Error(`未定义的标签：${fixup.label}`);

  if (fixup.kind === "rel") {
    const displacement = target - fixup.base;
    if (displacement < -128 || displacement > 127) {
      throw new Error(`JR 超出范围：${fixup.label}（${displacement}）`);
    }
    program[fixup.at] = displacement & 0xff;
  } else {
    const address = ORIGIN + target;
    program[fixup.at] = address & 0xff;
    program[fixup.at + 1] = (address >> 8) & 0xff;
  }
}

// ---------------------------------------------------------------- 卡带

const rom = new Uint8Array(ROM_SIZE);
rom.set([0x00, 0xc3, 0x50, 0x01], 0x0100); // NOP; JP 0x0150
rom.set(NINTENDO_LOGO, 0x0104);
rom.set(new TextEncoder().encode("GB DEMO"), 0x0134);
rom[0x0147] = 0x00; // ROM ONLY
rom[0x0148] = 0x00; // 32 KB
rom[0x0149] = 0x00; // 无外部 RAM
rom.set(program, ORIGIN);

let headerChecksum = 0;
for (let address = 0x0134; address <= 0x014c; address++) {
  headerChecksum = (headerChecksum - rom[address] - 1) & 0xff;
}
rom[0x014d] = headerChecksum;

let globalChecksum = 0;
for (let address = 0; address < rom.length; address++) {
  if (address === 0x014e || address === 0x014f) continue;
  globalChecksum = (globalChecksum + rom[address]) & 0xffff;
}
rom[0x014e] = (globalChecksum >> 8) & 0xff;
rom[0x014f] = globalChecksum & 0xff;

mkdirSync(dirname(OUTPUT), { recursive: true });
writeFileSync(OUTPUT, rom);

console.log(`✓ ${OUTPUT}（${rom.length} 字节，程序 ${program.length} 字节）`);
