/**
 * Canvas 屏幕：把 PPU 的色号缓冲绘制到 DOM。
 *
 * 核心只输出 0–3 的色号（见 CONTEXT.md 的「色号」），颜色映射在这里完成——
 * 想换 DMG 绿 / 灰度 / 实机采样，只改这一张表，不用碰核心。
 */

/** DMG 四档绿，从最暗到最亮。 */
const DMG_GREEN = [0x0f380f, 0x306230, 0x8bac0f, 0x9bbc0f] as const;

/** #RRGGBB → 小端 RGBA（Uint32 直接写进 ImageData）。 */
function toAbgr(rgb: number): number {
  const red = (rgb >> 16) & 0xff;
  const green = (rgb >> 8) & 0xff;
  const blue = rgb & 0xff;
  return ((0xff << 24) | (blue << 16) | (green << 8) | red) >>> 0;
}

/** 5 位通道扩展到 8 位。 */
function expand5(value: number): number {
  return (value << 3) | (value >> 2);
}

/**
 * CGB 的 BGR555 → 小端 RGBA。
 *
 * 位布局：0–4 R、5–9 G、10–14 B；最高位不用。
 */
export function bgr555ToAbgr(value: number): number {
  const red = expand5(value & 0x1f);
  const green = expand5((value >> 5) & 0x1f);
  const blue = expand5((value >> 10) & 0x1f);
  return ((0xff << 24) | (blue << 16) | (green << 8) | red) >>> 0;
}

export class Screen {
  readonly canvas: HTMLCanvasElement;
  readonly width = 160;
  readonly height = 144;

  private readonly scale: number;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly buffer: HTMLCanvasElement;
  private readonly bufferCtx: CanvasRenderingContext2D;
  private readonly imageData: ImageData;
  private readonly pixels: Uint32Array;
  private readonly colors: Uint32Array;

  constructor(container: HTMLElement, scale = 4) {
    this.scale = scale;
    this.colors = Uint32Array.from(DMG_GREEN, toAbgr);

    this.canvas = document.createElement("canvas");
    this.canvas.className = "screen";
    this.canvas.width = this.width * scale;
    this.canvas.height = this.height * scale;

    const ctx = this.canvas.getContext("2d");
    if (!ctx) throw new Error("无法获取 2D 绘图上下文");
    this.ctx = ctx;
    this.ctx.imageSmoothingEnabled = false;

    // 离屏的 1:1 画布，putImageData 之后整体放大
    this.buffer = document.createElement("canvas");
    this.buffer.width = this.width;
    this.buffer.height = this.height;

    const bufferCtx = this.buffer.getContext("2d");
    if (!bufferCtx) throw new Error("无法获取离屏 2D 绘图上下文");
    this.bufferCtx = bufferCtx;

    this.imageData = bufferCtx.createImageData(this.width, this.height);
    this.pixels = new Uint32Array(this.imageData.data.buffer);

    // 插到最前面：扫描线与待机提示要压在画面之上
    container.prepend(this.canvas);
  }

  /** 关机时清成黑屏。 */
  clear(): void {
    this.ctx.fillStyle = "#0b0f0b";
    this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
  }

  /** 提交一帧色号（160×144，取值 0–3）。 */
  render(shades: Uint8Array): void {
    const pixels = this.pixels;
    const colors = this.colors;

    for (let index = 0; index < pixels.length; index++) {
      pixels[index] = colors[shades[index] & 0x03];
    }

    this.present();
  }

  /** 提交一帧 CGB 颜色（160×144，BGR555）。 */
  renderColor(rgb: Uint16Array): void {
    const pixels = this.pixels;
    for (let index = 0; index < pixels.length; index++) {
      pixels[index] = bgr555ToAbgr(rgb[index] ?? 0);
    }
    this.present();
  }

  private present(): void {
    this.bufferCtx.putImageData(this.imageData, 0, 0);
    this.ctx.imageSmoothingEnabled = false;
    this.ctx.drawImage(this.buffer, 0, 0, this.width * this.scale, this.height * this.scale);
  }
}
