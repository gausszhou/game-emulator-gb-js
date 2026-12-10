/** LCD 的可见分辨率。 */
export const SCREEN_WIDTH = 160;
export const SCREEN_HEIGHT = 144;

/** 每条扫描线的 dot 数；一帧 154 行（144 行可见 + 10 行 VBlank）。 */
const DOTS_PER_LINE = 456;
const LINES_PER_FRAME = 154;
/** 进入 VBlank 的扫描线号。 */
const VBLANK_LINE = 144;

/** 三个模式在当前扫描线里的 dot 边界。 */
const MODE2_END = 80;
const MODE3_END = 252;

/** LCDC 位。 */
const LCDC_ON = 0x80;
const LCDC_WINDOW_MAP = 0x40;
const LCDC_WINDOW_ENABLE = 0x20;
const LCDC_TILE_DATA = 0x10;
const LCDC_BG_MAP = 0x08;
const LCDC_OBJ_SIZE = 0x04;
const LCDC_OBJ_ENABLE = 0x02;
const LCDC_BG_ENABLE = 0x01;

/**
 * PPU / LCD 控制器。
 *
 * 逐 dot 推进：每行 456 dot，模式 0/1/2/3 由 LY 与行内 dot 共同决定。
 * 帧缓冲在每行进入模式 0 时合成一次（ADR-0002），输出**色号** 0–3。
 *
 * 三层合成顺序：背景 → 窗口（覆盖背景）→ 精灵（色 0 透明，按 X 排序）。
 */
export class PPU {
  /** 两个 8 KB VRAM bank 连续存放：bank0 = 0x0000–0x1FFF，bank1 = 0x2000–0x3FFF。 */
  readonly vram = new Uint8Array(0x4000);
  readonly oam = new Uint8Array(0xa0);
  readonly frameBuffer = new Uint8Array(SCREEN_WIDTH * SCREEN_HEIGHT);
  /** CGB 模式下有效：每像素 BGR555。 */
  readonly rgbBuffer = new Uint16Array(SCREEN_WIDTH * SCREEN_HEIGHT);

  /** 硬件是否为 CGB（由 GameBoy 设置）。 */
  cgb = false;
  /** 当前是否以 CGB 模式渲染（0xC0 卡带）。 */
  cgbMode = false;
  /** VBK（0xFF4F）选择的 VRAM bank。 */
  vramBank = 0;
  /** 8 组 BG / OBJ 调色板，每组 4 个 BGR555，按字节小端存放。 */
  readonly bgPalettes = new Uint8Array(64);
  readonly objPalettes = new Uint8Array(64);
  /** BCPS / OCPS：低 6 位索引，bit7 自动递增。 */
  bcps = 0;
  ocps = 0;
  /** OPRI（0xFF6C）：0 = CGB 优先级（OAM 顺序），1 = DMG 优先级（X 坐标）。 */
  opri = 0;

  /** LCDC（0xFF40）。 */
  lcdc = 0x91;
  /** STAT（0xFF41）；低两位是模式，bit2 是 LYC=LY。 */
  stat = 0x85;
  scy = 0;
  scx = 0;
  ly = 0;
  lyc = 0;
  bgp = 0xfc;
  obp0 = 0xff;
  obp1 = 0xff;
  wy = 0;
  wx = 0;

  /** 行内 dot 计数。 */
  dot = 0;
  /** 当前模式（0 HBlank / 1 VBlank / 2 OAM / 3 传输）。 */
  mode = 2;

  /** 由 GameBoy 接到 Bus.requestInterrupt。 */
  onInterrupt: (bit: number) => void = () => {};
  /** 每行进入 HBlank 时的回调（HDMA 用）。 */
  onHBlank: (() => void) | null = null;

  /** 一帧画完（LY 从 153 绕回 0）时置位；runFrame 用它同步。 */
  frameReady = false;

  /** 窗口内部的行走点，只在一帧开始时清零。 */
  private windowLine = 0;
  /** 本行背景色号（0–3），精灵的 BG 优先位要用。 */
  private readonly bgIndexLine = new Uint8Array(SCREEN_WIDTH);
  /** 本行背景像素的 BG-to-OAM 优先位（CGB 瓦片属性 bit7）。 */
  private readonly bgPriorityLine = new Uint8Array(SCREEN_WIDTH);
  /** 本行已被精灵占用的像素。 */
  private readonly spriteMask = new Uint8Array(SCREEN_WIDTH);

  private lycEqual = false;
  private statSignal = false;

  reset(): void {
    this.vram.fill(0);
    this.oam.fill(0);
    this.frameBuffer.fill(0);
    this.rgbBuffer.fill(0);
    this.vramBank = 0;
    this.bcps = 0;
    this.ocps = 0;
    this.opri = 0;
    // 跳过启动 ROM 时的后置状态：调色板全白（0x7FFF），与 CGB boot ROM 的初始画面一致
    for (let index = 0; index < 64; index += 2) {
      this.bgPalettes[index] = 0xff;
      this.bgPalettes[index + 1] = 0x7f;
      this.objPalettes[index] = 0xff;
      this.objPalettes[index + 1] = 0x7f;
    }
    this.lcdc = 0x91;
    this.stat = 0x85;
    this.scy = 0;
    this.scx = 0;
    this.ly = 0;
    this.lyc = 0;
    this.bgp = 0xfc;
    this.obp0 = 0xff;
    this.obp1 = 0xff;
    this.wy = 0;
    this.wx = 0;
    this.dot = 0;
    this.mode = 2;
    this.frameReady = false;
    this.windowLine = 0;
    this.lycEqual = this.ly === this.lyc;
    this.statSignal = false;
  }

  get lcdEnabled(): boolean {
    return (this.lcdc & LCDC_ON) !== 0;
  }

  /** mode 3 期间 VRAM 被 PPU 占用，CPU 读到 0xFF。 */
  get vramBlocked(): boolean {
    return this.lcdEnabled && this.mode === 3;
  }

  /** mode 2/3 期间 OAM 被 PPU 占用，CPU 读到 0xFF。 */
  get oamBlocked(): boolean {
    return this.lcdEnabled && (this.mode === 2 || this.mode === 3);
  }

  clearFrameFlag(): void {
    this.frameReady = false;
  }

  // ---------------------------------------------------------------- CGB 访问

  /** 按当前 VBK 读 VRAM；offset 相对 0x8000。 */
  readVram(offset: number): number {
    const bank = this.cgbMode ? this.vramBank : 0;
    return this.vram[bank * 0x2000 + offset] ?? 0xff;
  }

  writeVram(offset: number, value: number): void {
    const bank = this.cgbMode ? this.vramBank : 0;
    this.vram[bank * 0x2000 + offset] = value;
  }

  readVramBank(): number {
    if (!this.cgb) return 0xff;
    if (!this.cgbMode) return 0xfe;
    return 0xfe | this.vramBank;
  }

  writeVramBank(value: number): void {
    if (!this.cgbMode) return;
    this.vramBank = value & 0x01;
  }

  step(cycles: number): void {
    if (!this.lcdEnabled) return;

    this.dot += cycles;
    while (this.dot >= DOTS_PER_LINE) {
      this.dot -= DOTS_PER_LINE;
      this.advanceLine();
    }

    this.refreshMode();
  }

  /** 进入下一扫描线：LY+1、VBlank 中断、LYC 比较、帧边界。 */
  private advanceLine(): void {
    this.ly += 1;

    if (this.ly >= LINES_PER_FRAME) {
      this.ly = 0;
      this.windowLine = 0;
      this.frameReady = true;
    }

    if (this.ly === VBLANK_LINE) this.onInterrupt(0);
    this.updateLyc();
  }

  /** 按 LY 与 dot 计算当前模式，变化时更新 STAT 并触发渲染 / STAT 中断。 */
  private refreshMode(): void {
    const mode: number =
      this.ly >= VBLANK_LINE ? 1 : this.dot < MODE2_END ? 2 : this.dot < MODE3_END ? 3 : 0;

    if (mode === this.mode) return;

    this.mode = mode;
    this.stat = (this.stat & ~0x03) | mode;

    // 每行进入 HBlank 时合成这一行的像素（此时该行的 VRAM 读取已经结束）
    if (mode === 0) {
      this.renderLine(this.ly);
      this.onHBlank?.();
    }

    this.refreshStatSignal();
  }

  private updateLyc(): void {
    const equal = this.ly === this.lyc;
    if (equal === this.lycEqual) return;

    this.lycEqual = equal;
    this.stat = equal ? this.stat | 0x04 : this.stat & ~0x04;
    this.refreshStatSignal();
  }

  /**
   * STAT 中断：模式 0/1/2 与 LYC=LY 四个源各自有使能位，
   * 任一源由「无」变「有」时请求一次中断。
   */
  private refreshStatSignal(): void {
    const signal =
      (this.mode === 0 && (this.stat & 0x08) !== 0) ||
      (this.mode === 1 && (this.stat & 0x10) !== 0) ||
      (this.mode === 2 && (this.stat & 0x20) !== 0) ||
      (this.lycEqual && (this.stat & 0x40) !== 0);

    if (signal && !this.statSignal) this.onInterrupt(1);
    this.statSignal = signal;
  }

  // ---------------------------------------------------------------- 合成

  /** 合成一行：背景 → 窗口 → 精灵，结果写进帧缓冲的色号（CGB 同时写 rgbBuffer）。 */
  private renderLine(y: number): void {
    const base = y * SCREEN_WIDTH;
    // CGB 的 LCDC bit0 只表示「BG 主优先级」，不再关闭 BG/窗口层
    const masterPriority = (this.lcdc & LCDC_BG_ENABLE) !== 0;
    const bgEnabled = this.cgbMode || masterPriority;
    const windowEnabled =
      bgEnabled && (this.lcdc & LCDC_WINDOW_ENABLE) !== 0 && y >= this.wy && this.wx <= 166;

    this.spriteMask.fill(0);
    this.bgIndexLine.fill(0);
    this.bgPriorityLine.fill(0);

    for (let x = 0; x < SCREEN_WIDTH; x++) {
      let pixel = { color: 0, palette: 0, priority: false };

      if (bgEnabled) {
        if (windowEnabled && x + 7 >= this.wx) {
          pixel = this.backgroundPixel(LCDC_WINDOW_MAP, this.windowLine, x + 7 - this.wx);
        } else {
          pixel = this.backgroundPixel(LCDC_BG_MAP, (y + this.scy) & 0xff, (x + this.scx) & 0xff);
        }
      }

      this.bgIndexLine[x] = pixel.color;
      this.bgPriorityLine[x] = pixel.priority ? 1 : 0;
      this.frameBuffer[base + x] = (this.bgp >> (pixel.color * 2)) & 0x03;
      if (this.cgbMode) {
        this.rgbBuffer[base + x] = this.paletteColor(this.bgPalettes, pixel.palette, pixel.color);
      }
    }

    // 窗口行计数只在窗口真正显示的行上前进
    if (windowEnabled && this.wx + 7 <= SCREEN_WIDTH + 7) this.windowLine += 1;

    if ((this.lcdc & LCDC_OBJ_ENABLE) !== 0) this.renderSprites(y, base);
  }

  /** 读一个背景 / 窗口像素：色号、调色板号与 BG-to-OAM 优先位。 */
  private backgroundPixel(
    mapBit: number,
    lineY: number,
    x: number,
  ): { color: number; palette: number; priority: boolean } {
    // vram 以 0x8000 为 0，所以这里用相对偏移
    const mapBase = (this.lcdc & mapBit) !== 0 ? 0x1c00 : 0x1800;
    const tileRow = (lineY >> 3) & 31;
    const mapOffset = mapBase + tileRow * 32 + ((x >> 3) & 31);
    const tileIndex = this.vram[mapOffset];

    let palette = 0;
    let tileBank = 0;
    let xFlip = false;
    let yFlip = false;
    let priority = false;
    if (this.cgbMode) {
      const attributes = this.vram[0x2000 + mapOffset];
      palette = attributes & 0x07;
      tileBank = (attributes & 0x08) !== 0 ? 0x2000 : 0;
      xFlip = (attributes & 0x20) !== 0;
      yFlip = (attributes & 0x40) !== 0;
      priority = (attributes & 0x80) !== 0;
    }

    let row = (lineY & 7) * 2;
    if (yFlip) row = (7 - (lineY & 7)) * 2;

    // bit4 = 0 时图块号是有符号的，基址 0x9000（相对偏移 0x1000）
    const tileAddress =
      (this.lcdc & LCDC_TILE_DATA) !== 0
        ? tileIndex * 16
        : 0x1000 + ((tileIndex << 24) >> 24) * 16;

    const bit = xFlip ? x & 7 : 7 - (x & 7);
    const low = this.vram[tileBank + tileAddress + row];
    const high = this.vram[tileBank + tileAddress + row + 1];
    return {
      color: (((high >> bit) & 1) << 1) | ((low >> bit) & 1),
      palette,
      priority,
    };
  }

  /**
   * 精灵层：每行最多 10 个，按 X 升序（同 X 时 OAM 索引小者优先）。
   * 色 0 透明；OBP 位 7（BG 优先）时，背景色号非 0 的像素会盖住精灵。
   */
  private renderSprites(y: number, base: number): void {
    const height = (this.lcdc & LCDC_OBJ_SIZE) !== 0 ? 16 : 8;
    const selected: number[] = [];

    for (let index = 0; index < 40 && selected.length < 10; index++) {
      const top = this.oam[index * 4] - 16;
      if (y >= top && y < top + height) selected.push(index);
    }

    // DMG 按 X 坐标排优先级；CGB 默认按 OAM 顺序（OPRI=1 时才按 X）
    const oamOrder = this.cgbMode && this.opri === 0;
    if (!oamOrder) selected.sort((a, b) => this.oam[a * 4 + 1] - this.oam[b * 4 + 1]);

    const masterPriority = (this.lcdc & LCDC_BG_ENABLE) !== 0;

    for (const index of selected) {
      const top = this.oam[index * 4] - 16;
      const left = this.oam[index * 4 + 1] - 8;
      const flags = this.oam[index * 4 + 3];

      let row = y - top;
      if ((flags & 0x40) !== 0) row = height - 1 - row;

      let tileIndex = this.oam[index * 4 + 2];
      if (height === 16) {
        tileIndex = (tileIndex & 0xfe) + (row >= 8 ? 1 : 0);
        row &= 7;
      }

      // CGB 的 OAM bit3 选择精灵图块的 VRAM bank
      const tileBank = this.cgbMode && (flags & 0x08) !== 0 ? 0x2000 : 0;
      const address = tileBank + tileIndex * 16 + row * 2;
      const low = this.vram[address];
      const high = this.vram[address + 1];
      const dmgPalette = (flags & 0x10) !== 0 ? this.obp1 : this.obp0;
      const paletteIndex = this.cgbMode ? flags & 0x07 : 0;

      for (let px = 0; px < 8; px++) {
        const x = left + px;
        if (x < 0 || x >= SCREEN_WIDTH || this.spriteMask[x] !== 0) continue;

        const bit = (flags & 0x20) !== 0 ? px : 7 - px;
        const colorIndex = (((high >> bit) & 1) << 1) | ((low >> bit) & 1);

        if (colorIndex === 0) continue; // 色 0 透明

        if (this.cgbMode) {
          // LCDC bit0 = 1 时，BG 瓦片属性 bit7 可以让 BG 盖住精灵
          if (masterPriority && this.bgPriorityLine[x] !== 0 && this.bgIndexLine[x] !== 0) continue;
          // OAM bit7：精灵藏在 BG 非 0 色后面
          if ((flags & 0x80) !== 0 && this.bgIndexLine[x] !== 0) continue;
          this.rgbBuffer[base + x] = this.paletteColor(this.objPalettes, paletteIndex, colorIndex);
        } else if ((flags & 0x80) !== 0 && this.bgIndexLine[x] !== 0) {
          continue; // DMG：躲在背景后面
        }

        this.frameBuffer[base + x] = (dmgPalette >> (colorIndex * 2)) & 0x03;
        this.spriteMask[x] = 1;
      }
    }
  }

  // ---------------------------------------------------------------- 调色板

  /** 从 CGB 调色板取一个 BGR555 颜色；palette 0–7，colorIndex 0–3。 */
  private paletteColor(palettes: Uint8Array, palette: number, colorIndex: number): number {
    const offset = (palette * 4 + colorIndex) * 2;
    return palettes[offset] | (palettes[offset + 1] << 8);
  }

  private readPaletteByte(palettes: Uint8Array, bg: boolean): number {
    if (!this.cgbMode) return 0xff;
    const register = bg ? this.bcps : this.ocps;
    const value = palettes[register & 0x3f];
    if ((register & 0x80) !== 0) {
      const next = (register + 1) & 0x3f;
      if (bg) this.bcps = 0x80 | next;
      else this.ocps = 0x80 | next;
    }
    return value;
  }

  private writePaletteByte(palettes: Uint8Array, value: number, bg: boolean): void {
    if (!this.cgbMode) return;
    const register = bg ? this.bcps : this.ocps;
    palettes[register & 0x3f] = value;
    if ((register & 0x80) !== 0) {
      const next = (register + 1) & 0x3f;
      if (bg) this.bcps = 0x80 | next;
      else this.ocps = 0x80 | next;
    }
  }

  // ---------------------------------------------------------------- 寄存器

  readRegister(address: number): number {
    switch (address) {
      case 0xff40:
        return this.lcdc;
      case 0xff41:
        return this.stat | 0x80;
      case 0xff42:
        return this.scy;
      case 0xff43:
        return this.scx;
      case 0xff44:
        return this.ly;
      case 0xff45:
        return this.lyc;
      case 0xff47:
        return this.bgp;
      case 0xff48:
        return this.obp0;
      case 0xff49:
        return this.obp1;
      case 0xff4a:
        return this.wy;
      case 0xff4b:
        return this.wx;
      case 0xff4f:
        return this.readVramBank();
      case 0xff68:
        return this.cgbMode ? 0x40 | this.bcps : 0xff;
      case 0xff69:
        return this.readPaletteByte(this.bgPalettes, true);
      case 0xff6a:
        return this.cgbMode ? 0x40 | this.ocps : 0xff;
      case 0xff6b:
        return this.readPaletteByte(this.objPalettes, false);
      case 0xff6c:
        return this.cgbMode ? 0xfe | this.opri : 0xff;
      default:
        return 0xff;
    }
  }

  writeRegister(address: number, value: number): void {
    switch (address) {
      case 0xff40: {
        const wasEnabled = this.lcdEnabled;
        this.lcdc = value;
        if (wasEnabled && !this.lcdEnabled) {
          // 关屏：LY 归零，回到模式 0
          this.ly = 0;
          this.dot = 0;
          this.mode = 0;
          this.windowLine = 0;
          this.stat = (this.stat & ~0x03) | 0;
          this.refreshStatSignal();
        }
        break;
      }
      case 0xff41:
        // 低三位只读，写入只更新 bit3–6
        this.stat = (this.stat & 0x07) | (value & 0x78);
        this.refreshStatSignal();
        break;
      case 0xff42:
        this.scy = value;
        break;
      case 0xff43:
        this.scx = value;
        break;
      case 0xff44:
        // LY 只读
        break;
      case 0xff45:
        this.lyc = value;
        this.updateLyc();
        break;
      case 0xff47:
        this.bgp = value;
        break;
      case 0xff48:
        this.obp0 = value;
        break;
      case 0xff49:
        this.obp1 = value;
        break;
      case 0xff4a:
        this.wy = value;
        break;
      case 0xff4b:
        this.wx = value;
        break;
      case 0xff4f:
        this.writeVramBank(value);
        break;
      case 0xff68:
        if (this.cgbMode) this.bcps = value & 0xbf;
        break;
      case 0xff69:
        this.writePaletteByte(this.bgPalettes, value, true);
        break;
      case 0xff6a:
        if (this.cgbMode) this.ocps = value & 0xbf;
        break;
      case 0xff6b:
        this.writePaletteByte(this.objPalettes, value, false);
        break;
      case 0xff6c:
        if (this.cgbMode) this.opri = value & 0x01;
        break;
      default:
        break;
    }
  }
}
