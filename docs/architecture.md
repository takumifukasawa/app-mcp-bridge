# architecture — 境界と不変条件

## 全体の地図

| 入口                                         | 動く場所                              | 中身                                                                          |
| -------------------------------------------- | ------------------------------------- | ----------------------------------------------------------------------------- |
| `app-mcp-bridge/contract`（`src/contract/`） | どこでも                              | メソッドの宣言（`traits`、schema）、エラーコード、呼び出しと返事の形          |
| `app-mcp-bridge/host`（`src/host/`）         | アプリの main process                 | 振り分けと拒否の判定、socket と token、起動情報のファイル、ウィンドウとの接続 |
| `app-mcp-bridge/window`（`src/window/`）     | アプリの画面                          | ウィンドウ側の処理の登録                                                      |
| `app-mcp-bridge/mcp`（`src/mcp/`）           | AI クライアントが起動する別の process | 起動中のアプリを探してつなぎ、メソッドを MCP のツールにする                   |

呼び出しの流れ: AI クライアント → `mcp` → socket → `host` → main の処理、またはウィンドウの処理。

## 依存の向き

`host` → `contract`、`window` → `contract`、`mcp` → `host`（起動情報の読み取り）と `contract`。逆向きと、`window` から Node への依存は無い。

## 不変条件と強制手段

| 不変条件                                          | 強制手段                                                                      | 状態   |
| ------------------------------------------------- | ----------------------------------------------------------------------------- | ------ |
| 入口ごとに読んでよいもの（MCP SDK は `mcp` だけ） | `test/boundary.test.ts`                                                       | 強制済 |
| `src/` は特定のアプリを知らない                   | `test/boundary.test.ts`                                                       | 強制済 |
| README の例が実際に型検査を通り、動く             | `examples/one-window/example.test.ts`、`npm run check:pack`                   | 強制済 |
| 違うバージョンのアプリと MCP サーバーがつながる   | `test/version-compat.test.ts`（公開済みのバージョンと今の `src/` を両方向で） | 強制済 |

## 意図的に許している自由

上の不変条件を守る限り、`src/` の各フォルダの中の分け方は縛らない。
