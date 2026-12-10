import "./style.css";
import { BUTTON, GameBoy } from "@gausszhou/gb";
import { Audio } from "./audio";
import { bindKeyboard } from "./input";
import { Player } from "./player";
import { detectModel } from "./model";
import { loadSave, storeSave } from "./save-store";
import { Screen } from "./screen";

function requireElement<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`缺少元素：${selector}`);
  return element;
}

let gameBoy = new GameBoy();
const audio = new Audio();
const screen = new Screen(requireElement("[data-screen]"));

/** 创建播放器并接上错误 / 统计回调（换机型时整体重建）。 */
function createPlayer(machine: GameBoy): Player {
  const next = new Player(machine, screen, audio);
  next.onError = (error) => {
    next.stop();
    powered = false;
    screen.clear();
    syncUi();
    setStatus(error instanceof Error ? error.message : String(error), true);
  };
  next.onStats = ({ fps, speed }) => {
    fpsLine.textContent = `${fps.toFixed(0)} FPS · ${speed}×`;
  };
  return next;
}

let player = createPlayer(gameBoy);
let unbindKeyboard = bindKeyboard(gameBoy.joypad);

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
const pauseButton = requireElement<HTMLButtonElement>("[data-pause]");
const speedButton = requireElement<HTMLButtonElement>("[data-speed]");
const exportButton = requireElement<HTMLButtonElement>("[data-export]");
const importButton = requireElement<HTMLButtonElement>("[data-import]");
const savPicker = requireElement<HTMLInputElement>("#sav-picker");
const fpsLine = requireElement<HTMLElement>("[data-fps]");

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
/** 定时写回存档的计时器。 */
let saveTimer: number | null = null;

/** 只在带电池的卡带上做持久化。 */
function canPersist(): boolean {
  return cartridge !== null && gameBoy.cartridge?.header.battery === true;
}

function stopSaveLoop(): void {
  if (saveTimer !== null) {
    window.clearInterval(saveTimer);
    saveTimer = null;
  }
}

function persistSave(): void {
  if (!cartridge || !canPersist()) return;
  const data = gameBoy.getSaveData();
  if (data) storeSave(window.localStorage, cartridge.name, cartridge.bytes.byteLength, data);
}

function startSaveLoop(): void {
  stopSaveLoop();
  if (!canPersist()) return;
  saveTimer = window.setInterval(persistSave, 2000);
}

/** 载入卡带后立刻尝试恢复存档（RTC 会按保存时间补算）。 */
function restoreSave(): void {
  if (!cartridge || !canPersist()) return;
  const saved = loadSave(window.localStorage, cartridge.name, cartridge.bytes.byteLength);
  if (!saved) return;

  try {
    gameBoy.setSaveData(saved);
  } catch {
    // 旧格式或损坏的存档：忽略，不阻塞开机
  }
}

function setStatus(text: string, isError = false): void {
  statusLine.textContent = text;
  statusLine.classList.toggle("error", isError);
}

/** 根据「有没有卡带 / 有没有开机」同步整块界面。 */
function syncUi(): void {
  led.classList.toggle("is-on", powered);
  resetButton.disabled = cartridge === null;

  pauseButton.disabled = !powered;
  pauseButton.textContent = player.isPaused ? "继续" : "暂停";
  pauseButton.classList.toggle("is-active", player.isPaused);
  speedButton.disabled = !powered;
  speedButton.textContent = `${player.speedValue}×`;
  speedButton.classList.toggle("is-active", player.speedValue > 1);
  exportButton.disabled = cartridge === null;
  importButton.disabled = cartridge === null;
  fpsLine.hidden = !powered;

  idle.hidden = powered;
  if (!powered) {
    idleTitle.textContent = cartridge ? "NO SIGNAL" : "INSERT CARTRIDGE";
    idleHint.textContent = cartridge ? "按 POWER 开机" : "拖入 .gb / .gbc 文件，或点击下方卡带槽";
  }

  if (!cartridge) {
    setStatus("等待插入卡带");
  } else if (!powered) {
    setStatus("已关机 · 按 POWER 开机");
  } else {
    const header = gameBoy.cartridge?.header;
    const title = header?.title ? ` · ${header.title}` : "";
    setStatus(
      `${cartridge.name} · ${(cartridge.bytes.byteLength / 1024).toFixed(1)} KB${title} · ${gameBoy.model.toUpperCase()}`,
    );
  }
}

function togglePause(): void {
  if (!powered) return;
  if (player.isPaused) player.resume();
  else player.pause();
  syncUi();
}

function cycleSpeed(): void {
  if (!powered) return;
  player.setSpeed((player.speedValue % 3) + 1);
  syncUi();
  setStatus(`快进 ${player.speedValue}×`);
}

function resetGame(): void {
  if (!cartridge) return;
  gameBoy.reset();
  screen.clear();
  syncUi();
  powerOn();
}

/** 把电池 RAM 下载成 `.sav`。 */
function downloadSave(): void {
  if (!cartridge) return;
  const data = gameBoy.exportSaveRam();
  if (!data || data.length === 0) {
    setStatus("这张卡带没有电池存档", true);
    return;
  }

  const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
  const blob = new Blob([buffer], { type: "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${cartridge.name.replace(/\.(gb|gbc)$/i, "")}.sav`;
  anchor.click();
  URL.revokeObjectURL(url);
  setStatus(`已导出 .sav（${data.length} 字节）`);
}

async function importSave(file: File): Promise<void> {
  if (!cartridge) return;

  try {
    gameBoy.importSaveRam(new Uint8Array(await file.arrayBuffer()));
    persistSave();
    setStatus(`已导入 .sav：${file.name}`);
  } catch (error) {
    setStatus(`无法导入：${error instanceof Error ? error.message : String(error)}`, true);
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
  startSaveLoop();
  void startAudio();
}

function powerOff(): void {
  persistSave();
  stopSaveLoop();
  player.stop();
  screen.clear();
  powered = false;
  syncUi();
}

/** 装载一份 ROM 字节流并直接开机。 */
function insertBytes(name: string, bytes: Uint8Array): void {
  try {
    stopSaveLoop();
    player.stop();

    // 0xC0 卡带需要 CGB 机型；其余继续用 DMG（0x80 在 DMG 上以兼容模式运行）
    const model = detectModel(bytes);
    if (model !== gameBoy.model) {
      unbindKeyboard();
      gameBoy = new GameBoy({ model });
      player = createPlayer(gameBoy);
      unbindKeyboard = bindKeyboard(gameBoy.joypad);
    }

    gameBoy.loadROM(bytes);
    cartridge = { name, bytes };
    restoreSave();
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

demoButton.addEventListener("click", loadDemo);

powerButton.addEventListener("click", () => {
  if (powered) powerOff();
  else powerOn();
});

resetButton.addEventListener("click", resetGame);

pauseButton.addEventListener("click", togglePause);
speedButton.addEventListener("click", cycleSpeed);
exportButton.addEventListener("click", downloadSave);

importButton.addEventListener("click", () => savPicker.click());
savPicker.addEventListener("change", () => {
  const file = savPicker.files?.[0];
  if (file) void importSave(file);
  savPicker.value = "";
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

// 播放控制快捷键
window.addEventListener("keydown", (event) => {
  if (event.target instanceof HTMLInputElement) return;

  if (event.code === "Space") {
    event.preventDefault();
    togglePause();
  } else if (event.key === "r" || event.key === "R") {
    resetGame();
  } else if (event.key === "f" || event.key === "F") {
    cycleSpeed();
  }
});

// 页面隐藏 / 关闭前写回，避免丢最后两秒的进度
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") persistSave();
});
window.addEventListener("pagehide", persistSave);

// ?rom=<站点内路径>：直接加载并开机，便于分享与自动化验证
const requestedRom = new URLSearchParams(window.location.search).get("rom");
if (requestedRom) {
  void loadFromUrl(requestedRom, requestedRom.split("/").pop() ?? "rom.gb");
}

syncUi();
