<h1><img src="docs/title.png" alt="みんなのSteamウィッシュリスト / Everybody's Steam Wish" width="100%"></h1>

[![Latest Release](https://img.shields.io/github/v/release/3317/everybodys-steam-wish?label=Latest%20Release&color=orange)](https://github.com/3317/everybodys-steam-wish/releases/latest)
[![Chrome Web Store](https://img.shields.io/chrome-web-store/v/bdfijfjabgjlohbjmloonlkgfaiigpme?label=Chrome%20Web%20Store&logo=googlechrome&logoColor=4285F4&color=orange)](https://chromewebstore.google.com/detail/bdfijfjabgjlohbjmloonlkgfaiigpme)
[![Microsoft Edge Add-ons](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fmicrosoftedge.microsoft.com%2Faddons%2Fgetproductdetailsbycrxid%2Feafnojceddciklceognkdapinlkedika&query=%24.version&prefix=v&label=Microsoft%20Edge%20Add-ons&color=0078D4)](https://microsoftedge.microsoft.com/addons/detail/eafnojceddciklceognkdapinlkedika)<br>
[![Firefox Add-ons](https://img.shields.io/amo/v/everybody-s-steam-wish?label=Firefox%20Add-ons&logo=firefoxbrowser&logoColor=FF7139&color=orange)](https://addons.mozilla.org/ja/firefox/addon/everybody-s-steam-wish/)
[![Opera Add-ons (in review)](https://img.shields.io/badge/Opera%20Add--ons-in%20review-lightgrey?logo=opera&logoColor=FF1B2D)](#chromium)
[![License MIT](https://img.shields.io/github/license/3317/everybodys-steam-wish?label=License&color=yellow)](LICENSE)

Steamのフレンド・ファミリー・グループのウィッシュリストをまとめ、**みんなが欲しがっているゲームを人数順**に表示する非公式のブラウザ拡張機能です。
*Available in all 30 Steam languages. Totals up your friends', family's and groups' Steam wishlists. Unofficial, not affiliated with Valve.*

![画面例（人物とゲームはすべて架空）](docs/screenshot.png)

> Valve CorporationおよびSteamとの提携・承認はありません。

## 使い方

![使い方は3ステップ: 読み込む、選ぶ、集計 / 3 easy steps: load, choose, total up](docs/howto.png)

1. ブラウザでSteamコミュニティにログインし、ツールバーの星のアイコンを押します。初回は、読み取る情報の説明に同意します。
   - **1.1.4への更新後**は、所有ゲーム情報の使い道を追記した[プライバシーポリシー](PRIVACY.md)を確認し、「同意して続ける」を押してください。「あとで」やEscで閉じると、データを残したまま次回起動時に再表示されます。同意するまでSteamへのアクセスは始まりません。
2. タブを選びます。一覧・選択・絞り込みは、タブごとに分かれています。
   - **フレンド**: フレンドリストを読み込みます。設定で人を追加すると「フレンド＋」に変わり、追加した人が一番下に並びます。
   - **ファミリー**: 「Steamファミリーをインポート」で、自分を含めて登録します。公式のファミリー管理ページを別のタブで開き、表示された名前とアイコンをフレンドリストと照合します。2回目以降の読み込みは設定から行います。
   - **グループ**: 参加グループ、またはグループのURL。公開メンバーを5ページ（最大約250人）まで表示します。
3. 「集計」を押すたびに、選んだ人の公開ウィッシュリスト、ゲーム情報、絞り込みに必要なライブラリをSteamから読み直します。人のチェックを付け外しすると、読み込み済みの範囲ですぐに再集計されます。画面を開き直したときは、ブラウザに保存したウィッシュリスト・所有ゲームのID・ゲーム情報のうち取得から7日未満のものを表示します。画像は起動時に約2,000枚まで整理します。

取得中は押したボタンが「読み込み中…」に変わり、完了するまでほかのタブでも集計や無料ゲームの出力はできません。

**集計クールダウン**は初期設定でオンです。集計または「無料のゲームを出力」を押してから1分以内に取得が終わった場合、残り秒数がゼロになると次の集計ができます。「設定 → ストア → セーフティ → 集計クールダウン」をオフにすると、取得完了後すぐに集計できます。待ち時間中も絞り込み、コピー、Markdownファイルの保存は使えます。

![集計したあとは: 絞り込む、並べ替える、誰が欲しいかを見る / Then filter, sort and see who wants it](docs/howto2.png)

並べ替えや絞り込みは、ゲーム名の検索を除いてタブごとに保存されます。「無料ゲームを除外」と「ファミリーリンク非対応のゲームを除外」は併用できます。後者はSteamストアでファミリーシェアリング対応と確認できた作品だけを表示します。

「ファミリーのライブラリを非表示」は公式のゲーム一覧ページで判定するため、ファミリーメンバーが持つDLCは対象外です。左パネルは、右端にカーソルを近づけると現れる取っ手で開閉できます。

フレンドのみに公開されたウィッシュリストは「ログイン状態で読み込む」を押すたびに、自分に公開されている分だけ読み直します。通常の「集計」で更新できなかったリストには、前回読み込んだ日時と再読み込み用のボタンが表示されます。

**設定**タブでは、言語、テーマ（ライト／ダーク）、起動時に開くタブ、リージョン（価格の国）、成人指定のゲームの表示（初期値はオフ）、ファミリーメンバー、追加した人、保存データの消去を扱います。

### マイライブラリ（BETA）

「設定 → BETA → マイライブラリ」で所有ゲーム情報の使い道を確認し、オンにすると専用タブが表示されます（初期値はオフ）。このブラウザでSteamストアにログインして使います。オンにするだけでは所有ゲームを取得しません。

- **ライブラリを集計**を押すたびに、所有ゲームとストアの情報を読み直し、ゲーム本編を一覧表示します。名前や価格などで並べ替えられます。
- **無料のゲームを出力**は、先に集計しなくても使えます。所有ゲーム全体について、設定したリージョンの価格をその都度確認し、無料の作品を `- [ゲーム名](ストアURL)` の形式で並べます。
- **コピー**で一覧をクリップボードにコピーできます。右隣の **アウトプット** を押すと、同じ内容を `steam-free-games.md` として保存できます。

基本プレイ無料と100%割引の作品が対象です。購入価格が残る無料体験、DLC、ストアで確認できない作品は含みません。画面の検索・絞り込みは出力に影響しませんが、成人指定の表示設定は反映されます。

## 言語

Steamが提供する30言語すべてに対応しています。文言は `src/_locales/<コード>/messages.json` にあります。
「ウィッシュリスト」「ライブラリ」などの用語はSteamクライアントの公式訳に合わせました。それ以外の文は機械的に作った訳で、日本語以外は母語話者の確認を受けていません。

<a name="chromium"></a>

## 入れ方（Chrome / Edge / Brave / Opera / Vivaldi）

Chromeは[Chrome ウェブストア](https://chromewebstore.google.com/detail/bdfijfjabgjlohbjmloonlkgfaiigpme)、Edgeは[Microsoft Edge アドオン](https://microsoftedge.microsoft.com/addons/detail/eafnojceddciklceognkdapinlkedika)から追加できます。ストアから入れた場合は、ブラウザが自動で更新します。

### GitHubのZIPから入れる場合

1. [リリース一覧](https://github.com/3317/everybodys-steam-wish/releases)から `everybodys-steam-wish-…-chromium.zip` をダウンロードし、解凍します。
2. `chrome://extensions`（Edgeは `edge://extensions`）を開き、デベロッパーモードをオンにします。
3. 「パッケージ化されていない拡張機能を読み込む」で、`manifest.json` が入っているフォルダーを選びます。

解凍したフォルダーは、使っている間は消したり動かしたりしないでください。デベロッパーモードもオンのままにします。新しい版が出ると画面に表示されるので、ダウンロードしてフォルダーの中身を入れ替え、「再読み込み」を押します。このお知らせは設定でオフにできます。

<a name="firefox"></a>

## 入れ方（Firefox）

パソコン版のFirefox 140以降で使えます。[Firefox Add-ons](https://addons.mozilla.org/ja/firefox/addon/everybody-s-steam-wish/)を開き、「Firefox へ追加」を押して、確認画面で「追加」を選びます。

### GitHubの署名済みXPIから入れる場合

[![Firefox XPI](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2F3317%2Feverybodys-steam-wish%2Fmain%2Ffirefox-updates.json&query=%24.addons.*.updates%5B0%5D.version&prefix=v&label=Firefox%20XPI&logo=firefoxbrowser&logoColor=FF7139&color=orange)](https://github.com/3317/everybodys-steam-wish/releases)

Firefox Add-ons版とGitHub配布版では、バージョン番号が異なることがあります。

1. Firefoxで[リリース一覧](https://github.com/3317/everybodys-steam-wish/releases)を開き、Firefox XPIバッジと同じ版の `everybodys-steam-wish-….xpi` を押します。
2. 確認画面で「追加」を押します。

ダウンロードだけされた場合は、`about:addons` の歯車から「ファイルからアドオンをインストール」で選びます。

Mozillaの署名を受けたファイルです。新しい版が出ると、Firefoxが自動で更新します。自動更新は `about:addons` でオフにできます。

## ソースから使う

ビルドは不要です。リポジトリをダウンロードし、「GitHubのZIPから入れる場合」の手順3で `src` フォルダーを選ぶとそのまま動きます。

## Steamに負担と迷惑をかけないための設計

- 読み取り専用です。購入・投稿・フレンド操作・リストの変更は一切しません。
- 新しい人のデータは、ボタンを押したときだけ読みます。集計済みの画面を開いたり、言語・リージョン・タブを変えたりしたときは、表示に足りないゲーム情報と、オンにした絞り込みに必要なライブラリを補います。自動巡回や定期実行はありません。
- Steamのデータの読み取りは毎秒約1回まで（100人で2分ほど）、集計は一度に500人まで。Steamに制限されたら、取得済みの結果を残して停止します。数分待ってから再度集計すると、選んだ人の分を最初から読み直します。ゲーム画像とアイコンだけは、画面に近づいた分をSteamの画像サーバーからまとめて読み込みます。
- 公開リスト・価格・グループのメンバーは、ログイン情報を付けずに読みます。
- パスワード、Cookieの値、アクセストークン、APIキーは読み取りも保存もしません。
- 非公開設定を回避しません。

データの扱いは [PRIVACY.md](PRIVACY.md) にあります。

ライセンスは [MIT](LICENSE) です。不具合や訳文の修正は [Issues](https://github.com/3317/everybodys-steam-wish/issues) へお願いします。
