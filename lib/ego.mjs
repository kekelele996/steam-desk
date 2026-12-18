import { execFile } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { DeskError, check } from './platform.mjs';

const runFile = promisify(execFile);
const marker = '__STEAM_DESK_EGO__';
const invalidText = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/u;
const unsafeText = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu;

function cleanText(value, limit = 80) {
  if (typeof value !== 'string') return '';
  return [...value.replace(unsafeText, ' ').replace(/\s+/g, ' ').trim()].slice(0, limit).join('');
}

function pagePurpose(urls) {
  const list = [urls].flat();
  if (list.length > 1) return `商品页 ×${list.length}`;
  try {
    const url = new URL(list[0]);
    if (url.hostname === 'help.steampowered.com') return '退款';
    if (url.pathname === '/login/' || url.pathname === '/login') return 'Steam 登录';
    if (url.pathname.startsWith('/account/history')) return '购买历史';
    if (url.pathname.startsWith('/cart')) return '购物车';
    if (url.pathname.startsWith('/app/')) return '商品页';
  } catch {}
  return 'Steam';
}

function launchContext(saved, browser, context, urls) {
  const position = saved.positions?.find(({ id }) => id === browser);
  const accountId = context?.accountId ?? saved.selectedAccounts?.[browser] ?? saved.bindings?.[browser] ?? '';
  return {
    owner: cleanText(context?.owner ?? saved.owner, 80),
    position: cleanText(context?.position ?? position?.name ?? '', 40),
    accountId: cleanText(accountId, 64),
    username: cleanText(context?.username, 64),
    purpose: pagePurpose(urls),
  };
}

function executable(path) {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function cli() {
  const configured = process.env.EGO_BROWSER_BIN;
  if (configured && executable(configured)) return configured;
  const local = join(homedir(), '.local', 'bin', 'ego-browser');
  return executable(local) ? local : 'ego-browser';
}

async function run(script, action, timeout) {
  let stdout, stderr;
  try {
    ({ stdout, stderr } = await runFile(cli(), ['nodejs', '-e', script], {
      timeout,
      maxBuffer: 1024 * 1024,
      encoding: 'utf8',
    }));
  } catch (error) {
    const output = `${error.stderr || ''}\n${error.stdout || ''}`;
    if (error.code === 'ENOENT') {
      throw new DeskError('未找到 Ego Lite 命令行工具。请确认 Ego Lite 已安装并完成首次初始化。', 503, 'ego-unavailable');
    }
    if (error.killed || error.signal === 'SIGTERM' || error.code === 'ETIMEDOUT') {
      throw new DeskError('Ego Lite 响应超时，请确认浏览器窗口正常后重试。', 504, 'ego-timeout');
    }
    if (output.includes('EGO_PROFILE_NOT_FOUND')) {
      throw new DeskError('所选的 Ego Lite Profile 已不存在，请到 Ego 设置中重新选择。', 409, 'ego-profile');
    }
    if (output.includes('EGO_PAGE_OPEN_FAILED')) {
      throw new DeskError('部分 Steam 页面未能在 Ego Lite 中打开，请检查网络后重试。', 502, 'ego-open');
    }
    if (output.includes('EGO_TASK_SPACE_NAME_IN_USE')) {
      throw new DeskError('Ego Lite 暂时正忙，请稍后重试。', 503, 'ego-busy');
    }
    throw new DeskError(`无法完成 Ego Lite ${action}，请确认 Ego Lite 已启动并完成初始化。`, 503, 'ego');
  }
  const line = `${stdout}\n${stderr}`.split(/\r?\n/).find(item => item.startsWith(marker));
  if (!line) {
    throw new DeskError('Ego Lite 未返回预期结果，请更新 Ego Lite 后重试。', 502, 'ego-response');
  }
  try {
    return JSON.parse(line.slice(marker.length));
  } catch {
    throw new DeskError('Ego Lite 返回的数据无法识别，请重试。', 502, 'ego-response');
  }
}

function sortProfiles(profiles) {
  const number = id => /^Profile (\d+)$/.exec(id)?.[1];
  return profiles.sort((left, right) => {
    const a = number(left.id), b = number(right.id);
    if (a !== undefined && b !== undefined) return Number(a) - Number(b);
    return left.id.localeCompare(right.id, 'zh-CN');
  });
}

export async function listEgoProfiles() {
  const profiles = await run(`
    const items = await profiles();
    console.log(${JSON.stringify(marker)} + JSON.stringify(items.map(profile => ({
      id: String(profile.id || ""),
      name: String(profile.name || profile.id || ""),
      isDefault: profile.isDefault === true
    }))));
  `, '读取 Profile 列表', 15_000);
  if (!Array.isArray(profiles)) {
    throw new DeskError('Ego Lite Profile 列表格式不正确，请重试。', 502, 'ego-response');
  }
  return sortProfiles(profiles
    .map(profile => ({
      id: String(profile.id || '').trim(),
      name: String(profile.name || profile.id || '').trim(),
      isDefault: profile.isDefault === true,
    }))
    .filter(profile => profile.id && profile.id.length <= 80 && !invalidText.test(profile.id)));
}

function validateProfile(profileId) {
  const id = typeof profileId === 'string' ? profileId.trim() : '';
  check(id && id.length <= 80 && !invalidText.test(id), 'Ego Lite Profile 标识不正确，请重新选择。', 400);
  return id;
}

function validateUrls(urls) {
  const list = [urls].flat();
  check(list.length >= 1 && list.length <= 10, '一次可通过 Ego Lite 打开 1 至 10 个页面。', 400);
  return list.map(value => {
    let url;
    try {
      url = new URL(value);
    } catch {
      url = null;
    }
    check(url && url.protocol === 'https:' &&
      ['store.steampowered.com', 'help.steampowered.com'].includes(url.hostname),
      '只能通过 Ego Lite 打开 Steam 官方页面。', 400);
    return url.href;
  });
}

async function openNow(profileId, urls, context = {}) {
  const id = validateProfile(profileId);
  const pages = validateUrls(urls);
  const hints = {
    owner: cleanText(context.owner, 80),
    position: cleanText(context.position, 40),
    accountId: cleanText(context.accountId, 64),
    username: cleanText(context.username, 64),
    purpose: cleanText(context.purpose, 24),
  };
  const script = `
    const profileId = ${JSON.stringify(id)};
    const urls = ${JSON.stringify(pages)};
    const hints = ${JSON.stringify(hints)};
    const available = await profiles();
    const profile = available.find(profile => profile.id === profileId);
    if (!profile) throw new Error("EGO_PROFILE_NOT_FOUND");
    const clean = (value, limit) => [...String(value ?? "")
      .replace(/[\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029\\u202a-\\u202e\\u2066-\\u2069]/gu, " ")
      .replace(/\\s+/g, " ").trim()].slice(0, limit).join("");
    const profileName = clean(profile.name || profile.id || profileId, 48);
    const account = [clean(hints.username, 64), clean(hints.accountId, 64)].filter(Boolean).join(" · ");
    const now = new Date();
    const clock = [now.getHours(), now.getMinutes(), now.getSeconds()]
      .map(value => String(value).padStart(2, "0")).join(":");
    const parts = [
      account,
      clean(hints.position, 40),
      profileName,
      clean(hints.purpose, 24),
      clean(hints.owner, 80),
      clock,
    ].filter(Boolean);
    const base = [...parts.join(" · ")].slice(0, 100).join("");
    let task, conflict;
    for (let attempt = 1; attempt <= 5; attempt++) {
      try {
        task = await createTaskSpace(attempt === 1 ? base : base + " · " + attempt, { profileId });
        conflict = null;
        break;
      } catch (error) {
        conflict = error;
        const inUse = error?.code === "EGO_TASK_SPACE_NAME_IN_USE" ||
          String(error?.message || error).includes("EGO_TASK_SPACE_NAME_IN_USE");
        if (!inUse) throw error;
      }
    }
    if (!task) throw conflict || new Error("EGO_TASK_SPACE_NAME_IN_USE");
    let finished = false;
    try {
      const pages = [];
      for (let index = 0; index < urls.length; index++) pages.push(await task.newPage());
      const results = await Promise.allSettled(pages.map((page, index) => page.goto(urls[index])));
      const loaded = pages.filter((_, index) => results[index].status === "fulfilled");
      if (loaded.length) {
        try { await loaded[0].cdp("Page.bringToFront"); } catch {}
      }
      await task.finish({ keep: loaded.map(page => page.label) });
      finished = true;
      if (loaded.length !== pages.length) throw new Error("EGO_PAGE_OPEN_FAILED");
      console.log(${JSON.stringify(marker)} + JSON.stringify({ ok: true, profileId, count: loaded.length, name: task.name }));
    } catch (error) {
      if (!finished) {
        try { await task.finish({ keep: [] }); } catch {}
      }
      throw error;
    }
  `;
  return run(script, '打开页面', 40_000);
}

let queue = Promise.resolve();

export function openInProfile(profileId, urls, context = {}) {
  const task = queue.then(() => openNow(profileId, urls, context));
  queue = task.catch(() => {});
  return task;
}

export function makeEgoLauncher(storage, open = openInProfile) {
  return async (browser, urls, context = {}) => {
    const saved = storage.get();
    check(typeof browser === 'string' && Array.isArray(saved.positions) &&
      saved.positions.some(({ id }) => id === browser), '请选择有效的采购位。', 400);
    const profileId = saved.egoProfiles?.[browser];
    check(profileId, '请先在 Ego 设置中为这个采购位选择 Ego Lite Profile。', 409, 'ego-profile');
    const pages = [urls].flat();
    try {
      return await open(profileId, pages, launchContext(saved, browser, context, pages));
    } catch (error) {
      if (error instanceof DeskError) throw error;
      throw new DeskError('无法通过 Ego Lite 打开页面，请确认 Ego Lite 已启动且该 Profile 可用。', 503, 'ego');
    }
  };
}
