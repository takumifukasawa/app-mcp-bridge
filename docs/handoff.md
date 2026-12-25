# handoff — 現在地

最終更新: 2026-12-25

## いま何をしているか（1〜3 行）

設定から受け口をオン・オフできる 0.1.2 を npm に公開済み。silverbox は 0.1.1 から利用を開始した。

## 状態

| 項目                                     | 状態                                      | 出典                                       |
| ---------------------------------------- | ----------------------------------------- | ------------------------------------------ |
| render-riff での利用                     | 切り替え済み（決定 0047）。0.1.0 を利用中 | render-riff の package-lock.json           |
| 0.1.1（画像の結果で JPEG）               | npm に公開済み（2026-12-24）              | `npm view app-mcp-bridge`                  |
| 0.1.2（設定でオン・オフする受け口）      | npm の `latest`（2026-12-25 確認）        | `npm view app-mcp-bridge dist-tags.latest` |
| CI からの承認待ちの公開                  | 0.1.1 で確認済み                          | [releasing.md](releasing.md)               |
| Windows、Claude Desktop の画面からの操作 | 未確認                                    |                                            |

## NEXT（依存順。順序制約があれば明記）

1. **契約を固定する前の判断** [tech-debt.md](tech-debt.md) の「契約を固定する前に決める」項目を決め、契約を固定する。全体の計画は render-riff の `docs/plans/active/shared-ai-access.md`

## 未確定事項（人間の判断待ち）

- Electron の配線（IPC の channel、送信元の確認、終了時の片付け）の補助関数を入れるか。silverbox に組み込むときに決める。
