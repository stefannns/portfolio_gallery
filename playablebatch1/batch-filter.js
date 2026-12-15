/* Review categories are keyed by stable task IDs, never by mutable list numbers. */
(function (root) {
  'use strict';
  const batch1TaskIds = Object.freeze([
    'playable2_20260924214501_peqvrc',
    'playable_20260924213804_34rslj',
    'playable2_20260927020828_5pmrhn',
    'playable2_20260927020828_oumj12',
    'playable2_20260927020828_86gl5z',
    'playable2_20260927020828_y5a1vt',
    'playable2_20260927020825_hjn7q5',
    'playable2_20260927020825_n4r34c',
    'playable2_20260927020825_lnwh1h',
    'playable2_20260927020825_ufhwuj',
    'playable2_20260927021136_x3i163',
    'playable2_20260928024549_3bsc4d',
    'playable2_20260928030211_tdjer2',
    'playable2_20260928030642_uthymy',
    'playable2_20260928030932_n6urd6',
    'playable2_20260928031559_rckaf4',
    'playable2_20260928031734_t68did',
    'playable2_20261001225611_zgfls0',
    'playable2_20261001225611_23t98b',
    'playable2_20261001225821_af5uee',
    'playable2_20261001225842_2d0kul',
    'playable2_20261001230052_xrken6b',
    'playable2_20261001230122_0sowkn',
    'playable2_20261001230352_h4uxll',
    'playable2_20261001230412_o52e38',
    'playable2_20261013020955_2hyyml',
    'playable2_20261013021144_kzqdfu',
    '01_petme_9gw00a_game',
    'playable_20260727203355_w1cgvm',
    '05c_timemachine_male_black_wall',
    'mianbao',
    'playable_20260807211217_q9i9d6',
    '06a_coloring_game_final',
    '02e_pickalook_p8xys3_game',
    'playable_20261015220925_0pn002',
    'bead_loop_20261019',
    'height_together_20261019',
    'eh_catch_the_hair_20261020'
  ]);
  const batch2TaskIds = Object.freeze([
    "playable2_20260927020825_kxh9p4",
    "playable2_20260928023148_i47u62",
    "playable2_20260928023148_kiq9wu",
    "playable2_20260928024159_iasubp",
    "playable2_20261001225611_9its9h",
    "playable2_20261001230222_8qptsc",
    "eh_feed_your_friend_20261020",
    "eh_hair_shave_20261020",
    "eh_makeover_20261020",
    "playable2_20261028202811_hz9v37",
    "playable2_20261028202811_rf6gbi",
    "playable2_20261028202811_dsl58j",
    "playable2_20261028202811_gia8r5",
    "playable2_20261028202811_5uuyhb",
    "playable2_20261028202811_ke0xpl",
    "playable2_20261029183430_hxuf8g",
    "playable2_20261029183430_v5avg1",
    "playable2_20261029183430_9mlt5d_88b",
    "playable2_20261029183430_ctpmni",
    "playable2_20261029183430_cvsxhd",
    "playable2_20261105004109_ifgmqt",
    "playable2_20261106233254_5hr2uj",
    "playable2_20261106233254_pa6hu0",
    "playable2_20261106233254_599qyk",
    "playable2_20261106233254_j7lmui"
]);
  // Batch 3 is curated explicitly; all remaining active games belong to Other.
  const batch3TaskIds = Object.freeze([
    'playable2_20260927021659_jfkvov', // 11
    'playable2_20261001230001_ag49cj', // 50
    'playable2_20261001230112_0ivocb', // 52
    'playable2_20261013020814_b973b1', // 60
    'playable2_20261106233254_un2vyl', // 92 Alpine Skiing, restored to Batch 3.
    'strand_hair_salon', // 97
    'multi_sport_reflex', // 98
    'neon_dash', // 99
    'tilt_etch_sketch',
    'tilt_magic_eight',
    'tilt_cat_jump',
    'tilt_fortune_sticks',
    'tilt_christmas_cabin',
    'camera_meme_face',
    'camera_photo_puzzle',
    'camera_doodle_booth',
    'mic_voice_flight',
    'mic_karate_shout',
    'mic_wake_puppy',
    'mic_sugar_animals',
    'mic_pixel_dino',
    'friends_avatar_merge',
    'friends_bubble_shooter',
    'friends_billiards',
    'friends_bowling',
    'friends_whack_a_mole',
    'friends_connect_four',
    'friends_tic_tac_toe',
    'friends_award_scratch',
    'friends_tilt_pick',
    'friends_crystal_fortune',
    'friends_personality_quiz',
    'meme_klondike',
    // 125b is the finalized Batch 3 version; original 125 remains in Other.
    'acupuncture_flick_125b',
    'neon_ufo_runner_r1',
    'orbit_switch_r1',
  ]);
  const membership = new Set(batch1TaskIds);
  const batch2Membership = new Set(batch2TaskIds);
  const batch3Membership = new Set(batch3TaskIds);
  const topicBatch = root.PlayableTopicBatch || (typeof module === 'object' && module.exports ? require('./topic-games.js') : {games: [], sections: []});
  const topicTaskIds = Object.freeze(topicBatch.games.filter(game => game.batchCategory !== 'other').map(game => game.taskId));
  const topicMembership = new Set(topicTaskIds);
  const outsideMembership = new Set(topicBatch.games.filter(game => game.batchCategory === 'other').map(game => game.taskId));
  const topicSections = Object.freeze(topicBatch.sections);
  const outsideSections = Object.freeze(topicBatch.outsideSections || []);
  const topicSectionOrder = new Map(topicSections.map((section, index) => [section.id, index]));
  const outsideSectionOrder = new Map(outsideSections.map((section, index) => [section.id, index]));
  const topicSectionByTask = new Map(topicBatch.games.map(game => [game.taskId, game.topicSection]));
  const topicItemOrder = new Map(topicBatch.games.filter(game => Number.isFinite(game.topicOrder)).map(game => [game.taskId, game.topicOrder]));
  const normalizeSection = value => {
    const section = topicBatch.sectionAliases?.[value] || value;
    return topicSections.some(item => item.id === section) ? section : 'all';
  };
  const sectionOf = game => topicSectionByTask.get(game?.taskId) || null;
  const storageKey = 'playable-review-batch-v1';
  const normalizeBatch = value => ['all', 'batch1', 'batch2', 'batch3', 'topics', 'other'].includes(value) ? value : 'all';
  const categoryOf = game => topicMembership.has(game?.taskId) ? 'topics' : membership.has(game?.taskId) ? 'batch1' : batch2Membership.has(game?.taskId) ? 'batch2' : batch3Membership.has(game?.taskId) ? 'batch3' : 'other';
  const batchLabels = Object.freeze({all:'All',batch1:'Batch 1 · 已发布',batch2:'Batch 2 · 已发布',batch3:'Batch 3 · 已发布',topics:'话题运营',other:'Other'});
  const publicationStatusOf = game => ['batch1','batch2','batch3'].includes(categoryOf(game)) ? 'published' : null;
  const matchesBatch = (game, value) => {
    if (root.PlayableReviewCatalog?.removedTaskIds.includes(game?.taskId)) return false;
    const batch = normalizeBatch(value);
    return batch === 'all' || categoryOf(game) === batch;
  };
  const matchesQuery = (game, query) => {
    const q = String(query || '').trim().toLowerCase();
    return !q || [game.name, game.spreadsheetName, game.base, game.taskId, game.spreadsheetTaskId, game.number].filter(value => value != null).join(' ').toLowerCase().includes(q);
  };
  const filterGames = (games, state = {}) => {
    const filtered = games.filter(game => matchesBatch(game, state.batch) && matchesQuery(game, state.query) && (state.batch !== 'topics' || normalizeSection(state.section) === 'all' || sectionOf(game) === normalizeSection(state.section)));
    if (state.batch !== 'topics' && state.batch !== 'other') return filtered;
    const order = state.batch === 'topics' ? topicSectionOrder : outsideSectionOrder;
    const sectionCount = state.batch === 'topics' ? topicSections.length : outsideSections.length;
    // Keep both category sidebars and FYP pools grouped without renumbering games.
    return filtered.sort((a, b) =>
      (order.get(sectionOf(a)) ?? sectionCount) -
      (order.get(sectionOf(b)) ?? sectionCount) ||
      (topicItemOrder.get(a.taskId) ?? Number.MAX_SAFE_INTEGER) -
      (topicItemOrder.get(b.taskId) ?? Number.MAX_SAFE_INTEGER));
  };
  // Only an explicit deep link may widen a saved category. Search is list-only.
  const reveal = (game, state = {}) => ({
    batch: matchesBatch(game, state.batch) ? normalizeBatch(state.batch) : outsideMembership.has(game?.taskId) ? 'other' : 'all',
    query: String(state.query || ''),
    section: state.batch === 'topics' && normalizeSection(state.section) !== 'all' ? sectionOf(game) || 'all' : 'all'
  });
  const neighbor = (games, currentTaskId, direction) => {
    const index = games.findIndex(game => game.taskId === currentTaskId);
    if (index < 0) return null;
    return games[index + (direction === 'next' ? 1 : -1)] || null;
  };
  const model = Object.freeze({batch1TaskIds, batch2TaskIds, batch3TaskIds, topicTaskIds, topicSections, outsideSections, normalizeSection, sectionOf, storageKey, normalizeBatch, categoryOf, batchLabels, publicationStatusOf, matchesBatch, matchesQuery, filterGames, reveal, neighbor});
  if (typeof module === 'object' && module.exports) module.exports = model;
  else root.PlayableBatchFilter = model;
})(typeof window === 'object' ? window : globalThis);
