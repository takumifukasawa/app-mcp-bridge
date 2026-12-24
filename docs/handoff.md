# handoff — 現在地

最終更新: 2026-12-25

## いま何をしているか（1〜3 行）

0.1.1 を npm に公開し、silverbox が使い始めた。render-riff は 0.1.0 を使っている。silverbox が自前で補った点を 0.1.2 に入れた。

## 状態

| 項目                                     | 状態                                                        | 出典                         |
| ---------------------------------------- | ----------------------------------------------------------- | ---------------------------- |
| render-riff での利用                     | 載せ替え済み                                                | render-riff の決定 0047      |
| 0.1.1（画像の結果で JPEG）               | npm に公開済み（2026-12-24）                                | `npm view app-mcp-bridge`    |
| 0.1.2（設定でオン・オフする受け口）      | `main` に取り込み済み。公開は CI の登録とユーザーの承認の後 | `npm view app-mcp-bridge`    |
| CI からの承認待ちの公開                  | 0.1.1 で確認済み                                            | [releasing.md](releasing.md) |
| Windows、Claude Desktop の画面からの操作 | 未確認                                                      |                              |

## NEXT（依存順。順序制約があれば明記）

1. 0.1.2 を公開する（[releasing.md](releasing.md)）
2. [tech-debt.md](tech-debt.md) の「契約を固定する前に決める」項目を決め、契約を固定する。全体の計画は render-riff の `docs/plans/active/shared-ai-access.md`

## 未確定事項（人間の判断待ち）

- Electron の配線（IPC の channel、送信元の確認、終了時の片付け）の補助関数を入れるか。silverbox に組み込むときに決める。
