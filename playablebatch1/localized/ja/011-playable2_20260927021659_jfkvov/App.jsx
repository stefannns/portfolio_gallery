// BEGIN LOCALIZED JAPANESE FONT
/* Japanese glyph subset of Noto Sans JP. Copyright 2014-2021 Adobe (http://www.adobe.com/), with Reserved Font Name 'Source'

This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
https://scripts.sil.org/OFL


-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded, 
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.
 */
{const localizedFontStyle=document.createElement("style");localizedFontStyle.setAttribute("data-locale-font","ja");localizedFontStyle.textContent="@font-face{font-family:\"Georgia\";src:url(\"assets/fonts/japanese-ui.woff\") format(\"woff\");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:\"PaperType\";src:url(\"assets/fonts/japanese-ui.woff\") format(\"woff\");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:\"Playable JP\";src:url(\"assets/fonts/japanese-ui.woff\") format(\"woff\");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}html,body{font-family:\"Playable JP\",sans-serif}html:lang(ja) button,html:lang(ja) input{line-height:1.4}";document.head.appendChild(localizedFontStyle);document.documentElement.lang="ja";}
// END LOCALIZED JAPANESE FONT
document.documentElement.lang = 'ja';
// Editable pre-compilation source. One person chooses a shareable date profile.
import * as React from 'react';
import * as ReactDOM from 'react-dom/client';
import * as Tone from 'tone';
const DEFAULT_CONFIG = {
  "tweaks": [],
  "texts": [
    {
      "id": "GAME_TITLE",
      "label": "ふたりの相性",
      "value": "ふたりの相性",
      "default": "ふたりの相性",
      "max_length": 35
    },
    {
      "id": "Q1_TEXT",
      "label": "ふたりで過ごす理想の金曜の夜は？",
      "value": "ふたりで過ごす理想の金曜の夜は？",
      "default": "ふたりで過ごす理想の金曜の夜は？",
      "max_length": 150
    },
    {
      "id": "Q1_O0",
      "label": "家で一緒に料理",
      "value": "家で一緒に料理",
      "default": "家で一緒に料理",
      "max_length": 34
    },
    {
      "id": "Q1_O1",
      "label": "ダンスに出かける",
      "value": "ダンスに出かける",
      "default": "ダンスに出かける",
      "max_length": 30
    },
    {
      "id": "Q1_O2",
      "label": "ゆっくり散歩",
      "value": "ゆっくり散歩",
      "default": "ゆっくり散歩",
      "max_length": 31
    },
    {
      "id": "Q1_O3",
      "label": "サプライズがいい",
      "value": "サプライズがいい",
      "default": "サプライズがいい",
      "max_length": 31
    },
    {
      "id": "Q2_TEXT",
      "label": "デートで一緒に食べるなら？",
      "value": "デートで一緒に食べるなら？",
      "default": "デートで一緒に食べるなら？",
      "max_length": 150
    },
    {
      "id": "Q2_O0",
      "label": "ピザ",
      "value": "ピザ",
      "default": "ピザ",
      "max_length": 30
    },
    {
      "id": "Q2_O1",
      "label": "アイス",
      "value": "アイス",
      "default": "アイス",
      "max_length": 30
    },
    {
      "id": "Q2_O2",
      "label": "お寿司",
      "value": "お寿司",
      "default": "お寿司",
      "max_length": 30
    },
    {
      "id": "Q2_O3",
      "label": "ポップコーン",
      "value": "ポップコーン",
      "default": "ポップコーン",
      "max_length": 30
    },
    {
      "id": "Q3_TEXT",
      "label": "愛を感じる小さな行動は？",
      "value": "愛を感じる小さな行動は？",
      "default": "愛を感じる小さな行動は？",
      "max_length": 150
    },
    {
      "id": "Q3_O0",
      "label": "困ったときの手助け",
      "value": "困ったときの手助け",
      "default": "困ったときの手助け",
      "max_length": 34
    },
    {
      "id": "Q3_O1",
      "label": "手書きのメッセージ",
      "value": "手書きのメッセージ",
      "default": "手書きのメッセージ",
      "max_length": 38
    },
    {
      "id": "Q3_O2",
      "label": "ぎゅっとハグ",
      "value": "ぎゅっとハグ",
      "default": "ぎゅっとハグ",
      "max_length": 30
    },
    {
      "id": "Q3_O3",
      "label": "一緒に過ごす時間",
      "value": "一緒に過ごす時間",
      "default": "一緒に過ごす時間",
      "max_length": 33
    },
    {
      "id": "Q4_TEXT",
      "label": "次にふたりで出かけるなら？",
      "value": "次にふたりで出かけるなら？",
      "default": "次にふたりで出かけるなら？",
      "max_length": 150
    },
    {
      "id": "Q4_O0",
      "label": "ドライブ旅行",
      "value": "ドライブ旅行",
      "default": "ドライブ旅行",
      "max_length": 31
    },
    {
      "id": "Q4_O1",
      "label": "海辺でのんびり",
      "value": "海辺でのんびり",
      "default": "海辺でのんびり",
      "max_length": 37
    },
    {
      "id": "Q4_O2",
      "label": "美術館とカフェ",
      "value": "美術館とカフェ",
      "default": "美術館とカフェ",
      "max_length": 36
    },
    {
      "id": "Q4_O3",
      "label": "山小屋で過ごす休日",
      "value": "山小屋で過ごす休日",
      "default": "山小屋で過ごす休日",
      "max_length": 35
    },
    {
      "id": "PROGRESS_LABEL",
      "label": "質問",
      "value": "質問",
      "default": "質問",
      "max_length": 80
    },
    {
      "id": "Q1_LABEL",
      "label": "金曜の夜",
      "value": "金曜の夜",
      "default": "金曜の夜",
      "max_length": 80
    },
    {
      "id": "Q2_LABEL",
      "label": "一緒に食べたいもの",
      "value": "一緒に食べたいもの",
      "default": "一緒に食べたいもの",
      "max_length": 80
    },
    {
      "id": "Q3_LABEL",
      "label": "愛を感じる行動",
      "value": "愛を感じる行動",
      "default": "愛を感じる行動",
      "max_length": 80
    },
    {
      "id": "Q4_LABEL",
      "label": "ふたりの冒険",
      "value": "ふたりの冒険",
      "default": "ふたりの冒険",
      "max_length": 80
    },
    {
      "id": "RES_TITLE",
      "label": "私の理想のデート",
      "value": "私の理想のデート",
      "default": "私の理想のデート",
      "max_length": 80
    },
    {
      "id": "RESTART_BTN",
      "label": "もう一度",
      "value": "もう一度",
      "default": "もう一度",
      "max_length": 80
    },
    {
      "id": "PROFILE0_TITLE",
      "label": "ロマンチックな心",
      "value": "ロマンチックな心",
      "default": "ロマンチックな心",
      "max_length": 80
    },
    {
      "id": "PROFILE0_DESC",
      "label": "おいしい食事と、ふたりだけのゆったりした時間を大切に。",
      "value": "おいしい食事と、ふたりだけのゆったりした時間を大切に。",
      "default": "おいしい食事と、ふたりだけのゆったりした時間を大切に。",
      "max_length": 80
    },
    {
      "id": "PROFILE1_TITLE",
      "label": "遊び心いっぱい",
      "value": "遊び心いっぱい",
      "default": "遊び心いっぱい",
      "max_length": 80
    },
    {
      "id": "PROFILE1_DESC",
      "label": "ちょっとした楽しさが、いつものデートを特別にします。",
      "value": "ちょっとした楽しさが、いつものデートを特別にします。",
      "default": "ちょっとした楽しさが、いつものデートを特別にします。",
      "max_length": 80
    },
    {
      "id": "PROFILE2_TITLE",
      "label": "好奇心あふれる人",
      "value": "好奇心あふれる人",
      "default": "好奇心あふれる人",
      "max_length": 80
    },
    {
      "id": "PROFILE2_DESC",
      "label": "何気ないひとときに、幸せを見つけられる人です。",
      "value": "何気ないひとときに、幸せを見つけられる人です。",
      "default": "何気ないひとときに、幸せを見つけられる人です。",
      "max_length": 80
    },
    {
      "id": "PROFILE3_TITLE",
      "label": "ひらめきの冒険家",
      "value": "ひらめきの冒険家",
      "default": "ひらめきの冒険家",
      "max_length": 80
    },
    {
      "id": "PROFILE3_DESC",
      "label": "予定にない小さな冒険も楽しんでみて。",
      "value": "予定にない小さな冒険も楽しんでみて。",
      "default": "予定にない小さな冒険も楽しんでみて。",
      "max_length": 80
    },
    {
      "id": "SHARE_BTN",
      "label": "結果をシェア",
      "value": "結果をシェア",
      "default": "結果をシェア",
      "max_length": 80
    },
    {
      "id": "SHARE_INVITE",
      "label": "今度はあなたの番。何を選ぶ？",
      "value": "今度はあなたの番。何を選ぶ？",
      "default": "今度はあなたの番。何を選ぶ？",
      "max_length": 80
    },
    {
      "id": "SHARE_FALLBACK",
      "label": "結果をコピーするか、カードを保存して送れます。",
      "value": "結果をコピーするか、カードを保存して送れます。",
      "default": "結果をコピーするか、カードを保存して送れます。",
      "max_length": 80
    },
    {
      "id": "SHARE_SUCCESS",
      "label": "シェアしました。次はパートナーの番です。",
      "value": "シェアしました。次はパートナーの番です。",
      "default": "シェアしました。次はパートナーの番です。",
      "max_length": 80
    },
    {
      "id": "COPY_BTN",
      "label": "結果をコピー",
      "value": "結果をコピー",
      "default": "結果をコピー",
      "max_length": 80
    },
    {
      "id": "COPY_SUCCESS",
      "label": "コピーしました。パートナーに送ってみて。",
      "value": "コピーしました。パートナーに送ってみて。",
      "default": "コピーしました。パートナーに送ってみて。",
      "max_length": 80
    },
    {
      "id": "COPY_MANUAL",
      "label": "下の結果を選んでコピーしてください。",
      "value": "下の結果を選んでコピーしてください。",
      "default": "下の結果を選んでコピーしてください。",
      "max_length": 80
    },
    {
      "id": "SAVE_BTN",
      "label": "カードを保存",
      "value": "カードを保存",
      "default": "カードを保存",
      "max_length": 80
    },
    {
      "id": "SAVE_BUSY",
      "label": "保存中…",
      "value": "保存中…",
      "default": "保存中…",
      "max_length": 80
    },
    {
      "id": "SAVE_SUCCESS",
      "label": "カードを写真に保存しました。",
      "value": "カードを写真に保存しました。",
      "default": "カードを写真に保存しました。",
      "max_length": 80
    },
    {
      "id": "SAVE_FAILURE",
      "label": "保存できませんでした。結果のコピーはできます。",
      "value": "保存できませんでした。結果のコピーはできます。",
      "default": "保存できませんでした。結果のコピーはできます。",
      "max_length": 80
    },
    {
      "id": "SAVE_DOWNLOAD",
      "label": "カードのダウンロードを開始しました。",
      "value": "カードのダウンロードを開始しました。",
      "default": "カードのダウンロードを開始しました。",
      "max_length": 80
    }
  ],
  "images": [],
  "config_version": "2.0",
  "playable": {
    "runtime_target": "h5",
    "h5_playstyle_type": "general_game",
    "content_locale": "ja",
    "min_capability_level": 1,
    "full_capability_level": 3,
    "title": "ふたりの相性",
    "name": "ふたりの相性"
  }
};
const GAME_STYLES = `
@font-face{font-family:PaperType;src:url('./assets/fonts/special-elite/SpecialElite-Regular.ttf') format('truetype');font-weight:400;font-style:normal;font-display:swap}
*{box-sizing:border-box}html,body,#root{width:100%;height:100%;margin:0;overflow:hidden}
body{color:#282723;background:#eed1c4 url('./assets/paper-grain.svg') repeat;font-family:PaperType,Georgia,serif;-webkit-tap-highlight-color:transparent;-webkit-text-size-adjust:100%}
button{font:inherit;cursor:pointer;touch-action:manipulation}button:focus-visible{outline:3px solid #6e8491;outline-offset:4px}button:disabled{cursor:default;opacity:.5}
.couple-screen{position:absolute;inset:0;display:flex;flex-direction:column;padding:calc(30px + env(safe-area-inset-top,0px)) calc(30px + env(safe-area-inset-right,0px)) calc(50px + env(safe-area-inset-bottom,0px)) calc(30px + env(safe-area-inset-left,0px));color:#282723;background:transparent}
.couple-hud{display:flex;justify-content:space-between;align-items:center;gap:16px;flex:none;min-height:35px;font-size:28px;line-height:1.15;font-variant-numeric:tabular-nums}
.hud-item{display:flex;align-items:center;gap:8px}.hud-label{font-size:11px;line-height:1.2;letter-spacing:.6px}.hud-heart{width:24px;height:24px;flex:none}
.couple-main{display:flex;align-items:center;justify-content:center;flex:1;min-height:0;padding-block:16px}
.couple-content{width:100%;max-width:380px;max-height:100%;padding:4px;overflow:auto;scrollbar-width:thin;display:flex;flex-direction:column;gap:14px;text-align:center}
.couple-brand{display:flex;justify-content:center;align-items:center;gap:10px;font-size:24px;line-height:1.2}.couple-mark{width:38px;height:31px;flex:none}
.couple-turn{align-self:center;font-size:12px;line-height:1.4;letter-spacing:.3px;padding:0 4px 7px;border-bottom:1px solid #28272370;max-width:100%;text-wrap:balance}
.couple-question{font-size:24px;line-height:1.3;letter-spacing:-.02em;font-weight:400;margin:0;text-wrap:balance;overflow-wrap:anywhere}
.couple-options{display:grid;grid-template-columns:1fr;gap:10px;margin:2px 0}
.btn-option{width:100%;min-height:48px;padding:11px 14px;background:#fff7de;color:#282723;border:2px solid #282723;border-radius:4px;box-shadow:2px 3px 0 #282723;font-size:18px;line-height:1.25;text-align:center;overflow-wrap:anywhere;transition:transform .1s,box-shadow .1s}
.btn-option:nth-child(2){background:#e5e58f}.btn-option:nth-child(3){background:#bed3dc}.btn-option:nth-child(4){background:#e7bcc4}.btn-option:active{transform:translate(2px,3px);box-shadow:none}
.couple-guide{margin:0;font-size:13px;line-height:1.4;color:#645b50;text-wrap:balance;animation:couple-breathe 2.4s ease-in-out infinite}
.paper-card{background:#fff7de;border:2px solid #282723;border-radius:6px;box-shadow:3px 4px 0 #2827232b;padding:22px 18px;display:flex;flex-direction:column;gap:16px;align-items:center;text-align:center}
.paper-card h2,.paper-card h3{margin:0;font-size:24px;line-height:1.3;font-weight:400;text-wrap:balance;overflow-wrap:anywhere}.paper-card p{margin:0;font-size:16px;line-height:1.5;text-wrap:balance;overflow-wrap:anywhere}.paper-card .couple-mark{width:56px;height:43px}
.paper-kicker{font-size:11px;line-height:1.3;letter-spacing:1.3px;text-transform:uppercase;color:#645b50}
.btn-black{width:100%;min-height:48px;display:flex;align-items:center;justify-content:center;gap:8px;padding:12px 18px;font-size:17px;line-height:1.3;white-space:normal;overflow-wrap:anywhere;background:#e5e58f;border:2px solid #282723;border-radius:4px;box-shadow:2px 3px 0 #282723;color:#282723;font-weight:400}.btn-black:active{transform:translate(2px,3px);box-shadow:none}.btn-black.secondary{background:transparent;box-shadow:none}
.couple-picks{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);width:100%;gap:10px}.couple-pick{background:#eed1c42b;border:1px solid #28272350;border-radius:3px;padding:10px 8px;display:flex;flex-direction:column;justify-content:center;gap:7px;min-height:78px;min-width:0}.couple-pick small{font-size:11px;color:#645b50;line-height:1.3}.couple-pick span{font-size:16px;line-height:1.3;overflow-wrap:anywhere}
.couple-feedback{animation:couple-appear .18s ease-out}.couple-result-score{font-size:48px;line-height:1.1;font-variant-numeric:tabular-nums}.couple-result-score small{display:block;font-size:12px;line-height:1.3;letter-spacing:1px;margin-top:8px}.couple-profile{font-size:20px;line-height:1.3;border-bottom:1px solid #28272370;padding-bottom:8px;text-wrap:balance}.couple-fineprint{font-size:13px!important;color:#645b50}
@keyframes couple-breathe{50%{opacity:.68}}@keyframes couple-appear{from{opacity:.3}to{opacity:1}}
@media(max-height:620px){.couple-main{padding-block:10px}.couple-content{gap:10px}.couple-brand{font-size:22px}.couple-question{font-size:22px;line-height:1.25}.btn-option{min-height:44px;padding:9px 12px;font-size:17px}.couple-options{gap:9px}.paper-card{padding:18px 15px;gap:13px}.paper-card p{font-size:15px}.couple-result-score{font-size:42px}}
@media(max-width:350px){.couple-screen{padding-left:25px;padding-right:25px}.couple-brand{font-size:21px}.couple-question{font-size:22px}.btn-option{font-size:16px}.couple-pick span{font-size:15px}}
@media(prefers-reduced-motion:reduce){.couple-guide,.couple-feedback{animation:none}.btn-option{transition:none}}

.couple-hud .couple-title{font-size:22px;line-height:1.2;font-weight:400;max-width:72%;text-align:right;text-wrap:balance}
.couple-content.solo-playing{gap:18px}.solo-playing .couple-options{margin:0}
.solo-result{padding:18px 16px;gap:12px}.solo-result h2{font-size:24px}.solo-result .profile-copy{font-size:15px;line-height:1.4}
.result-picks{width:100%;margin:0;text-align:left}.result-picks>div{display:grid;grid-template-columns:68px minmax(0,1fr);gap:10px;padding:8px 0;border-bottom:1px solid #28272330}.result-picks dt{font-size:11px;line-height:1.4;color:#645b50}.result-picks dd{margin:0;font-size:15px;line-height:1.3;overflow-wrap:anywhere}
.result-actions{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px;width:100%}.result-action{min-height:44px;background:transparent;border:1px solid #28272390;border-radius:4px;padding:7px 3px;font-size:12px;line-height:1.3;color:#282723;white-space:normal;overflow-wrap:anywhere}
.share-status{font-size:13px!important;line-height:1.4!important;color:#645b50}.copy-text{display:block;width:100%;min-height:130px;padding:10px;border:1px solid #28272370;background:#fffdf1;color:#282723;font:13px/1.5 PaperType,Georgia,serif;user-select:text;-webkit-user-select:text;resize:vertical}
@media(max-height:620px){.solo-result{padding:16px 14px;gap:10px}.solo-result h2{font-size:23px}.result-picks>div{padding:6px 0}.couple-content.solo-playing{gap:14px}}
/* Keep the title, question and choices in one vertically centered group. */
.couple-screen[data-phase="playing"]{padding-top:calc(30px + env(safe-area-inset-top,0px));padding-bottom:calc(30px + env(safe-area-inset-bottom,0px))}
.couple-screen[data-phase="playing"] .couple-hud{position:absolute;top:calc(30px + env(safe-area-inset-top,0px));left:calc(30px + env(safe-area-inset-left,0px));right:calc(30px + env(safe-area-inset-right,0px))}
.couple-screen[data-phase="playing"] .couple-main{padding-block:0}
.couple-content.solo-playing{gap:18px;padding-block:4px}
.couple-playing-title{margin:0;font-size:24px;line-height:1.25;font-weight:400;text-wrap:balance;overflow-wrap:anywhere;flex:none}
.solo-playing .couple-question,.solo-playing .couple-options{flex:none}

`;
const gameStyle = document.createElement('style');
gameStyle.textContent = GAME_STYLES;
document.head.append(gameStyle);
document.documentElement.lang = 'ja';
function valuesFrom(config){
 const values={};for(const group of ['texts','tweaks','images'])for(const item of config[group]||[])values[item.id]=group==='images'?item.path:item.value;return values;
}
// A playful preference profile from this person's own picks, never a compatibility score.
function dateProfile(answers,config){
 const weights=[0,0,0,0];
 for(const [question,map,weight]of [[0,[0,1,2,3],3],[2,[2,2,0,0],1],[3,[3,1,2,0],2]]){
  const pick=answers[question];if(Number.isInteger(pick)&&pick>=0&&pick<4)weights[map[pick]]+=weight;
 }
 let index=Number.isInteger(answers[0])?answers[0]:0;
 for(let i=0;i<weights.length;i++)if(weights[i]>weights[index])index=i;
 return{title:config['PROFILE'+index+'_TITLE'],detail:config['PROFILE'+index+'_DESC']};
}
function resultText(config,questions,answers,profile){
 return[config.GAME_TITLE+' — '+profile.title,profile.detail,...questions.map((q,i)=>q.label+': '+q.options[answers[i]]),config.SHARE_INVITE].join('\n');
}
function drawResultCard(config,questions,answers,profile){
 const canvas=document.createElement('canvas');canvas.width=720;canvas.height=1120;const ctx=canvas.getContext('2d');
 if(!ctx)return null;
 const family='PaperType, Georgia, serif';
 function lines(value,size,maxWidth){
  ctx.font=`${size}px ${family}`;const rows=[];let line='';
  for(const word of String(value).split(/\s+/)){const next=line?line+' '+word:word;if(ctx.measureText(next).width<=maxWidth){line=next;continue;}if(line)rows.push(line);line=word;}
  if(line)rows.push(line);return rows;
 }
 const titleLines=lines(profile.title,40,570),detailLines=lines(profile.detail,25,570);
 const pickLines=questions.map((q,i)=>lines(q.options[answers[i]],29,570));
 const titleY=224,detailY=titleY+titleLines.length*48+12;
 let rowY=detailY+detailLines.length*34+48;
 const positions=pickLines.map(rows=>{const y=rowY;rowY+=30+rows.length*36+30;return y;});
 const height=Math.max(920,rowY+142);canvas.height=height;
 ctx.fillStyle='#eed1c4';ctx.fillRect(0,0,720,height);
 ctx.fillStyle='#28272315';for(let y=8;y<height;y+=18)for(let x=9;x<720;x+=18){ctx.beginPath();ctx.arc(x,y,.8,0,Math.PI*2);ctx.fill();}
 ctx.fillStyle='#fff7de';ctx.strokeStyle='#282723';ctx.lineWidth=3;ctx.beginPath();if(ctx.roundRect)ctx.roundRect(34,144,652,height-180,8);else ctx.rect(34,144,652,height-180);ctx.fill();ctx.stroke();
 ctx.fillStyle='#282723';ctx.textAlign='center';ctx.font=`38px ${family}`;ctx.fillText(config.GAME_TITLE,360,88);
 ctx.font=`18px ${family}`;ctx.fillStyle='#645b50';ctx.fillText(config.RES_TITLE,360,186);
 function write(rows,x,y,size,lineHeight,align='center',color='#282723'){ctx.font=`${size}px ${family}`;ctx.textAlign=align;ctx.fillStyle=color;rows.forEach((line,i)=>ctx.fillText(line,x,y+i*lineHeight));}
 write(titleLines,360,titleY,40,48);write(detailLines,360,detailY,25,34);
 questions.forEach((q,i)=>{const y=positions[i];write([q.label],76,y,19,24,'left','#645b50');write(pickLines[i],76,y+37,29,36,'left');ctx.strokeStyle='#28272335';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(76,y+48+pickLines[i].length*36);ctx.lineTo(644,y+48+pickLines[i].length*36);ctx.stroke();});
 write(lines(config.SHARE_INVITE,21,560),360,height-81,21,28);
 return canvas;
}
function App(){
 const[config,setConfig]=React.useState(()=>valuesFrom(DEFAULT_CONFIG));
 const[phase,setPhase]=React.useState('playing'),[round,setRound]=React.useState(0),[answers,setAnswers]=React.useState([]);
 const[notice,setNotice]=React.useState(''),[copyVisible,setCopyVisible]=React.useState(false),[sharing,setSharing]=React.useState(false),[saving,setSaving]=React.useState(false),[poster,setPoster]=React.useState('');
 const synth=React.useRef(null),audioReady=React.useRef(null),shareFile=React.useRef(null),answerLock=React.useRef(false);
 React.useEffect(()=>{
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),1600);let mounted=true;
  (async()=>{try{const response=await fetch('./game.config.json',{signal:controller.signal});if(!response.ok)return;const data=await response.json();if(mounted)setConfig({...valuesFrom(DEFAULT_CONFIG),...valuesFrom(data)});}catch(_){}finally{clearTimeout(timer);}})();
  return()=>{mounted=false;clearTimeout(timer);controller.abort();};
 },[]);
 React.useEffect(()=>()=>{synth.current?.dispose();},[]);
 const play=React.useCallback(()=>{
  try{if(!audioReady.current)audioReady.current=Promise.resolve(Tone.start()).then(()=>{synth.current=new Tone.Synth().toDestination();Tone.getContext().destination.volume.value=-10;}).catch(()=>{audioReady.current=null;});void audioReady.current?.then(()=>{if(!synth.current)return;try{synth.current.triggerAttackRelease('C4','16n',Tone.now());}catch(_){}});}catch(_){audioReady.current=null;}
 },[]);
 const questions=React.useMemo(()=>Array.from({length:4},(_,i)=>{const key='Q'+(i+1);return{text:config[key+'_TEXT'],label:config[key+'_LABEL'],options:Array.from({length:4},(_,j)=>config[key+'_O'+j])};}),[config]);
 const profile=React.useMemo(()=>dateProfile(answers,config),[answers,config]);
 const shareText=React.useMemo(()=>phase==='result'?resultText(config,questions,answers,profile):'',[phase,config,questions,answers,profile]);
 React.useEffect(()=>{
  if(phase!=='result')return;let current=true;shareFile.current=null;
  Promise.resolve(document.fonts?.ready).then(()=>{
   if(!current)return;const card=drawResultCard(config,questions,answers,profile);if(!card)return;
   try{setPoster(card.toDataURL('image/png'));card.toBlob(blob=>{if(current&&blob&&typeof File==='function')shareFile.current=new File([blob],'better-together.png',{type:'image/png'});},'image/png');}catch(_){}
  });return()=>{current=false;};
 },[phase,config,questions,answers,profile]);
 React.useEffect(()=>{answerLock.current=false;},[round,phase]);
 function choose(index){
  if(phase!=='playing'||answerLock.current||index<0||index>3)return;answerLock.current=true;play();
  const next=[...answers,index];setAnswers(next);
  if(next.length===questions.length)setPhase('result');else setRound(value=>value+1);
 }
 function restart(){play();answerLock.current=false;setRound(0);setAnswers([]);setPhase('playing');setNotice('');setCopyVisible(false);setPoster('');shareFile.current=null;}
 async function share(){
  if(sharing)return;setSharing(true);setNotice('');
  try{
   if(typeof navigator.share!=='function'){setNotice(config.SHARE_FALLBACK);return;}
   const payload={title:config.GAME_TITLE,text:shareText},file=shareFile.current;
   if(file&&typeof navigator.canShare==='function'&&navigator.canShare({files:[file]}))payload.files=[file];
   await navigator.share(payload);setNotice(config.SHARE_SUCCESS);
  }catch(error){if(error?.name!=='AbortError')setNotice(config.SHARE_FALLBACK);}finally{setSharing(false);}
 }
 async function copy(){
  setNotice('');try{if(!navigator.clipboard?.writeText)throw new Error("コピーできません");await navigator.clipboard.writeText(shareText);setCopyVisible(false);setNotice(config.COPY_SUCCESS);}catch(_){setCopyVisible(true);setNotice(config.COPY_MANUAL);}
 }
 function save(){
  if(saving)return;let dataURL=poster;
  try{if(!dataURL)dataURL=drawResultCard(config,questions,answers,profile)?.toDataURL('image/png');if(!dataURL)throw new Error("カードを表示できません");}catch(_){setNotice(config.SAVE_FAILURE);return;}
  if(typeof window.tt?.saveDataURL==='function'){
   setSaving(true);try{window.tt.saveDataURL({dataURL,filename:'better_together',extension:'png',saveToAlbum:'image',success(){setNotice(config.SAVE_SUCCESS);setSaving(false);},fail(){setNotice(config.SAVE_FAILURE);setSaving(false);},complete(){setSaving(false);}});}catch(_){setSaving(false);setNotice(config.SAVE_FAILURE);}return;
  }
  // The documented SDK permits a normal browser download only when its native album API is absent.
  try{const link=document.createElement('a');link.href=dataURL;link.download='better-together.png';document.body.append(link);link.click();link.remove();setNotice(config.SAVE_DOWNLOAD);}catch(_){setNotice(config.SAVE_FAILURE);}
 }
 return <main className="couple-screen" data-phase={phase}>
  <header className="couple-hud"><span aria-label={config.PROGRESS_LABEL+' '+(round+1)+' / '+questions.length}>{round+1}/{questions.length}</span>{phase!=='playing'&&<span className="couple-title">{config.GAME_TITLE}</span>}</header>
  <section className="couple-main"><div className={'couple-content'+(phase==='playing'?' solo-playing':'')}>
   {phase==='playing'&&<><h1 className="couple-playing-title">{config.GAME_TITLE}</h1><h2 className="couple-question">{questions[round].text}</h2><div className="couple-options">{questions[round].options.map((option,index)=><button key={index} className="btn-option" onClick={()=>choose(index)}>{option}</button>)}</div></>}
   {phase==='result'&&<section className="paper-card solo-result" aria-live="polite">
    <h2>{profile.title}</h2><p className="profile-copy">{profile.detail}</p>
    <dl className="result-picks">{questions.map((question,index)=><div key={index}><dt>{question.label}</dt><dd>{question.options[answers[index]]}</dd></div>)}</dl>
    <button className="btn-black share-button" disabled={sharing} onClick={share}>{config.SHARE_BTN}</button>
    <div className="result-actions"><button className="result-action" onClick={copy}>{config.COPY_BTN}</button><button className="result-action" disabled={saving} onClick={save}>{saving?config.SAVE_BUSY:config.SAVE_BTN}</button><button className="result-action" onClick={restart}>{config.RESTART_BTN}</button></div>
    {notice&&<p className="share-status" role="status">{notice}</p>}{copyVisible&&<textarea className="copy-text" aria-label={config.COPY_BTN} readOnly value={shareText} autoFocus onFocus={event=>event.currentTarget.select()}/>}
   </section>}
  </div></section>
 </main>;
}
ReactDOM.createRoot(document.getElementById('root')).render(<App/>);
