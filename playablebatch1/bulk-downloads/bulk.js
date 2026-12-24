(() => {
  'use strict';
  const ui = window.TranslationUI;
  const t = ui?.t || (text => text);
  const trigger = document.getElementById('bulk-download');
  const manifestURL = new URL('./manifest.json', document.currentScript.src);
  const languages = [['en-ja', t('英日双语')], ['en', t('英语')], ['ja', t('日语')]];
  const groups = ['all', 'topics', 'published', 'templates', 'capsules', 'ink', 'flora'];
  const dialog = document.createElement('dialog');
  dialog.id = 'bulk-dialog';
  dialog.setAttribute('aria-labelledby', 'bulk-title');
  dialog.setAttribute('aria-describedby', 'bulk-note');
  dialog.innerHTML = `
    <div class="bulk-heading">
      <div>
        <h2 id="bulk-title">${t('批量下载')}</h2>
        <p id="bulk-note">${t('选择语言下载 ZIP。校对稿请单独导出 CSV。')}</p>
      </div>
      <button id="bulk-close" type="button" aria-label="${t('关闭批量下载')}" autofocus>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>
      </button>
    </div>
    <div class="bulk-content">
      <div class="bulk-message" role="status"></div>
      <div class="bulk-list"></div>
    </div>`;
  document.body.append(dialog);
  const status = dialog.querySelector('.bulk-message');
  const list = dialog.querySelector('.bulk-list');
  const content = dialog.querySelector('.bulk-content');
  const closer = dialog.querySelector('#bulk-close');
  let pending = false;

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function size(bytes) {
    const unit = bytes >= 1e9 ? 'GB' : bytes >= 1e6 ? 'MB' : 'KB';
    const value = bytes / ({GB:1e9, MB:1e6, KB:1e3})[unit];
    return Number(value.toFixed(value < 10 ? 2 : 1)) + ' ' + unit;
  }

  function row(group) {
    const all = group.id === 'all';
    const title = all ? t('全部作品') : t(group.title);
    const item = element('div', '', 'bulk-row');
    item.dataset.bulkGroup = group.id;
    item.setAttribute('role', 'group');
    item.setAttribute('aria-label', title);
    const name = element('div', '', 'bulk-name');
    name.append(element('strong', title), element('span', group.games + (ui?.isEnglish ? (group.games === 1 ? ' game' : ' games') : ' 款')));
    item.append(name);
    for (const [lang, label] of languages) {
      const file = group.archives.find(a => a.language === lang);
      const url = new URL(file.url, manifestURL);
      if (!['http:', 'https:'].includes(url.protocol) || !file.url || !(file.bytes > 0)) throw Error('Invalid download');
      const link = element('a');
      link.href = url.href;
      link.download = file.filename;
      link.dataset.bulkLang = lang;
      link.setAttribute('aria-label', (ui?.isEnglish ? 'Download ' : '下载') + title + ' · ' + label + ', ' + size(file.bytes));
      if (url.origin !== location.origin) {
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
      }
      const text = element('span');
      text.append(element('span', label), element('small', size(file.bytes)));
      link.append(trigger.querySelector('svg').cloneNode(true), text);
      item.append(link);
    }
    return item;
  }

  async function load() {
    if (pending || list.childElementCount) return;
    pending = true;
    status.hidden = false;
    status.textContent = t('正在加载下载列表…');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(manifestURL, {cache:'no-cache', signal:controller.signal});
      if (!response.ok) throw Error('Manifest unavailable');
      const data = await response.json();
      const items = groups.map(id => row(data.groups.find(group => group.id === id)));
      list.replaceChildren(items[0], element('h3', t('按项目下载')), ...items.slice(1));
      status.hidden = true;
    } catch {
      const retry = element('button', t('重新加载'));
      retry.type = 'button';
      retry.addEventListener('click', () => {
        closer.focus();
        load();
      });
      status.replaceChildren(element('p', t('下载列表加载失败，请稍后重试。')), retry);
    } finally {
      clearTimeout(timeout);
      pending = false;
    }
  }

  trigger.addEventListener('click', () => {
    dialog.showModal();
    content.scrollTop = 0;
    load();
  });
  closer.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right ||
        event.clientY < box.top || event.clientY > box.bottom) dialog.close();
  });
  dialog.addEventListener('close', () => trigger.focus({preventScroll:true}));
})();
