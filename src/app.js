import * as db from "./store.js";
import { calculate, categories, csv } from "./core.js";
const $ = (id) => document.getElementById(id),
  modal = document.querySelector("dialog");
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const yen = (v) => v.toLocaleString("ja-JP") + "円";
const today = () =>
  new Date(Date.now() - new Date().getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 10);
const time = (v) => v?.toDate?.().toLocaleString("ja-JP") || "";
const msg = (v) => ($("msg").textContent = v);
function error(e) {
  return e.code?.includes("permission-denied")
    ? "アクセスできません。招待の使用状況、旅行の権限を確認してください。"
    : e.message;
}
function guard(fn) {
  return async (ev) => {
    try {
      await fn(ev);
    } catch (e) {
      msg(error(e));
    }
  };
}
const btn = (label, act, val = "") =>
  '<button type="button" data-act="' +
  act +
  '" data-val="' +
  esc(val) +
  '">' +
  esc(label) +
  "</button>";
const card = (title, body, cls = "") =>
  '<section class="card ' +
  cls +
  '"><h2>' +
  esc(title) +
  "</h2>" +
  body +
  "</section>";
const item = (html) => '<div class="item">' + html + "</div>";
const input = (label, key, value = "", attrs = "") =>
  "<label>" +
  label +
  '<input name="' +
  key +
  '" value="' +
  esc(value) +
  '" ' +
  attrs +
  "></label>";
const options = (pairs, sel) =>
  pairs
    .map(
      ([k, n]) =>
        '<option value="' +
        esc(k) +
        '" ' +
        (k === sel ? "selected" : "") +
        ">" +
        esc(n) +
        "</option>",
    )
    .join("");
const select = (label, key, pairs, sel) =>
  "<label>" +
  label +
  '<select name="' +
  key +
  '">' +
  options(pairs, sel) +
  "</select></label>";
const dates = (o) =>
  '<div class="grid">' +
  input("開始日（任意）", "start", o.start, 'type="date"') +
  input("終了日（任意）", "end", o.end, 'type="date"') +
  "</div>";
const fd = (form) => Object.fromEntries(new FormData(form));
function info(f) {
  if (f.end && f.start && f.end < f.start)
    throw Error("終了日は開始日以降にしてください。");
  if (!f.name.trim()) throw Error("旅行名を入力してください。");
  return { name: f.name.trim(), start: f.start, end: f.end };
}
let uid,
  tid,
  tab = 0,
  payer = "",
  cat = "",
  submitDialog,
  unsubs = [],
  rows = {},
  cached = {},
  ready = false,
  lastEntry = "",
  flushing = false;
const trips = new Map(),
  links = new Map(),
  subs = new Map();
const trip = () => trips.get(tid),
  me = () => links.get(tid)?.pid,
  N = () => Object.entries(trip().names);
const tabs = ["支出登録", "明細・集計", "精算", "設定"];
function dialog(title, html, fn, label = "保存") {
  $("dialogTitle").textContent = title;
  $("fields").innerHTML = html;
  $("dialogError").textContent = "";
  $("submit").textContent = label;
  $("submit").hidden = !fn;
  submitDialog = fn;
  if (!modal.open) modal.showModal();
}
$("close").onclick = () => modal.close();
$("dialogForm").onsubmit = async (ev) => {
  ev.preventDefault();
  const fn = submitDialog;
  if (!fn || $("submit").disabled) return;
  $("submit").disabled = true;
  try {
    await fn(fd(ev.target), ev.target);
    if (submitDialog === fn) modal.close();
  } catch (e) {
    $("dialogError").textContent = error(e);
  } finally {
    $("submit").disabled = false;
  }
};
async function copy(s) {
  try {
    await navigator.clipboard.writeText(s);
    msg("コピーしました。");
  } catch {
    dialog(
      "テキストを選択してコピー",
      '<textarea readonly rows="6">' + esc(s) + "</textarea>",
      null,
    );
  }
}
function create() {
  if (!ready) {
    msg("認証の接続が完了してから作成してください。");
    return;
  }
  dialog(
    "新しい旅行",
    input("旅行・イベント名", "name", "", 'required maxlength="200"') +
      dates({}) +
      '<label>参加者名（1行に1人、先頭があなた）<textarea name="people" rows="5" required placeholder="あなたの名前&#10;同行者の名前"></textarea></label>',
    async (f) => {
      const people = f.people
        .split(/\r?\n/)
        .map((n) => n.trim())
        .filter(Boolean);
      if (people.length < 2) throw Error("2人以上の名前を入力してください。");
      const t = await db.createTrip(info(f), people);
      openTrip(t);
      msg("旅行を作成しました。設定から同行者を招待できます。");
    },
    "旅行を作成",
  );
}
$("new").onclick = create;
async function invitation(raw) {
  if (!ready) throw Error("認証の接続が完了してから参加してください。");
  const text = raw.trim(),
    k = text.includes("#invite=") ? text.split("#invite=")[1] : text;
  const i = await db.inspect(k);
  if (!i) throw Error("招待が見つかりません。");
  dialog(
    "参加する名前を確認",
    select(esc(i.title), "pid", [[i.pid, i.name]], i.pid),
    async () => {
      const t = await db.join(k, i);
      history.replaceState(null, "", location.pathname);
      openTrip(t);
      msg("参加しました。");
    },
    "この名前で参加",
  );
}
$("join").onsubmit = guard(async (e) => {
  e.preventDefault();
  await invitation(fd(e.target).code);
});
function showList() {
  for (const [id, archived] of [
    ["active", false],
    ["past", true],
  ]) {
    const group = [...trips].filter(([, t]) => t.archived === archived);
    $(id).innerHTML = group.length
      ? group
          .map(([k, t]) =>
            item(
              btn(t.name, "open", k) +
                "<small> " +
                Object.keys(t.names).length +
                "人　" +
                esc([t.start, t.end].filter(Boolean).join(" ～ ")) +
                "</small>",
            ),
          )
          .join("")
      : "<p>旅行はまだありません。</p>";
  }
}
function monitor(list) {
  for (const l of list) {
    links.set(l.id, l);
    if (subs.has(l.id)) continue;
    subs.set(
      l.id,
      db.watchTrip(
        l.id,
        (t, cache) => {
          const prev = trips.get(l.id);
          trips.set(l.id, t);
          showList();
          if (tid === l.id) {
            cached.trip = cache;
            if (t.archived && !prev?.archived && tab === 0) tab = 1;
            render();
          }
        },
        (e) => msg(error(e)),
      ),
    );
  }
}
function openTrip(t) {
  unsubs.forEach((f) => f());
  tid = t;
  tab = trip()?.archived ? 1 : 0;
  lastEntry = "";
  rows = {};
  cached = {};
  payer = "";
  cat = "";
  msg("");
  localStorage.setItem("minna-seisan:last:" + uid, t);
  $("home").hidden = true;
  $("trip").hidden = false;
  $("panel").innerHTML = "読み込み中…";
  $("title").textContent = "";
  $("who").textContent = "";
  $("tabs").innerHTML = "";
  unsubs = ["expenses", "payments", "seats"].map((kind) =>
    db.watchRows(
      t,
      kind,
      (records, cache) => {
        rows[kind] = records;
        cached[kind] = cache;
        render();
      },
      (e) => msg(error(e)),
    ),
  );
  render();
}
$("back").onclick = () => {
  unsubs.forEach((f) => f());
  unsubs = [];
  tid = null;
  localStorage.removeItem("minna-seisan:last:" + uid);
  $("home").hidden = false;
  $("trip").hidden = true;
  msg("");
  status();
};
function status() {
  if (!ready) return;
  const n = db.pending().length,
    cache =
      tid && ["expenses", "payments", "seats"].some((k) => cached[k] !== false);
  $("status").textContent =
    (navigator.onLine ? (cache ? "接続確認中" : "接続済み") : "オフライン") +
    (n ? "・未送信 " + n + "件" : "");
}
function formContent(e = {}) {
  const names = N(),
    targets = e.targets || names.map(([k]) => k);
  return (
    input(
      "金額（円）",
      "amount",
      e.amount,
      'class="amount" type="text" inputmode="numeric" pattern="[0-9]+" maxlength="12" placeholder="0" required',
    ) +
    '<div class="grid">' +
    select("支払者", "payer", names, e.payer || me()) +
    select(
      "費目",
      "category",
      categories.map((v) => [v, v]),
      e.category || "食費",
    ) +
    "</div>" +
    input(
      "支出内容",
      "detail",
      e.detail,
      'required maxlength="500" placeholder="例　2日目の昼食"',
    ) +
    '<fieldset><legend>負担する人</legend><div class="actions">' +
    btn("全員選択", "all") +
    btn("全員解除", "none") +
    '</div><div class="chips">' +
    names
      .map(
        ([k, n]) =>
          '<label><input type="checkbox" name="targets" value="' +
          esc(k) +
          '" ' +
          (targets.includes(k) ? "checked" : "") +
          ">" +
          esc(n) +
          "</label>",
      )
      .join("") +
    "</div></fieldset>" +
    input("支払日", "date", e.date || today(), 'type="date" required') +
    input("メモ（任意）", "memo", e.memo, 'maxlength="2000"')
  );
}
function expense(form) {
  const f = fd(form),
    amount = Number(f.amount),
    targets = new FormData(form).getAll("targets");
  if (
    !Number.isSafeInteger(amount) ||
    amount <= 0 ||
    amount > 999999999999 ||
    !targets.length ||
    !f.detail.trim()
  )
    throw Error("金額・支出内容・負担する人を確認してください。");
  return {
    amount,
    payer: f.payer,
    targets,
    category: f.category,
    detail: f.detail.trim(),
    date: f.date,
    memo: f.memo,
    author: me(),
    deleted: false,
  };
}
async function flush() {
  if (flushing || !ready || !navigator.onLine) return;
  flushing = true;
  try {
    for (const q of db.pending()) {
      try {
        await db.saveExpense(q.t, q.k, q.data);
        db.forget(q.t, q.k);
        if (tid === q.t) msg("支出を登録しました。");
      } catch (e) {
        msg("未送信の支出があります。" + error(e));
      }
    }
  } finally {
    flushing = false;
    status();
    if (tab === 3 && tid) render();
  }
}
const expenses = () => rows.expenses.filter((x) => !x.deleted);
const totals = () => calculate(trip().names, expenses(), rows.payments);
const colors = [
  "#476c50",
  "#b57a48",
  "#58878b",
  "#a4aa68",
  "#8e7399",
  "#78a77e",
  "#d39b62",
  "#7093ab",
  "#a99685",
];
function summary(r) {
  const pairs = N(),
    names = trip().names;
  const filtered = expenses()
    .filter(
      (x) => (!payer || x.payer === payer) && (!cat || x.category === cat),
    )
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) ||
        (b.created?.seconds || 0) - (a.created?.seconds || 0),
    );
  let pos = 0;
  const legend = categories
    .map((c, i) => ({ c, color: colors[i], v: r.costs[c] }))
    .filter((x) => x.v);
  const gradient = legend
    .map((x) => {
      const start = pos;
      pos += (100 * x.v) / r.total;
      return x.color + " " + start + "% " + pos + "%";
    })
    .join(",");
  return (
    card(
      "旅行の支出総額",
      '<strong class="sum">' + yen(r.total) + "</strong>",
      "hero",
    ) +
    card(
      "費目別の支出",
      r.total
        ? '<div class="grid"><div aria-hidden="true" class="ring" style="background:conic-gradient(' +
            gradient +
            ')"></div><div>' +
            legend
              .map(
                (x) =>
                  '<div><i class="dot" style="background:' +
                  x.color +
                  '"></i>' +
                  x.c +
                  "　" +
                  yen(x.v) +
                  "</div>",
              )
              .join("") +
            "</div></div>"
        : "まだ支出はありません。",
    ) +
    card(
      "参加者別の集計",
      pairs
        .map(([k, n]) =>
          item(
            "<b>" +
              esc(n) +
              "</b><br>支払 " +
              yen(r.rows[k].paid) +
              "　負担 " +
              yen(r.rows[k].share),
          ),
        )
        .join(""),
    ) +
    card(
      "支出明細",
      '<div class="grid">' +
        select("支払者で絞り込み", "filterP", [["", "全員"], ...pairs], payer) +
        select(
          "費目で絞り込み",
          "filterC",
          [["", "すべて"], ...categories.map((c) => [c, c])],
          cat,
        ) +
        "</div>" +
        filtered
          .map((e) =>
            item(
              "<b>" +
                esc(e.detail) +
                "　" +
                yen(e.amount) +
                "</b><br>" +
                esc(e.date + "　" + e.category + "　支払 " + names[e.payer]) +
                "<br><small>負担 " +
                esc(e.targets.map((k) => names[k]).join("、")) +
                (e.memo ? " ／ " + esc(e.memo) : "") +
                "<br>登録 " +
                esc(names[e.author]) +
                " " +
                esc(time(e.created)) +
                " ／ 更新 " +
                esc(time(e.updated)) +
                "</small>" +
                (trip().archived
                  ? ""
                  : "<div>" +
                    btn("修正", "edit", e.id) +
                    btn("削除", "delete", e.id) +
                    "</div>"),
            ),
          )
          .join("") +
        (filtered.length ? "" : "該当する明細はありません。"),
    )
  );
}
function line(p) {
  return (
    trip().names[p.from] + " → " + trip().names[p.to] + "　" + yen(p.amount)
  );
}
function due(n) {
  return n === 0 ? "0円" : (n > 0 ? "受取 " : "支払 ") + yen(Math.abs(n));
}
function settlement(r) {
  return (
    card(
      "これからの送金",
      r.plan
        .map((p, i) =>
          item(
            "<b>" +
              esc(line(p)) +
              "</b> " +
              (trip().archived ? "" : btn("送金済みにする", "pay", i)),
          ),
        )
        .join("") || "未精算額は全員0円です。",
      "hero",
    ) +
    card(
      "参加者別の精算状況",
      N()
        .map(([k, n]) => {
          const v = r.rows[k];
          return item(
            "<b>" +
              esc(n) +
              "　未精算 " +
              due(v.balance) +
              "</b><br>立替差額 " +
              due(v.net) +
              "<br>送金済 " +
              yen(v.sent) +
              "　受取済 " +
              yen(v.received),
          );
        })
        .join(""),
    ) +
    card(
      "精算履歴",
      [...rows.payments]
        .sort((a, b) => (b.created?.seconds || 0) - (a.created?.seconds || 0))
        .map((p) =>
          item(
            esc(line(p)) +
              "<br><small>" +
              esc(time(p.created) + " ／ 記録 " + trip().names[p.author]) +
              "</small> " +
              (p.cancelled
                ? "取消済 " + esc(time(p.cancelledAt))
                : trip().archived
                  ? ""
                  : btn("取消", "undo", p.id)),
          ),
        )
        .join("") || "送金の記録はまだありません。",
    ) +
    card(
      "共有・出力",
      '<div class="actions">' +
        btn("精算結果をコピー", "copy") +
        ["支出明細", "参加者別集計", "精算結果", "精算履歴"]
          .map((x, i) => btn(x + " CSV", "csv", i))
          .join("") +
        "</div>",
    )
  );
}
function settings() {
  const t = trip(),
    admin = t.owner === uid,
    locked = t.archived;
  return (
    card(
      "旅行の設定",
      "<b>" +
        esc(t.name) +
        "</b><p>" +
        esc([t.start, t.end].filter(Boolean).join(" ～ ")) +
        "</p>" +
        (admin && !locked ? btn("旅行情報を編集", "info") : "") +
        (admin
          ? btn(locked ? "アーカイブを解除" : "アーカイブする", "archive")
          : ""),
    ) +
    card(
      "参加者",
      N()
        .map(([k, n]) => {
          const joined = rows.seats.some((x) => x.id === k);
          return item(
            "<b>" +
              esc(n) +
              "</b>　" +
              (joined ? "参加済み" : "未参加") +
              (admin && !locked
                ? "<div>" +
                  btn("名前を変更", "rename", k) +
                  (joined ? "" : btn("個別招待リンク", "invite", k)) +
                  "</div>"
                : ""),
          );
        })
        .join("") + (admin && !locked ? btn("参加者を追加", "add") : ""),
    ) +
    card(
      "この端末の未送信支出",
      db
        .pending()
        .filter((q) => q.t === tid)
        .map((q) =>
          item(
            esc(q.data.detail) +
              "　" +
              yen(q.data.amount) +
              btn("送信を取りやめる", "discard", q.k),
          ),
        )
        .join("") || "すべて送信済みです。",
    )
  );
}
function render() {
  status();
  if (
    !tid ||
    !trip() ||
    !rows.expenses ||
    !rows.seats ||
    !rows.payments ||
    !me()
  )
    return;
  const t = trip();
  if (t.archived && tab === 0) tab = 1;
  $("title").textContent = t.name;
  $("who").textContent =
    t.names[me()] + " として参加中" + (t.archived ? " ・ アーカイブ済み" : "");
  $("tabs").innerHTML = tabs
    .map(
      (n, i) =>
        '<button data-act="tab" data-val="' +
        i +
        '" ' +
        (t.archived && i === 0 ? "disabled" : "") +
        ' aria-current="' +
        (tab === i) +
        '">' +
        n +
        "</button>",
    )
    .join("");
  if (tab === 0) {
    const key = tid + JSON.stringify(N());
    if (lastEntry === key && $("entry")) return;
    const previous =
      $("entry") && lastEntry.startsWith(tid) ? new FormData($("entry")) : null;
    const draft = previous
      ? { ...Object.fromEntries(previous), targets: previous.getAll("targets") }
      : undefined;
    lastEntry = key;
    $("panel").innerHTML = card(
      "支出を登録",
      '<form id="entry">' +
        formContent(draft) +
        '<button class="primary full">支出を登録</button></form>',
    );
    $("entry").onsubmit = guard(async (ev) => {
      ev.preventDefault();
      const f = ev.target;
      db.enqueue(tid, expense(f));
      f.reset();
      lastEntry = "";
      render();
      msg("端末に保存しました。送信を待っています。");
      status();
      await flush();
    });
  } else {
    $("panel").innerHTML =
      tab === 3
        ? settings()
        : tab === 1
          ? summary(totals())
          : settlement(totals());
  }
}
document.addEventListener("change", (ev) => {
  if (ev.target.name === "filterP") {
    payer = ev.target.value;
    render();
  }
  if (ev.target.name === "filterC") {
    cat = ev.target.value;
    render();
  }
});
function exportCsv(i) {
  const r = totals(),
    ns = trip().names;
  const tables = [
    [
      [
        "日付",
        "支払者",
        "金額",
        "費目",
        "内容",
        "負担者",
        "メモ",
        "登録者",
        "登録日時",
        "更新日時",
      ],
      ...expenses().map((e) => [
        e.date,
        ns[e.payer],
        e.amount,
        e.category,
        e.detail,
        e.targets.map((k) => ns[k]).join("、"),
        e.memo,
        ns[e.author],
        time(e.created),
        time(e.updated),
      ]),
    ],
    [
      [
        "参加者",
        "支払額",
        "負担額",
        "立替差額",
        "送金済",
        "受取済",
        "未精算（正は受取）",
      ],
      ...N().map(([k, n]) => [
        n,
        ...["paid", "share", "net", "sent", "received", "balance"].map(
          (key) => r.rows[k][key],
        ),
      ]),
    ],
    [
      ["送金者", "受取人", "金額"],
      ...r.plan.map((p) => [ns[p.from], ns[p.to], p.amount]),
    ],
    [
      [
        "送金者",
        "受取人",
        "金額",
        "登録者",
        "登録日時",
        "状態",
        "取消日時",
        "取消者",
      ],
      ...rows.payments.map((p) => [
        ns[p.from],
        ns[p.to],
        p.amount,
        ns[p.author],
        time(p.created),
        p.cancelled ? "取消" : "有効",
        time(p.cancelledAt),
        ns[p.cancelledBy],
      ]),
    ],
  ];
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([csv(tables[i])], { type: "text/csv;charset=utf-8" }),
  );
  a.download =
    trip().name +
    "-" +
    ["支出明細", "参加者別集計", "精算結果", "精算履歴"][i] +
    ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
document.addEventListener(
  "click",
  guard(async (ev) => {
    const b = ev.target.closest("[data-act]");
    if (!b) return;
    const a = b.dataset.act,
      k = b.dataset.val;
    if (a === "open") return openTrip(k);
    if (a === "tab") {
      tab = Number(k);
      render();
      return;
    }
    if (a === "all" || a === "none") {
      b.closest("form")
        .querySelectorAll("[name=targets]")
        .forEach((x) => (x.checked = a === "all"));
      return;
    }
    const t = trip(),
      scope = tid;
    if (!t) return;
    if (a === "edit" || a === "delete") {
      const e = rows.expenses.find((x) => x.id === k);
      if (a === "edit")
        dialog("支出を修正", formContent(e), async (_, f) => {
          await db.saveExpense(scope, k, expense(f), e.version);
          msg("修正しました。");
        });
      else
        dialog(
          "支出を削除",
          esc(e.detail + "　" + yen(e.amount)),
          async () => {
            const { id, ...data } = e;
            await db.saveExpense(
              scope,
              k,
              { ...data, deleted: true },
              e.version,
            );
            msg("支出を削除しました。");
          },
          "削除する",
        );
    } else if (a === "pay") {
      const p = totals().plan[Number(k)];
      dialog(
        "送金を記録",
        esc(line(p)) + "<p>実際に送金したことを確認してください。</p>",
        async () => {
          await db.pay(scope, p, me());
          msg("送金を記録しました。");
        },
        "送金済みとして記録",
      );
    } else if (a === "undo")
      dialog(
        "送金記録を取り消す",
        esc(line(rows.payments.find((p) => p.id === k))),
        () => db.undo(scope, k, me()),
        "取り消す",
      );
    else if (a === "copy") {
      const r = totals();
      await copy(
        [
          t.name,
          "支出総額 " + yen(r.total),
          "【参加者別負担額】",
          ...N().map(([k, n]) => n + "　" + yen(r.rows[k].share)),
          "【未精算の送金】",
          ...(r.plan.length ? r.plan.map(line) : ["全員精算済み"]),
        ].join("\n"),
      );
    } else if (a === "csv") exportCsv(Number(k));
    else if (a === "info")
      dialog(
        "旅行情報を編集",
        input("旅行名", "name", t.name, 'required maxlength="200"') + dates(t),
        (f) => db.settings(scope, t, info(f)),
      );
    else if (a === "archive")
      dialog(
        t.archived ? "アーカイブを解除" : "旅行をアーカイブ",
        t.archived
          ? "編集を再開します。"
          : "支出・送金の記録を閲覧専用にします。",
        () => db.settings(scope, t, { archived: !t.archived }),
      );
    else if (a === "add" || a === "rename")
      dialog(
        a === "add" ? "参加者を追加" : "名前を変更",
        input("参加者名", "name", t.names[k], 'required maxlength="150"'),
        (f) => {
          if (!f.name.trim()) throw Error("名前を入力してください。");
          return db.settings(scope, t, {
            names: { ...t.names, [k || db.id()]: f.name.trim() },
          });
        },
      );
    else if (a === "invite") {
      b.disabled = true;
      try {
        const token = await db.invite(scope, k),
          url = location.origin + location.pathname + "#invite=" + token;
        dialog(
          "本人専用の招待リンク",
          "<p>" +
            esc(t.names[k]) +
            'さん本人に個別に送ってください。最初の参加で確定します。有効期間は7日間です。</p><textarea readonly rows="4">' +
            esc(url) +
            "</textarea>",
          async () => {
            await copy(url);
          },
          "リンクをコピー",
        );
      } finally {
        b.disabled = false;
      }
    } else if (a === "discard")
      dialog("未送信の入力を破棄", "端末内の待機データを削除します。", () => {
        db.forget(scope, k);
        render();
      });
  }),
);
async function boot() {
  uid = await db.connect();
  ready = true;
  status();
  const token = location.hash.startsWith("#invite=")
    ? location.hash.slice(8)
    : null;
  const last = localStorage.getItem("minna-seisan:last:" + uid);
  let first = true;
  db.list(
    (list) => {
      monitor(list);
      if (first && list.length) {
        first = false;
        if (!token && last && links.has(last) && !tid) openTrip(last);
      }
    },
    (e) => msg(error(e)),
  );
  if (token) await invitation(token);
  await flush();
}
window.addEventListener("online", () => {
  status();
  flush();
});
window.addEventListener("offline", status);
setInterval(flush, 20000);
if ("serviceWorker" in navigator)
  navigator.serviceWorker.register("./sw.js").catch(() => {});
boot().catch((e) => {
  $("status").textContent = "接続を確認";
  msg(error(e));
});
