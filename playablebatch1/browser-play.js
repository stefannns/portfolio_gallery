(() => {
  const script = document.currentScript;
  const scriptUrl = new URL(script.src);
  const base = scriptUrl.protocol === 'file:' && script.dataset.localBrowserBase
    ? script.dataset.localBrowserBase
    : scriptUrl;
  const pageUrl = new URL('./browser-play.html', base);
  const runtimeVersion = scriptUrl.searchParams.get('v') || 'fyp-2';
  const reviewLanguage = value => ['it', 'en', 'ja'].includes(value) ? value : 'it';
  const runtimes = ['/playablebatch1/tiktok/index.html', '/playablebatch1/topic-fyp/index.html'];

  function urlFor(game, feedUrl, restrictToPool) {
    const url = new URL(pageUrl);
    const feed = new URL(feedUrl);
    url.searchParams.set('game', game.taskId);
    const language = reviewLanguage(feed.searchParams.get('lang'));
    url.searchParams.set('lang', language);
    const pool = feed.searchParams.get('reviewPool');
    if (pool) url.searchParams.set('reviewPool', pool);
    if (runtimes.includes(feed.pathname)) url.searchParams.set('runtime', feed.pathname);
    const entry = new URL(game.src, pageUrl);
    url.searchParams.set('v', window.PlayableReviewLocale?.version(game, language)?.revision || entry.searchParams.get('v') || entry.searchParams.get('revision') || runtimeVersion);
    return url.href;
  }
  window.PlayableBrowser = {urlFor};

  const player = document.getElementById('browser-player');
  if (!player) return;

  const params = new URLSearchParams(location.search);
  const task = params.get('game');
  const message = document.getElementById('browser-message');
  if (!task || !/^[a-z0-9_-]+$/i.test(task)) {
    message.textContent = 'Choose a game from the Playable review page to open its For You feed.';
    return;
  }

  const fit = document.getElementById('browser-fit');
  const frame = document.getElementById('browser-feed');
  const requestedRuntime = params.get('runtime');
  const registered = Object.hasOwn(window.PlayableLocalizedGames || {}, task);
  const runtime = runtimes.includes(requestedRuntime) ? requestedRuntime : registered ? runtimes[0] : frame.dataset.feedRuntime;
  const feed = new URL(runtime, pageUrl);
  const language = reviewLanguage(params.get('lang'));
  const pool = params.get('reviewPool');
  feed.searchParams.set('review', 'batch');
  feed.searchParams.set('feed', 'playable-batch-' + task);
  feed.searchParams.set('lang', language);
  feed.searchParams.set('v', params.get('v') || runtimeVersion);
  if (pool) feed.searchParams.set('reviewPool', pool);

  const logicalWidth = 390;
  const logicalHeight = 844;

  // Scale the full phone viewport, including the original feed chrome.
  function resize() {
    const scale = Math.min(player.clientWidth / logicalWidth, player.clientHeight / logicalHeight);
    fit.style.width = logicalWidth * scale + 'px';
    fit.style.height = logicalHeight * scale + 'px';
    frame.style.transform = `scale(${scale})`;
  }

  document.documentElement.lang = language;
  frame.style.width = logicalWidth + 'px';
  frame.style.height = logicalHeight + 'px';
  message.hidden = true;
  fit.hidden = false;
  resize();

  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null;
  observer?.observe(player);
  window.addEventListener('resize', resize);
  frame.addEventListener('load', () => {
    frame.contentWindow?.postMessage({
      type: 'safe-area:set',
      safeArea: {top: '0px', bottom: '0px', left: '0px', right: '0px'},
      fullScreen: true,
      hostProvidesPhoneChrome: false,
    }, feed.origin);
  });
  frame.src = feed.href;
})();
