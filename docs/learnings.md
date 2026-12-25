# learnings — 踏んだ罠と対処

<!-- 書くのは「コードや git log から導出できないこと」だけ。
     形式は「症状 → 原因 → 対処（再発したらまず X を見る）」。日付は絶対日付。
     プロジェクト非依存のものには [harness候補] を付ける。harness-maintain が昇格を検討する。
     昇格先の優先順位: 検査スクリプト（check.sh）> スキル > AGENTS.core.md の文章 -->

## 2026-12-24 sandbox の preload で `require("app-mcp-bridge/contract")` が残る

- 症状: アプリの bundle に package の `require` が残り、sandbox の preload では読み込めない。
- 原因: electron-vite は `dependencies` を main と preload の bundle から外す。
- 対処 / 再発したら: `build.externalizeDeps.exclude` に `app-mcp-bridge` があるかを、main と preload の両方で見る（README の例の後の説明）。

## 2026-12-24 Publish の workflow だけが check:pack で落ちる

- 症状: 手元と CI は通るのに、Publish の `check:pack` が `object is not iterable` で落ちる。
- 原因: Publish は npm を最新に上げてから検査する。npm 12 は `npm pack --json` を配列ではなく、パッケージ名をキーにしたオブジェクトで返す。
- 対処 / 再発したら: 手元で `npx -y -p npm@latest -c 'npm run check:pack'` を回す。直した後の push ではバージョンが変わらず何も登録されないので、Actions の Publish を Run workflow で手動で動かす。

## 2026-12-25 sandbox 内でローカルソケットのテストが失敗する

- 症状: `npm run check` で複数のテストが失敗し、一部がタイムアウトする。
- 原因: sandbox が Unix ドメインソケットの `listen` を拒否していた。
- 再発したら: まず出力で `listen EPERM` を探す。該当すればローカルソケットの利用が許可された環境で同じ検査を再実行する。
