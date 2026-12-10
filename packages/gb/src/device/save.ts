/**
 * 存档快照：卡带 RAM（可选 RTC 寄存器）+ 保存时的时间戳。
 *
 * 时间戳用来在恢复时补算「停机期间流逝的 RTC 时间」——真机靠电池
 * 让 RTC 一直走，模拟器只能记录保存时刻，再在加载时补齐。
 *
 * 二进制布局（小端）：
 *   0–3   "GBS1"
 *   4     flags（bit0 = 有 RAM，bit1 = 有 RTC）
 *   5–8   RAM 长度
 *   9–12  RTC 长度
 *   13–20 时间戳（毫秒，两个 32 位）
 *   21…   RAM
 *   …     RTC
 */

export interface SaveSnapshot {
  ram: Uint8Array;
  /** MBC3 RTC 的 5 个寄存器：秒 / 分 / 时 / 日低 / 日高；没有 RTC 时为 null。 */
  rtc: Uint8Array | null;
  /** 保存时刻（毫秒），用于恢复时补算停机时间。 */
  timestamp: number;
}

const MAGIC = [0x47, 0x42, 0x53, 0x31]; // "GBS1"
const HEADER_SIZE = 21;

export function encodeSave(snapshot: SaveSnapshot): Uint8Array {
  const ram = snapshot.ram;
  const rtc = snapshot.rtc ?? new Uint8Array(0);
  const data = new Uint8Array(HEADER_SIZE + ram.length + rtc.length);

  data.set(MAGIC, 0);
  data[4] = (ram.length > 0 ? 0x01 : 0x00) | (rtc.length > 0 ? 0x02 : 0x00);

  const view = new DataView(data.buffer);
  view.setUint32(5, ram.length, true);
  view.setUint32(9, rtc.length, true);
  view.setUint32(13, snapshot.timestamp >>> 0, true);
  view.setUint32(17, Math.floor(snapshot.timestamp / 0x1_0000_0000), true);

  data.set(ram, HEADER_SIZE);
  data.set(rtc, HEADER_SIZE + ram.length);
  return data;
}

export function decodeSave(data: Uint8Array): SaveSnapshot | null {
  if (data.length < HEADER_SIZE) return null;
  for (let index = 0; index < MAGIC.length; index++) {
    if (data[index] !== MAGIC[index]) return null;
  }

  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const ramLength = view.getUint32(5, true);
  const rtcLength = view.getUint32(9, true);
  if (HEADER_SIZE + ramLength + rtcLength > data.length) return null;

  const timestamp = view.getUint32(13, true) + view.getUint32(17, true) * 0x1_0000_0000;
  const ram = data.slice(HEADER_SIZE, HEADER_SIZE + ramLength);
  const rtc = rtcLength > 0 ? data.slice(HEADER_SIZE + ramLength, HEADER_SIZE + ramLength + rtcLength) : null;

  return { ram, rtc, timestamp };
}

/** 把快照里的 RAM 写回目标数组，长度不同时按较小者拷贝。 */
export function restoreRam(target: Uint8Array, source: Uint8Array): void {
  target.set(source.subarray(0, Math.min(target.length, source.length)));
}
