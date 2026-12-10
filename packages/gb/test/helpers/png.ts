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

/** 解码后的 RGB 图像：每像素 3 字节。 */
export interface DecodedRgb {
  width: number;
  height: number;
  rgb: Uint8Array;
}

/**
 * 解码 cgb-acid2 参考图用的 PNG：支持 8 位 RGB / RGBA / 灰度与 4/8 位调色板，
 * 非隔行。输出 RGB888，方便和 BGR555 帧缓冲逐像素比较。
 */
export function decodePngRgb(data: Uint8Array): DecodedRgb {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (data[0] !== 0x89 || data[1] !== 0x50) throw new Error("不是 PNG 文件");

  let offset = 8;
  let width = 0;
  let height = 0;
  let depth = 0;
  let colorType = 0;
  let palette: Uint8Array | null = null;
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
    } else if (type === "PLTE") {
      palette = body;
    } else if (type === "IDAT") {
      idat.push(body);
    } else if (type === "IEND") {
      break;
    }

    offset += 12 + length;
  }

  const channels = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 3 ? 1 : colorType === 4 ? 2 : 4;
  const bitsPerPixel = channels * depth;
  const bytesPerRow = Math.ceil((width * bitsPerPixel) / 8);
  const stride = bytesPerRow + 1;
  const raw = inflateSync(Buffer.concat(idat.map((chunk) => Buffer.from(chunk))));
  const lines = new Uint8Array(height * bytesPerRow);

  for (let y = 0; y < height; y++) {
    const filter = raw[y * stride];
    const source = raw.subarray(y * stride + 1, y * stride + 1 + bytesPerRow);
    const target = lines.subarray(y * bytesPerRow, (y + 1) * bytesPerRow);
    const previous = y > 0 ? lines.subarray((y - 1) * bytesPerRow, y * bytesPerRow) : null;

    for (let x = 0; x < bytesPerRow; x++) {
      const a = x > 0 ? target[x - 1] : 0;
      const b = previous ? previous[x] : 0;
      const c = previous && x > 0 ? previous[x - 1] : 0;
      let predictor = 0;
      if (filter === 1) predictor = a;
      else if (filter === 2) predictor = b;
      else if (filter === 3) predictor = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        predictor = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      target[x] = (source[x] + predictor) & 0xff;
    }
  }

  const rgb = new Uint8Array(width * height * 3);

  for (let y = 0; y < height; y++) {
    const row = y * bytesPerRow;
    for (let x = 0; x < width; x++) {
      const target = (y * width + x) * 3;
      if (colorType === 3) {
        if (!palette) throw new Error("调色板 PNG 缺少 PLTE");
        let index: number;
        if (depth === 8) index = lines[row + x];
        else if (depth === 4) {
          const byte = lines[row + (x >> 1)];
          index = (x & 1) === 0 ? (byte >> 4) & 0x0f : byte & 0x0f;
        } else {
          throw new Error(`不支持的调色板位深：${depth}`);
        }
        rgb[target] = palette[index * 3];
        rgb[target + 1] = palette[index * 3 + 1];
        rgb[target + 2] = palette[index * 3 + 2];
      } else if (colorType === 2 || colorType === 6) {
        const step = colorType === 2 ? 3 : 4;
        const base = row + x * step;
        rgb[target] = lines[base];
        rgb[target + 1] = lines[base + 1];
        rgb[target + 2] = lines[base + 2];
      } else {
        const step = colorType === 0 ? 1 : 2;
        const value = lines[row + x * step];
        rgb[target] = value;
        rgb[target + 1] = value;
        rgb[target + 2] = value;
      }
    }
  }

  return { width, height, rgb };
}
