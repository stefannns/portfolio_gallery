(() => {
  const viewport = document.getElementById('fyp-viewport');
  const fit = document.getElementById('fyp-fit');
  const frame = document.getElementById('fyp-frame');
  // Keep the tested phone layout intact; resize the full FYP as one surface.
  // This also leaves the game's canvas coordinates in its own CSS pixels.
  const width = 402;
  const height = 874;
  function resize() {
    if (!viewport.clientWidth || !viewport.clientHeight) return;
    const scale = Math.min(1, viewport.clientWidth / width, viewport.clientHeight / height);
    fit.style.width = `${width * scale}px`;
    fit.style.height = `${height * scale}px`;
    fit.style.setProperty('--fyp-scale', String(scale));
    frame.style.transform = `scale(${scale})`;
  }
  resize();
  if (typeof ResizeObserver === 'function') new ResizeObserver(resize).observe(viewport);
  window.addEventListener('resize', resize);
  window.visualViewport?.addEventListener('resize', resize);
  const feed = new URL('/app/home', location.href);
  feed.searchParams.set('review', 'batch');
  feed.searchParams.set('showcase', 'graffiti');
  feed.searchParams.set('feed', 'playable-batch-graffiti-getaway');
  feed.searchParams.set('lang', 'en');
  feed.searchParams.set('pilot', 'graffiti');
  feed.searchParams.set('revision', 'graffiti-r5-embed');
  feed.searchParams.set('fypViewport', 'phone');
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
