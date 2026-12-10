import type { Model } from "@gausszhou/gb";

/**
 * 按卡带 header 的 CGB 标志选择机型。
 *
 * 0xC0 = CGB 专用，必须用 CGB 机型；0x80 = CGB 增强但兼容 DMG，
 * 这里仍按 DMG 跑（以兼容模式渲染），与 ADR-0005 的决策一致。
 */
export function detectModel(rom: Uint8Array): Model {
  return rom.length > 0x0143 && rom[0x0143] === 0xc0 ? "cgb" : "dmg";
}
