# 0001: 外から操作する仕組みを独立した npm パッケージにする

- 日付: 2026-12-24
- 状態: 採用（ユーザー）

## 背景

render-riff や silverbox など、複数のデスクトップアプリを AI クライアントから操作したい。動いている実装は render-riff にだけあった。

## 採用案

render-riff の実装のうちアプリに依存しない部分を、公開リポジトリと npm のパッケージにする。0.x の間は互換を約束しない。

- アプリ固有の性質（render-riff の `writesProject` など）は入れず、アプリが足せるようにする。
- 起動情報の `projectRoot` / `worktreeRoot` は任意にする。

## 落選案と落選理由

- **アプリごとにコピーする**: token や接続数の制限を 3 か所で直すことになり、内容がずれる。
- **render-riff の workspace の中に置く**: ほかのアプリから入れられない。
- **git submodule**: clone と CI に手順が増え、バージョンの範囲を指定できない。

## 影響・やり直す条件

使うのが render-riff だけになったら、render-riff の中へ戻す方が手間が少ない。render-riff 側の記録は同リポジトリの決定 0047。
