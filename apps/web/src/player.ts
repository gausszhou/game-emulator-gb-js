import type { GameBoy } from "@gausszhou/gb";
import type { Audio } from "./audio";
import type { Screen } from "./screen";

/** DMG 帧率：4194304 Hz ÷ 70224 T-cycle ≈ 59.7275 fps。 */
export const FRAME_MS = 1000 / (4194304 / 70224);

/** 标签页切回来时的最大补偿量，避免一次跑上百帧。 */
const MAX_CATCH_UP_MS = 100;

/** 快进档位。 */
export const SPEEDS = [1, 2, 3] as const;

export interface PlayerStats {
  /** 最近半秒实际渲染的帧率（快进时会是 60 × 倍速）。 */
  fps: number;
  /** 当前倍速。 */
  speed: number;
}

/**
 * 播放器：把无头的 `@gausszhou/gb` 接到浏览器上。
 *
 * 用时间累加器驱动固定步长，屏幕刷新率是 60Hz 还是 144Hz 都不会让游戏变速。
 */
export class Player {
  /** 模拟中抛错时的回调（例如遇到尚未实现的指令）。 */
  onError: ((error: unknown) => void) | null = null;
  /** 每半秒汇报一次帧率与倍速。 */
  onStats: ((stats: PlayerStats) => void) | null = null;

  private readonly gameBoy: GameBoy;
  private readonly screen: Screen;
  private readonly audio: Audio | null;
  private rafId = 0;
  private running = false;
  private paused = false;
  private speed = 1;
  private lastTime = 0;
  private accumulator = 0;
  private frames = 0;
  private statsSince = 0;

  constructor(gameBoy: GameBoy, screen: Screen, audio: Audio | null = null) {
    this.gameBoy = gameBoy;
    this.screen = screen;
    this.audio = audio;
  }

  get isRunning(): boolean {
    return this.running;
  }

  get isPaused(): boolean {
    return this.paused;
  }

  get speedValue(): number {
    return this.speed;
  }

  /** 设置倍速（1× / 2× / 3×）。 */
  setSpeed(speed: number): void {
    this.speed = Math.min(3, Math.max(1, Math.round(speed)));
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.paused = false;
    this.lastTime = performance.now();
    this.accumulator = 0;
    this.frames = 0;
    this.statsSince = this.lastTime;
    this.rafId = requestAnimationFrame(this.loop);
  }

  stop(): void {
    this.running = false;
    this.paused = false;
    cancelAnimationFrame(this.rafId);
  }

  /** 暂停：保留画面与模拟状态，不再推进。 */
  pause(): void {
    if (!this.running) return;
    this.running = false;
    this.paused = true;
    cancelAnimationFrame(this.rafId);
  }

  resume(): void {
    if (!this.paused) return;
    this.paused = false;
    this.running = true;
    this.lastTime = performance.now();
    this.accumulator = 0;
    this.rafId = requestAnimationFrame(this.loop);
  }

  /** 取走这一帧生成的采样；没有音频时也要取走，避免缓冲堆积。 */
  private feedAudio(): void {
    const samples = this.gameBoy.apu.drainSamples();
    if (samples.length > 0) this.audio?.push(samples);
  }

  private readonly loop = (now: number): void => {
    if (!this.running) return;

    const delta = Math.min(now - this.lastTime, MAX_CATCH_UP_MS);
    this.lastTime = now;
    this.accumulator += delta * this.speed;

    while (this.accumulator >= FRAME_MS) {
      try {
        this.gameBoy.runFrame();
      } catch (error) {
        this.running = false;
        this.onError?.(error);
        return;
      }
      this.accumulator -= FRAME_MS;
      this.frames += 1;
    }

    if (this.gameBoy.cgbMode) {
      this.screen.renderColor(this.gameBoy.rgbBuffer);
    } else {
      this.screen.render(this.gameBoy.frameBuffer);
    }
    this.feedAudio();

    if (now - this.statsSince >= 500) {
      this.onStats?.({
        fps: (this.frames * 1000) / (now - this.statsSince),
        speed: this.speed,
      });
      this.frames = 0;
      this.statsSince = now;
    }

    this.rafId = requestAnimationFrame(this.loop);
  };
}
