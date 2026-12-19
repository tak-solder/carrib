# carrib

Cloudflare Workers と Durable Objects で動く、リアルタイム 1 対 1 のブラウザゲームの試作です。

各プレイヤーは盤上の 3 つの小隊を動かします。小隊は中央付近に出てくる荷物を拾い、自陣まで運ぶと得点になります。壁を置いて相手に遠回りをさせることもできます。3 分たった時点で得点の多い方が勝ちです。人どうしの対戦では、片方だけが 15 秒続けて切断していると、そのプレイヤーの負けになります（`disconnectForfeitMs`）。両方とも切断している間は何も起きません。

まだ初期の試作で、ルールや数値は調整中です。

## 遊び方

1. ページを開いて **部屋を作る** を押します。
2. 同じ URL を別のタブで開くか、友だちに送ります。
3. 2 人がそろうと 5 秒のカウントダウンが始まります。その間に、各プレイヤーは自陣の行の中から小隊の開始マスを選びます。動かさなかった小隊は行の真ん中に置かれます。相手の配置は試合が始まるまで見えません。

操作（PC のみ）:

- 盤面はプレイヤーごとに回転して表示され、自分の陣地がいちばん下の行、相手の陣地がいちばん上の行になります。
- `1` / `2` / `3` を押すか、自分の小隊をクリックして選びます。
- カウントダウン中は、自陣の行のマスをクリックすると、選んでいる小隊をそこに置きます。置くたびに次の小隊が選ばれます。
- マスを左クリックすると、選んでいる小隊がそこへ向かいます。小隊は荷物のあるマスを通ると荷物を拾います。Shift を押しながらクリックすると、自分の別の小隊がいるマスにも向かわせられます。
- 格子の線から 0.2 マス以内で右クリックするか、`W` を押してから好きな場所を左クリックすると、壁を置けます。壁はポインターにいちばん近い格子の線に置かれ、ポインターの隣の境界をふさぎ、ポインターのある側の半分へ伸びます。置く場所は予告で表示されます。壁モードでないときは、右クリックが効く線の近くでだけ表示されます。
- 荷物を自陣の行まで運ぶと得点です。荷物を持った小隊を選んでいるときは、自陣のどのマスをクリックしてもそこへ向かいます。別の小隊がいるマスでもかまいません。

壁のルール:

- 壁はマスとマスの間の境界に置かれ、コリドールと同じく 2 マス分の長さです。小隊は壁を越えられません。
- 壁どうしは重ねたり交差させたりできません。端と端をつなげたり、T 字に突き当てたりするのはかまいません。
- 自陣の行に沿う壁は置けないので、小隊はいつでも自陣の行を歩けます。自陣の行とその隣の行の間に置く壁はかまいません。
- 小隊がちょうど通っている境界をふさぐ壁は置けません。壁の隣のマスにいる小隊や荷物は関係ありません。
- 盤面を行き来できない区域に分けてしまう壁は置けません。
- 各プレイヤーは壁 1 枚を持って始まり、15 秒ごとに 1 枚ずつ回復します。手持ちは最大 5 枚です。
- 壁は置いてから 30 秒で消えます（`wall.lifetimeMs`、`null` にすると消えません）。最後の 5 秒で薄くなっていきますが、消えるまでは見えています。
- 自陣の行にいる自分の小隊が多いほど、壁の回復が早くなります。3 つともいると最大の 2 倍の速さ（7.5 秒に 1 枚）になります。

## 開発

必要なもの: pnpm と Node.js。Node.js は 22 系なら 22.23 以降、24 系なら 24.22 以降、26 系なら 26.12 以降です（cf が対応している範囲）。Node 23、25、26.12 より前の 26 には対応していません。

Cloudflare の CLI である [cf](https://developers.cloudflare.com/cf/) を使います。設定は `cloudflare.config.ts` にあります。`cf build` と `cf dev` は [Vite](https://vite.dev/)（`vite.config.ts`）を動かします。Vite が `index.html` からブラウザ用のクライアントをまとめ、`@cloudflare/vite-plugin` が Worker をビルドします。

```sh
pnpm install
pnpm dev            # `cf dev`: Worker 込みの Vite 開発サーバー。変更すると再読み込み
pnpm test           # すべてのテスト（片方だけなら pnpm test:rules / pnpm test:worker）
pnpm typecheck
pnpm lint           # oxlint
pnpm format         # oxfmt（pnpm format:check は報告だけ）
pnpm build          # `cf build` で .cloudflare/output に出力
```

`cf dev` は Durable Objects をローカルで動かすので、Cloudflare のアカウントがなくても、`localhost:8787` を開いた 2 つのタブで対戦できます。

### テスト

- `test/*.test.ts` は、`src/shared` にある純粋なシミュレーションのルールのテストです。速く、ほかに何もいりません。
- `test/worker/` は `@cloudflare/vitest-plugin` を通して workerd の中で動きます。このプラグインは `cloudflare.config.ts` を読みます。テストは本物の Worker と `MatchRoom` Durable Object を呼び出し、WebSocket でやり取りします。

プルリクエストごとに、GitHub Actions（`.github/workflows/ci.yml`）で lint、フォーマットのチェック、型チェック、テスト、ビルドが走ります。

## デプロイ

デプロイは専用のワークフロー `.github/workflows/deploy.yml` で行います。`main` への push で CI のワークフローが成功すると、このワークフローが始まり、次のことをします。

1. CI がチェックしたコミットで `cf build` を実行する
2. `migrations/` にある D1 のマイグレーションを適用する（このフォルダに `.sql` ファイルがない間は飛ばす）
3. `cf deploy --prebuilt` を実行する

CI が失敗したときは何もデプロイされません。デプロイが始まる時点で `main` がもう先に進んでいたら、その古いコミットは飛ばすので、本番が前の版に戻ることはありません。

プルリクエストではデプロイは行われず、Cloudflare のシークレットも見えません。フォークからのプルリクエストも同じです。下のシークレットを登録するまでは、デプロイのジョブは警告を出して飛ばすだけです。

### 最初に 1 回だけ行う設定

1. Cloudflare の API トークンを作ります（Cloudflare のダッシュボード → My Profile → API Tokens）。Workers のデプロイは「Edit Cloudflare Workers」のテンプレートで足ります。マイグレーション用に **Account → D1 → Edit** を足してください。対象は自分のアカウントだけに絞ります。
2. GitHub のリポジトリ設定（Secrets and variables → Actions）で、リポジトリのシークレット `CLOUDFLARE_API_TOKEN` と `CLOUDFLARE_ACCOUNT_ID` を登録します。

### D1 を追加する

1. データベースを 1 回だけ作ります: `pnpm exec cf d1 create --name <name>`（`cf auth login` でサインインした状態で）。表示されるデータベース ID を控えておきます。
2. その ID をリポジトリの**変数** `D1_DATABASE_ID` として登録します（Secrets and variables → Actions → Variables）。
3. `cloudflare.config.ts` にバインディングを足します。たとえば `worker.env` の下に `DB: bindings.d1({ name: "<name>" })` を書きます。
4. `pnpm db:migration:new <what-it-does>` でマイグレーションを作ります。`migrations/0001_<what-it-does>.sql` が書き出されます。

次に `main` へ push したとき、新しいマイグレーションが、それを使うコードのデプロイより先に適用されます。

## ファイル構成

| パス                       | 中身                                                                                    |
| -------------------------- | --------------------------------------------------------------------------------------- |
| `src/shared/config.ts`     | 調整できるルールすべて（盤面の大きさ、速さ、壁の手持ち、試合時間）                      |
| `src/shared/game.ts`       | シミュレーション本体: `createMatch`、`applyCommand`、`step`                             |
| `src/shared/types.ts`      | ゲームの状態と、プレイヤーが送る `Command` 型                                           |
| `src/shared/protocol.ts`   | WebSocket のメッセージと入力の検証                                                      |
| `src/shared/ai.ts`         | AI 対戦相手の `Controller` インターフェースと、AI に判断を求めるドライバー              |
| `src/shared/bots/`         | 組み込みのボット（`simple.ts`: 荷物を取りに行き、相手を壁でふさぐルールベースのボット） |
| `src/worker/`              | Worker のエントリーポイントと `MatchRoom` Durable Object（部屋ごとに 1 つ）             |
| `src/worker/seats.ts`      | 各席に誰が座っているか（人か AI か）と、席を空けるタイミング                            |
| `src/worker/rate-limit.ts` | ソケットごとのメッセージ数の制限                                                        |
| `index.html`               | ページ本体。Vite が `src/client/` と一緒にまとめます                                    |
| `src/client/`              | ブラウザのクライアント（Canvas 2D）。`view.ts` が盤面を回して、自陣を下に向けます       |

正しい状態はサーバーが持ちます。ブラウザが送るのはコマンド（小隊をマスへ動かす `move`、マスに壁を置く `placeWall`）だけで、Durable Object がそれを検証し、シミュレーションを進めて、スナップショットを配信します。AI 対戦相手も同じコマンドを出します。席には人と AI のどちらでも座れ、部屋は試合を止めずに、難易度で決まる間隔（`src/shared/config.ts` の `aiDecisionIntervalMs`）で AI に判断を求めます。

## ボットと対戦する

まだボタンはありません。URL に `opponent=bot` を足して新しい部屋を開きます。たとえば `http://localhost:8787/?room=TEST1&opponent=bot` です。すぐにシンプルなボットとの試合が始まります。まだ誰もいない部屋でしか使えません。
