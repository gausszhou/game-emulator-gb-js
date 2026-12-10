/**
 * 卡带：解析任天堂 header，持有 ROM 与（可选）外部 RAM。
 *
 * DMG 的 boot ROM 会校验 logo 与 header 校验和，本项目默认跳过 boot ROM，
 * 因此这两项只作为诊断信息暴露给宿主，不阻止加载——测试 ROM 与自制 ROM
 * 的 header 未必规范。
 */

/** 任天堂 logo 的 48 字节，位于 0x0104–0x0133。 */
const NINTENDO_LOGO: readonly number[] = [
  0xce, 0xed, 0x66, 0x66, 0xcc, 0x0d, 0x00, 0x0b,
  0x03, 0x73, 0x00, 0x83, 0x00, 0x0c, 0x00, 0x0d,
  0x00, 0x08, 0x11, 0x1f, 0x88, 0x89, 0x00, 0x0e,
  0xdc, 0xcc, 0x6e, 0xe6, 0xdd, 0xdd, 0xd9, 0x99,
  0xbb, 0xbb, 0x67, 0x63, 0x6e, 0x0e, 0xec, 0xcc,
  0xdd, 0xdc, 0x99, 0x9f, 0xbb, 0xb9, 0x33, 0x3e,
];

/** ROM 大小字节 → 字节数。0x52–0x54 是历史遗留的特殊尺寸。 */
function romSizeFromByte(value: number): number {
  if (value <= 0x08) return 0x8000 << value;
  if (value === 0x52) return 72 * 0x4000;
  if (value === 0x53) return 80 * 0x4000;
  if (value === 0x54) return 96 * 0x4000;
  throw new Error(`无法识别的 ROM 大小字节：0x${value.toString(16)}`);
}

/** RAM 大小字节 → 字节数（0 表示没有外部 RAM）。 */
function ramSizeFromByte(value: number): number {
  switch (value) {
    case 0x00:
      return 0;
    case 0x01:
      return 0x800; // 2 KB，非官方但真实存在
    case 0x02:
      return 0x2000;
    case 0x03:
      return 0x8000;
    case 0x04:
      return 0x20000;
    case 0x05:
      return 0x10000;
    default:
      throw new Error(`无法识别的 RAM 大小字节：0x${value.toString(16)}`);
  }
}

/** 带电池的类型码：MBC1/2/3/5 的 +BATTERY 变体。 */
const BATTERY_TYPES = new Set([0x03, 0x06, 0x09, 0x0f, 0x10, 0x13, 0x1b, 0x1e]);

export interface CartridgeHeader {
  /** 卡带标题，去掉尾部 0 与不可打印字符。 */
  title: string;
  /** CGB 标志：0x80 兼容 CGB，0xC0 仅限 CGB，其余为 DMG。 */
  cgbFlag: number;
  /** SGB 标志：0x03 表示支持 Super Game Boy。 */
  sgbFlag: number;
  /** 卡带类型，决定用哪个 MBC。 */
  cartridgeType: number;
  /** ROM 实际字节数。 */
  romSize: number;
  /** 外部 RAM 实际字节数，0 表示没有。 */
  ramSize: number;
  /** 卡带版本号。 */
  version: number;
  /** 是否带电池（决定要不要把 RAM / RTC 存到宿主）。 */
  battery: boolean;
  /** header 校验和（0x0134–0x014C）。 */
  headerChecksum: number;
  /** 计算值与存储值是否一致。 */
  headerChecksumValid: boolean;
  /** 全局校验和（整个 ROM 的 16 位大端和，排除这两个字节本身）。 */
  globalChecksum: number;
  globalChecksumValid: boolean;
  /** 任天堂 logo 是否正确。 */
  logoValid: boolean;
}

export class Cartridge {
  readonly header: CartridgeHeader;
  readonly rom: Uint8Array;
  /** 外部 RAM；没有时为 0 字节数组。 */
  readonly ram: Uint8Array;

  constructor(data: Uint8Array) {
    if (data.length < 0x150) {
      throw new Error(`卡带太小：${data.length} 字节，至少需要 0x150`);
    }

    const header = readHeader(data);
    if (data.length < header.romSize) {
      throw new Error(
        `卡带被截断：header 声明 ${header.romSize} 字节，实际只有 ${data.length} 字节`,
      );
    }

    this.header = header;
    this.rom = data.subarray(0, header.romSize);
    this.ram = new Uint8Array(header.ramSize);
  }

  /** 仅 CGB 硬件能运行的卡带（标志 0xC0）。 */
  get isColorOnly(): boolean {
    return this.header.cgbFlag === 0xc0;
  }

  /** 兼容 CGB 的卡带（标志 0x80），在 CGB 机型上仍按兼容模式运行。 */
  get isCgbCompatible(): boolean {
    return this.header.cgbFlag === 0x80;
  }
}

function readHeader(data: Uint8Array): CartridgeHeader {
  const title = readTitle(data);
  const romSize = romSizeFromByte(data[0x0148]);
  const ramSize = ramSizeFromByte(data[0x0149]);
  const headerChecksum = data[0x014d];

  return {
    title,
    cgbFlag: data[0x0143],
    sgbFlag: data[0x0146],
    cartridgeType: data[0x0147],
    romSize,
    ramSize,
    version: data[0x014c],
    battery: BATTERY_TYPES.has(data[0x0147]),
    headerChecksum,
    headerChecksumValid: computeHeaderChecksum(data) === headerChecksum,
    globalChecksum: (data[0x014e] << 8) | data[0x014f],
    globalChecksumValid: computeGlobalChecksum(data) === ((data[0x014e] << 8) | data[0x014f]),
    logoValid: hasNintendoLogo(data),
  };
}

/** 标题占 0x0134–0x0143，但 0x0143 在 CGB 卡带上被标志位占用。 */
function readTitle(data: Uint8Array): string {
  const end = data[0x0143] === 0x80 || data[0x0143] === 0xc0 ? 0x0143 : 0x0144;
  let title = "";

  for (let address = 0x0134; address < end; address++) {
    const byte = data[address];
    if (byte === 0) break;
    title += byte >= 0x20 && byte <= 0x7e ? String.fromCharCode(byte) : "?";
  }

  return title.trimEnd();
}

function hasNintendoLogo(data: Uint8Array): boolean {
  for (let index = 0; index < NINTENDO_LOGO.length; index++) {
    if (data[0x0104 + index] !== NINTENDO_LOGO[index]) return false;
  }
  return true;
}

/** 校验和算法：x = x - byte - 1，对 0x0134–0x014C 求和。 */
export function computeHeaderChecksum(data: Uint8Array): number {
  let checksum = 0;
  for (let address = 0x0134; address <= 0x014c; address++) {
    checksum = (checksum - data[address] - 1) & 0xff;
  }
  return checksum;
}

/** 全局校验和：整个 ROM 除 0x014E / 0x014F 外的字节和。 */
export function computeGlobalChecksum(data: Uint8Array): number {
  let checksum = 0;
  for (let address = 0; address < data.length; address++) {
    if (address === 0x014e || address === 0x014f) continue;
    checksum = (checksum + data[address]) & 0xffff;
  }
  return checksum;
}
