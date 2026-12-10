#!/usr/bin/env node
/**
 * 下载公开测试 ROM 到 .tmp/gb-tests（不进 git）。
 *
 * 来源：
 * - c-sp/game-boy-test-roms 的固定 release（blargg、dmg-acid2 等，打包成一个 zip）；
 * - mattcurrie/cgb-acid2 的 release 与参考图（不在 zip 里，单独按 sha256 下载）。
 *
 * 钉死版本与 sha256，避免上游或 CDN 变动让验收基准悄悄漂移。
 * 缺这份资产时，依赖它的用例会自动 skip。
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { inflateRawSync } from "node:zlib";

const VERSION = "v7.0";
const ZIP_URL = `https://github.com/c-sp/game-boy-test-roms/releases/download/${VERSION}/game-boy-test-roms-${VERSION}.zip`;
const ZIP_SHA256 = "b9a9d7a1075aa35a3d07c07c34974048672d8520dca9e07a50178f5860c3832c";
const DEST = ".tmp/gb-tests";
const MANIFEST = join(DEST, ".manifest.json");

/** 只解压这几组套件；mooneye 的 CGB 用例在需要时再加。 */
const WANTED_PREFIXES = [
  "blargg/cpu_instrs/",
  "blargg/instr_timing/",
  "blargg/mem_timing/",
  "blargg/mem_timing-2/",
  "blargg/dmg_sound/",
  "blargg/cgb_sound/",
  "blargg/interrupt_time/",
  "dmg-acid2/",
];
const WANTED_SUFFIXES = [".gb", ".png"];

/** 不在 zip 里的资产：cgb-acid2 的 ROM 与参考图（版本与 sha256 钉死）。 */
const EXTRA_ASSETS = [
  {
    url: "https://github.com/mattcurrie/cgb-acid2/releases/download/v1.1/cgb-acid2.gbc",
    path: "cgb-acid2/cgb-acid2.gbc",
    sha256: "197fb0bcec544f0400527fc707e0a94f55435974986e6986b424ace5de81720e",
  },
  {
    url: "https://raw.githubusercontent.com/mattcurrie/cgb-acid2/master/img/reference.png",
    path: "cgb-acid2/reference.png",
    sha256: "9ea9c262c5383353e77d715d021a0f7c5ccbe438f88082cb225756e50c4fdf01",
  },
];

/** 找 ZIP 结尾的 End of Central Directory 记录。 */
function findEndOfCentralDirectory(buffer) {
  const lowest = Math.max(0, buffer.length - 0xffff - 22);
  for (let offset = buffer.length - 22; offset >= lowest; offset--) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) return offset;
  }
  throw new Error("找不到 ZIP 的中央目录，文件可能不完整");
}

/** 读中央目录，返回每个条目的大小、压缩方式与本地头偏移。 */
function readCentralDirectory(buffer) {
  const eocd = findEndOfCentralDirectory(buffer);
  const count = buffer.readUInt16LE(eocd + 10);
  const offset = buffer.readUInt32LE(eocd + 16);
  const entries = [];
  let cursor = offset;

  for (let index = 0; index < count; index++) {
    if (buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error(`中央目录损坏（条目 ${index}）`);
    }

    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);

    entries.push({
      name: buffer.toString("utf8", cursor + 46, cursor + 46 + nameLength),
      method: buffer.readUInt16LE(cursor + 10),
      compressedSize: buffer.readUInt32LE(cursor + 20),
      localOffset: buffer.readUInt32LE(cursor + 42),
    });

    cursor += 46 + nameLength + extraLength + commentLength;
  }

  return entries;
}

/** 解出一条记录（stored 或 deflate）。 */
function extractEntry(buffer, entry) {
  const local = entry.localOffset;
  if (buffer.readUInt32LE(local) !== 0x04034b50) {
    throw new Error(`本地文件头损坏：${entry.name}`);
  }

  const nameLength = buffer.readUInt16LE(local + 26);
  const extraLength = buffer.readUInt16LE(local + 28);
  const start = local + 30 + nameLength + extraLength;
  const data = buffer.subarray(start, start + entry.compressedSize);

  if (entry.method === 0) return Buffer.from(data);
  if (entry.method === 8) return inflateRawSync(data);
  throw new Error(`不支持的压缩方式 ${entry.method}：${entry.name}`);
}

async function isUpToDate() {
  try {
    const raw = await readFile(MANIFEST, "utf8");
    const manifest = JSON.parse(raw);
    return manifest.version === VERSION && manifest.sha256 === ZIP_SHA256;
  } catch {
    return false;
  }
}

/** 下载单个附加资产；已存在且 sha256 一致时跳过。 */
async function fetchAsset(asset) {
  const target = join(DEST, asset.path);
  try {
    const existing = await readFile(target);
    if (createHash("sha256").update(existing).digest("hex") === asset.sha256) return;
  } catch {
    // 文件不存在，继续下载
  }

  console.log(`↓ ${asset.url}`);
  const response = await fetch(asset.url);
  if (!response.ok) throw new Error(`下载失败：HTTP ${response.status}（${asset.url}）`);
  const body = Buffer.from(await response.arrayBuffer());
  const actual = createHash("sha256").update(body).digest("hex");
  if (actual !== asset.sha256) {
    throw new Error(`sha256 不符：期望 ${asset.sha256}，实际 ${actual}（${asset.path}）`);
  }

  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, body);
}

async function main() {
  const force = process.argv.includes("--force");

  if (!force && (await isUpToDate())) {
    for (const asset of EXTRA_ASSETS) await fetchAsset(asset);
    console.log(`✓ ${DEST} 已是最新（${VERSION}），如需重下请加 --force`);
    return;
  }

  console.log(`↓ ${ZIP_URL}`);
  const response = await fetch(ZIP_URL);
  if (!response.ok) {
    throw new Error(`下载失败：HTTP ${response.status}`);
  }

  const zip = Buffer.from(await response.arrayBuffer());
  const actual = createHash("sha256").update(zip).digest("hex");
  if (actual !== ZIP_SHA256) {
    throw new Error(`sha256 不符：期望 ${ZIP_SHA256}，实际 ${actual}`);
  }

  const wanted = readCentralDirectory(zip).filter(
    (entry) =>
      WANTED_PREFIXES.some((prefix) => entry.name.startsWith(prefix)) &&
      WANTED_SUFFIXES.some((suffix) => entry.name.endsWith(suffix)),
  );

  for (const entry of wanted) {
    const target = join(DEST, entry.name);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, extractEntry(zip, entry));
  }

  for (const asset of EXTRA_ASSETS) await fetchAsset(asset);

  await writeFile(MANIFEST, JSON.stringify({ version: VERSION, sha256: ZIP_SHA256 }, null, 2));
  console.log(`✓ 解出 ${wanted.length} 个文件到 ${DEST}/（${VERSION}）`);
}

main().catch((error) => {
  console.error(`✗ ${error instanceof Error ? error.message : String(error)}`);
  console.error(`  也可以手动把 c-sp 的 ${VERSION} release 解压到 ${DEST}/`);
  process.exit(1);
});
