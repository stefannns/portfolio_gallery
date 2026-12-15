/* Finished batches offer Italian, English and Japanese; topic prototypes retain their originals. */
(() => {
  const languages = ['it', 'en', 'ja'];
  const normalize = value => languages.includes(value) ? value : 'it';
  let requested = normalize(new URLSearchParams(location.search).get('lang'));
  const originalNames = new WeakMap();
  const topic = game => !!game && window.PlayableTopicGames?.some(item => item.taskId === game.taskId);
  const current = () => window.PlayableReviewLibrary?.getCurrent();
  function version(game, lang = requested) {
    if (!game || topic(game)) return null;
    return lang === 'it' ? window.PlayableItalianGames?.[game.taskId] : window.PlayableLocalizedGames?.[game.taskId]?.[lang];
  }
  function languageFor(game) {
    if (topic(game)) return 'en';
    if (!game || version(game, requested)) return requested;
    return version(game, 'it') ? 'it' : 'en';
  }
  function title(game) {
    if (!game) return '';
    return version(game, languageFor(game))?.name || originalNames.get(game) || game.name;
  }
  function apply(games) {
    for (const game of games || []) {
      if (!originalNames.has(game)) originalNames.set(game, game.name);
      game.name = title(game);
    }
  }
  function source(game, fallback) {
    const lang = languageFor(game), variant = version(game, lang);
    if (!variant) return fallback;
    const url = new URL(variant.entry, location.href);
    url.searchParams.set('lang', lang);
    if (variant.revision) url.searchParams.set('localeVersion', variant.revision);
    return url.href;
  }
  function cover(game) {
    const variant = version(game, languageFor(game));
    if (!variant?.cover) return undefined;
    const url = new URL(variant.cover, location.href);
    if (variant.coverRevision || variant.revision) url.searchParams.set('v', variant.coverRevision || variant.revision);
    return url.href;
  }
  function reflect(game = current()) {
    const effective = languageFor(game);
    document.querySelectorAll('[data-game-language]').forEach(control => {
      for (const option of control.options) option.disabled = !!game && (topic(game) ? option.value !== 'en' : !version(game, option.value));
      control.value = effective;
      control.disabled = !!game && (topic(game) || [...control.options].filter(option => !option.disabled).length < 2);
    });
    document.querySelectorAll('[data-language-note]').forEach(note => {
      note.hidden = !game || effective === requested;
      note.textContent = topic(game) ? 'This prototype is available in English.' : 'This game is available in ' + ({it: 'Italian', en: 'English', ja: 'Japanese'}[effective]) + '.';
    });
    const url = new URL(location.href);
    // Retain the chosen library language while visiting an English-only prototype.
    url.searchParams.set('lang', requested);
    history.replaceState(history.state, '', url);
  }
  function set(value) {
    const next = normalize(value);
    if (next === requested) { reflect(); return; }
    requested = next;
    apply(window.PlayableReviewLibrary?.games);
    reflect();
    window.dispatchEvent(new CustomEvent('playable-review-language-change', {detail: {language: requested}}));
  }
  document.addEventListener('change', event => {
    if (event.target?.matches('[data-game-language]')) set(event.target.value);
  });
  document.addEventListener('DOMContentLoaded', () => { apply(window.PlayableReviewLibrary?.games); reflect(); });
  window.PlayableReviewLocale = {get language() { return languageFor(current()); }, get requestedLanguage() { return requested; }, languageFor, version, title, source, cover, apply, supported: (game, lang = requested) => !!version(game, lang), reflect, set};
})();
