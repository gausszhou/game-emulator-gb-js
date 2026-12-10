import type { Cartridge } from "./Cartridge";
import type { MBC } from "./MBC";
import { MBC0 } from "./MBC0";
import { MBC1 } from "./MBC1";
import { MBC2 } from "./MBC2";
import { MBC3 } from "./MBC3";
import { MBC5 } from "./MBC5";

/** 已实现的卡带类型；其余类型会给出明确错误，而不是静默跑错。 */
const SUPPORTED = new Map<number, string>([
  [0x00, "ROM ONLY"],
  [0x01, "MBC1"],
  [0x02, "MBC1+RAM"],
  [0x03, "MBC1+RAM+BATTERY"],
  [0x05, "MBC2"],
  [0x06, "MBC2+BATTERY"],
  [0x0f, "MBC3+TIMER+BATTERY"],
  [0x10, "MBC3+TIMER+RAM+BATTERY"],
  [0x11, "MBC3"],
  [0x12, "MBC3+RAM"],
  [0x13, "MBC3+RAM+BATTERY"],
  [0x19, "MBC5"],
  [0x1a, "MBC5+RAM"],
  [0x1b, "MBC5+RAM+BATTERY"],
  [0x1c, "MBC5+RUMBLE"],
  [0x1d, "MBC5+RUMBLE+RAM"],
  [0x1e, "MBC5+RUMBLE+RAM+BATTERY"],
]);

/** 计划中但尚未实现的类型，用于错误信息。 */
const PLANNED: Readonly<Record<number, string>> = {};

export function createMBC(cartridge: Cartridge): MBC {
  const type = cartridge.header.cartridgeType;

  switch (type) {
    case 0x00:
      return new MBC0(cartridge);
    case 0x01:
    case 0x02:
    case 0x03:
      return new MBC1(cartridge);
    case 0x05:
    case 0x06:
      return new MBC2(cartridge);
    case 0x0f:
    case 0x10:
    case 0x11:
    case 0x12:
    case 0x13:
      return new MBC3(cartridge);
    case 0x19:
    case 0x1a:
    case 0x1b:
    case 0x1c:
    case 0x1d:
    case 0x1e:
      return new MBC5(cartridge);
    default: {
      const planned = PLANNED[type];
      const supported = [...SUPPORTED.entries()]
        .map(([code, name]) => `0x${code.toString(16).padStart(2, "0")} ${name}`)
        .join("、");
      throw new Error(
        planned
          ? `暂不支持的卡带类型：0x${type.toString(16).padStart(2, "0")}（${planned}），计划见 ROADMAP M4`
          : `未知的卡带类型：0x${type.toString(16).padStart(2, "0")}；已支持：${supported}`,
      );
    }
  }
}
