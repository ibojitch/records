# Bojigen Re;cords

個人音楽レーベルの静的サイトです。HTML、CSS、Vanilla JavaScript で動作します。

## 楽曲を追加する

1. MP3 とジャケット画像を `assets/` 内の同じフォルダに、拡張子を除いて同じ名前で置きます。例として `新しい曲.mp3` と `新しい曲.png` を組み合わせます。画像は JPG、JPEG、PNG、WebP に対応します。
2. エクスプローラーで `sync-tracks.cmd` をダブルクリックし、同期結果を確認してからブラウザを再読み込みします。PowerShell からは `node sync-tracks.mjs` でも実行できます。同期には Node.js が必要です。追加パッケージのインストールは不要です。
3. 公開するときに、素材と更新後の `tracks.json` を GitHub Pages の公開ブランチに反映します。

新規曲は、MP3の対応するID3タグから曲名・アーティスト・歌詞などを取り込みます。曲名タグが空の場合はファイル名を使います。登録済みのMP3はID、手入力した情報、曲順を維持します。音源ファイルを削除すると、次回の同期で一覧からも外れます。ファイル名を変更しても同じ共有URLを使いたい場合は、同期前に既存の `mp3` パスを変更してください。

ジャケットが見つからない場合や同名の候補が複数ある場合は、対象のファイル名を表示して同期を中止します。すでに登録済みのジャケットが残っていれば、その画像を引き続き使います。

情報を手入力する場合の形式は以下のとおりです。

```json
{
  "id": "your-track-01",
  "title": "新しい曲 / New Track",
  "artist": "Artist Name",
  "genre": "Ambient",
  "releaseDate": "2026-12-02",
  "mp3": "assets/your-track-01.mp3",
  "artwork": "assets/your-track-01.jpg",
  "lyrics": "1行目\n2行目",
  "description": "楽曲の紹介文"
}
```

- `id` は曲ごとに一意で、共有URLにも使われます。公開後も同じIDを維持してください。
- `lyrics` と `description` は空文字にするか省略できます。歌詞が空の曲では歌詞ボタンが無効になります。
- `genre` と `releaseDate` は未設定の場合に省略できます。公開日を登録する場合は `YYYY-MM-DD` 形式にします。
- 素材にはサイトのルートからの相対パスを指定し、ファイル名の大文字と小文字も一致させます。
- 表示と曲送りには配列の順番を使います。空のカタログは `[]` です。
- 曲の共有URLを開くと、その曲がプレーヤーに選択された状態になります。音声の読み込みは再生操作、または前曲・次曲の操作で始まります。

共有画面はOPPESE Re;cordsと共通UIです。MP3直リンク・URLコピー・対応端末での共有・MP3を開く操作を表示し、曲ページのURLは必要時に展開できます。どちらも起動元にかかわらず Cloudflare Pages（https://bojigen-records.pages.dev/）を指します。MP3をブラウザ標準プレーヤーで直接開いた場合はHTTP Range制約により自由なシークができないため、シークが必要な場合は曲ページの共有URLを使用してください。

## GitHub Pages に公開する

1. このフォルダの内容を GitHub リポジトリのルートに置きます。`.nojekyll` も含めてください。
2. リポジトリの **Settings → Pages** で **Deploy from a branch** を選び、公開ブランチ（例 `main`）と **/ (root)** を指定します。
3. デプロイ後、Pages のURLを開いて楽曲一覧が表示されることを確認します。

## ローカルで確認する

JSON を取得するため、ブラウザから HTTP でアクセスします。Python 3 がある場合は、このフォルダで以下を実行し、ブラウザで `http://localhost:8000/` を開きます。

```sh
python -m http.server 8000
```


## 公開前の歌詞チェック（records / op-rec 共通）

両リポジトリを同じ親フォルダに置き、対象リポジトリで先に `node sync-tracks.mjs` を実行します。以下は **records** から実行します。Node.js 22 以上。追加パッケージやネットワーク接続は不要です。

```powershell
node tools/lyrics.mjs --check --json
node tools/lyrics.mjs --track '曲のID' --lyrics 'C:\path\lyrics.txt' --check
node tools/lyrics.mjs --track '曲のID' --lyrics 'C:\path\lyrics.txt' --apply
node tools/lyrics.mjs --check
```

- 既定は両方。片方だけなら `--repo records` または `--repo op-rec`。違う配置では `--base` に両リポジトリの親を指定します。未登録の曲をもう一方へ追加・配信する機能ではありません。
- 歌詞は既存USLT、既存カタログ、同じ音声の別カタログ、または指定したUTF-8テキストから補完。複数の本文が食い違う場合やタグの読み取りに失敗した場合、書き込まず停止します。
- 歌詞が不要な曲は `--track ID --instrumental --apply` で明示します。無指定の空欄はエラー。対象を指定しなければ全登録曲を検査します。
- 現行素材と同じ標準的なID3v2.4またはID3なしのMP3に対応。未対応のタグは安全のため変更しません。音声と歌詞以外のタグを保存前後で比較します。
- 終了コードは `0` が整合済み・修正完了、`1` は確認モードで修正候補あり、`2` は競合や未解決。Gitへのステージ・コミット・pushはしません。整合確認後に公開してください。
- テスト: `node --test tools/lyrics.test.mjs`。

## 再生方式

選択した1曲のMP3をストリーミング再生で開始し、全ファイルの取得を待ちません。初めてシークした場合のみ現在曲をBlobとして取得し、HTTP Range非対応でもシーク可能にします。曲切替時は通信を中止し、旧曲のBlob URLを解放します。公開MP3と共有リンクは従来どおりです。Cloudflare Pages版とGitHub Pages版は共通の方式です。

回帰テスト（Chrome・Node.js 22以降）：`node tests/progressive-playback.mjs`。低速・Range非対応の配信を再現して、全取得前の再生開始、シーク、切替、中止・再試行を検証します。
