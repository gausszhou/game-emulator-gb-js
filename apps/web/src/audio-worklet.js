/**
 * 音频 Worklet 源码（纯 JS，不能有 import）。
 *
 * 通过 `?raw` 读成字符串、再用 Blob URL 交给 audioWorklet.addModule()：
 * Vite 不会把 `new URL("./x.ts", import.meta.url)` 当模块打包，那种写法构建后必然 404。
 */

/** 最多缓冲 2 秒，主线程偶尔卡一帧也不会立刻断音。 */
const CAPACITY = Math.round(sampleRate * 2);

class GameBoyAudioProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.queue = new Float32Array(CAPACITY);
    this.readIndex = 0;
    this.writeIndex = 0;
    this.count = 0;
    this.port.onmessage = (event) => this.enqueue(event.data);
  }

  enqueue(samples) {
    for (let i = 0; i < samples.length; i++) {
      if (this.count >= CAPACITY) return; // 满了就丢，宁可丢也不让延迟累积
      this.queue[this.writeIndex] = samples[i];
      this.writeIndex = (this.writeIndex + 1) % CAPACITY;
      this.count++;
    }
  }

  process(_inputs, outputs) {
    const channels = outputs[0];
    if (!channels || channels.length === 0) return true;

    const mono = channels[0];

    for (let i = 0; i < mono.length; i++) {
      if (this.count > 0) {
        mono[i] = this.queue[this.readIndex];
        this.readIndex = (this.readIndex + 1) % CAPACITY;
        this.count--;
      } else {
        mono[i] = 0; // 欠载：补静音
      }
    }

    for (let channel = 1; channel < channels.length; channel++) {
      channels[channel].set(mono);
    }

    return true;
  }
}

registerProcessor("gb-audio", GameBoyAudioProcessor);
