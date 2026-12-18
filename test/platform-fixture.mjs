// 内存中的合成采购平台，每次调用 makePlatform 都得到独立数据。
const initialTime = '2026-12-01 10:00:00';
export const legacySelected = Object.freeze({
  safari: 'Account_001', chrome: 'Account_002', ego: 'Account_003',
});

export function seedLegacyPositions(storage, selected = legacySelected) {
  const current = storage.get();
  if (current.positions.length !== 1 || current.positions[0].id !== 'pos_1') return storage;
  const names = { safari: '采购位 A', chrome: '采购位 B', ego: '采购位 C' };
  const positions = Object.keys(selected).map((id, index) => ({
    id, name: names[id] || `采购位 ${index + 1}`,
  }));
  storage.save({
    positions,
    selectedAccounts: { ...selected },
    bindings: { ...selected },
    egoProfiles: Object.fromEntries(positions.map(({ id }) => [id, current.egoProfiles?.[id] || ''])),
    reminders: Object.fromEntries(positions.map(({ id }) => [id, current.reminders?.[id] || ''])),
  });
  return storage;
}

function proofUrl(appid, index) {
  return `https://proof.example.invalid/${appid}/sample-${index}.png`;
}

function account(account_id, username, rows) {
  const games = rows.map(([appid, name, price, status = 'WAIT_BUY', paid = null, hasProof = false], index) => {
    const step = index + 1;
    const url = hasProof ? proofUrl(appid, 1) : '';
    return {
      appid, account_id, step_no: step,
      step_label: `第 ${String(step).padStart(2, '0')}/${String(rows.length).padStart(2, '0')} 步`,
      name_zh: name, name_en: name, platform: 'Windows', region: 'CN',
      live_price: price, initial_price: price, currency: 'CNY', discount_pct: 0,
      buy_guide: price ? '购买后上传支付凭证' : '免费领取后确认入库',
      store_url: `https://store.steampowered.com/app/${appid}/`,
      status, progress_pct: status === 'COMPLETED' ? 100 : status === 'DOWNLOADING' ? 48 : 0,
      progress_msg: '', error_msg: '', updated_at: initialTime,
      purchased_at: status === 'WAIT_BUY' ? '' : initialTime,
      completed_at: status === 'COMPLETED' ? initialTime : '',
      actual_paid_amount: paid, payment_proof_url: url,
      payment_proofs_json: JSON.stringify(url ? [{ url }] : []),
      proof_uploaded_at: url ? initialTime : '',
    };
  });
  return { account_id, username, region: 'CN', auth_status: 'READY', tag: '测试账号', games };
}

export function makePlatform() {
  const data = {
    owner: '示例采购人', server_time: initialTime, is_admin: false,
    accounts: [
      account('Account_001', 'deskuser4100', [
        ['1701330', 'Sokobond Express', 20.30],
        ['9000602', 'Paper Harbor', 26],
        ['9000603', 'Amber Railway', 12, 'COMPLETED', 11.50, true],
        ['9000604', 'Moonlight Demo', 0, 'QUEUED'],
      ]),
      account('Account_002', 'deskuser4200', [
        ['9000911', 'Cloud Garden Demo', 0],
        ['9000912', 'Copper Street', 18, 'COMPLETED', 16.80],
      ]),
      account('Account_003', 'deskuser41100', [
        ['9000321', 'Forest Station', 32, 'DOWNLOADING', 32, true],
        ['9000322', 'Morning Voyage', 23],
      ]),
    ],
  };
  let reads = 0;
  const writes = [];
  return {
    data, writes,
    get reads() { return reads; },
    async read() {
      reads++;
      return structuredClone(data);
    },
    async post(path, body) {
      writes.push(structuredClone({ path, body }));
      const matches = data.accounts.flatMap(a => a.games).filter(g => g.appid === String(body.appid));
      if (matches.length !== 1) throw new Error('测试平台无法唯一定位游戏');
      const [game] = matches;
      const now = new Date(Date.UTC(2026, 11, 1, 10, 0, writes.length)).toISOString().slice(0, 19).replace('T', ' ');
      const mark = path === '/api/mark_purchased' && body.action === 'enqueue';
      if (path === '/api/upload_payment_proof') {
        if (body.replace !== false || typeof body.also_enqueue !== 'boolean' ||
            !Array.isArray(body.images_b64) || !body.images_b64.length) {
          throw new Error('测试平台只接受追加凭证，请检查图片和入队参数');
        }
        const proofs = JSON.parse(game.payment_proofs_json || '[]');
        if (!proofs.length && game.payment_proof_url) proofs.push({ url: game.payment_proof_url });
        for (const _ of body.images_b64) proofs.push({ url: proofUrl(game.appid, proofs.length + 1) });
        game.payment_proofs_json = JSON.stringify(proofs);
        game.payment_proof_url = proofs[0].url;
        game.proof_uploaded_at = now;
        game.actual_paid_amount = body.actual_paid_amount;
      } else if (!mark) {
        throw new Error('测试平台不支持此操作');
      }
      if (mark || body.also_enqueue) {
        game.status = 'QUEUED';
        game.progress_pct = 0;
        game.purchased_at = now;
      }
      game.updated_at = data.server_time = now;
      return { ok: true };
    },
  };
}
