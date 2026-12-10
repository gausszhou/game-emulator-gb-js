/**
 * 构造合成卡带镜像，供卡带 / 总线 / CPU 测试使用。
 *
 * 默认写入正确的任天堂 logo 与两处校验和，让 `Cartridge` 的解析结果
 * 与真实 ROM 一致；需要测「不规范的 header」时再逐项关掉。
 */

/** 任天堂 logo（0x0104–0x0133）。 */
const NINTENDO_LOGO: readonly number[] = [
  0xce, 0xed, 0x66, 0x66, 0xcc, 0x0d, 0x00, 0x0b,
  0x03, 0x73, 0x00, 0x83, 0x00, 0x0c, 0x00, 0x0d,
  0x00, 0x08, 0x11, 0x1f, 0x88, 0x89, 0x00, 0x0e,
  0xdc, 0xcc, 0x6e, 0xe6, 0xdd, 0xdd, 0xd9, 0x99,
  0xbb, 0xbb, 0x67, 0x63, 0x6e, 0x0e, 0xec, 0xcc,
  0xdd, 0xdc, 0x99, 0x9f, 0xbb, 0xb9, 0x33, 0x3e,
];

export interface RomOptions {
  /** 卡带标题（最多 15 字节）。 */
  title?: string;
  /** 0x0147 卡带类型。 */
  cartridgeType?: number;
  /** 0x0148 ROM 大小字节，默认 0x00（32 KB）。 */
  romSizeByte?: number;
  /** 0x0149 RAM 大小字节，默认 0x00（无外部 RAM）。 */
  ramSizeByte?: number;
  /** 0x0143 CGB 标志。 */
  cgbFlag?: number;
  /** 从 0x0100 开始的入口代码；默认 `NOP; JP 0x0150`。 */
  entry?: readonly number[];
  /** 程序装载地址，默认 0x0150（真实卡带的惯例，避开 header）。 */
  programOffset?: number;
  /** 程序字节；默认是 `JR -2` 死循环。 */
  program?: readonly number[];
  /** 是否写入正确的任天堂 logo，默认 true。 */
  logo?: boolean;
  /** 是否修正 header 校验和，默认 true。 */
  headerChecksum?: boolean;
  /** 是否修正全局校验和，默认 true。 */
  globalChecksum?: boolean;
}

export function buildRom(options: RomOptions = {}): Uint8Array {
  const romSizeByte = options.romSizeByte ?? 0x00;
  const size = 0x8000 << romSizeByte;
  const rom = new Uint8Array(size);

  if (options.logo !== false) {
    rom.set(NINTENDO_LOGO, 0x0104);
  }

  const title = options.title ?? "TEST";
  const titleBytes = new TextEncoder().encode(title.slice(0, 15));
  rom.set(titleBytes, 0x0134);

  rom[0x0143] = options.cgbFlag ?? 0x00;
  rom[0x0147] = options.cartridgeType ?? 0x00;
  rom[0x0148] = romSizeByte;
  rom[0x0149] = options.ramSizeByte ?? 0x00;
  rom[0x014c] = 0x00;

  // 0x0104 起就是 logo，所以入口只放两条固定指令，真正的程序放在 0x0150
  rom.set(options.entry ?? [0x00, 0xc3, 0x50, 0x01], 0x0100);

  const programOffset = options.programOffset ?? 0x0150;
  const program = options.program ?? [0x18, 0xfe];
  if (programOffset + program.length > rom.length) {
    throw new Error(`程序超出 ROM 范围：0x${programOffset.toString(16)} + ${program.length}`);
  }
  rom.set(program, programOffset);

  if (options.headerChecksum !== false) {
    rom[0x014d] = headerChecksum(rom);
  }
  if (options.globalChecksum !== false) {
    const sum = globalChecksum(rom);
    rom[0x014e] = (sum >> 8) & 0xff;
    rom[0x014f] = sum & 0xff;
  }

  return rom;
}

/** 0x0134–0x014C 的 header 校验和。 */
export function headerChecksum(rom: Uint8Array): number {
  let checksum = 0;
  for (let address = 0x0134; address <= 0x014c; address++) {
    checksum = (checksum - rom[address] - 1) & 0xff;
  }
  return checksum;
}

/** 整个 ROM 的 16 位和，排除 0x014E / 0x014F。 */
export function globalChecksum(rom: Uint8Array): number {
  let checksum = 0;
  for (let address = 0; address < rom.length; address++) {
    if (address === 0x014e || address === 0x014f) continue;
    checksum = (checksum + rom[address]) & 0xffff;
  }
  return checksum;
}
