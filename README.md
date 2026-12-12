# みんなの精算帳
旅行ごとに支出と送金を分けて管理する、日本円専用の精算帳。静的サイトを GitHub Pages、認証と同期を専用 Firebase プロジェクトで運用する。

## 公開先
[みんなの精算帳を開く](https://mamemoyashi-tech.github.io/minna-seisan/)

本番の Firebase プロジェクト ID は `minna-seisan`。`main` への push で GitHub Actions がテスト・ビルド後に Pages を更新する。以下の初回公開手順は別環境に再構築する際の手順。

## 設計
ふたり家計簿の 179984a にある index.html、app.js、manifest を調査。セージ色（背景 #F7F9F3）、カード、金額を大きく見せる入力、Firebase の匿名認証・スナップショット購読、PWA 構成を踏襲。家計簿の接続先・保存キー・アイコンは使用しない。

- trips/{id} に旅行名、期間、幹事 UID、参加者 ID と名前の対応表、アーカイブ状態、金銭記録の改訂番号を保持。
- trips/{id}/expenses と payments に支出、送金を各1件1文書で保存。支出には確定した負担者 ID 群を保存。送金取消は履歴に残す。
- users/{uid}/trips/{id} は端末の認証と旅行内の本人 ID の対応兼一覧。幹事が参加者別に個別送付する招待は invites/{乱数}。旅行の共通 URL だけで名乗って参加することはできない。
- 取引は改訂番号による競合検出を使用。精算時にはサーバーから取得した明細と改訂番号の整合を確認。オフラインの新規支出は端末別・利用者別の待ち行列から同一 ID で再送。

## 公開手順（初回）
1. Node.js 22 以降、Git、GitHub CLI を用意する。開発・ルール試験には Java 21 も使う。ZIP の場合は展開し、minna-seisan ディレクトリで作業する。付属の history.bundle から履歴付きにするには、別ディレクトリで `git clone -b main /絶対パス/history.bundle minna-seisan-release` を実行し、新しい作業先に移る。その場合は `git remote remove origin` でローカルの bundle 向け参照を外す。
2. [Firebase Console](https://console.firebase.google.com/) で新しいプロジェクトを作成する。Analytics は任意。Authentication → ログイン方法 → 匿名を有効化。Firestore Database → データベースの作成 → Standard・本番モード、データベース ID は (default)。利用者に適した地域を選ぶ。匿名ユーザー自動削除は無効のまま運用する。
3. プロジェクト設定からウェブアプリを登録。表示された firebaseConfig オブジェクトを `public/firebase-config.js` の `export default null;` の null と置換。Firebase のクライアント用 Web 設定だけを使う。
4. 次を実行する。PROJECT_ID は新しいプロジェクトの実際の ID に置換。既存家計簿と異なることを確認する。

```sh
npm ci
node scripts/check-config.js
npm test
npm run build
npx firebase login
npx firebase deploy --only firestore:rules --project PROJECT_ID
```

5. [GitHub](https://github.com/new) に新規の公開リポジトリ minna-seisan を作る。GitHub CLI で行う場合は以下を使える。履歴のない展開先なら先に `git init -b main`。bundle から clone した場合は手順1のとおり origin を外す。既存リポジトリ内から実行しない。

```sh
gh auth login
git add .
git commit -m "Configure dedicated Firebase project"
gh repo create mamemoyashi-tech/minna-seisan --public --source=. --remote=origin
gh api --method POST repos/mamemoyashi-tech/minna-seisan/pages -f build_type=workflow
git push -u origin main
```

Pages 有効化時に空リポジトリのエラーが出た場合は main を先に push し、Settings → Pages → Source を GitHub Actions に変更し、Actions の Publish settlement app を再実行する。Firebase Authentication の設定 → 承認済みドメインに mamemoyashi-tech.github.io を追加。Actions のデプロイ完了画面に表示される URL を開く。2台で新しい旅行に参加し、一方の支出が他方に表示されることを本番確認する。

## 旅行での使い方
1. 幹事が「新しい旅行を作成」で旅行名と名前を1人1行で入力。最初の名前が幹事。入力した行数で人数が決まる。
2. 「設定」で各人の「個別招待リンク」を本人との LINE トークに送る。受け取った人は普段使う Safari または Chrome で開き、名前を確認して参加する。招待は7日間有効。最初に受け取って使用した端末を本人とみなすため、グループへの一括投稿を避ける。同じブラウザで再訪すると自動接続する。iPhone は共有メニュー、Android はブラウザメニューからホーム画面に追加できる。ブラウザのデータ消去や機種変更では匿名本人情報を失う。
3. 「支出登録」で金額・内容を入力。初期値は当日、支払者本人、費目は食費、負担者は全員。例として、AがBのために3,000円払った場合は支払者Aを選び、「全員解除」後にBだけを選ぶ。
4. 「明細・集計」で費目別の円グラフと個人別集計を確認。明細の修正・削除は共同編集。「精算」では現実の送金を終えた後で「送金済みにする」を押す。取消操作は送金記録だけを取り消す。LINE には「精算結果をコピー」、Excel には用途別の CSV（UTF-8 BOM付き）を使う。
5. 帰宅後に「設定」からアーカイブすれば「過去の旅行」に移る。幹事が解除するまで閲覧専用。未送信の端末がないことを全員で確認してから行う。

## 精算の計算方法
各支出を指定された負担者数で整数除算し、余った1円を不変の参加者IDの辞書順に1人ずつ配る。参加者の追加・改名で過去の配分は動かない。各人の未精算残高＝支払額－負担額＋実送金額－実受取額。正なら受取、負なら支払。全員の残高合計は0。取消済み送金と削除済み支出は計算から除く。

残高が0でない人数を n とする。n ≤ 14 では部分集合 DP で合計0の互いに素なグループを最大数 g 個に分ける。送金グラフの連結成分は必ず合計0で、k人を接続するのに少なくともk−1本必要。各グループをk−1回以下で精算できるので、総回数 n−g が最少。計算量 O(n × 2ⁿ)。15人以上は支払側・受取側を残高の絶対値で並べて突き合わせる（O(n log n)、最大 n−1 回、最少保証なし）。

## 保守・復旧
- src/core.js は精算・CSV、src/store.js は本人確認・DBアクセス・再送、src/app.js は画面。public はそのまま配信できる静的成果物。ソース変更後は npm run build。配信ファイル変更時は sw.js のキャッシュ版を更新する。
- 認証 UID は本人の端末に保存。アプリ内の参加者 ID は別に管理。幹事だけが招待・旅行情報を編集できる。参加済みの人は共同で明細・送金を扱える。自動接続できないときは、参加時と同じブラウザ・同じプロファイルで開く。本人確認後の機種変更による席の再割当は管理者作業。Firestore 管理者は元データの退避後に該当席の seats 文書と旧 UID の対応文書を一緒に削除し、同じ参加者 ID で再招待する。幹事の移管には owner UID の更新も必要。
- 新規支出は送信前にブラウザへ保存し、通信復旧・再訪・20秒ごとの再試行で送信する。保留中は集計外。新規旅行・招待・修正・削除・送金はオンラインで行う。同一支出の更新が競合した場合は画面を確認してやり直す。
- 人数のアプリ固定上限は設けていない。名簿を1文書に保持するため Firestore の文書サイズ上限の影響を受ける。大人数・大規模明細へ拡張するときは名簿の分割と集計の段階読み込みを検討する。利用量は参加端末数、表示した旅行の記録数、書き込み頻度で変わる。費用と読み書き回数は専用プロジェクトで管理する。
- 招待リンクは秘密情報として扱う。秘密鍵やサービスアカウント JSON は不要。利用者の全旅行を公開するルールは使わない。
- ローカル開発は `npm ci && npm run build`、1つの端末で `npm run emulators`、別の端末で `python -m http.server 4173 --bind 127.0.0.1 --directory public` を起動し http://127.0.0.1:4173/ を開く。配布時の null 設定とループバックホストの組合せだけがエミュレーターを使う。本番設定済みの開発コピーは事前に設定を null に戻す。
- ルールと同期のテストは `npm run test:rules`。ブラウザーの再現テストは Python の playwright、Chromium を用意して `npx firebase emulators:exec --only auth,firestore --project demo-minna-seisan "python tests/browser.py"`。任意の Chromium 実行ファイルを CHROMIUM_PATH で指定できる。
