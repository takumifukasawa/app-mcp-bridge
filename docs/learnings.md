# learnings — 踏んだ罠と対処

<!-- 書くのは「コードや git log から導出できないこと」だけ。
     形式は「症状 → 原因 → 対処（再発したらまず X を見る）」。日付は絶対日付。
     プロジェクト非依存のものには [harness候補] を付ける。harness-maintain が昇格を検討する。
     昇格先の優先順位: 検査スクリプト（check.sh）> スキル > AGENTS.core.md の文章 -->

## 2026-12-24 sandbox の preload で `require("app-mcp-bridge/contract")` が残る

- 症状: アプリの bundle に package の `require` が残り、sandbox の preload では読み込めない。
- 原因: electron-vite は `dependencies` を main と preload の bundle から外す。
- 対処 / 再発したら: `build.externalizeDeps.exclude` に `app-mcp-bridge` があるかを、main と preload の両方で見る（README の例の後の説明）。
