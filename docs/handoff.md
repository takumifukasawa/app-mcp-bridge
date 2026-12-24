# handoff — 現在地

最終更新: 2026-12-24

## いま何をしているか（1〜3 行）

0.1.0 を npm に公開し、render-riff が使い始めた。次は silverbox に組み込み、足りない点を直してから契約を固める。

## 状態

| 項目                                     | 状態                                        | 出典                         |
| ---------------------------------------- | ------------------------------------------- | ---------------------------- |
| 0.1.0                                    | npm に公開済み                              | `npm view app-mcp-bridge`    |
| render-riff での利用                     | 載せ替え済み                                | render-riff の決定 0047      |
| CI からの承認待ちの公開                  | workflow は push 済み、実際の公開では未使用 | [releasing.md](releasing.md) |
| Windows、Claude Desktop の画面からの操作 | 未確認                                      |                              |

## NEXT（依存順。順序制約があれば明記）

1. npmjs.com の Trusted publishing と Publishing access の設定（ユーザー。[releasing.md](releasing.md)）
2. 画像の結果で JPEG を返せるようにする（今は PNG だけ。`src/mcp/tools.ts` の `formatResult`）。silverbox の設計が決まってから行う
3. silverbox に組み込んで分かった不足を直し、契約を固定する。全体の計画は render-riff の `docs/plans/active/shared-ai-access.md`

## 未確定事項（人間の判断待ち）

- Electron の配線（IPC の channel、送信元の確認、終了時の片付け）の補助関数を入れるか。silverbox に組み込むときに決める。
