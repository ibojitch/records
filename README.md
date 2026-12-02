# Bojigen Re;cords

個人音楽レーベルの静的サイトです。HTML、CSS、Vanilla JavaScript で動作します。初期カタログの3曲は、試聴用に作成したオリジナルの短いインストゥルメンタルです。歌詞欄があるデモ曲には表示確認用のテキストを登録しています。

## 楽曲を追加する

1. 公開する MP3 とジャケット画像を `assets/` に置きます。画像には JPG、PNG、WebP を使用できます。
2. `tracks.json` の配列に次の形式で1件追加します。既存の最後の項目との間にカンマを入れてください。表示と曲送りには配列の順番を使います。
3. 配置した素材と `tracks.json` を GitHub Pages の公開ブランチに反映します。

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
- `releaseDate` は `YYYY-MM-DD` 形式にします。素材にはサイトのルートからの相対パスを指定し、ファイル名の大文字と小文字も一致させます。
- 素材と JSON を更新すれば追加・削除できます。空のカタログにする場合は `[]` を指定します。
- 曲の共有URLを開くと、その曲がプレーヤーに選択された状態になります。音声の読み込みは再生操作、または前曲・次曲の操作で始まります。

## GitHub Pages に公開する

1. このフォルダの内容を GitHub リポジトリのルートに置きます。`.nojekyll` も含めてください。
2. リポジトリの **Settings → Pages** で **Deploy from a branch** を選び、公開ブランチ（例 `main`）と **/ (root)** を指定します。
3. デプロイ後、Pages のURLを開いて楽曲一覧が表示されることを確認します。

## ローカルで確認する

JSON を取得するため、ブラウザから HTTP でアクセスします。Python 3 がある場合は、このフォルダで以下を実行し、ブラウザで `http://localhost:8000/` を開きます。

```sh
python -m http.server 8000
```
