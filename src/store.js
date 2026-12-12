import { initializeApp } from "firebase/app";
import { getAuth, signInAnonymously, connectAuthEmulator } from "firebase/auth";
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  connectFirestoreEmulator,
  increment,
  collection,
  doc,
  getDocFromServer,
  getDocsFromServer,
  writeBatch,
  runTransaction,
  onSnapshot,
  serverTimestamp,
  Timestamp,
  setDoc,
} from "firebase/firestore";
import { calculate } from "./core.js";
let db, uid;
export const id = () => crypto.randomUUID();
const ref = (...path) => doc(db, ...path);
const trip = (t) => ref("trips", t);
const link = (t) => ref("users", uid, "trips", t);
const entry = (t, kind, key) => ref("trips", t, kind, key);
const changed = () =>
  Error("別の端末で変更されました。最新の内容を確認してください。");
const unpack = (s) => s.docs.map((d) => ({ ...d.data(), id: d.id }));
export async function connect() {
  const path = "./firebase-config.js";
  let config = (await import(path)).default;
  const local =
    ["localhost", "127.0.0.1"].includes(location.hostname) && !config;
  if (local)
    config = {
      projectId: "demo-minna-seisan",
      apiKey: "demo-key",
      appId: "demo-app",
    };
  if (!config?.projectId || config.projectId === "futari-kakeibo-4c32c")
    throw Error(
      "専用の Firebase 接続設定が必要です。README の公開手順を確認してください。",
    );
  const app = initializeApp(config, "minna-seisan-v1");
  db = initializeFirestore(app, {
    localCache: persistentLocalCache({
      tabManager: persistentMultipleTabManager(),
    }),
    experimentalAutoDetectLongPolling: true,
  });
  const auth = getAuth(app);
  if (local) {
    connectAuthEmulator(auth, "http://127.0.0.1:9099", {
      disableWarnings: true,
    });
    connectFirestoreEmulator(db, "127.0.0.1", 8080);
  }
  await auth.authStateReady();
  uid = (auth.currentUser || (await signInAnonymously(auth)).user).uid;
  return uid;
}
export function list(next, fail) {
  return onSnapshot(
    collection(db, "users", uid, "trips"),
    { includeMetadataChanges: true },
    (s) => {
      if (!s.metadata.hasPendingWrites) next(unpack(s));
    },
    fail,
  );
}
export function watchTrip(t, next, fail) {
  return onSnapshot(
    trip(t),
    { includeMetadataChanges: true },
    (s) => s.exists() && next(s.data(), s.metadata.fromCache),
    fail,
  );
}
export function watchRows(t, kind, next, fail) {
  return onSnapshot(
    collection(db, "trips", t, kind),
    { includeMetadataChanges: true },
    (s) => next(unpack(s), s.metadata.fromCache),
    fail,
  );
}
export async function createTrip(info, people) {
  const t = id(),
    names = Object.fromEntries(people.map((n) => [id(), n])),
    pid = Object.keys(names)[0];
  const b = writeBatch(db);
  b.set(trip(t), { ...info, names, owner: uid, archived: false, rev: 0 });
  b.set(link(t), { pid });
  b.set(entry(t, "seats", pid), { uid });
  await b.commit();
  return t;
}
export async function settings(t, expected, patch) {
  await runTransaction(db, async (tx) => {
    const current = (await tx.get(trip(t))).data();
    for (const key of Object.keys(patch))
      if (
        key === "names"
          ? Object.keys(current.names).length !==
              Object.keys(expected.names).length ||
            Object.entries(expected.names).some(
              ([id, name]) => current.names[id] !== name,
            )
          : current[key] !== expected[key]
      )
        throw changed();
    tx.update(trip(t), patch);
  });
}
export async function invite(t, pid) {
  const k = id() + id(),
    data = (await getDocFromServer(trip(t))).data();
  await setDoc(ref("invites", k), {
    trip: t,
    pid,
    name: data.names[pid],
    title: data.name,
    until: Timestamp.fromMillis(Date.now() + 7 * 86400000),
  });
  return k;
}
export async function inspect(k) {
  if (!/^[a-f0-9-]{72}$/.test(k)) throw Error("招待コードを確認してください。");
  return (await getDocFromServer(ref("invites", k))).data();
}
export async function join(k, i) {
  const b = writeBatch(db);
  b.set(link(i.trip), { pid: i.pid, key: k });
  b.set(entry(i.trip, "seats", i.pid), { uid });
  b.delete(ref("invites", k));
  await b.commit();
  return i.trip;
}
function queueKey(t, k) {
  return "minna-seisan:v1:" + uid + ":" + t + ":" + k;
}
export function pending() {
  const prefix = "minna-seisan:v1:" + uid + ":";
  return Object.keys(localStorage)
    .filter((k) => k.startsWith(prefix))
    .map((k) => JSON.parse(localStorage.getItem(k)))
    .filter(Boolean);
}
export function enqueue(t, data) {
  const k = id();
  localStorage.setItem(queueKey(t, k), JSON.stringify({ t, k, data }));
  return k;
}
export function forget(t, k) {
  localStorage.removeItem(queueKey(t, k));
}
export async function saveExpense(t, k, data, version = 0) {
  await runTransaction(db, async (tx) => {
    const target = entry(t, "expenses", k),
      snapshot = await tx.get(target),
      meta = (await tx.get(trip(t))).data();
    if (!version && snapshot.exists()) return;
    if (meta.archived) throw Error("アーカイブ中のため送信できません。");
    if (
      version &&
      (!snapshot.exists() ||
        snapshot.data().version !== version ||
        snapshot.data().deleted)
    )
      throw changed();
    const stamp = serverTimestamp();
    tx.set(target, {
      ...data,
      created: version ? snapshot.data().created : stamp,
      author: version ? snapshot.data().author : data.author,
      version: version + 1,
      updated: stamp,
    });
    tx.update(trip(t), { rev: increment(1) });
  });
}
export async function pay(t, request, author) {
  const meta = (await getDocFromServer(trip(t))).data();
  const [es, ps] = await Promise.all(
    ["expenses", "payments"].map((kind) =>
      getDocsFromServer(collection(db, "trips", t, kind)),
    ),
  );
  const { plan } = calculate(
    meta.names,
    unpack(es).filter((x) => !x.deleted),
    unpack(ps),
  );
  if (
    !plan.some(
      (p) =>
        p.from === request.from &&
        p.to === request.to &&
        p.amount === request.amount,
    )
  )
    throw changed();
  const target = entry(t, "payments", id());
  await runTransaction(db, async (tx) => {
    const current = (await tx.get(trip(t))).data();
    if (current.rev !== meta.rev || current.archived) throw changed();
    tx.set(target, {
      ...request,
      author,
      created: serverTimestamp(),
      cancelled: false,
    });
    tx.update(trip(t), { rev: increment(1) });
  });
}
export async function undo(t, k, author) {
  await runTransaction(db, async (tx) => {
    const target = entry(t, "payments", k),
      p = (await tx.get(target)).data(),
      meta = (await tx.get(trip(t))).data();
    if (p.cancelled || meta.archived) throw changed();
    tx.update(target, {
      cancelled: true,
      cancelledAt: serverTimestamp(),
      cancelledBy: author,
    });
    tx.update(trip(t), { rev: increment(1) });
  });
}
