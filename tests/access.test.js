import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  initializeTestEnvironment,
  assertFails,
} from "@firebase/rules-unit-testing";
import {
  increment,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  collection,
  writeBatch,
  runTransaction,
  serverTimestamp,
  Timestamp,
  onSnapshot,
} from "firebase/firestore";
let env, admin, bob, out;
const projectId = "demo-minna-seisan";
before(async () => {
  env = await initializeTestEnvironment({
    projectId,
    firestore: {
      host: "127.0.0.1",
      port: 8080,
      rules: readFileSync("firestore.rules", "utf8"),
    },
  });
  admin = env.authenticatedContext("host").firestore();
  bob = env.authenticatedContext("bob").firestore();
  out = env.authenticatedContext("outsider").firestore();
});
after(async () => await env.cleanup());
const tid = crypto.randomUUID(),
  key = crypto.randomUUID();
const trip = (db, t = tid) => doc(db, "trips", t);
const seat = (db, u, t = tid) => doc(trip(db, t), "seats", u);
const membership = (db, u, t = tid) => doc(db, "users", u, "trips", t);
const invite = (db) => doc(db, "invites", key);
async function create(t) {
  const b = writeBatch(admin);
  b.set(trip(admin, t), {
    name: "旅行",
    start: "",
    end: "",
    owner: "host",
    names: { a: "幹事", b: "同行者" },
    archived: false,
    rev: 0,
  });
  b.set(seat(admin, "a", t), { uid: "host" });
  b.set(membership(admin, "host", t), { pid: "a" });
  await b.commit();
}
async function spend(db, pid, k, amount) {
  const r = doc(trip(db), "expenses", k);
  await runTransaction(db, async (tx) => {
    const m = await tx.get(trip(db)),
      old = await tx.get(r);
    if (old.exists()) return;
    tx.set(r, {
      payer: pid,
      targets: ["a", "b"],
      amount,
      category: "食費",
      date: "2026-12-12",
      detail: "食事",
      memo: "",
      author: pid,
      created: serverTimestamp(),
      updated: serverTimestamp(),
      deleted: false,
      version: 1,
    });
    tx.update(trip(db), { rev: increment(1) });
  });
}
test("独立した旅行、個別招待、再使用拒否、並行入力、改名、アーカイブ", async () => {
  await create(tid);
  const other = crypto.randomUUID();
  await create(other);
  await assertFails(getDoc(trip(out)));
  await assertFails(getDocs(collection(trip(out), "expenses")));
  await assertFails(setDoc(membership(out, "outsider"), { pid: "a", key }));
  await setDoc(invite(admin), {
    trip: tid,
    pid: "b",
    name: "同行者",
    title: "旅行",
    until: Timestamp.fromMillis(Date.now() + 60000),
  });
  await assertFails(getDocs(collection(out, "invites")));
  const claim = (db, u) => {
    const b = writeBatch(db);
    b.set(membership(db, u), { pid: "b", key });
    b.set(seat(db, "b"), { uid: u });
    b.delete(invite(db));
    return b.commit();
  };
  await claim(bob, "bob");
  await assertFails(claim(out, "outsider"));
  await assertFails(getDoc(trip(bob, other)));
  const seen = new Promise((resolve, reject) => {
    const stop = onSnapshot(
      collection(trip(bob), "expenses"),
      (s) => {
        if (s.size === 2) {
          stop();
          resolve();
        }
      },
      reject,
    );
  });
  await Promise.all([
    spend(admin, "a", "one", 1001),
    spend(bob, "b", "two", 2000),
  ]);
  await seen;
  await spend(admin, "a", "one", 1001);
  assert.equal((await getDoc(trip(admin))).data().rev, 2);
  await updateDoc(trip(admin), {
    names: { a: "改名", b: "同行者", c: "追加" },
  });
  assert.deepEqual(
    (await getDoc(doc(trip(admin), "expenses", "one"))).data().targets,
    ["a", "b"],
  );
  await assertFails(
    updateDoc(trip(bob), { names: { a: "偽名", b: "同行者", c: "追加" } }),
  );
  await updateDoc(trip(admin), { archived: true });
  await assertFails(spend(bob, "b", "three", 99));
  assert.equal((await getDocs(collection(trip(bob), "expenses"))).size, 2);
});
