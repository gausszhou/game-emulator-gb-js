/**
 * `@gausszhou/gb` 的公共出口。
 *
 * 只导出宿主应用需要的类型；内部实现细节不对外暴露。
 * 本包不依赖任何 DOM API，可在 Node 中直接使用。
 */
export { GameBoy, CYCLES_PER_FRAME } from "./GameBoy";
export type { GameBoyOptions } from "./GameBoy";
export type { Model } from "./model";
export { Bus } from "./Bus";
export { Cartridge, computeHeaderChecksum, computeGlobalChecksum } from "./device/Cartridge";
export type { CartridgeHeader } from "./device/Cartridge";
export { Joypad, BUTTON, BUTTON_LABELS } from "./device/Joypad";
export { MBC } from "./device/MBC";
export { MBC0 } from "./device/MBC0";
export { MBC1 } from "./device/MBC1";
export { MBC2 } from "./device/MBC2";
export { MBC3 } from "./device/MBC3";
export { MBC5 } from "./device/MBC5";
export { RTC } from "./device/RTC";
export { createMBC } from "./device/factory";
export { Timer } from "./device/Timer";
export { CPU } from "./processor/CPU";
export { PPU, SCREEN_WIDTH, SCREEN_HEIGHT } from "./processor/PPU";
export { APU } from "./processor/APU";
