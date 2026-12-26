# 契約を固定する前の 4 件（0.2.0 の候補）

- 日付: 2026-12-25
- 状態: 0.2.0 として公開済み（2026-12-26）。決定ログの R1〜R8 が本文より優先する
- 元: [tech-debt.md](../../tech-debt.md) の #3〜#6。render-riff と silverbox で使って分かった不足

## 目的

2 つのアプリが自前で補っているもの、または補えていないものをパッケージに入れ、その後で契約を固定する。

## 全体の決まり

- 足すだけにする。0.1.2 を使うアプリは、何も変えずに 0.2.0 へ上げられる。
- 機能ごとに別ファイルにし、既存のファイルには呼び出しと export だけを足す。class は使わず、データと関数で書く。
- `src/` は特定のアプリを知らない。
- 新しい動作はアプリが選んだときだけ働く。

## A. 書き込みの前提（#3）

問題: AI が見た後に、利用者が別の対象を開いたり編集したりすると、AI の書き込みが見ていないものに当たる。silverbox は `src/renderer/ai/revisions.ts` に自前で持ち、render-riff には無い。

`src/contract/revisions.ts`（画面でも main でも使えるので contract に置く）:

```ts
/** What the numbers are about, by the keys given, such as { photo: path, output: id }. */
type ApiSubject<Key extends string> = Readonly<Record<Key, string | null>>;

type ApiSeqReason<Key extends string> =
  | { reason: 'other'; key: Key } // the outermost key that differs
  | { reason: 'edited' | 'notThisRun' | 'tooOld' };

createApiRevisions(keys: readonly Key[], subject, base?: number): ApiRevisions<Key>;
apiSeq(r): number; // the present one
bumpApiRevision(r, subject): number; // the new one
apiSeqReason(r, seq): ApiSeqReason<Key> | null; // null: seq is the present one
createApiConflict(r, why: ApiSeqReason<Key>, message: string, data?): ApiError<'conflict'>;
```

- `keys` は外側から並べる。違うものが 2 つあれば外側を返す（写真も出力も違うなら写真）。
- 番号は今の `newSeqBase` と同じで、再読み込みの後の番号と混ざらない。切り替えは直近 200 回分を覚える（設定にはしない）。
- エラーコード `conflict` を `API_BASE_ERROR_CODES` に足す。JSON-RPC の番号は既定の -32000 のまま。
- `conflict` の `data` は平らな形にする: `reason`（文字列）、`other` のときだけ `key`、今の `seq`。アプリが渡す追加の項目は、この 3 つを上書きできない。
- `afterSeq` を持つ読み取りは、`apiSeqReason` の結果をアプリが読み分ける（`edited` は通す、など）。
- `seq` の確認から変更までに待つ処理を挟まないことは、アプリの責任として README に書く。

## B. 画面の印のための状態（#4）: 入れない

開閉は `setEndpointSwitch` の戻り値で、呼び出しはアプリの `dispatch` で分かる。足りないのは「最近」を測るタイマーだけで、使うのは 1 つのアプリだけなので、README に書き方の例を載せる。`hello` は数えない（MCP クライアントがツールの一覧を読むたびに届く）ことも書く。

## C. 引数の検査（#5）

問題: 受け口が調べるのは知らない名前だけで、必須・型・範囲はすべてのアプリが手で書いている。

`src/contract/params.ts`（画面でも使う）:

```ts
type ApiParamProblem = { path: (string | number)[]; message: string };
apiParamProblems(spec: Pick<ApiMethodSpec, 'params'>, params: unknown): ApiParamProblem[]; // all of them
unsupportedParamKeywords(spec): string[]; // where the schema uses a keyword that is not checked
```

- 使い方は 2 つ。`createApiRouter` に `checkParams: true` を渡すと、呼び出し先へ渡す前に断る。`invalid` の前にほかの理由（`busy`、`conflict`）を返したいアプリや、値の範囲が対象で変わるアプリは、処理の中で `apiParamProblems` を呼び、自分の問題と合わせて返す。
- 既定は今と同じで調べない。調べるのは `params` だけで、`result` は調べない。
- 調べるもの: `type`（配列も）、`enum`、`const`、`required`、`properties`、`additionalProperties`（false と schema）、`items`、`minimum` / `maximum`、`exclusiveMinimum` / `exclusiveMaximum`、`minLength` / `maxLength`、`minItems` / `maxItems`、`minProperties`、`oneOf`（ちょうど 1 つ）、`anyOf`。`type` や `properties` の無い枝（`{required: [...]}`）も同じ値に当てる。
- `integer` は `Number.isInteger`（1.0 は通る）。`number` は有限の値だけ。文字列の長さは Unicode のコードポイントで数える。
- 説明として扱い、調べないもの: `description`、`title`、`default`、`examples`、`format`、`$comment`。それ以外の知らないキーワードがあれば、`checkParams` のときは `createApiRouter` が例外を出す。
- 断り方は `invalid`。`data.path` に最初の問題の場所、`data.paramProblems` に全部。`problems` は両方のアプリが別の形で使っているので使わない。
- 今の「知らない引数」の断り方（文と `data.path`）は、`checkParams` が無いときは変えない。
- 引数が無い呼び出しと `null` は `{}` として調べ、処理には元の値を渡す。配列は `type: object` に合わないので断る。
- ajv は入れない。必要な範囲が狭く、アプリの main に入る依存を増やさないため。

## D. アプリが 2 つ動いているときの選択（#6）

問題: 同じアプリが 2 つ受け付けていると、フォルダで決まらないアプリではすべての呼び出しが断られ、AI の側からは選べない。

- `McpApp.chooseTool: true` のアプリにだけ、ツール `choose_app` を足す。引数は必須の `instance`（pid）だけ。動いている数に関係なく常に一覧に出す（クライアントが一覧を 1 回しか読まないことがある）。カタログのツール名と重なれば `createMcpServer` が例外を出す。
- 動いているアプリの一覧は、断る文に載せる（今と同じ）。文には `choose_app` の使い方も書く。
- `choose_app` は、選ばないと決まらないときだけ受ける。`--instance` があるとき、フォルダで決まるとき、1 つしか動いていないときは、どのアプリにつながるかを書いて断る。ただし一度選んだ後は選び直せる。
- 選択は pid と token で持つ。pid が再利用されても、受け口を開き直しても、別のものとして扱う。
- **選んだアプリが消えたら、選び直すまで断り続ける**。1 つだけ残っていても自動ではつながない。選び直しは残りが 1 つでもできる。
- 選んだ時点で進行中の接続があれば捨てる。前の接続は閉じる。書き込みの途中なら今の `connectionLost` と同じ扱いになる。
- annotations は `readOnlyHint: false`、`destructiveHint: false`、`openWorldHint: false`。選んだ後にツールの一覧が変わりうるので、`listChanged` の通知を出す。
- 選択は MCP サーバーの process ごと。同じ process を複数の会話が共有すると、選択も共有される。そのため、README で `chooseTool` は書き込みに `seq` の前提（A）を持つアプリに勧める。
- `McpConnection` に足すものは任意の項目にし、自前の接続を書くアプリを壊さない。
- 起動情報に任意の `label`（文字列）を足し、一覧に出す。開いたときに 1 回だけ書かれるので、変わらない値に限ると書く。文字列でなければ `label` だけを無視する。フォルダのパスを入れないことも書く。

## 受け入れ条件

- 0.1.2 の公開 API の型と動作が変わらない（今のテストが期待値を変えずに通る）。
- A: silverbox の `revisions.test.ts` と同じ場面が、このパッケージのテストで通る。
- C: 対応していないキーワードのある schema は起動時に分かる。問題が複数あれば全部返る。
- D: アプリを 2 つ動かし、選ぶ前は断られ、選んだ方だけに書き込まれ、選んだ方が終了した後は何度呼んでも残りの 1 つへ書き込まれないことを、実際の socket で確かめる。
- README に A〜D の使い方を足し、例が型検査を通る。

## 作業の分け方

| 作業                          | ファイル                                                                      | 前提     |
| ----------------------------- | ----------------------------------------------------------------------------- | -------- |
| CN1（A、C、B の README の例） | `src/contract/revisions.ts`、`params.ts`、`contract.ts`、`src/host/router.ts` | レビュー |
| CN2（D）                      | `src/mcp/`、`src/host/discovery.ts`、`open-endpoint.ts`                       | レビュー |

README、CHANGELOG、`index.ts` は 両方が触るので、それぞれは自分の節だけを足し、取り込むときに合わせる。

## 決定ログ

- 2026-12-25: 下書き r1。
- 2026-12-25: r2。Fable が silverbox と render-riff の実コードと照合した。B は入れないことにした。D は、選んだアプリが消えた後に残りの 1 つへ自動でつながる穴を塞ぎ、一覧と選択を分けた。C は `params` だけを調べ、`data.paramProblems` で返す。A は `data` を平らな形にし、`limit` を削った。
- 落選: 選択をフォルダのパスでも持つ（フォルダで見分けられるアプリでは、そもそも選ばなくてよい）。選択を失ったら自動の規則に戻す（見ていないアプリへ書き込む）。
- 2026-12-25: CN1、CN2 と接続のテストを取り込んだ（`3d77bca`、`harness check --full` は 7 件通過）。
- 2026-12-25: 最終レビュー 2 件（正しさと安全、使う側から見た API）の後の変更。上の設計より、ここの決定が優先する。
  - R1 **`seq` の最初の番号に乱数を足す**。起動時刻だけでは、ほぼ同時に起動した 2 つのアプリで番号が一致し、読んでいないアプリへの書き込みが通った（実測）。`createApiRevisions` の既定の base を `newSeqBase()` + `SEQ_SPAN` の半分未満の乱数にする。`newSeqBase` は変えない。
  - R2 **`conflict` の `data` から今の `seq` を外す**。読み直さずにその番号で書けてしまう。`data` は `reason` と `key` だけ。文で読み直しを求める。
  - R3 `chooseTool` のアプリで一度も選んでいないとき、自動でつながる先が前と別の起動（pid と token）に替わったら、その要求を 1 回断り、読み直しを求める。次の要求からは新しい方へ届く。`chooseTool` の無いアプリは今のまま。
  - R4 `chooseTool` の断り方のコードを `noInstance` と分ける。複数動いていて決まらないとき、選んだアプリが消えたとき、R3 のとき: `chooseApp`。1 つも動いていないとき: `noInstance` のまま。
  - R5 `choose_app` の `invalid` にも、動いているアプリの一覧と「整数で渡す」を書く。1 つも無いときは、起動した後に同じ呼び出しをすると一覧が出ると書く。説明に、利用者が切り替えを頼んだときにも使うと書く。
  - R6 `chooseTool` のとき、接続に `pin` が無ければ `createMcpServer` が例外を出す。
  - R7 `maxItems` を超えた配列は要素を調べない。`enum` / `const` の照合は、値の全部のキーを候補の数だけ列挙しない。
  - R8 README: 書き込みの例に、登録の行、schema の `seq`、`checkParams` で cast が安全になることを足す。理由ごとの文、MCP サーバーの process にも同じ `env.dir` が要ること、`label` の例、エラーコードの表。CHANGELOG に、コードを網羅する型は `conflict` を足す必要があると書く。
- 2026-12-25: R1〜R8 を実装した。決定の文に無かった点:
  - `createApiConflict` の引数から `r` を外した。`data` に今の `seq` を入れなくなり、使わないため。
  - 選んだアプリが消え、ほかに 1 つも動いていないときは `noInstance`（先にアプリの起動が要る）。ほかに動いていれば `chooseApp`。動いていない pid を渡した `choose_app` は一覧つきの `invalid`。
  - `McpConnection.chooseApp` は、クライアントが送った値をそのまま受け取る（一覧を出せるのは接続の側だけ）。`pin` は任意の `signal` を受け取る。取り消された要求の答えはクライアントに届かないので、R3 の「1 回断った」に数えない。
- 2026-12-25: 0.2.0 とした（`467f652` で `harness check --full` は 7 件通過）。配布物を入れたアプリ 2 つを別々の process で同時に起動し、片方で読んだ `seq` がもう片方で断られることを 3 回確かめた。
