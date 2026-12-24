# .harness/checks.sh — このプロジェクトの検査一覧（seed: プロジェクトが編集する。harness update は触らない）
#
# 書式:  check [fast] [serial] [on "<パス…>"] [related "<コマンド>"] [rerun "<コマンド>"] "<表示名>" "<コマンド>"
#   fast を付けた検査は pre-commit（harness check --fast）でも走る。数秒で終わるものだけに付ける。
#   on "<パス…>" を付けた検査は、そのパスが変わったときだけ普段の harness check で回る（時間のかかる検査に付ける。
#   パスは広めに取る）。harness check --full では全部回る（計画の最終レビューの前とリリースの前に回す）。
#   related "<コマンド>" を付けた検査は、harness check --since <ref>（実装役がタスクごとに回す軽い検査）のとき、
#   本来のコマンドの代わりに「<コマンド> <変わったファイル…>」を回す。関係するテストだけを選べるツールに使う
#   （例: related "npx vitest related --run --passWithNoTests"、related "npx jest --findRelatedTests --passWithNoTests"）。
#   import をたどらない影響（文言・CSS・設定ファイル）は選べないので、それらのパスでも本来のコマンドが要るなら
#   --full（最終レビューの前とリリースの前）に任せるか、それらのパスを on に書いた related の無い検査を別に足す
#   （例: check on "package.json *.lock vite.config.ts src/**/*.css" "e2e (full)" "npx playwright test"。
#   import でつながらない変更では、タスクごとの検査でも全体を回す。related を書いた検査があってこの検査が無いと、
#   harness doctor が WARN を出す。要らないなら先頭に RELATED_FULL_CHECK=none）。消したファイルがあるときは本来のコマンドを回す。
#   fast と related を両方書いた検査は、pre-commit（--fast）ではステージしたファイルだけを渡して回す
#   （例: check fast related "npx prettier --check --ignore-unknown" "format" "npx prettier --check ."。
#   ステージしたファイルが無ければ飛ばす）。リポジトリ全体を見る整形・lint を、コミットのたびに全体へかけない。
#   並列に回すなら、このファイルの先頭（最初の check より前）に CHECK_JOBS=auto（または数）を書く。
#   push のたびに --full（全部）を通すことを求めるなら、先頭に PUSH_FULL_CHECK=always を書く（既定は求めない。2.8.0。
#   on を書いた検査があるときだけ効く。この clone だけなら git config harness.pushRequiresCheck true / false）。
#   Claude Code が、変えた内容で harness check を通さないまま終わろうとしたら差し戻すには、先頭に STOP_CHECK=always を
#   書く（2.17.0。既定は求めない。3 回で打ち切る。普段の harness check が数分以内で終わるプロジェクト向け）。
#   rerun "<コマンド>" を付けた検査は、harness check --task / --retry で落ちたときの回し直しにそのコマンドを使う
#   （2.11.0。既定は同じコマンドをもう一度）。1 回目の出力のファイルのパスが HARNESS_CHECK_FAILED_LOG に入るので、
#   落ちた spec だけを回し直せる（例: rerun "bash scripts/rerun-failed-e2e.sh"）。related で回した検査なら、渡した
#   ファイルが 1 行 1 つで HARNESS_CHECK_RELATED_FILES に入る（出力から spec を拾えないときに同じ範囲を回し直す。2.13.0）。
#   docs/tech-debt.md の「既知の失敗」を含む行に `<表示名>` を書いた検査は、回し直さずに「既知の失敗」と分類される
#   （返済済の行は除く）。1 つの検査に spec が多いときは「既知の失敗: `<表示名>` `<spec>` …」と後ろに対象を挙げる。
#   対象は HARNESS_CHECK_KNOWN_UNITS（1 行 1 つ）で rerun に渡るので、落ちたのが対象だけなら rerun を
#   exit "$HARNESS_CHECK_KNOWN_EXIT"（3）で終える。それで「既知の失敗」になる（rerun が無い検査には効かない）。
#   他の検査と同時に走らせられない検査（同じポート・固定の一時ファイル・同じ DB を使う）は
#   check serial "<表示名>" "<コマンド>" で登録する。既定は直列。
#   一時ファイルは固定のパス（/tmp/build.log など）に書かず、mktemp か作業ツリーの下に置く。git worktree で
#   並列に作業すると、別の作業ツリーの check と同じファイルを壊し合う（serial はその作業ツリーの中しか守らない）。
#
# 原則（品質の下限は保ったまま、最速・エージェントの token 最安にする手順は .agents/skills/check-tuning/SKILL.md）:
# - 各コマンドの失敗出力には「どう直すか」「どの doc を読むか」を含める。
# - 検査は「回避手段」も見る。テスト 0 件で green、除外リストへの追記、フラグ ON 設定の追加 など、
#   通すための抜け道を同じ検査で塞ぐ。エージェントの自己申告ではなく実行結果で判定するのが目的。
# - 機械で判定しきれない項目は自動 pass にせず「要確認」として人間に回す（例: 共有テーブルの変更、画面側のフラグ漏れ）。

# --- 例（SmartHR の 12 項目から。プロジェクトに合わせて書き換える） ---
# check fast "lint"                 "npm run lint"
# check fast "typecheck"            "npm run typecheck"
# check on "src/ test/" related "npx vitest related --run --passWithNoTests" "unit" "npx vitest run"
# check      "tests green (>0)"     "out=\$(npm test -- --json 2>&1); n=\$(echo \"\$out\" | jq .numTotalTests); [ \"\$n\" -gt 0 ] || { echo 'テストが 0 件。0 件で green は不合格。受け入れ条件をテストに落とす。'; exit 1; }"
# check      "flag OFF = baseline"  "bash scripts/check-flag-off-behavior.sh"        # フラグ ON 設定の追加も検知
# check      "changed files in scope" "bash scripts/check-allowed-paths.sh .harness/allowed-paths.txt"  # 許可パスの定義は 1 ファイルだけ
# check      "no new dep violations" "bash scripts/check-dependency-direction.sh"      # 除外リストへの追記も検知。docs/architecture.md の不変条件
# check      "TDD trace in commits"  "bash scripts/check-tdd-trace.sh"                 # test → impl の順にコミットがあるか
# check      "NEEDS HUMAN: shared tables" "git diff --name-only origin/main | grep -q '^db/schema' && { echo '要確認: 共有テーブルの変更あり。人間がレビュー。'; exit 1; } || true"

# --- app-mcp-bridge (npm run check, the build, and the package as a consumer gets it) ---
check fast related "npx prettier --check --ignore-unknown" "format" "npm run format:check"
check fast related "npx eslint --no-warn-ignored" "lint" "npm run lint"
check fast "typecheck" "npm run typecheck"
check "test" "npm test"
check on "src/ scripts/ examples/ package.json package-lock.json tsconfig*.json README.md" "build and check:pack" "npm run build && npm run check:pack"

check fast "docs index exists" "test -f docs/README.md || { echo 'docs/README.md が無い。docs の索引。agent-harness の docs-template/README.md から作る。'; exit 1; }"
# doctor は普段の check のたびに回る。プロセスの起動が遅い PC で重ければ、on ".harness/ .githooks/ .claude/ .agents/
# .codex/ AGENTS.md CLAUDE.md docs/roles/" を付けて、それらが変わったときだけ回すこともできる（--full では必ず回る）。
# ただし git の設定（hooksPath）など作業ツリーの外の問題に気付くのが --full まで遅れる。
check      "doctor: FAIL 0"    "bash .harness/bin/harness doctor || { echo 'doctor が FAIL を報告した。上の FAIL 行の「→」に従って直す。'; exit 1; }"
