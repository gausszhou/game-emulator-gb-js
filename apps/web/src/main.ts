import "./style.css";
import { BUTTON, GameBoy } from "@gausszhou/gb";
import { Audio } from "./audio";
import { bindKeyboard } from "./input";
import { Player } from "./player";
import { Screen } from "./screen";

function requireElement<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`缺少元素：${selector}`);
  return element;
}

const gameBoy = new GameBoy();
const audio = new Audio();
const screen = new Screen(requireElement("[data-screen]"));
const player = new Player(gameBoy, screen, audio);

bindKeyboard(gameBoy.joypad);

const led = requireElement("[data-led]");
const idle = requireElement<HTMLElement>("[data-idle]");
const idleTitle = requireElement("[data-idle-title]");
const idleHint = requireElement("[data-idle-hint]");
const slot = requireElement("[data-slot]");
const powerButton = requireElement<HTMLButtonElement>("[data-power]");
const resetButton = requireElement<HTMLButtonElement>("[data-reset]");
const demoButton = requireElement<HTMLButtonElement>("[data-demo]");
const soundInput = requireElement<HTMLInputElement>("[data-sound]");
const statusLine = requireElement("[data-status]");
const picker = requireElement<HTMLInputElement>("#picker");

/** 屏幕上的实体按键 → 核心按键位。 */
const BUTTONS: Readonly<Record<string, number>> = {
  up: BUTTON.UP,
  down: BUTTON.DOWN,
  left: BUTTON.LEFT,
  right: BUTTON.RIGHT,
  a: BUTTON.A,
  b: BUTTON.B,
  start: BUTTON.START,
  select: BUTTON.SELECT,
};

interface Cartridge {
  name: string;
  bytes: Uint8Array;
}

let cartridge: Cartridge | null = null;
let powered = false;

function setStatus(text: string, isError = false): void {
  statusLine.textContent = text;
  statusLine.classList.toggle("error", isError);
}

/** 根据「有没有卡带 / 有没有开机」同步整块界面。 */
function syncUi(): void {
  led.classList.toggle("is-on", powered);
  resetButton.disabled = cartridge === null;

  idle.hidden = powered;
  if (!powered) {
    idleTitle.textContent = cartridge ? "NO SIGNAL" : "INSERT CARTRIDGE";
    idleHint.textContent = cartridge ? "按 POWER 开机" : "拖入 .gb 文件，或点击下方卡带槽";
  }

  if (!cartridge) {
    setStatus("等待插入卡带");
  } else if (!powered) {
    setStatus("已关机 · 按 POWER 开机");
  } else {
    const header = gameBoy.cartridge?.header;
    const title = header?.title ? ` · ${header.title}` : "";
    setStatus(
      `${cartridge.name} · ${(cartridge.bytes.byteLength / 1024).toFixed(1)} KB${title}`,
    );
  }
}

/** 音频在用户手势里才能真正启动，启动成功后把 APU 采样率对齐。 */
async function startAudio(): Promise<void> {
  const rate = await audio.start();
  if (rate !== null) gameBoy.apu.sampleRate = rate;
}

function powerOn(): void {
  if (!cartridge) {
    setStatus("还没插卡带，先放入一个 .gb 文件", true);
    return;
  }

  player.start();
  powered = true;
  syncUi();
  void startAudio();
}

function powerOff(): void {
  player.stop();
  screen.clear();
  powered = false;
  syncUi();
}

/** 装载一份 ROM 字节流并直接开机。 */
function insertBytes(name: string, bytes: Uint8Array): void {
  try {
    player.stop();
    gameBoy.loadROM(bytes);
    cartridge = { name, bytes };
    screen.clear();
    powered = false;
    syncUi();
    powerOn();
  } catch (error) {
    setStatus(`无法加载：${error instanceof Error ? error.message : String(error)}`, true);
  }
}

async function insert(file: File): Promise<void> {
  insertBytes(file.name, new Uint8Array(await file.arrayBuffer()));
}

/** 从站点内路径加载 ROM，供演示按钮与 `?rom=` 使用。 */
async function loadFromUrl(url: string, name: string): Promise<void> {
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    insertBytes(name, new Uint8Array(await response.arrayBuffer()));
  } catch (error) {
    setStatus(`无法加载 ${name}：${error instanceof Error ? error.message : String(error)}`, true);
  }
}

/** 内置演示 ROM：合成卡带，用来验证画面与输入（不含任何商业内容）。 */
function loadDemo(): void {
  void loadFromUrl(`${import.meta.env.BASE_URL}demo.gb`, "demo.gb");
}

// 模拟中遇到尚未实现的指令：停机并把错误显示出来，而不是静默卡住
player.onError = (error) => {
  player.stop();
  powered = false;
  screen.clear();
  syncUi();
  setStatus(error instanceof Error ? error.message : String(error), true);
};

demoButton.addEventListener("click", loadDemo);

powerButton.addEventListener("click", () => {
  if (powered) powerOff();
  else powerOn();
});

resetButton.addEventListener("click", () => {
  if (!cartridge) return;

  gameBoy.reset();
  screen.clear();
  syncUi();
  powerOn();
});

soundInput.addEventListener("change", () => {
  audio.muted = !soundInput.checked;
});

picker.addEventListener("change", () => {
  const file = picker.files?.[0];
  if (file) void insert(file);
});

// 屏幕上的按键：鼠标 / 触屏都能按，按住即生效
for (const element of document.querySelectorAll<HTMLElement>("[data-key]")) {
  const bit = BUTTONS[element.dataset.key ?? ""];
  if (bit === undefined) continue;

  const press = (event: PointerEvent) => {
    event.preventDefault();
    gameBoy.joypad.state |= bit;
    element.classList.add("is-pressed");
  };
  const release = () => {
    gameBoy.joypad.state &= ~bit;
    element.classList.remove("is-pressed");
  };

  element.addEventListener("pointerdown", press);
  element.addEventListener("pointerup", release);
  element.addEventListener("pointerleave", release);
  element.addEventListener("pointercancel", release);
}

// 拖放：整个窗口都能接，但高亮只给卡带槽
window.addEventListener("dragover", (event) => {
  event.preventDefault();
  slot.classList.add("is-dragover");
});

window.addEventListener("dragleave", (event) => {
  if (event.relatedTarget === null) slot.classList.remove("is-dragover");
});

window.addEventListener("drop", (event) => {
  event.preventDefault();
  slot.classList.remove("is-dragover");

  const file = event.dataTransfer?.files[0];
  if (file) void insert(file);
});

window.addEventListener("pointerdown", () => void startAudio(), { once: true });
window.addEventListener("keydown", () => void startAudio(), { once: true });

// ?rom=<站点内路径>：直接加载并开机，便于分享与自动化验证
const requestedRom = new URLSearchParams(window.location.search).get("rom");
if (requestedRom) {
  void loadFromUrl(requestedRom, requestedRom.split("/").pop() ?? "rom.gb");
}

syncUi();
