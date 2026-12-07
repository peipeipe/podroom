# Podroom

2人用のブラウザポッドキャスト収録・編集スタジオ。静的ファイルだけで動きます。

## 使い方

1. HTTPSで開き、ヘッドホンを着用してマイクを接続。
2. ホストが「ゲストを招待」でリンクを発行。相手はリンクを開き「ルームに参加」。
3. 双方の録音同意を確認して、ホストが収録開始・停止を操作。
4. ゲストの原音転送完了まで両方のタブを維持。
5. 編集画面で各トラックの音量・開始位置、全体の前後トリム、区間削除、フェードを調整。試聴してWAVを書き出す。
6. 原音も個別にダウンロードして保管。

## 音質と制約

- 通話初期設定: 非圧縮Float32 PCMをWebRTC DataChannelで20ms単位に送信。約40msの受信バッファと片道約1.54Mbps。順序なし/再送なしで、混雑時は欠音して遅延の増大を抑えます。PCMはサンプル自体を保持しますが欠損時の完全再現は保証されません。
- 代替通話: WebRTC / Opus、最大510kbpsを要求。実際のビットレート・遅延はブラウザと回線に依存。圧縮は不可逆。
- 原音: AudioWorkletで各端末のAudioContextのFloat32 PCMを収録、32-bit float WAVで保存。取得元マイク・OSの処理やリサンプリング以前の音質は保証できません。
- ローカル録音はネットワーク損失の影響を受けません。通話からの相手バックアップ音声はOpus品質です。停止時に相手端末の原音WAVへ置き換えます。
- 開始は制御メッセージで同期するためサンプル精度の同期ではありません。相手原音の開始位置は編集画面で調整できます。
- 個別音量は非破壊: 原音はそのまま保存し、ゲスト再生音量と編集ミックスに適用。相手へ送る自分の通話音量はマイク本体/OSで調整。
- マイク録音はモノラル48kHzを要求。ブラウザが実際に提供する形式を使用。読み込む音声は編集用AudioContextに合わせてリサンプル/モノラル化。
- IndexedDBは端末・ブラウザごと。録音中も短いチャンクで退避。ブラウザストレージの削除・容量不足で失われる可能性があるためWAV保存必須。
- 録音中と編集時は音声全体をメモリにも保持。長時間収録の実用上限は端末依存で未測定。WAVは4GB未満、原音自動転送は1GB以下。
- シグナリングはPeerJS公開サーバー、STUNはGoogle。第三者サービスの稼働に依存しSLAなし。音声はWebRTC暗号化、招待リンクは秘密として扱う。
- 企業ネットワーク/対称NATでは接続できない場合あり。ガイドで自身のTURNサーバーを指定可能。TURN認証情報はこのブラウザのlocalStorageに保存。
- 現時点でサーバー保存、ユーザーアカウント、クラウド共同編集、MP3書き出し、文字起こしはありません。

## 開発

Node.js 20+。アプリ本体の実行依存はありません。開発用Wranglerは `npm ci --cache /tmp/podroom-npm` でインストール。

```sh
npm test
npm run build
# ローカル開発: 任意の静的HTTPサーバーで dist を配信
# localhost以外でのマイク使用にはHTTPSが必要
```

`index.html` / `style.css`: UI、`app.js`: orchestration、`audio.js`: PCM収録・編集・WAV、`rtc.js`: 招待認証・通話・ファイル転送。

PeerJS 1.5.5は `vendor/` に固定配布。ライセンスは `vendor/PEERJS-LICENSE`。
Google Fontsが使えない場合はシステムフォントへフォールバック。

## 公開

`npm run build` で `dist/` を生成。静的HTTPSホスティングへ配信可能。本番はCloudflare Workers Static Assets。設定は `wrangler.jsonc`。サーバー処理・有料のDBやストレージは使用しません。GitHub Actionsはテストとビルドを行います。

```sh
npx wrangler login
npm run deploy:check
npm run deploy
```

Cloudflareダッシュボードの Workers & Pages → Create → Import a repository で `peipeipe/podroom` を接続すると、GitHub連携の自動デプロイが可能です。ビルド: `npm run build`、デプロイ: `npx wrangler deploy`、ルート: `/`。APIトークンをコードやチャットに書かないでください。課金プランへのアップグレードは不要です。

## 検証状況

自動検証12件: PCM編集・WAV形式・非圧縮転送・RTC制御のテスト。公開ブラウザで3秒のWAV読み込み→前後トリムと区間削除→1.5秒の32-bit float WAV書き出しを確認。Cloud環境にマイクがないため実機録音は未検証。実マイクと異なる回線の2端末を使う長時間収録、NAT越え、音質・遅延測定は別途実機確認が必要です。

## デザイン改善と自己レビュー

Product Designで3案を比較し、Broadcast Console案で収録画面を再設計しました。上部ナビゲーション、大きなタイマー、個別音声チャンネル、必要時に開く設定を採用しています。Phosphor Iconsのライセンスは `vendor/icons/LICENSE`。

10回のレビュー・修正の記録: [review/10-pass-review.md](review/10-pass-review.md)。比較画像と検証限界を含むデザインQA: [design-qa.md](design-qa.md)。公開URL: https://podroom.peipeipe.workers.dev/ 。
