(() => {
  'use strict';
  // Interface language is independent of the playable's ?lang=en/ja parameter.
  const isEnglish = new URLSearchParams(location.search).get('ui') === 'en';
  const copy = {
    '翻译工作台': 'Translation workbench',
    '返回 Playable lab': 'Back to Playable lab',
    '翻译项目': 'Translation collections',
    '话题作品': 'Topic games',
    '已上线冷启动-1': 'Live cold start 1',
    'Ink 模板': 'Ink templates',
    '胶囊与模板': 'Capsules & templates',
    '已上线冷启动-2': 'Live cold start 2',
    '模板': 'Templates',
    '胶囊': 'Capsules',
    '批量下载': 'Bulk download',
    '导出 CSV': 'Export CSV',
    '正在加载翻译清单…': 'Loading translations…',
    '搜索编号或中英日名称': 'Search by ID or title',
    '搜索作品': 'Search games',
    '筛选分类': 'Filter by category',
    '作品目录': 'Game directory',
    '选择作品': 'Choose a game',
    '没有匹配的作品': 'No matching games',
    '清除筛选': 'Clear filters',
    '英日试玩': 'English and Japanese previews',
    '上一款': 'Previous game',
    '重新试玩': 'Restart preview',
    '下一款': 'Next game',
    '试玩语言': 'Preview language',
    '下载游戏包': 'Download game packages',
    '试玩和 ZIP 使用原包文案，校对稿请导出 CSV': 'Previews and ZIPs use the packaged copy. Export CSV to share your edits.',
    '含可编辑源码、运行文件、资源清单和检查脚本 · 校对稿请导出 CSV': 'Includes editable source, playable files, an asset list and a check script. Export CSV to share edits.',
    '画面文案已同步至英日试玩，可导出 CSV 校对。': 'The English and Japanese previews include the translated on-screen copy. Export CSV to review it.',
    '英日对照': 'English / Japanese',
    '还原本作': 'Reset edits',
    '作品文案': 'Game copy',
    '配置标签': 'Configuration labels',
    '其他文案': 'Other copy',
    '导出翻译表': 'Export translations',
    'CSV 包含英日原文、校对稿和字段标识。草稿仅保存在当前浏览器。': 'The CSV includes the original English and Japanese copy, your edits and field IDs. Drafts are saved only in this browser.',
    '导出范围': 'Export scope',
    '取消': 'Cancel',
    '下载 CSV': 'Download CSV',
    '全部分类': 'All categories',
    '暂时无法获取清单，请刷新重试。': 'The game list is unavailable. Refresh the page to try again.',
    '已修改': 'Edited',
    '基础模板': 'Base template',
    '无法保存到浏览器，请在关闭前导出 CSV。': 'Your edits could not be saved in this browser. Export CSV before closing.',
    '已在此浏览器保存 {count} 处修改 · 导出 CSV 可分享校对稿': '{count} changes saved in this browser · Export CSV to share your edits',
    '修改仅保存在此浏览器，可导出 CSV。': 'Edits are saved only in this browser. Export CSV to share them.',
    '日文封面 · 17 张 GIF': 'Japanese covers · 17 GIFs',
    '关闭': 'Close',
    '选择日文封面': 'Choose a Japanese cover',
    '上一张封面': 'Previous cover',
    '下一张封面': 'Next cover',
    '下载当前 GIF': 'Download this GIF',
    '下载全部 17 张 ZIP': 'Download all 17 GIFs',
    '下载完整源码和运行包': 'Download source and playable files',
    '日语源码 ZIP': 'Japanese source ZIP',
    '英文源码 ZIP': 'English source ZIP',
    '下载日语版 ZIP': 'Japanese ZIP',
    '下载英文版 ZIP': 'English ZIP',
    '日文封面': 'Japanese cover',
    '封面图库': 'Cover gallery',
    '预览和下载本模板日文封面': 'Preview and download this template’s Japanese cover',
    '浏览全部 17 张日文封面': 'Browse all 17 Japanese covers',
    '新窗口试玩': 'Open preview',
    '当前作品': 'Current game',
    '当前列表': 'Current list',
    '全部作品与模板': 'All games and templates',
    '仅修改过的字段': 'Edited fields only',
    '清除这款作品的全部本地修改，恢复英日原文？': 'Clear all local edits for this game and restore the original English and Japanese copy?',
    '翻译清单加载失败，请刷新重试。': 'Translations could not be loaded. Refresh the page to try again.',
    '英日双语': 'English + Japanese',
    '英语': 'English',
    '日语': 'Japanese',
    '选择语言下载 ZIP。校对稿请单独导出 CSV。': 'Choose a language to download the ZIP. Export your edits separately as CSV.',
    '关闭批量下载': 'Close bulk download',
    '全部作品': 'All games',
    '正在加载下载列表…': 'Loading downloads…',
    '按项目下载': 'Download by collection',
    '重新加载': 'Reload',
    '下载列表加载失败，请稍后重试。': 'Downloads could not be loaded. Try again.',
    '作品名称': 'Game title',
    '标题': 'Title',
    '关卡文案': 'Level text',
    '目标颜色文案': 'Target color text',
    '匹配进度文案': 'Match progress text',
    '过关提示语': 'Level complete message',
    '下一关按钮': 'Next level button',
    '投稿按钮': 'Post button',
    '引导文案': 'Instructions',
    '完成文案': 'Completion message',
    '结果文案': 'Result text',
    '成功提示': 'Success message',
    '提示文案': 'Hint text',
    '开始提示': 'Start prompt',
    '高度单位': 'Height unit',
    '香草': 'Vanilla',
    '巧克力': 'Chocolate',
    '草莓': 'Strawberry',
    '结算标题': 'Results title',
    '结算高度': 'Final height',
    '再来一次': 'Play again',
    '投稿': 'Post',
    '个人最佳文案': 'Personal best text',
    '画面文案': 'On-screen text',
    '游戏标题': 'Game title',
    '玩法引导': 'How to play',
    '下一件按钮': 'Next item button',
    '喷雾瓶': 'Spray bottle',
    '手刷': 'Brush',
    '水枪': 'Water gun',
    '吸尘器': 'Vacuum cleaner',
    '进度标签': 'Progress label',
    '模板介绍': 'Template description',
    '创作提示词': 'Creation prompt',
    '美术风格': 'Art style',
    '兴趣说明完整句': 'Full interest description',
    '默认好友昵称': 'Default friend nickname',
    '默认昵称': 'Default nickname',
    '示例昵称': 'Example nickname',
    '备用结语': 'Fallback ending',
    '头像替代文字': 'Avatar alt text',
    '计时单位': 'Timer unit',
    '图片替代文字': 'Image alt text',
    '资源加载失败': 'Asset loading error',
    '制作状态': 'Creation status',
    '上一题': 'Previous question',
    '标题第二行': 'Title, second line',
    '浏览器下载': 'Browser download'
  };
  function t(text, values = {}) {
    const translated = isEnglish ? (copy[text] || text) : text;
    return translated.replace(/\{(\w+)\}/g, (_, key) => values[key] ?? '{' + key + '}');
  }
  const groups = Object.fromEntries(Object.entries({topics:'话题作品',published:'已上线冷启动-1',ink:'Ink 模板',capsules:'胶囊与模板',flora:'已上线冷启动-2'}).map(([key,value]) => [key,t(value)]));
  const sections = isEnglish
    ? {pets:'Pets',magic:'Magic effects',batch1:'Batch 1',batch2:'Batch 2',batch3:'Batch 3',ink:'Base templates',template:'Templates',capsule:'Capsules',creative:'Creative & DIY',quiz:'Quizzes & questions',puzzle:'Puzzles',action:'Challenges',social:'Friends',surprise:'Surprises'}
    : {pets:'宠物',magic:'魔法特效',batch1:'Batch 1',batch2:'Batch 2',batch3:'Batch 3',ink:'基础模板',template:'模板',capsule:'胶囊',creative:'创意与 DIY',quiz:'测评与问答',puzzle:'益智',action:'挑战',social:'好友互动',surprise:'惊喜'};
  function fieldLabel(text) {
    if (!isEnglish) return text;
    return t(text)
      .replace(/^源码 · /, 'Source · ')
      .replace(/^资源说明 · /, 'Asset description · ')
      .replace(/^画面文案 /, 'On-screen text ')
      .replace(/^界面文案 /, 'Interface text ')
      .replace(/^对话 /, 'Dialogue ');
  }
  window.TranslationUI = {isEnglish,t,groups,sections,fieldLabel};
  document.documentElement.lang = isEnglish ? 'en' : 'zh-Hans';
  document.title = t('翻译工作台') + ' · Playable lab';
  document.querySelectorAll('[data-ui-text]').forEach(node => {node.textContent = t(node.dataset.uiText);});
  document.querySelectorAll('[data-ui-attributes]').forEach(node => {
    node.dataset.uiAttributes.split(',').forEach(attr => node.setAttribute(attr,t(node.getAttribute(attr))));
  });
  const picker = document.getElementById('ui-language');
  picker.value = isEnglish ? 'en' : 'zh';
  picker.addEventListener('change', () => {
    const url = new URL(location.href);
    url.searchParams.set('ui',picker.value);
    location.assign(url);
  });
})();
