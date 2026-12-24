# handoff — 現在地

最終更新: 2026-12-24

## いま何をしているか（1〜3 行）

0.1.1 を npm に公開した。render-riff は 0.1.0 を使っている。次は silverbox に組み込み、足りない点を直してから契約を固める。

## 状態

| 項目                                     | 状態                         | 出典                         |
| ---------------------------------------- | ---------------------------- | ---------------------------- |
| render-riff での利用                     | 載せ替え済み                 | render-riff の決定 0047      |
| 0.1.1（画像の結果で JPEG）               | npm に公開済み（2026-12-24） | `npm view app-mcp-bridge`    |
| CI からの承認待ちの公開                  | 0.1.1 で確認済み             | [releasing.md](releasing.md) |
| Windows、Claude Desktop の画面からの操作 | 未確認                       |                              |

## NEXT（依存順。順序制約があれば明記）

1. silverbox に組み込んで分かった不足を直し、契約を固定する。全体の計画は render-riff の `docs/plans/active/shared-ai-access.md`

## 未確定事項（人間の判断待ち）

- Electron の配線（IPC の channel、送信元の確認、終了時の片付け）の補助関数を入れるか。silverbox に組み込むときに決める。
