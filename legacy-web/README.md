# 4.6系Web UI

ブラウザ向けUIのソースと依存関係はこのディレクトリで管理します。基準は `h4.6.13` の4.6系UIです。

```sh
cd legacy-web
corepack yarn install --immutable
corepack yarn build:production
corepack yarn test:js run
```

本番用ビルドはRailsの `public/packs/` に出力します。ルートの `yarn build:production` とDockerによる資産のコンパイルも、このビルドを利用します。Streamingの依存関係はルートのYarnプロジェクトで管理します。

本体の更新時は、本家の `vX.Y.Z` タグから `hX.Y.Z` ブランチを作り、サーバーの独自設定と旧UIの接続を適用します。Railsが生成する旧画面とフォームの接続はルートの `app/views/`、`app/controllers/`、`config/routes/` にあります。Railsの認証、連合、REST API、Streamingは更新先の本体を使います。

このディレクトリの依存ライブラリは本体とは別に更新します。本体または依存ライブラリを更新したら、既存URLの画面構造、デッキ、タグタイムライン、投稿、通知、各ユーザースクリプトの動作を確認します。
