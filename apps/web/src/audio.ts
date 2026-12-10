import workletSource from "./audio-worklet.js?raw";

/**
 * 浏览器音频输出。
 *
 * 采样率直接取 `AudioContext.sampleRate`（常见 48kHz），APU 按这个频率生成，
 * 因此**不需要重采样**——少一层插值就少一类爆音来源。
 */
export class Audio {
  private context: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private silent = false;

  static get supported(): boolean {
    return typeof AudioContext !== "undefined" && typeof AudioWorkletNode !== "undefined";
  }

  get sampleRate(): number | null {
    return this.context?.sampleRate ?? null;
  }

  get muted(): boolean {
    return this.silent;
  }

  set muted(value: boolean) {
    this.silent = value;
  }

  /**
   * 启动音频链路。必须在用户手势里调用（浏览器自动播放策略）。
   *
   * 返回实际的采样率，调用方据此设置 `apu.sampleRate`。
   */
  async start(): Promise<number | null> {
    if (!Audio.supported) return null;

    if (!this.context) {
      try {
        const context = new AudioContext();

        // 用 Blob URL 加载 worklet 源码：Vite 对 `new URL(..., import.meta.url)`
        // 指向的 .ts 不做模块打包，构建后会 404。
        const blob = new Blob([workletSource], { type: "application/javascript" });
        const moduleUrl = URL.createObjectURL(blob);
        try {
          await context.audioWorklet.addModule(moduleUrl);
        } finally {
          URL.revokeObjectURL(moduleUrl);
        }

        const node = new AudioWorkletNode(context, "gb-audio", {
          numberOfInputs: 0,
          numberOfOutputs: 1,
          outputChannelCount: [1],
        });
        node.connect(context.destination);

        this.context = context;
        this.node = node;
      } catch (error) {
        console.warn("音频初始化失败，将以静音运行：", error);
        this.context = null;
        this.node = null;
        return null;
      }
    }

    await this.context.resume();
    return this.context.sampleRate;
  }

  /** 推送一批采样（缓冲区会被转移给 worklet，调用后不可复用）。 */
  push(samples: Float32Array): void {
    if (!this.node || this.silent || samples.length === 0) return;
    this.node.port.postMessage(samples, [samples.buffer]);
  }

  async dispose(): Promise<void> {
    this.node?.disconnect();
    this.node = null;
    await this.context?.close();
    this.context = null;
  }
}
