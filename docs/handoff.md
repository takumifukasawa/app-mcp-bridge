# handoff — 現在地

最終更新: 2026-12-25

## いま何をしているか（1〜3 行）

0.1.2 まで npm に公開した。契約を固定する前の不足を 0.2.0 に入れた。render-riff は 0.1.0、silverbox は 0.1.2 への載せ替え中。

## 状態

| 項目                                              | 状態                                                     | 出典                                       |
| ------------------------------------------------- | -------------------------------------------------------- | ------------------------------------------ |
| render-riff での利用                              | 切り替え済み（決定 0047）。0.1.0 を利用中                | render-riff の package-lock.json           |
| 0.1.1（画像の結果で JPEG）                        | npm に公開済み（2026-12-24）                             | `npm view app-mcp-bridge`                  |
| 0.1.2（設定でオン・オフする受け口）               | npm に公開済み（2026-12-25）                             | `npm view app-mcp-bridge dist-tags.latest` |
| 0.2.0（書き込みの前提、引数の検査、アプリの選択） | 実装と検査が済んだ。公開は CI の登録とユーザーの承認の後 | [計画](plans/completed/contract-next.md)   |
| CI からの承認待ちの公開                           | 0.1.1 で確認済み                                         | [releasing.md](releasing.md)               |
| Windows、Claude Desktop の画面からの操作          | 未確認                                                   |                                            |

## NEXT（依存順。順序制約があれば明記）

1. 0.2.0 を公開する（[releasing.md](releasing.md)）。公開後に `test/version-compat.test.ts` へ 0.2.0 を足す
2. render-riff と silverbox で 0.2.0 を使い、問題が無ければ契約を固定する（1.0.0）。全体の計画は render-riff の `docs/plans/active/shared-ai-access.md`

## 未確定事項（人間の判断待ち）

- Electron の配線（IPC の channel、送信元の確認、終了時の片付け）の補助関数を入れるか。silverbox に組み込むときに決める。
