import { BUTTON } from "@gausszhou/gb";
import type { Joypad } from "@gausszhou/gb";

/**
 * 键盘 → 按键位掩码。
 *
 * 位序与核心的 `BUTTON` 常量一致；用 Shift 同时覆盖左右两侧。
 */
export const DEFAULT_KEYMAP: Readonly<Record<string, number>> = {
  KeyZ: BUTTON.A,
  KeyX: BUTTON.B,
  Enter: BUTTON.START,
  ShiftRight: BUTTON.SELECT,
  ShiftLeft: BUTTON.SELECT,
  ArrowUp: BUTTON.UP,
  ArrowDown: BUTTON.DOWN,
  ArrowLeft: BUTTON.LEFT,
  ArrowRight: BUTTON.RIGHT,
};

/** 把键盘绑定到按键状态，返回解绑函数。 */
export function bindKeyboard(joypad: Joypad, keymap: Readonly<Record<string, number>> = DEFAULT_KEYMAP) {
  const onKeyDown = (event: KeyboardEvent) => {
    const bit = keymap[event.code];
    if (bit === undefined) return;

    joypad.state |= bit;
    event.preventDefault();
  };

  const onKeyUp = (event: KeyboardEvent) => {
    const bit = keymap[event.code];
    if (bit === undefined) return;

    joypad.state &= ~bit;
    event.preventDefault();
  };

  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);

  return () => {
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("keyup", onKeyUp);
  };
}
