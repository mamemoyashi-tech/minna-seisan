import test from "node:test";
import assert from "node:assert/strict";
import { calculate, csv, plan } from "../src/core.js";
for (const n of [2, 3, 5, 10, 14, 20]) {
  test(n + "人・均等／一部負担・送金後の増減", () => {
    const ids = Array.from({ length: n }, (_, i) => "p" + i),
      names = Object.fromEntries(ids.map((x) => [x, x]));
    const expense = (payer, amount, targets) => ({
      payer,
      amount,
      targets,
      category: "食費",
    });
    const expenses = [
      expense(ids[0], 50001, ids),
      expense(ids[1], 3000, [ids[0]]),
      expense(ids[1], 12001, ids.slice(1, 4)),
    ];
    const first = calculate(names, expenses, []);
    const partial = first.plan.slice(0, 1);
    for (const changes of [
      expenses,
      [...expenses, expense(ids[1], 19, ids)],
      expenses.slice(1),
      [{ ...expenses[0], amount: 53000 }, ...expenses.slice(1)],
    ]) {
      const r = calculate(names, changes, partial),
        balances = Object.values(r.rows);
      assert.equal(
        balances.reduce((s, x) => s + x.share, 0),
        r.total,
      );
      assert.equal(
        balances.reduce((s, x) => s + x.balance, 0),
        0,
      );
      assert.ok(
        Object.values(
          calculate(names, changes, [...partial, ...r.plan]).rows,
        ).every((x) => !x.balance),
      );
    }
    assert.deepEqual(
      calculate(
        { ...names, new: "新規" },
        expenses.map((e) => ({ ...e, targets: [...e.targets].reverse() })),
        [],
      ).rows.p0,
      first.rows.p0,
    );
  });
}
test("相殺グループが二つある場合の最小回数", () => {
  const rows = Object.fromEntries(
    [8, 7, -5, -3, -7].map((balance, i) => [i, { balance }]),
  );
  assert.equal(plan(rows).length, 3);
});
test("Excel CSV", () =>
  assert.equal(csv([["=1", 'あ,"い', -3]]), '\uFEFF"\'=1","あ,""い","-3"'));
test("5人旅行の指定例と全送金後の再計算", () => {
  const names = { A: "A", B: "B", C: "C", D: "D", E: "E" };
  const e = (payer, amount, targets) => ({
    payer,
    amount,
    targets,
    category: "その他",
  });
  const list = [
    e("A", 50000, Object.keys(names)),
    e("B", 12000, ["B", "C", "D"]),
    e("C", 4000, ["C", "D"]),
    e("A", 3000, ["B"]),
  ];
  const r = calculate(names, list, []);
  assert.equal(r.total, 69000);
  assert.deepEqual(
    Object.values(r.rows).map((x) => x.share),
    [10000, 17000, 16000, 16000, 10000],
  );
  assert.ok(
    Object.values(calculate(names, list, r.plan).rows).every(
      (x) => x.balance === 0,
    ),
  );
  assert.deepEqual(
    calculate(
      names,
      list,
      r.plan.map((p) => ({ ...p, cancelled: true })),
    ).plan,
    r.plan,
  );
});
