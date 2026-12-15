import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const cache = new Map(), pending = new Map(), queue = [];
const MAX_IMAGE = 256 * 1024, MAX_ACTIVE = 5;
let active = 0;

async function jpeg(url, deadline) {
  const res = await fetch(url, {
    redirect: 'error', signal: AbortSignal.any([deadline, AbortSignal.timeout(1900)])
  });
  if (res.status !== 200 || !/^image\/jpeg\b/i.test(res.headers.get('content-type')) ||
      Number(res.headers.get('content-length')) > MAX_IMAGE) {
    await res.body?.cancel();
    return null;
  }
  let size = 0;
  const parts = [];
  for await (const part of res.body) {
    size += part.length;
    if (size > MAX_IMAGE) return null;
    parts.push(part);
  }
  const data = Buffer.concat(parts, size);
  return data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff &&
    data.at(-2) === 0xff && data.at(-1) === 0xd9 ? data : null;
}

// 新版图片使用哈希目录。由 macOS 自带的 curl 使用系统证书校验商店，仅请求公开基本信息。
async function officialHeader(id, signal) {
  const { stdout } = await run('/usr/bin/curl', [
    '-q', '--proto', '=https', '--silent', '--fail', '--max-time', '2',
    '--max-filesize', '262144', `https://store.steampowered.com/api/appdetails?appids=${id}&filters=basic`
  ], { timeout: 2200, maxBuffer: 262144, signal });
  const detail = JSON.parse(stdout)[id];
  if (!detail?.success || typeof detail.data?.header_image !== 'string') return null;
  const url = new URL(detail.data.header_image);
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !/(^|\.)steamstatic\.com$/.test(url.hostname) ||
      !new RegExp(`^/(?:store_item_assets/)?steam/apps/${id}/(?:[a-f0-9]{16,128}/)?header\\.jpg$`, 'i').test(url.pathname)) return null;
  return url;
}

async function load(id, signal) {
  if (signal.aborted) return null;
  const path = `/store_item_assets/steam/apps/${id}/header.jpg`;
  const direct = await jpeg(`https://shared.akamai.steamstatic.com${path}`, signal)
    .catch(() => jpeg(`https://shared.steamstatic.com${path}`, signal));
  if (direct || signal.aborted) return direct;
  const url = await officialHeader(id, signal);
  return url ? jpeg(url, signal) : null;
}

function drain() {
  while (active < MAX_ACTIVE && queue.length) {
    const { id, signal, resolve } = queue.shift();
    active++;
    load(id, signal).catch(() => null).then(data => {
      if (cache.size >= 128) cache.delete(cache.keys().next().value);
      cache.set(id, { data, expires: Date.now() + (data ? 6 * 3600_000 : 60_000) });
      pending.delete(id);
      active--;
      resolve(data);
      drain();
    });
  }
}

export async function cover(appid) {
  if (typeof appid !== 'string' && typeof appid !== 'number') return null;
  const id = String(appid);
  if (!/^[1-9]\d{0,9}$/.test(id)) return null;
  const hit = cache.get(id);
  if (hit?.expires > Date.now()) return hit.data;
  cache.delete(id);
  if (pending.has(id)) return pending.get(id);
  if (pending.size >= 96) return null;
  // 同一 AppID 共用一个请求。超时包含排队时间，外站离线时也能及时返回占位图。
  const signal = AbortSignal.timeout(6000);
  const task = new Promise(resolve => queue.push({ id, signal, resolve }));
  pending.set(id, task);
  drain();
  return task;
}
