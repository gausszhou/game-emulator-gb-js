/**
 * 存档的持久化（localStorage）。
 *
 * 核心只负责给出卡带 RAM / RTC 快照，存到哪儿由宿主决定——这样
 * `@gausszhou/gb` 依然可以在 Node 里跑，不需要 DOM。
 *
 * M0 只有 key 与编解码；接入电池 RAM 与 RTC 在 M4（见 ROADMAP 阶段 4）。
 */

const PREFIX = "gb-save:";

/** 只用到 localStorage 的这几个方法，方便测试时换成内存实现。 */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** 用 ROM 名 + 大小做 key，避免不同版本的同名 ROM 互相覆盖。 */
export function saveKey(romName: string, size: number): string {
  return `${PREFIX}${romName}:${size}`;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function loadSave(
  storage: StorageLike,
  romName: string,
  size: number,
): Uint8Array | null {
  const raw = storage.getItem(saveKey(romName, size));
  if (!raw) return null;

  try {
    return fromBase64(raw);
  } catch {
    return null; // 数据损坏就当没有存档
  }
}

export function storeSave(
  storage: StorageLike,
  romName: string,
  size: number,
  data: Uint8Array,
): boolean {
  try {
    storage.setItem(saveKey(romName, size), toBase64(data));
    return true;
  } catch {
    return false; // 配额满了或隐私模式禁写，静默失败
  }
}

export function clearSave(storage: StorageLike, romName: string, size: number): void {
  storage.removeItem(saveKey(romName, size));
}
