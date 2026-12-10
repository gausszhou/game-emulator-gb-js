import { inflateSync } from "node:zlib";

/**
 * 极简 PNG 解码器：只支持 dmg-acid2 参考图用到的格式
 * （8 位深以内的灰度 / 调色板，非隔行）。返回每像素的灰度值 0–255。
 */
export interface DecodedPng {
  width: number;
  height: number;
  /** 每像素灰度 0–255（调色板图返回调色板 RGB 的亮度）。 */
  pixels: Uint8Array;
}

export function decodePng(data: Uint8Array): DecodedPng {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (data[0] !== 0x89 || data[1] !== 0x50) throw new Error("不是 PNG 文件");

  let offset = 8;
  let width = 0;
  let height = 0;
  let depth = 0;
  let colorType = 0;
  const idat: Uint8Array[] = [];

  while (offset < data.length) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...data.subarray(offset + 4, offset + 8));
    const body = data.subarray(offset + 8, offset + 8 + length);

    if (type === "IHDR") {
      width = view.getUint32(offset + 8);
      height = view.getUint32(offset + 12);
      depth = body[8];
      colorType = body[9];
      if (body[12] !== 0) throw new Error("不支持隔行 PNG");
    } else if (type === "IDAT") {
      idat.push(body);
    } else if (type === "IEND") {
      break;
    }

    offset += 12 + length;
  }

  if (depth !== 2 || colorType !== 0) {
    throw new Error(`只支持 2-bit 灰度 PNG，收到 depth=${depth} colorType=${colorType}`);
  }

  const raw = inflateSync(Buffer.concat(idat.map((chunk) => Buffer.from(chunk))));
  const bytesPerRow = Math.ceil((width * depth) / 8);
  const stride = bytesPerRow + 1;
  const lines = new Uint8Array(height * bytesPerRow);

  // 逐行反滤波（PNG 的 5 种滤波器）
  for (let y = 0; y < height; y++) {
    const filter = raw[y * stride];
    const source = raw.subarray(y * stride + 1, y * stride + 1 + bytesPerRow);
    const target = lines.subarray(y * bytesPerRow, (y + 1) * bytesPerRow);
    const previous = y > 0 ? lines.subarray((y - 1) * bytesPerRow, y * bytesPerRow) : null;

    for (let x = 0; x < bytesPerRow; x++) {
      const left = x > 0 ? target[x - 1] : 0;
      const up = previous ? previous[x] : 0;
      const upLeft = previous && x > 0 ? previous[x - 1] : 0;
      const value = source[x];

      switch (filter) {
        case 0:
          target[x] = value;
          break;
        case 1:
          target[x] = (value + left) & 0xff;
          break;
        case 2:
          target[x] = (value + up) & 0xff;
          break;
        case 3:
          target[x] = (value + ((left + up) >> 1)) & 0xff;
          break;
        case 4:
          target[x] = (value + paeth(left, up, upLeft)) & 0xff;
          break;
        default:
          throw new Error(`未知的 PNG 滤波器 ${filter}`);
      }
    }
  }

  const pixels = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const byte = lines[y * bytesPerRow + (x >> 2)];
      const shift = 6 - (x & 3) * 2;
      pixels[y * width + x] = (byte >> shift) & 0x03;
    }
  }

  return { width, height, pixels };
}

function paeth(left: number, up: number, upLeft: number): number {
  const estimate = left + up - upLeft;
  const dl = Math.abs(estimate - left);
  const du = Math.abs(estimate - up);
  const dul = Math.abs(estimate - upLeft);
  if (dl <= du && dl <= dul) return left;
  if (du <= dul) return up;
  return upLeft;
}
