import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { receiptText, tesseractRows } from './layout.mjs';

const source = fileURLToPath(new URL('./vision.m', import.meta.url));
const tesseract = ['/opt/homebrew/bin/tesseract', '/usr/local/bin/tesseract'].find(existsSync);
let helper;
let active = 0;

// 系统异常可能附带标准输出和错误输出，这里统一静默降级。
function run(file, args, timeout, input, signal) {
  return new Promise((resolve) => {
    const child = execFile(file, args, {
      timeout, signal, killSignal: 'SIGKILL',
      maxBuffer: args.includes('tsv') ? 2 * 1024 * 1024 : 256 * 1024, encoding: 'utf8',
    }, (error, output) => resolve(error ? null : output));
    child.stdin.on('error', () => {}); // 子进程可能在读完图片前退出。
    child.stdin.end(input);
  });
}

async function build() {
  // 先检查，避免未安装开发工具的 Mac 弹出安装提示。
  if (await run('/usr/bin/xcode-select', ['-p'], 1500) === null) return null;
  const directory = mkdtempSync(join(tmpdir(), 'steam-desk-vision-'));
  process.once('exit', () => {
    try { rmSync(directory, { recursive: true, force: true }); } catch {}
  });
  const file = join(directory, 'recognize');
  const result = await run('/usr/bin/clang', [
    '-fobjc-arc', '-framework', 'Foundation', '-framework', 'ImageIO',
    '-framework', 'CoreGraphics', '-framework', 'Vision', source, '-o', file,
  ], 12_000);
  return result === null ? null : file;
}

async function vision(buffer, signal) {
  helper ??= build().catch(() => null);
  const file = await helper;
  if (!file || signal.aborted) return null;
  const output = await run(file, [], 6500, buffer, signal);
  if (!output) return null;
  try { return receiptText(JSON.parse(output)); } catch { return null; }
}

function tesseractText(buffer, psm, timeout, signal) {
  if (!tesseract || signal.aborted) return Promise.resolve(null);
  return run(tesseract, ['stdin', 'stdout', '-l', 'chi_sim+eng', '--psm', String(psm), 'tsv'], timeout, buffer, signal)
    .then(output => output ? receiptText(tesseractRows(output)) : null);
}

// 系统更新后，Vision 首次准备模型可能较慢，超时后并行尝试本机已有的 Tesseract。
async function localText(buffer, signal) {
  const apple = vision(buffer, signal);
  if (!tesseract) return apple;
  let timer;
  const delay = new Promise(resolve => { timer = setTimeout(resolve, 2500); });
  const first = await Promise.race([apple, delay]);
  clearTimeout(timer);
  if (first != null) return first;
  const alternative = tesseractText(buffer, 11, 6500, signal);
  const winner = await Promise.race([apple, alternative]);
  return winner ?? (await apple) ?? (await alternative);
}

// 用户点“重新识别”时并行取多个本机结果，由上层按账号、商品行和金额对账质量择优。
async function thoroughTexts(buffer, signal) {
  const results = await Promise.all([
    vision(buffer, signal),
    tesseractText(buffer, 11, 8000, signal),
    tesseractText(buffer, 4, 8000, signal),
  ]);
  return [...new Set(results.filter(text => typeof text === 'string' && text.trim()).map(text => text.trim()))];
}

/** 图片仅在本机识别。无法读取图片或识别工具不可用时，返回 available: false。 */
export async function recognize(buffer, { thorough = false } = {}) {
  const unavailable = { available: false, text: '' };
  if (process.platform !== 'darwin' || !Buffer.isBuffer(buffer) || buffer.length < 12 ||
      buffer.length > 20 * 1024 * 1024 || active >= 3) return unavailable;
  const signature = buffer.toString('hex', 0, 12);
  if (!/^(?:89504e470d0a1a0a|ffd8ff|52494646.{8}57454250)/.test(signature)) return unavailable;
  active++;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), thorough ? 12000 : 7000);
  try {
    const stop = new Promise(resolve => controller.signal.addEventListener('abort', () => resolve(null), { once: true }));
    const texts = thorough
      ? await Promise.race([thoroughTexts(buffer, controller.signal), stop.then(() => [])])
      : [await Promise.race([localText(buffer, controller.signal), stop])].filter(text => typeof text === 'string');
    if (!texts.length) return unavailable;
    const variants = [...new Set(texts.map(text => text.trim()).filter(Boolean))];
    return { available: variants.length > 0, text: variants[0] || '', ...(thorough ? { variants } : {}) };
  } catch {
    return unavailable;
  } finally {
    clearTimeout(timeout);
    controller.abort();
    active--;
  }
}
