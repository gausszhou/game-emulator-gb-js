import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FRAME_MS, Player } from "../src/player";

function createPlayer(): {
  player: Player;
  runFrame: ReturnType<typeof vi.fn>;
  render: ReturnType<typeof vi.fn>;
  step: (time: number) => void;
  pending: () => number;
} {
  const runFrame = vi.fn();
  const render = vi.fn();
  const callbacks: FrameRequestCallback[] = [];

  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    callbacks.push(callback);
    return callbacks.length;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {
    callbacks.pop();
  });

  const player = new Player(
    { runFrame, cgbMode: false, apu: { drainSamples: () => new Float32Array(0) } } as never,
    { render } as never,
    null,
  );

  return {
    player,
    runFrame,
    render,
    pending: () => callbacks.length,
    step: (time: number) => {
      const callback = callbacks.pop();
      if (!callback) throw new Error("没有排队的帧回调");
      callback(time);
    },
  };
}

let now = 0;

beforeEach(() => {
  now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Player", () => {
  it("按固定步长推进，倍速成比例增加帧数", () => {
    const { player, runFrame, step } = createPlayer();
    player.start();

    now = 100;
    step(100);
    const normal = runFrame.mock.calls.length;
    expect(normal).toBeGreaterThanOrEqual(5);
    expect(normal).toBeLessThanOrEqual(6);

    player.setSpeed(3);
    now = 200;
    step(200);
    expect(runFrame.mock.calls.length - normal).toBeGreaterThanOrEqual(normal * 3 - 1);
  });

  it("暂停后不再推进，继续后恢复", () => {
    const { player, runFrame, step, pending } = createPlayer();
    player.start();
    now = 100;
    step(100);
    const frames = runFrame.mock.calls.length;

    player.pause();
    expect(player.isPaused).toBe(true);
    expect(pending()).toBe(0); // 暂停时取消了排队的帧

    now = 400;
    expect(runFrame.mock.calls.length).toBe(frames);

    player.resume();
    expect(player.isPaused).toBe(false);
    now = 500;
    step(500);
    expect(runFrame.mock.calls.length).toBeGreaterThan(frames);
  });

  it("倍速被限制在 1–3", () => {
    const { player } = createPlayer();
    player.setSpeed(9);
    expect(player.speedValue).toBe(3);
    player.setSpeed(0);
    expect(player.speedValue).toBe(1);
  });

  it("每半秒汇报一次帧率", () => {
    const { player, step } = createPlayer();
    const stats: { fps: number; speed: number }[] = [];
    player.onStats = (value) => stats.push(value);
    player.start();

    now = FRAME_MS * 10;
    step(now);
    expect(stats.length).toBe(0);

    now += 600;
    step(now);
    expect(stats.length).toBe(1);
    expect(stats[0]?.fps).toBeGreaterThan(0);
    expect(stats[0]?.speed).toBe(1);
  });
});

describe("Player CGB 渲染", () => {
  it("CGB 模式走 rgbBuffer，DMG 路径不调用", () => {
    const runFrame = vi.fn();
    const render = vi.fn();
    const renderColor = vi.fn();
    const callbacks: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      callbacks.push(callback);
      return callbacks.length;
    });
    vi.stubGlobal("cancelAnimationFrame", () => {
      callbacks.pop();
    });

    const rgb = new Uint16Array(160 * 144);
    const player = new Player(
      { runFrame, cgbMode: true, rgbBuffer: rgb, apu: { drainSamples: () => new Float32Array(0) } } as never,
      { render, renderColor } as never,
      null,
    );

    player.start();
    now = 100;
    const callback = callbacks.pop();
    if (!callback) throw new Error("没有排队的帧回调");
    callback(100);

    expect(renderColor).toHaveBeenCalled();
    expect(render).not.toHaveBeenCalled();
    expect(renderColor.mock.calls[0]?.[0]).toBe(rgb);
  });
});
