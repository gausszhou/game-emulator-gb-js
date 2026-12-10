import { describe, expect, it } from "vitest";
import { clearSave, loadSave, saveKey, storeSave } from "../src/save-store";
import type { StorageLike } from "../src/save-store";

/** 测试用的内存存储，模拟 localStorage 的接口。 */
function createStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

describe("存档持久化", () => {
  it("key 里同时包含 ROM 名与大小", () => {
    expect(saveKey("tetris.gb", 32768)).toBe("gb-save:tetris.gb:32768");
  });

  it("写入后能原样读回", () => {
    const storage = createStorage();
    const data = new Uint8Array([0x00, 0x12, 0x34, 0xff, 0x80]);

    expect(storeSave(storage, "tetris.gb", 32768, data)).toBe(true);
    expect(loadSave(storage, "tetris.gb", 32768)).toEqual(data);
  });

  it("没有存档时返回 null", () => {
    expect(loadSave(createStorage(), "tetris.gb", 32768)).toBeNull();
  });

  it("数据损坏时当作没有存档", () => {
    const storage = createStorage();
    storage.setItem(saveKey("tetris.gb", 32768), "!!!not base64!!!");

    expect(loadSave(storage, "tetris.gb", 32768)).toBeNull();
  });

  it("清除后读不到", () => {
    const storage = createStorage();
    storeSave(storage, "tetris.gb", 32768, new Uint8Array([1, 2, 3]));
    clearSave(storage, "tetris.gb", 32768);

    expect(loadSave(storage, "tetris.gb", 32768)).toBeNull();
  });
});
