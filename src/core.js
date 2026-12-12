export const categories = [
  "宿泊費",
  "交通費",
  "ガソリン代",
  "高速道路料金",
  "駐車場代",
  "食費",
  "観光・入場料",
  "買物",
  "その他",
];
export function calculate(names, expenses, payments) {
  const rows = Object.fromEntries(
    Object.keys(names).map((id) => [
      id,
      { paid: 0, share: 0, sent: 0, received: 0 },
    ]),
  );
  const costs = Object.fromEntries(categories.map((c) => [c, 0]));
  let total = 0;
  for (const e of expenses) {
    const targets = [...new Set(e.targets)].sort();
    if (!targets.length || !Number.isSafeInteger(e.amount) || e.amount < 1)
      throw Error("支出の金額・負担者を確認してください");
    total += e.amount;
    if (!Number.isSafeInteger(total))
      throw Error("合計が計算可能額を超えました");
    rows[e.payer].paid += e.amount;
    costs[e.category] += e.amount;
    targets.forEach(
      (id, i) =>
        (rows[id].share +=
          Math.floor(e.amount / targets.length) +
          Number(i < e.amount % targets.length)),
    );
  }
  for (const p of payments.filter((p) => !p.cancelled)) {
    rows[p.from].sent += p.amount;
    rows[p.to].received += p.amount;
  }
  for (const r of Object.values(rows)) {
    r.net = r.paid - r.share;
    r.balance = r.net + r.sent - r.received;
  }
  return { rows, costs, total, plan: plan(rows) };
}
function clearGroup(group) {
  const left = group.map(([id, r]) => ({ id, n: r.balance }));
  const owing = left.filter((x) => x.n < 0).sort((a, b) => a.n - b.n);
  const owed = left.filter((x) => x.n > 0).sort((a, b) => b.n - a.n);
  const result = [];
  for (let i = 0, j = 0; i < owing.length && j < owed.length;) {
    const a = owing[i],
      b = owed[j],
      amount = Math.min(-a.n, b.n);
    result.push({ from: a.id, to: b.id, amount });
    a.n += amount;
    b.n -= amount;
    if (!a.n) i++;
    if (!b.n) j++;
  }
  return result;
}
export function plan(rows) {
  const members = Object.entries(rows)
    .filter(([, r]) => r.balance)
    .sort(([a], [b]) => a.localeCompare(b));
  if (members.length > 14) return clearGroup(members);
  // Maximum number of disjoint zero-sum groups, by ordering members and counting zero prefixes.
  const size = 1 << members.length,
    sums = new Float64Array(size),
    groups = new Uint8Array(size),
    last = new Uint8Array(size);
  for (let mask = 1; mask < size; mask++) {
    const bit = mask & -mask;
    sums[mask] = sums[mask ^ bit] + members[31 - Math.clz32(bit)][1].balance;
    let best = -1;
    for (let rest = mask; rest; rest &= rest - 1) {
      const choice = rest & -rest,
        score = groups[mask ^ choice] + Number(sums[mask] === 0);
      if (score > best) {
        best = score;
        last[mask] = 31 - Math.clz32(choice);
      }
    }
    groups[mask] = best;
  }
  let group = [],
    result = [];
  for (let mask = size - 1; mask;) {
    const index = last[mask];
    group.push(members[index]);
    mask ^= 1 << index;
    if (sums[mask] === 0) {
      result.push(...clearGroup(group));
      group = [];
    }
  }
  return result;
}
export function csv(rows) {
  const cell = (value) => {
    let s = String(value ?? "");
    if (typeof value === "string" && /^[\s]*[=+@-]|^[\t\r\n]/.test(s))
      s = "'" + s;
    return '"' + s.replaceAll('"', '""') + '"';
  };
  return "\uFEFF" + rows.map((r) => r.map(cell).join(",")).join("\r\n");
}
