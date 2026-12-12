import config from "../public/firebase-config.js";
if (
  !config ||
  ["futari-kakeibo-4c32c", "demo-minna-seisan"].includes(config.projectId) ||
  !["projectId", "apiKey", "authDomain", "appId"].every(
    (k) => typeof config[k] === "string" && config[k].trim(),
  )
) {
  throw Error(
    "public/firebase-config.js に専用プロジェクトの Web アプリ設定を記入してください。",
  );
}
