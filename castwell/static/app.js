'use strict';

(() => {
  const $ = (id) => document.getElementById(id);
  const ACTIVE = new Set(['queued', 'downloading', 'transcribing', 'detecting', 'rendering']);
  const STATUS = {
    downloaded: ['Audio downloaded', 'download'], cancelled: ['Preparation cancelled', 'info'],
    available: ['Ready to prepare', 'clock'], queued: ['In the queue', 'clock'],
    downloading: ['Downloading audio', 'download'], transcribing: ['Transcribing', 'text'],
    detecting: ['Finding advertisements', 'spark'], rendering: ['Creating cleaned audio', 'spark'],
    ready: ['Ready to listen', 'check'], review: ['Review suggested cuts', 'info'], error: ['Needs attention', 'info'],
  };
  const PALETTES = [['#5e7364', '#f4e8cb'], ['#cc8065', '#342c31'], ['#c5b985', '#343f37'], ['#6b8093', '#eee5cd'], ['#6c6889', '#f1d5bc'], ['#9f614f', '#f4d8b7']];
  const CATALOGUE_PAGE_SIZE = 48;
  const state = {
    episodes: [], settings: {}, selected: new Set(), filter: 'all', search: '', detail: null,
    cuts: [], cutsDirty: false, cutEditToken: null, audioVersion: 'original', activeTab: 'transcript',
    listSignature: '', episodesETag: '', episodesPayload: null, transcriptSignature: '', cutsSignature: '', refreshBusy: false,
    detailRequest: 0, actionBusy: false, lastFocus: null, loaded: false,
    podcast: '', podcasts: [], visibleEpisodes: [], catalogueLimit: CATALOGUE_PAGE_SIZE, catalogueKey: '',
    featuredId: null, policyBusy: false, exportBusy: false,
    sort: 'newest', feeds: [], jobs: [], feedBusy: new Set(), feedRefreshRunning: false,
    waveform: null, waveformKey: '', waveformBusy: false, markStart: null,
    pendingSeek: null, pendingPlay: false, playbackCuts: [], lastPositionSave: 0, lastPosition: null, positionWrite: null,
    cutPreview: null,
    transcriptVersion: 'original', cleanedTranscript: null, cleanedKey: '', cleanedBusy: false,
    modelPreparing: false, settingsLoaded: false, settingsBusy: false,
    revisions: [], progressWarning: false,
  };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function icon(name) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    node.classList.add('icon');
    node.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', `#i-${name}`);
    node.append(use);
    return node;
  }
  function visible(id, show) { $(id).hidden = !show; }
  function showError(id, error) {
    $(id).textContent = error ? error.message || String(error) : '';
    visible(id, Boolean(error));
  }
  function toast(message, error = false) {
    const node = el('div', `toast${error ? ' error' : ''}`, message);
    $('toasts').append(node);
    window.setTimeout(() => node.remove(), 6500);
  }
  async function api(path, options = {}) {
    const libraryRequest = path === '/api/episodes' && (options.method || 'GET').toUpperCase() === 'GET';
    const response = await fetch(path, {
      ...options,
      ...(libraryRequest ? { cache: 'no-store' } : {}),
      headers: { ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }), ...(libraryRequest && state.episodesETag ? { 'If-None-Match': state.episodesETag } : {}), ...options.headers },
      ...(options.body !== undefined ? { body: options.body instanceof FormData ? options.body : JSON.stringify(options.body) } : {}),
    });
    if (libraryRequest && response.status === 304) {
      if (state.episodesPayload) return state.episodesPayload;
      state.episodesETag = '';
      throw new Error('The library refresh did not include episode data. Retrying automatically.');
    }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const detail = payload.error || payload.detail || `Request failed (${response.status}).`;
      throw new Error(typeof detail === 'string' ? detail : JSON.stringify(detail));
    }
    if (libraryRequest) {
      state.episodesETag = response.headers.get('ETag') || '';
      state.episodesPayload = payload;
    }
    return payload;
  }
  function episodeURL(id, suffix = '') { return `/api/episodes/${encodeURIComponent(id)}${suffix}`; }
  function mediaURL(id, variant) {
    const episode = state.detail?.id === id ? state.detail : state.episodes.find((item) => item.id === id);
    const version = variant === 'cleaned' ? episode?.media_version : null;
    return `/media/${encodeURIComponent(id)}/${variant}${version ? `?v=${encodeURIComponent(version)}` : ''}`;
  }
  function seconds(value) { const n = Number(value); return Number.isFinite(n) ? Math.max(0, n) : 0; }
  function boundaryText(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return '';
    const rounded = Number(n.toFixed(6));
    // Hide floating-point tails near a microsecond without changing stored cuts.
    return Math.abs(n - rounded) <= Number.EPSILON * Math.max(1, Math.abs(n)) * 4 ? String(rounded) : String(n);
  }
  function clock(value) {
    const n = Math.floor(seconds(value));
    return n >= 3600 ? `${Math.floor(n / 3600)}:${String(Math.floor(n % 3600 / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}` : `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
  }
  function duration(value) {
    if (!seconds(value)) return '';
    const minutes = Math.max(1, Math.round(seconds(value) / 60));
    return minutes >= 60 ? `${Math.floor(minutes / 60)} hr ${minutes % 60 ? `${minutes % 60} min` : ''}`.trim() : `${minutes} min`;
  }
  function date(value) {
    if (!value) return '';
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined });
  }
  function plainText(value) {
    return String(value || '').replace(/<[^>]*>/g, '').replace(/&(?:amp|lt|gt|quot|apos|nbsp);/g, (entity) => ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&nbsp;': ' ' }[entity]));
  }
  function statusBadge(episode) {
    const [label, glyph] = STATUS[episode.status] || [episode.status || 'Ready to prepare', 'clock'];
    const busy = ACTIVE.has(episode.status);
    const badge = el('span', `status-badge ${busy ? 'busy' : episode.status || ''}`);
    badge.append(busy ? el('span', 'status-spinner') : icon(glyph), document.createTextNode(label));
    return badge;
  }
  function cover(episode, play = false) {
    const node = el('div', 'cover');
    let hash = 0;
    for (const ch of String(episode.podcast || episode.title || 'Podcast')) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
    const palette = PALETTES[hash % PALETTES.length];
    node.style.setProperty('--cover-bg', palette[0]);
    node.style.setProperty('--cover-fg', palette[1]);
    node.append(el('div', 'cover-pattern'), el('span', 'cover-title', episode.podcast || episode.title || 'Podcast'));
    const footer = el('span', 'cover-footer', 'A GOOD LISTEN');
    footer.prepend(icon('headphones'));
    node.append(footer);
    if (episode.image) {
      try {
        const url = new URL(episode.image, window.location.origin);
        if (['http:', 'https:'].includes(url.protocol)) {
          const image = el('img');
          image.src = url.href;
          image.alt = '';
          image.loading = 'lazy';
          image.referrerPolicy = 'no-referrer';
          image.addEventListener('error', () => image.remove(), { once: true });
          node.append(image);
        }
      } catch (_) { /* A missing or malformed cover uses the local artwork. */ }
    }
    if (play) { const button = el('span', 'cover-play'); button.append(icon('play')); node.append(button); }
    return node;
  }
  function renderSelection() {
    const count = state.selected.size;
    visible('selection-bar', count > 0);
    const matchingSelected = state.visibleEpisodes.reduce((total, episode) => total + Number(state.selected.has(episode.id)), 0);
    const outside = count - matchingSelected;
    $('selection-count').textContent = `${count.toLocaleString()} episode${count === 1 ? '' : 's'} selected${outside > 0 ? ` · ${outside.toLocaleString()} outside current filters` : ''}`;
    const eligibleCount = preparationCandidates().length;
    const prepareLabel = count ? `Prepare ${count.toLocaleString()} selected` : eligibleCount ? `Prepare all ${eligibleCount.toLocaleString()}` : 'Prepare all';
    $('process-label').textContent = prepareLabel;
    $('batch-scope-note').textContent = count
      ? 'Each episode uses its podcast’s ad preference when queued.'
      : state.search || state.podcast || state.filter !== 'all'
        ? 'Prepare all ignores filters. Use Select matching episodes to include only these results across all pages.'
        : 'Selection includes matches on every page. Prepare all follows each podcast’s ad preference.';
    const empty = !state.episodes.length;
    visible('hero-upload', empty);
    document.querySelector('.batch-selection-tools').hidden = empty;
    visible('hero-process', empty || count || eligibleCount);
    visible('process-button', Boolean(count || eligibleCount));
    $('hero-process').classList.toggle('primary', empty);
    $('hero-process').classList.toggle('subtle', !empty);
    $('hero-process').replaceChildren(document.createTextNode(empty ? 'Add a podcast' : prepareLabel), icon('arrow'));
    const processable = eligibleCount > 0;
    $('process-button').disabled = state.actionBusy || (count === 0 && !processable);
    $('hero-process').disabled = state.actionBusy || (state.episodes.length > 0 && !processable && count === 0);
    for (const control of $('selection-bar').querySelectorAll('button, select')) control.disabled = state.actionBusy || state.policyBusy || state.exportBusy;
    $('select-visible').disabled = state.actionBusy || !state.visibleEpisodes.length;
    $('select-visible').setAttribute('aria-label', `Select all ${state.visibleEpisodes.length} matching episodes, including unloaded pages`);
    $('select-failed').disabled = state.actionBusy || !state.episodes.some((episode) => !episode.archived && ['error', 'cancelled'].includes(episode.status));
    visible('select-podcast', Boolean(state.podcast));
    $('select-podcast').disabled = state.actionBusy;
    $('batch-prepare').textContent = `Prepare ${count} selected`;
    for (const checkbox of document.querySelectorAll('.select-episode input')) {
      checkbox.checked = state.selected.has(checkbox.dataset.episodeId);
      checkbox.closest('.episode-card').classList.toggle('is-selected', checkbox.checked);
    }
  }
  function setActionBusy(busy) {
    state.actionBusy = busy;
    // A library refresh can render these views while an action is pending.
    // Restore all shared controls even when later catalogue polls are unchanged.
    renderSelection();
    renderPodcastPanel();
    renderDetail();
  }
  function card(episode) {
    const article = el('article', 'episode-card');
    const select = el('label', 'select-episode');
    const checkbox = el('input');
    checkbox.type = 'checkbox';
    checkbox.dataset.episodeId = episode.id;
    checkbox.checked = state.selected.has(episode.id);
    checkbox.setAttribute('aria-label', `Select ${episode.title}`);
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) state.selected.add(episode.id); else state.selected.delete(episode.id);
      renderSelection();
    });
    select.append(checkbox);
    const open = el('button', 'card-open');
    open.setAttribute('aria-label', `Open ${episode.title}`);
    open.dataset.episodeId = episode.id;
    open.addEventListener('click', () => openDetail(episode.id));
    open.append(cover(episode, true));
    const content = el('div', 'card-content');
    content.append(el('p', 'card-podcast', episode.podcast || 'Podcast'), el('h3', 'card-title', episode.title || 'Untitled episode'));
    const meta = el('div', 'card-meta');
    if (duration(episode.duration)) meta.append(icon('clock'), document.createTextNode(duration(episode.duration)));
    if (date(episode.published)) {
      if (meta.childNodes.length) meta.append(el('span', 'meta-dot', '•'));
      meta.append(document.createTextNode(date(episode.published)));
    }
    if (!meta.childNodes.length) meta.append(document.createTextNode('Ready for your rotation'));
    content.append(meta);
    const bottom = el('div', 'card-bottom');
    bottom.append(statusBadge(episode), icon(episode.has_transcript ? 'text' : 'arrow'));
    open.append(content, bottom);
    const favorite = el('button', `card-favorite${episode.favorite ? ' selected' : ''}`);
    favorite.dataset.episodeId = episode.id;
    favorite.append(icon('heart'));
    favorite.setAttribute('aria-label', `${episode.favorite ? 'Unfavorite' : 'Favorite'} ${episode.title}`);
    favorite.setAttribute('aria-pressed', String(Boolean(episode.favorite)));
    favorite.addEventListener('click', () => updateEpisodeState(episode.id, { favorite: !episode.favorite }).catch((error) => toast(error.message, true)));
    article.append(select, open, favorite);
    if (episode.played || seconds(episode.position) > 0) {
      const progress = el('div', 'card-listening-progress');
      progress.title = episode.played ? 'Played' : `Continue from ${clock(episode.position)}`;
      progress.setAttribute('aria-label', progress.title);
      const fill = el('span');
      fill.style.width = `${episode.played ? 100 : Math.min(100, seconds(episode.position) / Math.max(1, seconds(episode.duration)) * 100)}%`;
      progress.append(fill); article.append(progress);
      if (episode.played) content.append(el('span', 'played-label', 'Played'));
    }
    const policy = el('span', `card-policy ${episode.ad_mode === 'keep' ? 'keep' : 'remove'}`, audioLabel(episode));
    policy.title = episode.ad_mode === 'keep' ? 'This podcast keeps the original audio.' : 'Only saved, approved cuts are removed from rendered audio.';
    content.append(policy);
    return article;
  }
  function audioLabel(episode) {
    if (episode.ad_mode === 'keep') return 'Keep original';
    if (episode.preferred_version === 'cleaned') return 'Reviewed audio';
    if (episode.status === 'review') return episode.has_cleaned ? 'Preview only · Needs review' : 'Ad review pending';
    return episode.export_ready ? 'Original audio' : 'Remove ads after review';
  }
  function podcastFor(episode) {
    return state.podcasts.find((podcast) => podcast.id === episode?.podcast_id)
      || state.podcasts.find((podcast) => podcast.title === episode?.podcast);
  }
  function inPodcast(episode, podcast = state.podcast) {
    return !podcast || episode.podcast_id === podcast || episode.podcast === podcast;
  }
  function selectedPodcast() {
    return state.podcasts.find((podcast) => podcast.id === state.podcast || podcast.title === state.podcast);
  }
  function podcastSource(podcast) {
    return podcast.source === 'local' ? 'Local recordings' : podcast.subscribed ? 'RSS subscription' : 'Retained RSS show';
  }
  function episodeCount(count) {
    return `${Number(count || 0).toLocaleString()} episode${Number(count) === 1 ? '' : 's'}`;
  }
  function choosePodcast(id) {
    state.podcast = id;
    $('podcast-filter').value = id;
    renderList();
    $('collection-title').scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  }
  function renderPodcastPanel() {
    const podcast = selectedPodcast();
    visible('podcast-panel', Boolean(podcast));
    if (!podcast) return;
    $('podcast-panel-cover').replaceChildren(cover({ podcast: podcast.title, image: podcast.image }));
    $('podcast-panel-title').textContent = podcast.title;
    $('podcast-panel-meta').textContent = `${podcastSource(podcast)} · ${episodeCount(podcast.episode_count)} · ${Number(podcast.downloaded_count || 0).toLocaleString()} downloaded · ${Number(podcast.review_count || 0).toLocaleString()} awaiting review`;
    $('podcast-ad-mode').value = podcast.ad_mode;
    $('podcast-ad-mode').disabled = state.policyBusy || state.actionBusy;
    $('podcast-prepare').disabled = state.policyBusy || state.actionBusy;
    $('podcast-policy-note').textContent = podcast.ad_mode === 'keep' ? 'New preparation jobs download and transcribe this podcast. Preferred playback and exports use the original audio.' : 'Prepare to find sponsor reads and standalone promos. Review the suggestions and export to use your edits for playback.';
  }
  function renderDiscovery() {
    const episodes = state.episodes.filter((episode) => !episode.archived);
    // A fully archived library has no featured episode.
    document.querySelector('.hero').hidden = state.episodes.length > 0 && !episodes.length;
    const latest = [...episodes].sort((a, b) => (Date.parse(b.published || b.created_at) || 0) - (Date.parse(a.published || a.created_at) || 0));
    const continuing = episodes.filter((episode) => episode.has_audio && !episode.played && seconds(episode.position) > 0).sort((a, b) => (Date.parse(b.last_played || b.updated_at) || 0) - (Date.parse(a.last_played || a.updated_at) || 0));
    const featured = continuing[0] || latest[0];
    state.featuredId = featured?.id || null;
    visible('hero-detail', Boolean(featured));
    if (featured) {
      $('hero-eyebrow').replaceChildren(icon('headphones'), document.createTextNode(continuing.length ? ' CONTINUE YOUR CONVERSATION' : ' YOUR NEXT GREAT LISTEN'));
      $('hero-title').textContent = featured.title || 'Your next episode';
      $('hero-meta').textContent = [featured.podcast, duration(featured.duration), continuing.length ? `Resume at ${clock(featured.position)}` : date(featured.published), audioLabel(featured)].filter(Boolean).join(' · ');
      $('hero-description').textContent = plainText(featured.description).slice(0, 210) || (featured.status === 'review' ? 'Open Ad review to check suggestions and export your listening copy.' : 'Choose how this podcast handles ads, then prepare an episode or a batch.');
      $('hero-feature-cover').replaceChildren(cover(featured));
      $('hero-detail').replaceChildren(icon(featured.has_audio ? 'play' : 'info'), document.createTextNode(continuing.length ? 'Continue listening' : featured.has_audio ? 'Listen now' : 'View episode'));
    }
    const scrollPositions = new Map([...document.querySelectorAll('.episode-rail, .podcast-rail')].map((rail) => [rail.id, rail.scrollLeft]));
    visible('podcasts-section', state.podcasts.length > 0);
    $('podcast-rail').replaceChildren(...state.podcasts.map((podcast) => {
      const button = el('button', `podcast-card${state.podcast === podcast.id ? ' selected' : ''}`);
      button.dataset.podcastId = podcast.id;
      button.setAttribute('aria-label', `Browse ${podcast.title}. ${podcastSource(podcast)}. ${episodeCount(podcast.episode_count)}. ${podcast.ad_mode === 'keep' ? 'Keep original' : 'Remove ads after review'}.`);
      button.append(cover({ podcast: podcast.title, image: podcast.image }), el('h3', '', podcast.title), el('p', 'podcast-source', podcastSource(podcast)), el('p', '', episodeCount(podcast.episode_count)), el('span', 'podcast-policy-badge', podcast.ad_mode === 'keep' ? 'Keep original' : 'Remove ads after review'));
      button.addEventListener('click', () => choosePodcast(podcast.id));
      return button;
    }));
    const browseHome = !state.podcast && !state.search && state.filter === 'all';
    visible('library-rails', browseHome);
    const definitions = [
      ['continue', 'Continue listening', 'Pick up where you left off', continuing],
      ['latest', 'Fresh in your library', 'New conversations to get into', latest],
      ['ready', 'Ready to listen', "Prepared using each podcast's preference", episodes.filter((episode) => episode.export_ready && !ACTIVE.has(episode.status))],
      ['review', 'Your review queue', 'Check the suggestions and save your decisions before rendering', episodes.filter((episode) => episode.status === 'review')],
    ];
    $('library-rails').replaceChildren(...definitions.filter((definition) => definition[3].length).map(([id, title, subtitle, items]) => {
      const section = el('section', `catalogue-section rail-${id}`);
      section.setAttribute('aria-labelledby', `rail-title-${id}`);
      const heading = el('div', 'rail-heading');
      const text = el('div');
      const h2 = el('h2', '', title); h2.id = `rail-title-${id}`;
      text.append(h2, el('p', '', subtitle));
      const navigation = el('div', 'rail-navigation');
      const rail = el('div', 'episode-rail'); rail.id = `rail-${id}`; rail.tabIndex = 0; rail.setAttribute('aria-label', title);
      for (const direction of [-1, 1]) {
        const button = el('button', 'icon-button'); button.append(icon('arrow'));
        button.dataset.direction = direction; button.setAttribute('aria-label', `${direction < 0 ? 'Previous' : 'Next'} ${title.toLocaleLowerCase()}`);
        button.addEventListener('click', () => scrollRail(rail, direction));
        navigation.append(button);
      }
      heading.append(text, navigation); rail.append(...items.slice(0, 12).map(card)); section.append(heading, rail);
      return section;
    }));
    for (const rail of document.querySelectorAll('.episode-rail, .podcast-rail')) if (scrollPositions.has(rail.id)) rail.scrollLeft = scrollPositions.get(rail.id);
    renderPodcastPanel();
  }
  function scrollRail(rail, direction) {
    rail.scrollBy({ left: direction * Math.max(200, rail.clientWidth * 0.85), behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
  function renderList() {
    const active = document.activeElement;
    const focus = active?.closest('.episode-card') ? { container: active.closest('.episode-rail')?.id || 'episodes', id: active.dataset.episodeId, type: active.matches('input') ? 'input' : active.classList.contains('card-favorite') ? '.card-favorite' : '.card-open' }
      : active?.classList.contains('podcast-card') ? { container: 'podcast-rail', podcast: active.dataset.podcastId } : null;
    const catalogueKey = JSON.stringify([state.filter, state.search, state.podcast, state.sort]);
    if (catalogueKey !== state.catalogueKey) {
      state.catalogueKey = catalogueKey;
      state.catalogueLimit = CATALOGUE_PAGE_SIZE;
    }
    const search = state.search.toLocaleLowerCase();
    const episodes = state.episodes.filter((episode) => {
      if (state.filter === 'archived' ? !episode.archived : episode.archived) return false;
      if (state.filter === 'favorites' && !episode.favorite) return false;
      if (state.filter === 'unplayed' && episode.played) return false;
      if (!inPodcast(episode)) return false;
      if (state.filter === 'ready' && (!episode.export_ready || ACTIVE.has(episode.status))) return false;
      if (state.filter === 'review' && episode.status !== 'review') return false;
      return !search || `${episode.title} ${episode.podcast} ${plainText(episode.description)}`.toLocaleLowerCase().includes(search);
    });
    episodes.sort((a, b) => {
      if (state.sort === 'title') return String(a.title || '').localeCompare(String(b.title || ''));
      if (state.sort === 'duration') return (seconds(a.duration) || Infinity) - (seconds(b.duration) || Infinity);
      if (state.sort === 'recent') return (Date.parse(b.last_played || b.updated_at) || 0) - (Date.parse(a.last_played || a.updated_at) || 0);
      const order = (Date.parse(b.published || b.created_at) || 0) - (Date.parse(a.published || a.created_at) || 0);
      return state.sort === 'oldest' ? -order : order;
    });
    state.visibleEpisodes = episodes;
    const renderedEpisodes = episodes.slice(0, state.catalogueLimit);
    $('episodes').replaceChildren(...renderedEpisodes.map(card));
    $('catalogue-page-count').textContent = `Showing ${renderedEpisodes.length.toLocaleString()} of ${episodes.length.toLocaleString()} matching episode${episodes.length === 1 ? '' : 's'}`;
    const remaining = episodes.length - renderedEpisodes.length;
    $('show-more-episodes').textContent = `Show ${Math.min(CATALOGUE_PAGE_SIZE, remaining).toLocaleString()} more`;
    visible('catalogue-paging', episodes.length > 0);
    visible('show-more-episodes', remaining > 0);
    const podcasts = [...state.podcasts].sort((a, b) => a.title.localeCompare(b.title));
    const podcastKey = JSON.stringify(podcasts);
    if ($('podcast-filter').dataset.key !== podcastKey) {
      $('podcast-filter').replaceChildren(new Option('All podcasts', ''), ...podcasts.map((podcast) => new Option(podcast.title, podcast.id)));
      $('podcast-filter').dataset.key = podcastKey;
      if (!podcasts.some((podcast) => podcast.id === state.podcast)) state.podcast = '';
      $('podcast-filter').value = state.podcast;
    }
    $('episodes').setAttribute('aria-busy', 'false');
    visible('empty-state', !state.episodes.length && state.loaded);
    visible('no-results', state.episodes.length > 0 && episodes.length === 0);
    renderDiscovery();
    renderSelection();
    if (focus && !active.isConnected) {
      const parent = $(focus.container);
      const replacement = parent && [...parent.querySelectorAll(focus.podcast ? '.podcast-card' : focus.type)].find((node) => focus.podcast ? node.dataset.podcastId === focus.podcast : node.dataset.episodeId === focus.id);
      replacement?.focus({ preventScroll: true });
    }
  }
  function renderStats(stats = {}) {
    const count = stats.episodes ?? state.episodes.length;
    $('nav-count').textContent = count;
    $('stat-episodes').textContent = Number(count).toLocaleString();
    $('stat-ready').textContent = state.episodes.filter((item) => item.export_ready && !item.archived && !ACTIVE.has(item.status)).length.toLocaleString();
    $('stat-removed').textContent = `${Math.floor(seconds(stats.removed_seconds ?? state.episodes.reduce((sum, item) => sum + seconds(item.removed_seconds), 0)) / 60).toLocaleString()} min`;
    $('collection-count').textContent = `${count} episode${count === 1 ? '' : 's'}`;
    const review = state.episodes.filter((item) => !item.archived && item.status === 'review').length;
    $('review-count').textContent = review;
    visible('review-count', review > 0);
  }
  async function refreshLibrary() {
    if (state.refreshBusy) return;
    state.refreshBusy = true;
    try {
      const responses = await Promise.allSettled([api('/api/episodes'), api('/api/podcasts')]);
      if (responses[0].status === 'rejected') throw responses[0].reason;
      const payload = responses[0].value;
      state.episodes = payload.episodes || [];
      if (responses[1].status === 'fulfilled') state.podcasts = responses[1].value.podcasts || [];
      state.settings = { ...state.settings, ...payload.settings };
      visible('home-source', Boolean(state.settings.home_server));
      state.loaded = true;
      for (const id of state.selected) if (!state.episodes.some((item) => item.id === id)) state.selected.delete(id);
      const signature = JSON.stringify([state.episodes, state.podcasts]);
      if (signature !== state.listSignature) { state.listSignature = signature; renderList(); }
      renderStats(payload.stats || {});
      showError('library-error', responses[1].status === 'rejected' ? new Error('Episodes loaded, but podcast preferences could not be refreshed. Retrying automatically.') : null);
      if (state.detail) await refreshDetail(state.detail.id);
      await refreshQueue();
    } catch (error) {
      showError('library-error', new Error(`Couldn’t refresh your library. ${error.message}`));
      $('episodes').setAttribute('aria-busy', 'false');
      if (!state.loaded) $('episodes').replaceChildren();
    } finally { state.refreshBusy = false; }
  }
  function openImport() {
    state.lastFocus = document.activeElement;
    showError('import-error', null);
    showDialog('import-dialog');
    $('feed-url').focus();
  }
  async function importFeed(event) {
    event.preventDefault();
    const button = $('import-submit');
    button.disabled = true;
    button.textContent = 'Adding podcast…';
    showError('import-error', null);
    try {
      const result = await api('/api/feeds', { method: 'POST', body: { url: $('feed-url').value.trim() } });
      $('import-dialog').close();
      $('feed-url').value = '';
      toast(`${result.added ?? 0} new episode${result.added === 1 ? '' : 's'} added to your library.`);
      await refreshLibrary();
    } catch (error) { showError('import-error', error); }
    finally { button.disabled = false; button.replaceChildren(document.createTextNode('Add to my library '), icon('arrow')); }
  }
  async function processEpisodes(ids, downloadOnly = false) {
    if (state.actionBusy || state.policyBusy) return;
    if (!ids.length) {
      if (!state.episodes.length) openImport(); else toast('Your episodes are already prepared or in the queue.');
      return;
    }
    if (ids.length >= 50 && !window.confirm(downloadOnly
      ? `Download originals for ${ids.length.toLocaleString()} episodes?\n\nAudio downloads run in the local queue. A large selection can take a long time and use significant disk space.`
      : `Prepare ${ids.length.toLocaleString()} episodes?\n\nAudio downloads and transcription run in the local queue, following each podcast's ad preference. A large selection can take a long time.`)) return;
    setActionBusy(true);
    try {
      if (!downloadOnly && state.cutsDirty && ids.includes(state.detail?.id)) throw new Error('Save your open episode cut changes before preparing it in a batch.');
      const result = await submitBatch(downloadOnly ? '/api/download' : '/api/process', ids, {}, 'POST', downloadOnly ? 'Download originals' : 'Prepare episodes');
      const count = typeof result.queued === 'number' ? result.queued : ids.length;
      renderBatchResult(result, downloadOnly ? 'Download originals' : 'Prepare episodes');
      const failed = result.results.filter((item) => item.status === 'failed').length;
      toast(failed ? `${count} queued · ${failed} submissions need attention. See the episode results.` : count ? `${count} episode${count === 1 ? '' : 's'} queued ${downloadOnly ? 'for download' : 'for preparation'}.` : 'No new jobs queued. See the episode results.', failed > 0);
      renderList();
      await refreshLibrary();
    } catch (error) { toast(error.message, true); }
    finally { setActionBusy(false); }
  }
  function queueSelectedOrAll() {
    const ids = state.selected.size ? [...state.selected] : preparationCandidates().map((item) => item.id);
    return processEpisodes(ids);
  }
  function preparationCandidates() {
    return state.episodes.filter((episode) => !episode.archived && ['available', 'downloaded', 'cancelled', 'error'].includes(episode.status));
  }
  function renderBatchResult(payload, label) {
    const results = payload.results || [];
    const counts = results.reduce((summary, result) => { summary[result.status] = (summary[result.status] || 0) + 1; return summary; }, {});
    const summary = Object.entries(counts).map(([status, count]) => `${count} ${status}`).join(' · ');
    $('batch-result-summary').textContent = `${label}: ${summary || `${payload.queued || payload.updated || 0} accepted`}`;
    $('batch-results').replaceChildren(...results.map((result) => {
      const episode = state.episodes.find((item) => item.id === result.episode_id);
      const podcast = state.podcasts.find((item) => item.id === result.podcast_id);
      const row = el('div', `batch-result-row ${result.status === 'failed' ? 'failed' : ''}`);
      row.append(el('strong', '', episode?.title || podcast?.title || result.episode_id || result.podcast_id || 'Podcast'));
      row.append(el('span', '', [result.status, result.detail, result.ad_mode === 'keep' ? 'Keep original' : result.ad_mode === 'remove' ? 'Remove ads after review' : ''].filter(Boolean).join(' · ')));
      return row;
    }));
    visible('batch-result-panel', true);
    $('batch-result-panel').querySelector('details').open = results.some((result) => result.status === 'failed');
  }
  async function submitBatch(path, ids, changes = {}, method = 'POST', label = 'Batch') {
    const results = [];
    for (let offset = 0; offset < ids.length; offset += 500) {
      const chunk = ids.slice(offset, offset + 500);
      try {
        const result = await api(path, { method, body: { ids: chunk, ...changes } });
        results.push(...(result.results || []));
      } catch (error) {
        results.push(...ids.slice(offset).map((id) => ({ [path === '/api/podcasts' ? 'podcast_id' : 'episode_id']: id, status: 'failed', detail: `Submission could not be confirmed: ${error.message}. Check the queue before retrying.` })));
        break;
      }
      if (ids.length > 500) renderBatchResult({ results }, `${label} · submitted ${Math.min(ids.length, offset + 500)} of ${ids.length}`);
    }
    return { results, queued: results.filter((result) => result.status === 'queued').length, updated: results.filter((result) => result.status === 'updated').length };
  }
  async function batchAction(path, label, changes = {}, method = 'POST') {
    if (state.actionBusy || !state.selected.size) return;
    const ids = [...state.selected];
    if (changes.retranscribe && ids.length >= 50 && !window.confirm(`Regenerate transcripts for ${ids.length.toLocaleString()} episodes?\n\nSpeech recognition runs again in the local queue. New preparation jobs follow each podcast's ad preference. A large selection can take a long time.`)) return;
    setActionBusy(true);
    try {
      if (['/api/render', '/api/process'].includes(path) && state.cutsDirty && ids.includes(state.detail?.id)) throw new Error('Save the open episode cut decisions before changing its audio or transcript in a batch.');
      const result = await submitBatch(path, ids, changes, method, label);
      renderBatchResult(result, label); await refreshLibrary();
    } catch (error) { toast(error.message, true); }
    finally { setActionBusy(false); }
  }
  async function savePodcastPolicy(podcast, adMode, errorTarget = 'podcast-policy-error') {
    if (!podcast || state.policyBusy) return;
    state.policyBusy = true; renderSelection(); renderPodcastPanel(); renderDetail();
    showError(errorTarget, null);
    try {
      await api(`/api/podcasts/${encodeURIComponent(podcast.id)}`, { method: 'PATCH', body: { ad_mode: adMode } });
      await refreshLibrary();
      toast(`${podcast.title}: ${adMode === 'keep' ? 'keep original audio' : 'remove ads after review'}. Preference saved.`);
    } catch (error) { showError(errorTarget, error); }
    finally { state.policyBusy = false; renderSelection(); renderPodcastPanel(); renderDetail(); }
  }
  async function saveSelectedPodcastPolicies() {
    if (state.policyBusy || !state.selected.size) return;
    const ids = [...new Set(state.episodes.filter((episode) => state.selected.has(episode.id)).map((episode) => podcastFor(episode)?.id).filter(Boolean))];
    if (!ids.length) { toast('These episodes do not have a podcast preference yet.', true); return; }
    state.policyBusy = true; renderSelection();
    try {
      const result = await submitBatch('/api/podcasts', ids, { ad_mode: $('batch-ad-mode').value }, 'PATCH', 'Podcast preferences');
      renderBatchResult(result, 'Podcast preferences'); await refreshLibrary();
    } catch (error) { toast(error.message, true); }
    finally { state.policyBusy = false; renderSelection(); renderPodcastPanel(); renderDetail(); }
  }
  function selectEpisodes(episodes) {
    for (const episode of episodes) state.selected.add(episode.id);
    renderSelection();
    if (state.selected.size) $('selection-bar').scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'nearest' });
  }
  async function exportSelected() {
    if (!state.selected.size || state.exportBusy) return;
    const ids = [...state.selected];
    if (ids.length > 500) { toast('Select up to 500 episodes per archive. Audio and transcript payloads have a combined 10 GiB limit; export larger selections in smaller batches.', true); return; }
    const version = $('batch-export-version').value;
    if (version !== 'original' && state.cutsDirty && ids.includes(state.detail?.id)) { toast('Save or discard the open episode cut changes before exporting edited audio.', true); return; }
    state.exportBusy = true; renderSelection();
    // A native form lets the browser stream large audio archives to disk.
    // No audio bytes are collected in a JavaScript Blob or local storage.
    const form = el('form'); form.method = 'POST'; form.action = '/api/export/archive/form'; form.target = 'castwell-export-download';
    const payload = el('input'); payload.type = 'hidden'; payload.name = 'payload'; payload.value = JSON.stringify({ ids, version, include_transcripts: $('batch-export-transcripts').checked });
    form.append(payload); document.body.append(form); form.submit(); form.remove();
    const ready = state.episodes.filter((episode) => ids.includes(episode.id) && !ACTIVE.has(episode.status) && (version === 'cleaned' ? episode.has_cleaned : version === 'original' ? episode.has_audio : episode.export_ready));
    $('batch-result-summary').textContent = `Archive requested: ${ready.length} audio files ready · ${ids.length - ready.length} unavailable. Check report.json in the ZIP for the final result.`;
    $('batch-results').replaceChildren(...state.episodes.filter((episode) => ids.includes(episode.id)).map((episode) => {
      const row = el('div', 'batch-result-row'); row.append(el('strong', '', episode.title), el('span', '', ready.includes(episode) ? 'Available for export' : 'Audio not ready; included in the archive report')); return row;
    }));
    visible('batch-result-panel', true);
    window.setTimeout(() => { state.exportBusy = false; renderSelection(); }, 1500);
  }
  async function openDetail(id) {
    if (state.detail?.id === id) {
      state.lastFocus = document.activeElement;
      // Pick up another device's progress on a deliberate reopen. Never move
      // an active player, an unsaved seek or a playhead being used for review.
      const audio = $('audio-player');
      const shared = state.episodes.find((episode) => episode.id === id);
      if (shared && !$('episode-dialog').open && audio.paused && audio.readyState >= 1 &&
          !audio.seeking && state.pendingSeek === null && !state.positionWrite && state.lastPosition === Number(playhead().toFixed(2))) {
        const target = state.audioVersion === 'cleaned' ? cleanTime(seconds(shared.position)) : seconds(shared.position);
        if (Math.abs(audio.currentTime - target) > 0.01) {
          audio.currentTime = target;
          state.lastPosition = Number(playhead().toFixed(2));
        }
      }
      showDialog('episode-dialog'); updateMiniPlayer(); drawWaveform(); return;
    }
    if (state.cutsDirty && !window.confirm('Discard your unsaved cut changes and open another episode?')) return;
    stopCutPreview();
    await persistPosition(true);
    state.lastFocus = document.activeElement;
    state.detail = state.episodes.find((episode) => episode.id === id) || { id };
    state.cuts = [];
    state.cutsDirty = false;
    state.audioVersion = state.detail.preferred_version || (state.detail.ad_mode !== 'keep' && state.detail.has_cleaned ? 'cleaned' : 'original');
    state.transcriptSignature = '';
    state.cutsSignature = '';
    state.waveform = null; state.waveformKey = ''; state.waveformBusy = false;
    state.markStart = null; state.revisions = [];
    state.lastPosition = null; state.lastPositionSave = 0; state.positionWrite = null;
    state.pendingSeek = seconds(state.detail.position); state.pendingPlay = false;
    state.transcriptVersion = state.audioVersion;
    state.cleanedTranscript = null; state.cleanedKey = ''; state.cleanedBusy = false;
    $('transcript-version').value = state.transcriptVersion;
    visible('cut-history', false); updateMarkControls();
    $('transcript-search').value = '';
    showError('detail-error', null);
    switchTab('transcript');
    renderDetail(true);
    showDialog('episode-dialog'); updateMiniPlayer();
    $('episode-dialog').scrollTop = 0;
    await refreshDetail(id);
  }
  async function refreshDetail(id) {
    const request = ++state.detailRequest;
    try {
      const result = await api(episodeURL(id));
      if (request !== state.detailRequest || !state.detail || state.detail.id !== id) return;
      state.detail = result.episode || result;
      renderDetail();
    } catch (error) { if (state.detail?.id === id && $('episode-dialog').open) showError('detail-error', error); }
  }
  function renderDetail(initial = false) {
    const episode = state.detail;
    if (!episode) return;
    if (initial) $('detail-cover').replaceChildren(cover(episode));
    $('detail-title').textContent = episode.title || 'Episode';
    $('detail-podcast').textContent = episode.podcast || 'Podcast';
    $('detail-meta').textContent = [date(episode.published), duration(episode.duration)].filter(Boolean).join(' · ');
    $('detail-status').replaceChildren(statusBadge(episode));
    $('detail-ad-mode').value = episode.ad_mode || 'remove';
    $('detail-ad-mode').disabled = state.policyBusy || state.actionBusy || !podcastFor(episode);
    $('detail-policy-note').textContent = episode.ad_mode === 'keep' ? 'Preparation and preferred playback keep original audio.' : state.settings.ai_policy === 'scene' && !state.settings.review_only ? 'Resolved cuts create a listening copy. Unresolved episodes keep their original audio.' : 'Review suggested cuts before removing audio.';
    $('detail-description').textContent = plainText(episode.description);
    visible('detail-description', Boolean(episode.description));
    if (episode.error) showError('detail-error', new Error(episode.error));
    else if (ACTIVE.has(episode.status)) showError('detail-error', null);
    const busy = ACTIVE.has(episode.status);
    visible('detail-progress', busy || Boolean(episode.progress));
    if (busy) {
      const status = STATUS[episode.status]?.[0] || 'Preparing episode';
      $('detail-progress').textContent = `${status}${typeof episode.progress === 'string' && episode.progress ? ` · ${episode.progress}` : ''}. You can keep browsing while this runs.`;
    } else $('detail-progress').textContent = episode.progress || '';
    $('detail-process').disabled = busy || state.actionBusy;
    visible('detail-download', !episode.has_audio);
    $('detail-download').disabled = busy || state.actionBusy || episode.has_audio;
    visible('detail-cancel', busy);
    $('detail-cancel').disabled = state.actionBusy;
    $('detail-favorite').setAttribute('aria-pressed', String(Boolean(episode.favorite)));
    $('detail-favorite').classList.toggle('selected', Boolean(episode.favorite));
    $('detail-favorite').replaceChildren(icon('heart'), document.createTextNode(episode.favorite ? 'Favorited' : 'Favorite'));
    $('detail-played').setAttribute('aria-pressed', String(Boolean(episode.played)));
    $('detail-played').replaceChildren(icon('check'), document.createTextNode(episode.played ? 'Played' : 'Mark played'));
    $('detail-archive').setAttribute('aria-pressed', String(Boolean(episode.archived)));
    $('detail-archive').textContent = episode.archived ? 'Unarchive' : 'Archive';
    $('download-decisions').href = episodeURL(episode.id, '/decisions');
    visible('download-decisions', episode.has_transcript || (episode.cuts || []).length > 0);
    $('transcript-version').options[1].disabled = !episode.has_cleaned;
    if (!episode.has_cleaned && state.transcriptVersion === 'cleaned') { state.transcriptVersion = 'original'; $('transcript-version').value = 'original'; }
    const processLabel = episode.status === 'error' ? 'Retry preparation' : episode.has_transcript ? 'Prepare again' : 'Prepare episode';
    $('detail-process').replaceChildren(icon('spark'), document.createTextNode(busy ? 'Preparing…' : processLabel));
    const usesAI = state.settings.ai_configured && !['heuristic', 'Local rules'].includes(state.settings.detector);
    const verifiedAI = usesAI && state.settings.ai_policy !== 'legacy';
    const sceneAI = usesAI && state.settings.ai_policy === 'scene';
    const fastAI = usesAI && state.settings.ai_policy === 'fast';
    $('detail-preparation-note').textContent = episode.ad_mode === 'keep' ? 'Download · Transcribe · Keep original audio' : sceneAI ? 'Transcribe · Check ad context and cut boundaries · Prepare listening copy' : usesAI ? 'Transcribe · Check ad context · Review suggested cuts' : 'Transcribe · Find ad cues · Review suggested cuts';
    $('processing-method').textContent = state.settings.home_server
      ? episode.ad_mode === 'keep'
        ? 'Whisper large-v3 transcribes this show on the server. Preparation skips ad detection.'
        : 'Whisper large-v3 transcribes this show. Qwen3.8-27B suggests ads for you to review.'
      : `Transcription: Whisper ${state.settings.transcription_model || 'base'} · Ad detection: ${fastAI ? 'experimental fast CUDA; review required' : sceneAI ? 'AI scene and endpoint checks' : verifiedAI ? 'AI with two-pass verification' : usesAI ? 'contextual AI' : 'local rules; review suggestions carefully'}`;
    visible('detail-redetect', episode.has_transcript);
    $('detail-redetect').disabled = busy || state.actionBusy;
    visible('detail-retranscribe', episode.has_transcript && episode.has_audio);
    $('detail-retranscribe').disabled = busy || state.actionBusy;
    $('render-cuts').disabled = !episode.cut_edit_token || !episode.has_audio || busy || state.actionBusy;
    $('confirm-coverage-review').disabled = !episode.coverage_review_token || busy || state.actionBusy || state.cutsDirty;
    $('save-cuts').disabled = !episode.cut_edit_token || busy || state.actionBusy;
    $('add-cut').disabled = !episode.cut_edit_token || busy || state.actionBusy;
    $('cut-history-button').disabled = !episode.cut_edit_token || state.actionBusy;
    $('transcript-file').disabled = busy || state.actionBusy;
    if (!state.cutsDirty) {
      // Background refreshes may update episode detail while a draft is open.
      // Preserve the token for the exact decisions the listener started from.
      state.cutEditToken = episode.cut_edit_token;
      const cuts = episode.cuts || [];
      const signature = JSON.stringify(cuts);
      if (signature !== state.cutsSignature || initial) {
        state.cuts = cuts.map((cut) => ({ ...cut, approved: Boolean(cut.approved) }));
        state.cutsSignature = signature;
        renderCuts();
      }
    }
    $('detail-cut-count').textContent = state.cuts.length;
    for (const input of $('cut-list').querySelectorAll('input, button')) input.disabled = busy || state.actionBusy || (input.classList.contains('button') && !episode.has_audio);
    updatePlayer();
    updateMarkControls();
    renderTranscript();
    renderCutSummary();
    ensureWaveform();
    updateMiniPlayer();
  }
  function mergedCuts(source = state.detail?.cuts || []) {
    const cuts = source.filter((cut) => cut.approved && seconds(cut.end) > seconds(cut.start)).map((cut) => ({ start: seconds(cut.start), end: seconds(cut.end) })).sort((a, b) => a.start - b.start);
    const merged = [];
    for (const cut of cuts) {
      const previous = merged[merged.length - 1];
      if (previous && cut.start <= previous.end) previous.end = Math.max(previous.end, cut.end);
      else merged.push({ ...cut });
    }
    return merged;
  }
  function cleanTime(originalTime) {
    let removed = 0;
    for (const cut of mergedCuts()) {
      if (originalTime < cut.start) break;
      if (originalTime < cut.end) return Math.max(0, cut.start - removed);
      removed += cut.end - cut.start;
    }
    return Math.max(0, originalTime - removed);
  }
  function originalTime(cleanedTime, cuts = mergedCuts()) {
    let removed = 0;
    for (const cut of cuts) {
      if (cleanedTime < cut.start - removed) break;
      removed += cut.end - cut.start;
    }
    return cleanedTime + removed;
  }
  function updatePlayer() {
    const episode = state.detail;
    if (!episode) return;
    const audio = $('audio-player');
    // The loaded cleaned file still uses its old cuts while an edit replaces
    // the episode record. Capture that original position before switching.
    const position = audio.readyState >= 1 ? playhead() : seconds(episode.position);
    const playing = !audio.paused;
    if (state.audioVersion === 'cleaned' && !episode.has_cleaned) state.audioVersion = 'original';
    // Library summaries omit cuts; wait for episode detail before loading a
    // cleaned file so its timeline and initial resume position are known.
    const hasAudio = state.audioVersion === 'cleaned' ? episode.has_cleaned && Array.isArray(episode.cuts) : episode.has_audio;
    $('play-cleaned').disabled = !episode.has_cleaned;
    $('play-original').disabled = !episode.has_audio;
    for (const variant of ['original', 'cleaned']) {
      $(`play-${variant}`).classList.toggle('active', state.audioVersion === variant);
      $(`play-${variant}`).setAttribute('aria-pressed', String(state.audioVersion === variant));
    }
    visible('audio-player', hasAudio);
    visible('player-empty', !hasAudio);
    visible('playback-tools', hasAudio);
    visible('waveform-section', hasAudio);
    visible('download-cleaned', episode.has_cleaned);
    $('download-cleaned').href = mediaURL(episode.id, 'cleaned');
    visible('download-original', episode.has_audio);
    $('download-original').href = mediaURL(episode.id, 'original');
    const src = hasAudio ? mediaURL(episode.id, state.audioVersion) : '';
    if (audio.getAttribute('src') !== src) {
      stopCutPreview();
      if (src) {
        if (state.pendingSeek === null) { state.pendingSeek = position; state.pendingPlay = playing; }
        state.playbackCuts = state.audioVersion === 'cleaned' ? mergedCuts() : [];
        audio.src = src;
      }
      else { audio.removeAttribute('src'); audio.load(); }
    }
  }
  function playhead() {
    const value = seconds($('audio-player').currentTime);
    return state.audioVersion === 'cleaned' ? originalTime(value, state.playbackCuts) : value;
  }
  function switchAudio(version) {
    stopCutPreview();
    if (state.audioVersion === version || !state.detail) return;
    state.pendingSeek = playhead();
    state.pendingPlay = !$('audio-player').paused;
    state.audioVersion = version;
    state.transcriptVersion = version;
    $('transcript-version').value = version;
    updatePlayer(); renderTranscript(true); updateMiniPlayer();
  }
  function seek(time, original = false) {
    stopCutPreview();
    const audio = $('audio-player');
    if (!state.detail?.has_audio) return;
    if (original && state.audioVersion !== 'original') {
      state.pendingSeek = seconds(time); state.pendingPlay = true;
      state.audioVersion = 'original'; state.transcriptVersion = 'original'; $('transcript-version').value = 'original';
      updatePlayer(); renderTranscript(true);
    } else {
      audio.currentTime = Math.min(Number.isFinite(audio.duration) ? audio.duration : Infinity, state.audioVersion === 'cleaned' ? cleanTime(seconds(time)) : seconds(time));
      audio.play().catch(() => {});
    }
  }
  function stopCutPreview(message = 'Preview stopped. Your listening position is unchanged.') {
    const preview = state.cutPreview;
    if (!preview) return;
    state.cutPreview = null;
    preview.events.abort();
    window.clearTimeout(preview.timeout);
    window.clearInterval(preview.timer);
    preview.audio.pause();
    preview.audio.removeAttribute('src');
    preview.audio.load();
    preview.audio.remove();
    preview.button.setAttribute('aria-pressed', 'false');
    if (document.activeElement === preview.stop) preview.button.focus({ preventScroll: true });
    preview.stop.hidden = true;
    preview.status.textContent = message;
    updateMarkControls();
    updateMiniPlayer();
  }
  function previewCutBoundary(cut, index, edge, button, stop, status) {
    if (state.cutPreview?.button === button) { stopCutPreview(); return; }
    stopCutPreview();
    const boundary = Number(cut[edge]);
    if (!state.detail?.has_audio || cut[edge] === null || !Number.isFinite(boundary) || boundary < 0) {
      status.textContent = 'Enter a valid boundary before listening.';
      return;
    }
    const audio = el('audio');
    audio.id = 'cut-preview-audio';
    audio.preload = 'metadata'; audio.hidden = true;
    const preview = {
      audio, boundary, start: Math.max(0, boundary - 3), end: boundary + 3,
      episodeId: state.detail.id, button, stop, status, edge, index,
      events: new AbortController(), timeout: null, timer: null, phase: '',
    };
    state.cutPreview = preview;
    updateMarkControls();
    // Auditions have their own original timeline; never remap the main player
    // or persist the audition position as the listener's episode progress.
    state.pendingPlay = false;
    $('audio-player').pause();
    audio.volume = $('audio-player').volume;
    audio.muted = $('audio-player').muted;
    audio.playbackRate = 1;
    button.setAttribute('aria-pressed', 'true'); stop.hidden = false;
    status.textContent = `Loading original audio around cut ${index + 1} ${edge} at ${clock(boundary)}…`;
    const options = { signal: preview.events.signal };
    const active = () => state.cutPreview === preview;
    const fail = () => { if (active()) stopCutPreview('Could not play this preview. Try again or use the original episode player.'); };
    const progress = () => {
      if (!active()) return;
      if (state.detail?.id !== preview.episodeId || !$('episode-dialog').open) { stopCutPreview(); return; }
      if (audio.currentTime >= preview.end) { stopCutPreview('Preview finished. Your listening position is unchanged.'); return; }
      if (audio.paused || audio.seeking) return;
      const phase = audio.currentTime < boundary ? 'Before' : 'After';
      if (preview.phase !== phase) {
        preview.phase = phase;
        status.textContent = `${phase} cut ${index + 1} ${edge} · Original audio ${clock(preview.start)} to ${clock(preview.end)} · Stops automatically.`;
      }
    };
    audio.addEventListener('loadedmetadata', () => {
      if (!active()) return;
      if (!Number.isFinite(audio.duration) || audio.duration <= 0 || boundary > audio.duration) { fail(); return; }
      preview.end = Math.min(audio.duration, preview.end);
      const play = () => {
        if (!active()) return;
        audio.play().catch(fail);
      };
      audio.currentTime = preview.start;
      if (audio.seeking) audio.addEventListener('seeked', play, { ...options, once: true });
      else play();
    }, { ...options, once: true });
    audio.addEventListener('timeupdate', progress, options);
    audio.addEventListener('playing', progress, options);
    audio.addEventListener('ended', () => { if (active()) stopCutPreview('Preview finished. Your listening position is unchanged.'); }, options);
    audio.addEventListener('error', fail, options);
    // Check between coarse media timeupdate events, and cap stalled requests.
    preview.timer = window.setInterval(progress, 40);
    preview.timeout = window.setTimeout(fail, 30000);
    status.parentElement.append(audio);
    audio.src = mediaURL(preview.episodeId, 'original');
    audio.load();
  }
  function transcriptSegments() {
    const transcript = state.transcriptVersion === 'cleaned' ? state.cleanedTranscript : state.detail?.transcript;
    return Array.isArray(transcript) ? transcript : transcript?.segments || [];
  }
  function renderTranscriptQuality(quality) {
    const show = Boolean(quality?.requires_review);
    visible('transcript-quality-notice', show);
    if (!show) return;
    const coverageCompletion = state.detail.ad_mode === 'remove' ? ' The original stays preferred, and this episode is excluded from the completed removal batch until coverage is resolved.' : ' Your Keep original choice still uses the complete original recording.';
    $('transcript-quality-message').textContent = `${quality.warning || 'Some original audio has no transcript text. Gaps can be silence, music, or missed speech. Listen before choosing cuts.'}${coverageCompletion}`;
    const gaps = (Array.isArray(quality.gaps) ? quality.gaps : []).filter((gap) => Number.isFinite(gap.start) && Number.isFinite(gap.end) && gap.start >= 0 && gap.end > gap.start);
    const select = $('transcript-gap'), previous = select.value;
    select.replaceChildren(...gaps.map((gap) => new Option(`${clock(gap.start)} - ${clock(gap.end)} (original)`, String(gap.start))));
    if ([...select.options].some((option) => option.value === previous)) select.value = previous;
    visible('transcript-gap-controls', gaps.length > 0);
    $('listen-transcript-gap').disabled = !state.detail?.has_audio || gaps.length === 0;
  }
  function renderTranscript(force = false) {
    const episode = state.detail;
    if (state.transcriptVersion === 'cleaned' && episode?.has_cleaned) ensureCleanedTranscript();
    const segments = transcriptSegments();
    const search = $('transcript-search').value.toLocaleLowerCase();
    const quality = episode?.transcript?.quality;
    const signature = JSON.stringify([segments, search, episode?.cuts, episode?.has_audio, state.transcriptVersion, quality]);
    if (!force && state.transcriptSignature === signature) return;
    state.transcriptSignature = signature;
    renderTranscriptQuality(quality);
    visible('transcript-empty', !segments.length);
    visible('transcript-downloads', segments.length > 0);
    $('transcript-search').disabled = segments.length === 0;
    for (const format of ['txt', 'srt', 'vtt', 'json']) {
      $(`download-${format}`).href = episodeURL(episode.id, `/transcript?format=${format}&version=${state.transcriptVersion}`);
      $(`download-${format}`).setAttribute('aria-label', `Download ${state.transcriptVersion} transcript as ${format.toUpperCase()}`);
    }
    const lines = [];
    const cuts = mergedCuts();
    for (const segment of segments) {
      if (search && !String(segment.text || '').toLocaleLowerCase().includes(search)) continue;
      const line = el('div', 'transcript-line');
      const originalStart = state.transcriptVersion === 'cleaned' ? originalTime(seconds(segment.start)) : seconds(segment.start);
      const originalEnd = state.transcriptVersion === 'cleaned' ? originalTime(seconds(segment.end)) : seconds(segment.end);
      line.dataset.start = originalStart;
      line.dataset.end = originalEnd;
      line.classList.toggle('ad-segment', state.transcriptVersion === 'original' && cuts.some((cut) => seconds(segment.start) < cut.end && seconds(segment.end) > cut.start));
      const timestamp = el('button', 'timestamp', clock(segment.start));
      timestamp.setAttribute('aria-label', `Play from ${clock(segment.start)}`);
      timestamp.disabled = !episode.has_audio;
      timestamp.addEventListener('click', () => seek(originalStart));
      line.append(timestamp, el('p', '', String(segment.text || '').trim()));
      if (segment.asr_recovered) line.append(el('span', 'partial-label', 'Recovered speech - review audio'));
      if (segment.partial) line.append(el('span', 'partial-label', 'Partial segment · text may include removed words'));
      lines.push(line);
    }
    if (!lines.length && search && segments.length) lines.push(el('p', 'muted', 'No matching transcript lines.'));
    $('transcript-lines').replaceChildren(...lines);
    if (state.transcriptVersion === 'cleaned' && state.cleanedBusy) { visible('transcript-empty', false); $('transcript-lines').textContent = 'Loading cleaned transcript…'; }
  }
  function switchTab(tab) {
    if (tab !== 'cuts') stopCutPreview();
    state.activeTab = tab;
    for (const name of ['transcript', 'cuts']) {
      const active = name === tab;
      $(`tab-${name}`).classList.toggle('active', active);
      $(`tab-${name}`).setAttribute('aria-selected', String(active));
      $(`tab-${name}`).tabIndex = active ? 0 : -1;
      visible(`panel-${name}`, active);
    }
  }
  function markCutsDirty() {
    state.cutsDirty = true;
    $('confirm-coverage-review').disabled = true;
    renderCutSummary(); drawWaveform();
  }
  function setCutApproval(cut, approved) {
    const changed = cut.approved !== approved;
    cut.approved = approved;
    return changed;
  }
  function individualReviewReason(cut) {
    // Ignore floating point rounding at exactly one second, e.g. 0.14 to 1.14.
    if (!state.settings.home_server || cut.source !== 'ai') return '';
    if (Number.isFinite(cut.start) && Number.isFinite(cut.end) && cut.end > cut.start
        && cut.end - cut.start < 1 - Number.EPSILON * cut.end) return 'Under 1 second';
    // Keep ambiguous credits and show teasers out of bulk approval. A real paid
    // pitch can use the same language, so leave the original suggestion intact.
    const words = String(cut.text || '');
    if (/\b(?:shout[ -]?out|special thanks|thank(?:s| you) to (?:our|my) (?:listeners|members|supporters|subscribers))\b/i.test(words)) return 'Possible acknowledgment';
    if (/\b(?:premium (?:members?|subscribers?|supporters?|feed)|extended (?:content|episode)|bonus (?:episode|content)|members[ -]only)\b/i.test(words)) return 'Check for a show teaser or paid offer';
    return '';
  }
  function selectAllCuts(approved) {
    if (!state.detail || state.actionBusy || ACTIVE.has(state.detail.status)) return;
    let changed = false;
    for (const cut of state.cuts) {
      if (approved && individualReviewReason(cut)) continue;
      changed = setCutApproval(cut, approved) || changed;
    }
    if (!changed) return;
    markCutsDirty();
    renderCuts();
  }
  function renderCutSummary() {
    const approved = state.cuts.filter((cut) => cut.approved);
    const secondsRemoved = mergedCuts(state.cuts).reduce((sum, cut) => sum + cut.end - cut.start, 0);
    const busy = state.actionBusy || ACTIVE.has(state.detail?.status);
    const individual = state.cuts.filter(individualReviewReason);
    const remaining = individual.filter((cut) => !cut.approved).length;
    visible('cut-selection-controls', state.cuts.length > 0);
    const counts = `${approved.length} of ${state.cuts.length} selected`;
    if ($('cut-selection-count').textContent !== counts) $('cut-selection-count').textContent = counts;
    const selectAll = $('select-all-cuts');
    selectAll.disabled = busy || approved.length + remaining === state.cuts.length;
    selectAll.textContent = individual.length ? 'Select eligible cuts' : 'Select all suggestions';
    visible('short-cut-help', individual.length > 0);
    if (individual.length) {
      const help = `Bulk selection skips clips under 1 second and possible credits or member teasers. Listen and select each one individually or delete it. Awaiting individual review · ${remaining} of ${individual.length}.`;
      if ($('short-cut-help').textContent !== help) $('short-cut-help').textContent = help;
      selectAll.setAttribute('aria-describedby', 'short-cut-help');
    } else selectAll.removeAttribute('aria-describedby');
    $('clear-cut-selection').disabled = busy || approved.length === 0;
    const removal = secondsRemoved > 0 && secondsRemoved < 1 ? `${secondsRemoved.toFixed(2)}s` : clock(secondsRemoved);
    $('cut-summary').textContent = `${approved.length} cut${approved.length === 1 ? '' : 's'} selected · ${removal} to remove${remaining ? ` · ${remaining} to review individually` : ''}${state.cutsDirty ? ' · Unsaved changes' : ''}`;
    if (state.cutsDirty && state.cutEditToken !== state.detail?.cut_edit_token) {
      $('cut-summary').textContent += ' · Episode changed elsewhere. Copy your draft before reloading.';
    }
    $('save-cuts').textContent = state.cutsDirty ? 'Save changes' : 'Save cuts';
    $('detail-cut-count').textContent = state.cuts.length;
    drawWaveform();
  }
  function adjustCutBoundary(cut, key, value) {
    if (cut[key] === value) return;
    stopCutPreview('Boundary changed. Hear it again before selecting this cut.');
    if ((cut.source && cut.source !== 'manual') || cut.verification) {
      if (!cut.manual_adjustment) {
        cut.detected_bounds = { start: cut.start, end: cut.end };
        cut.manual_adjustment = {
          kind: 'boundary-edit', verification_scope: 'original_detected_bounds',
          original_requires_review: Boolean(cut.requires_review), original_approved: Boolean(cut.approved),
        };
      }
      cut.requires_review = true;
      cut.approved = false;
    }
    cut[key] = value;
  }
  function renderCutReview(cut, node) {
    let message;
    if (cut.manual_adjustment) {
      message = `Manually adjusted - ${cut.approved ? 'selected by you' : 'listen before selecting'}.`;
      if (cut.detected_bounds) message += ` Detector evidence applies only to the original ${Number(cut.detected_bounds.start).toFixed(2)} - ${Number(cut.detected_bounds.end).toFixed(2)} seconds.`;
    } else if (cut.requires_review) {
      message = `Review required by detector - ${cut.approved ? 'selected by you' : 'listen before selecting'}.`;
    } else if (cut.approval_metadata?.eligible && cut.requires_review === false) {
      message = `Ad context and cut boundaries checked - ${cut.approved ? 'selected for removal' : 'awaiting your approval'}. Model agreement can still be wrong.`;
    } else if (cut.requires_review === false && cut.label === 'commercial' && Array.isArray(cut.verification) && cut.verification.length) {
      message = `Both model checks passed - ${cut.approved ? 'selected for removal' : 'awaiting your approval'}. Model agreement can still be wrong.`;
    } else {
      message = cut.source === 'manual' ? 'Manual selection - listen around both boundaries.' : 'Suggestion has no two-pass verification - listen before removing.';
    }
    const caution = individualReviewReason(cut);
    if (caution) {
      const phrase = cut.text ? ` “${String(cut.text).slice(0, 100)}”` : '';
      const instruction = cut.approved ? 'Selected individually.' : 'Listen and confirm individually. Bulk selection skips this cut.';
      message = `${caution}.${phrase} ${instruction}${cut.manual_adjustment ? ' ' + message : ''}`;
    }
    node.textContent = message;
    node.classList.toggle('needs-review', Boolean(caution || cut.requires_review || cut.manual_adjustment));
  }
  function renderConfidence(cut, node) {
    const unscored = cut.confidence_kind === 'not_calibrated' || cut.approval_metadata?.confidence_kind === 'not_calibrated';
    if (cut.source === 'manual') node.textContent = 'Manual cut';
    else if (unscored || typeof cut.confidence !== 'number') {
      node.textContent = 'Unscored';
      node.title = 'The detector supplied no calibrated confidence score.';
    } else {
      node.textContent = `${cut.manual_adjustment ? 'Original ' : ''}Score ${cut.confidence.toFixed(2)}`;
      node.title = 'This detector score does not measure accuracy or the probability of an ad.';
    }
  }
  function renderCuts() {
    stopCutPreview();
    const rows = state.cuts.map((cut, index) => {
      const row = el('div', `cut-row${cut.approved ? '' : ' unapproved'}`);
      const top = el('div', 'cut-top');
      const label = el('label', 'cut-toggle');
      const checkbox = el('input');
      const review = el('p', 'cut-review-status');
      review.id = `cut-review-${index}`;
      checkbox.setAttribute('aria-describedby', review.id);
      row.classList.toggle('short-cut', Boolean(individualReviewReason(cut)));
      checkbox.type = 'checkbox';
      checkbox.checked = cut.approved;
      checkbox.addEventListener('change', () => { setCutApproval(cut, checkbox.checked); row.classList.toggle('unapproved', !cut.approved); renderCutReview(cut, review); markCutsDirty(); });
      label.append(checkbox, document.createTextNode(`Cut ${index + 1}`));
      const confidenceLabel = el('span', 'cut-confidence');
      renderConfidence(cut, confidenceLabel);
      const remove = el('button', 'icon-button');
      remove.setAttribute('aria-label', `Delete cut ${index + 1}`);
      remove.append(icon('trash'));
      remove.addEventListener('click', () => { state.cuts.splice(index, 1); markCutsDirty(); renderCuts(); });
      top.append(label, confidenceLabel, remove);
      const changeBoundary = (key, value) => {
        adjustCutBoundary(cut, key, value);
        checkbox.checked = cut.approved;
        renderConfidence(cut, confidenceLabel);
        row.classList.toggle('short-cut', Boolean(individualReviewReason(cut)));
        row.classList.toggle('unapproved', !cut.approved);
        renderCutReview(cut, review);
        markCutsDirty();
      };
      const times = el('div', 'cut-times');
      for (const key of ['start', 'end']) {
        const timeLabel = el('label', '', `${key === 'start' ? 'Start' : 'End'} · seconds`);
        const input = el('input');
        input.type = 'number'; input.inputMode = 'decimal'; input.min = '0'; input.step = '0.01'; input.required = true;
        input.value = boundaryText(cut[key]);
        input.setAttribute('aria-label', `Cut ${index + 1} ${key} in seconds`);
        input.addEventListener('input', () => changeBoundary(key, input.value === '' ? null : Number(input.value)));
        const setTime = el('button', 'set-playhead', 'Use playhead');
        setTime.type = 'button';
        setTime.setAttribute('aria-label', `Set cut ${index + 1} ${key} to playhead`);
        setTime.disabled = !state.detail?.has_audio;
        setTime.addEventListener('click', () => { changeBoundary(key, Number(playhead().toFixed(2))); input.value = boundaryText(cut[key]); });
        timeLabel.append(input, setTime); times.append(timeLabel);
      }
      const audition = el('div', 'cut-audition');
      const auditionStatus = el('p', 'cut-audition-status');
      auditionStatus.id = `cut-preview-status-${index}`;
      auditionStatus.setAttribute('role', 'status');
      auditionStatus.setAttribute('aria-atomic', 'true');
      const stop = el('button', 'button subtle cut-preview-stop', 'Stop preview');
      stop.type = 'button'; stop.hidden = true;
      stop.setAttribute('aria-label', `Stop preview for cut ${index + 1}`);
      stop.addEventListener('click', () => stopCutPreview());
      for (const edge of ['start', 'end']) {
        const preview = el('button', 'button subtle cut-preview-button');
        preview.type = 'button'; preview.dataset.previewEdge = edge; preview.dataset.cutIndex = String(index);
        preview.append(icon('play'), document.createTextNode(` Hear ${edge}`));
        preview.setAttribute('aria-label', `Hear cut ${index + 1} ${edge} in original audio`);
        preview.setAttribute('aria-describedby', `cut-preview-help ${auditionStatus.id}`);
        preview.setAttribute('aria-pressed', 'false');
        preview.disabled = !state.detail?.has_audio;
        preview.addEventListener('click', () => previewCutBoundary(cut, index, edge, preview, stop, auditionStatus));
        audition.append(preview);
      }
      audition.append(stop, auditionStatus);
      const reasonLabel = el('label', 'cut-reason-label', 'Reason');
      const reason = el('input'); reason.type = 'text'; reason.value = cut.reason || ''; reason.maxLength = 2000;
      reason.setAttribute('aria-label', `Reason for cut ${index + 1}`);
      reason.addEventListener('input', () => { cut.reason = reason.value; markCutsDirty(); });
      reasonLabel.append(reason);
      renderCutReview(cut, review);
      row.append(top, review, times, audition, reasonLabel);
      return row;
    });
    $('cut-list').replaceChildren(...rows);
    visible('cuts-empty', !rows.length);
    updateMarkControls();
    renderCutSummary();
  }
  function validateCuts() {
    for (const [index, cut] of state.cuts.entries()) {
      if (cut.start === null || cut.end === null || !Number.isFinite(Number(cut.start)) || !Number.isFinite(Number(cut.end)) || Number(cut.start) < 0 || Number(cut.end) <= Number(cut.start)) throw new Error(`Cut ${index + 1} needs a valid start and a later end, in seconds.`);
      if (state.detail.duration && Number(cut.end) > Number(state.detail.duration) + 0.1) throw new Error(`Cut ${index + 1} extends beyond the end of the episode.`);
    }
    return state.cuts.map((cut) => ({ ...cut, start: Number(cut.start), end: Number(cut.end), approved: Boolean(cut.approved), confidence: Number.isFinite(cut.confidence) ? cut.confidence : 1, reason: cut.reason || 'Manual cut', source: cut.source || 'manual' }));
  }
  async function writeCuts(path, body, token) {
    if (!token) throw new Error('Wait for this episode to finish loading before editing cuts.');
    const result = await api(path, { method: 'POST', headers: { 'X-Castwell-Cut-Token': token }, body });
    state.detailRequest++;
    state.cutsDirty = false;
    state.cutsSignature = '';
    state.cleanedKey = ''; state.cleanedTranscript = null;
    state.detail = result.episode || result;
    renderDetail();
  }
  async function saveCuts(silent = false) {
    await writeCuts(episodeURL(state.detail.id, '/cuts'), { cuts: validateCuts() }, state.cutEditToken);
    if (!$('cut-history').hidden) loadCutHistory();
    if (!silent) toast('Cuts saved. Export cleaned audio to apply them.');
  }
  async function detailAction(action) {
    if (state.actionBusy) return;
    showError('detail-error', null);
    setActionBusy(true);
    try {
      if (action === 'save') await saveCuts();
      if (action === 'coverage-review') {
        if (!state.detail?.coverage_review_token || state.cutsDirty) throw new Error('Save your cut changes before confirming coverage.');
        const result = await api(episodeURL(state.detail.id, '/coverage-review'), { method: 'POST', body: { reviewed: true, review_token: state.detail.coverage_review_token } });
        state.detail = result.episode || result;
        renderDetail();
        toast('Coverage review recorded. Export cleaned audio when your cuts are ready.');
      }
      if (action === 'render') {
        await saveCuts(true);
        await api(episodeURL(state.detail.id, '/render'), { method: 'POST', body: {} });
        toast('Creating your cleaned audio. It will be available here shortly.');
      }
      if (action === 'process') {
        if (state.cutsDirty) await saveCuts(true);
        await api(episodeURL(state.detail.id, '/process'), { method: 'POST', body: {} });
        toast('Episode queued for preparation.');
      }
      if (action === 'download') {
        await api(episodeURL(state.detail.id, '/process'), { method: 'POST', body: { download_only: true } });
        toast('Audio download queued.');
      }
      if (action === 'cancel') {
        await api(episodeURL(state.detail.id, '/cancel'), { method: 'POST', body: {} });
        toast('Cancellation requested.');
      }
      if (action === 'redetect') {
        await api(episodeURL(state.detail.id, '/process'), { method: 'POST', body: { remove_ads: true, redetect: true } });
        state.cutsDirty = false;
        state.cutsSignature = '';
        toast('Finding ads again. New suggestions will replace the previous cuts.');
      }
      if (action === 'retranscribe') {
        if (state.cutsDirty) await saveCuts(true);
        await api(episodeURL(state.detail.id, '/process'), { method: 'POST', body: { retranscribe: true } });
        toast('Regenerating the transcript with the current speech settings. Your saved cuts stay available.');
      }
      await refreshLibrary();
    } catch (error) { showError('detail-error', error); }
    finally { setActionBusy(false); }
  }
  async function importTranscript(event) {
    const file = event.target.files[0];
    if (!file || !state.detail) return;
    if ((state.detail.has_transcript || state.cuts.length || state.cutsDirty) && !window.confirm('Replace this transcript? Current cuts and the cleaned audio will be reset. Your original audio is preserved.')) { event.target.value = ''; return; }
    setActionBusy(true);
    showError('detail-error', null);
    try {
      if (file.size > 20 * 1024 * 1024) throw new Error('Please choose a transcript smaller than 20 MB.');
      const payload = JSON.parse(await file.text());
      const segments = Array.isArray(payload) ? payload : payload.segments;
      if (!Array.isArray(segments)) throw new Error('Expected a JSON object with a segments array containing start, end, and text.');
      await api(episodeURL(state.detail.id, '/transcript'), { method: 'POST', body: { segments, language: payload.language || 'unknown', ...(payload.duration === undefined ? {} : { duration: payload.duration }) } });
      state.cutsDirty = false;
      state.cutsSignature = '';
      toast('Transcript imported. Prepare the episode to find advertisements.');
      await refreshLibrary();
    } catch (error) { showError('detail-error', error); }
    finally { event.target.value = ''; setActionBusy(false); }
  }

  function showDialog(id) {
    const dialog = $(id);
    dialog._returnFocus = document.activeElement;
    if (!dialog.open) dialog.showModal();
    $('add-menu').hidden = true; $('add-more').setAttribute('aria-expanded', 'false');
  }
  async function updateEpisodeState(id, changes) {
    const result = await api(episodeURL(id, '/state'), { method: 'PATCH', body: changes });
    const record = result.episode || result;
    const index = state.episodes.findIndex((episode) => episode.id === id);
    if (index !== -1) state.episodes[index] = { ...state.episodes[index], ...record };
    if (state.detail?.id === id) {
      const preserveDescription = record.description_truncated && !state.detail.description_truncated && typeof state.detail.description === 'string';
      const description = state.detail.description;
      state.detail = { ...state.detail, ...record, ...(preserveDescription ? { description, description_truncated: false } : {}) };
      renderDetail();
    }
    renderList();
    return record;
  }
  async function persistPosition(force = false) {
    const audio = $('audio-player');
    if (!state.detail?.has_audio || !audio.getAttribute('src') || audio.readyState < 1 || state.pendingSeek !== null) return;
    const now = Date.now();
    const position = Number(playhead().toFixed(2));
    if ((!force && (now - state.lastPositionSave < 5000 || audio.paused)) || state.lastPosition === position) return;
    const id = state.detail.id;
    state.lastPositionSave = now; state.lastPosition = position;
    const write = state.positionWrite = Symbol();
    try {
      await api(episodeURL(id, '/state'), { method: 'PATCH', body: { position }, keepalive: force });
      if (state.detail?.id !== id || state.positionWrite !== write) return;
      const episode = state.episodes.find((item) => item.id === id);
      if (episode) episode.position = position;
      state.detail.position = position;
    } catch (error) {
      if (state.detail?.id !== id || state.positionWrite !== write) return;
      state.lastPosition = null;
      if (!state.progressWarning) { state.progressWarning = true; toast(`Playback progress could not be saved. ${error.message}`, true); }
    } finally {
      if (state.positionWrite === write) state.positionWrite = null;
    }
  }
  function updateMiniPlayer() {
    const episode = state.detail;
    const show = Boolean(episode?.has_audio && $('audio-player').getAttribute('src') && !$('episode-dialog').open);
    visible('mini-player', show);
    document.body.classList.toggle('has-mini-player', show);
    if (!episode) { if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'none'; return; }
    updateMediaSession();
    $('mini-title').textContent = episode.title || 'Episode';
    $('mini-meta').textContent = `${episode.podcast || 'Podcast'} · ${clock(playhead())} · ${state.audioVersion === 'cleaned' ? 'Cleaned audio' : 'Original audio'}`;
    const paused = $('audio-player').paused;
    $('mini-toggle').replaceChildren(icon(paused ? 'play' : 'pause'));
    $('mini-toggle').setAttribute('aria-label', paused ? 'Play' : 'Pause');
  }
  function updateMediaSession() {
    if (!('mediaSession' in navigator) || !state.detail) return;
    const audio = $('audio-player'), episode = state.detail;
    try {
      if (state.mediaSessionId !== episode.id && 'MediaMetadata' in window) {
        const metadata = { title: episode.title || 'Episode', artist: episode.podcast || 'Castwell', album: 'Castwell listening library' };
        if (episode.image) {
          const image = new URL(episode.image, location.origin);
          if (['https:', 'http:'].includes(image.protocol)) metadata.artwork = [{ src: image.href }];
        }
        navigator.mediaSession.metadata = new MediaMetadata(metadata);
        state.mediaSessionId = episode.id;
      }
      navigator.mediaSession.playbackState = audio.paused ? 'paused' : 'playing';
      if ('setPositionState' in navigator.mediaSession && Number.isFinite(audio.duration) && audio.duration > 0) navigator.mediaSession.setPositionState({ duration: audio.duration, playbackRate: audio.playbackRate, position: Math.min(audio.duration, Math.max(0, audio.currentTime)) });
    } catch (_) { /* Browser media controls are optional. */ }
  }
  if ('mediaSession' in navigator) {
    const handlers = {
      play: () => { stopCutPreview(); $('audio-player').play().catch(() => {}); }, pause: () => { stopCutPreview(); $('audio-player').pause(); },
      seekbackward: (event) => skipAudio(-(event.seekOffset || 15)), seekforward: (event) => skipAudio(event.seekOffset || 15),
      seekto: (event) => { if (Number.isFinite(event.seekTime)) { stopCutPreview(); $('audio-player').currentTime = event.seekTime; persistPosition(true); } },
    };
    for (const [action, handler] of Object.entries(handlers)) { try { navigator.mediaSession.setActionHandler(action, handler); } catch (_) {} }
  }
  function togglePlayback() {
    if (state.cutPreview) { stopCutPreview(); return; }
    const audio = $('audio-player');
    if (!state.detail?.has_audio) return;
    if (audio.paused) audio.play().catch((error) => toast(`Couldn’t play audio. ${error.message}`, true)); else audio.pause();
  }
  function skipAudio(delta) {
    stopCutPreview();
    const audio = $('audio-player');
    if (!state.detail?.has_audio) return;
    audio.currentTime = Math.max(0, Math.min(Number.isFinite(audio.duration) ? audio.duration : Infinity, audio.currentTime + delta));
    persistPosition(true);
  }
  async function refreshQueue() {
    try {
      const payload = await api('/api/jobs');
      showError('queue-error', null);
      const activeJobs = payload.jobs || [];
      const listed = new Set(activeJobs.map((job) => job.episode_id));
      const attention = state.episodes.filter((episode) => !episode.archived && ['error', 'cancelled'].includes(episode.status) && !listed.has(episode.id));
      state.jobs = [...activeJobs, ...attention.map((episode) => ({ episode_id: episode.id, title: episode.title, status: episode.status, progress: episode.error || episode.progress }))];
      const active = state.jobs.filter((job) => ACTIVE.has(job.status));
      visible('queue-panel', state.jobs.length > 0);
      if (active.length && !state.lastQueueActive) $('queue-panel').open = true;
      state.lastQueueActive = active.length;
      $('queue-title').textContent = active.length ? 'Preparation queue' : 'Preparation needs attention';
      const waiting = active.filter((job) => job.status === 'queued').length;
      const running = active.length - waiting;
      const counts = [running && `${running} running`, waiting && `${waiting} waiting`, attention.length && `${attention.length} to retry`].filter(Boolean).join(' · ');
      if ($('queue-count').textContent !== counts) $('queue-count').textContent = counts;
      visible('queue-help', true);
      $('queue-help').textContent = active.length
        ? 'Keep the server awake. You can close this tab while episodes run one at a time. Check Needs review for ad suggestions.'
        : 'Retry a cancelled or failed episode, or use Select failures to retry a batch.';
      $('queue-panel').classList.toggle('idle', !active.length);
      const signature = JSON.stringify(state.jobs);
      if (signature === state.jobsSignature) return;
      state.jobsSignature = signature;
      $('queue-jobs').replaceChildren(...state.jobs.map((job) => {
        const row = el('div', 'queue-job');
        const content = el('div', 'queue-job-content');
        const title = el('button', 'text-button queue-job-title', job.title || 'Episode');
        title.addEventListener('click', () => openDetail(job.episode_id));
        const info = [STATUS[job.status]?.[0] || job.status, typeof job.progress === 'string' ? job.progress : '', job.status === 'queued' && job.position ? `Queue position ${job.position}` : ''].filter(Boolean).join(' · ');
        content.append(title, el('p', '', info)); row.append(content);
        if (ACTIVE.has(job.status) || ['error', 'cancelled'].includes(job.status)) {
          const activeJob = ACTIVE.has(job.status);
          const action = el('button', 'button subtle', activeJob ? 'Cancel' : 'Retry');
          action.setAttribute('aria-label', `${action.textContent} preparation for ${job.title || 'episode'}`);
          action.addEventListener('click', async () => {
            action.disabled = true;
            try {
              if (activeJob) await api(episodeURL(job.episode_id, '/cancel'), { method: 'POST', body: {} });
              else await api(episodeURL(job.episode_id, '/process'), { method: 'POST', body: {} });
              await refreshLibrary();
            } catch (error) { toast(error.message, true); action.disabled = false; }
          });
          row.append(action);
        }
        return row;
      }));
    } catch (error) {
      visible('queue-panel', true);
      visible('queue-help', false);
      $('queue-title').textContent = 'Queue status temporarily unavailable';
      $('queue-count').textContent = 'Retrying automatically';
      showError('queue-error', new Error(error.message));
    }
  }
  async function ensureWaveform() {
    const episode = state.detail;
    if (!episode?.has_audio || state.waveformBusy || state.waveformKey === episode.id) return;
    const id = episode.id;
    state.waveformKey = id; state.waveformBusy = true;
    $('waveform-notice').textContent = 'Preparing waveform…';
    try {
      const waveform = await api(episodeURL(id, '/waveform'));
      if (state.detail?.id !== id) return;
      state.waveform = waveform;
      $('waveform-notice').textContent = 'Original timeline · click the waveform to seek. Arrow keys move 5 seconds.';
      drawWaveform();
    } catch (error) {
      if (state.detail?.id === id) $('waveform-notice').textContent = `Waveform unavailable. ${error.message}`;
    } finally { if (state.detail?.id === id) state.waveformBusy = false; }
  }
  function drawWaveform() {
    const canvas = $('audio-waveform');
    if (!canvas || !state.detail?.has_audio || !$('episode-dialog').open) return;
    const width = Math.max(1, canvas.getBoundingClientRect().width);
    const height = 90;
    const scale = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(width * scale) || canvas.height !== height * scale) { canvas.width = Math.round(width * scale); canvas.height = height * scale; }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(scale, 0, 0, scale, 0, 0); ctx.clearRect(0, 0, width, height);
    const total = seconds(state.waveform?.duration || state.detail.duration);
    if (!total) return;
    const time = playhead();
    const x = (value) => Math.min(width, Math.max(0, seconds(value) / total * width));
    const peaks = state.waveform?.peaks || [];
    ctx.fillStyle = '#3d4b5a'; ctx.fillRect(0, height / 2, width, 1);
    const count = Math.ceil(width / 3);
    for (let i = 0; i < count; i++) {
      const from = Math.floor(i / count * peaks.length), to = Math.max(from + 1, Math.floor((i + 1) / count * peaks.length));
      let peak = 0;
      for (let j = from; j < Math.min(to, peaks.length); j++) peak = Math.max(peak, Math.abs(Number(peaks[j]) || 0));
      const bar = Math.max(2, Math.min(1, peak) * 68);
      ctx.fillStyle = i / count * total <= time ? '#a4c7b1' : '#526961';
      if (peaks.length) ctx.fillRect(i * 3, (height - bar) / 2, 2, bar);
    }
    for (const cut of state.cuts) {
      const left = x(cut.start), right = x(cut.end);
      if (right <= left) continue;
      ctx.fillStyle = cut.approved ? '#ff9c7233' : '#c6b7751d'; ctx.fillRect(left, 5, right - left, height - 10);
      ctx.strokeStyle = cut.approved ? '#ffad84' : '#c6b775'; ctx.setLineDash(cut.approved ? [] : [3, 3]);
      ctx.strokeRect(left + 0.5, 5.5, Math.max(0, right - left - 1), height - 11);
    }
    ctx.setLineDash([]);
    if (state.markStart !== null) { ctx.strokeStyle = '#d7c78d'; ctx.beginPath(); ctx.moveTo(x(state.markStart), 0); ctx.lineTo(x(state.markStart), height); ctx.stroke(); }
    ctx.strokeStyle = '#fff1d8'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(x(time), 0); ctx.lineTo(x(time), height); ctx.stroke(); ctx.lineWidth = 1;
    $('waveform-position').textContent = clock(time);
    $('waveform-duration').textContent = clock(total);
    canvas.setAttribute('aria-valuemax', String(Math.round(total)));
    canvas.setAttribute('aria-valuenow', String(Math.round(time)));
    canvas.setAttribute('aria-valuetext', `${clock(time)} of ${clock(total)}`);
  }
  function updateMarkControls() {
    const previewing = Boolean(state.cutPreview);
    const unavailable = previewing || state.actionBusy || !state.detail?.cut_edit_token || !state.detail?.has_audio || ACTIVE.has(state.detail?.status);
    const help = previewing ? 'Stop the preview to use the episode playhead.' : '';
    for (const button of [$('mark-cut-start'), $('mark-cut-end'), ...$('cut-list').querySelectorAll('.set-playhead')]) {
      button.disabled = unavailable || (button.id === 'mark-cut-end' && state.markStart === null);
      button.title = help;
    }
    $('mark-cut-start').textContent = state.markStart === null ? 'Mark start' : 'Reset start';
    $('mark-cut-label').textContent = help || (state.markStart === null ? 'Mark an ad while listening.' : `Starts at ${clock(state.markStart)} · mark the end next.`);
    drawWaveform();
  }
  async function loadCutHistory() {
    if (!state.detail) return;
    const id = state.detail.id;
    const token = state.cutEditToken;
    visible('cut-history', true); $('cut-history').textContent = 'Loading saved revisions…';
    try {
      const result = await api(episodeURL(id, '/revisions'));
      if (state.detail?.id !== id) return;
      state.revisions = result.revisions || [];
      $('cut-history').replaceChildren(el('h3', '', 'Saved cut history'));
      if (!state.revisions.length) $('cut-history').append(el('p', 'muted', 'Saved edits will appear here.'));
      for (const revision of state.revisions) {
        const row = el('div', 'revision-row');
        const revisionTime = new Date(revision.created_at);
        const label = el('div', '', revision.reason || 'Saved cuts');
        label.append(el('small', '', `${Number.isNaN(revisionTime.getTime()) ? '' : revisionTime.toLocaleString()} · ${(revision.cuts || []).length} cuts`));
        const restore = el('button', 'text-button', 'Restore');
        restore.disabled = ACTIVE.has(state.detail.status);
        restore.addEventListener('click', async () => {
          if (state.actionBusy || state.detail?.id !== id) return;
          if (!window.confirm('Restore this saved cut revision? Current cuts will be replaced, and you can export a new cleaned audio copy.')) return;
          setActionBusy(true);
          restore.disabled = true;
          try {
            await writeCuts(episodeURL(id, `/revisions/${encodeURIComponent(revision.id)}/restore`), {}, token);
            await refreshLibrary(); await loadCutHistory();
            toast('Cut revision restored. Export cleaned audio to apply it.');
          } catch (error) { showError('detail-error', error); restore.disabled = false; }
          finally { setActionBusy(false); }
        });
        row.append(label, restore); $('cut-history').append(row);
      }
    } catch (error) { $('cut-history').textContent = error.message; }
  }
  async function ensureCleanedTranscript() {
    const episode = state.detail;
    if (!episode?.has_cleaned) return;
    const key = JSON.stringify([episode.id, episode.cuts, episode.transcript]);
    if (state.cleanedBusy || state.cleanedKey === key) return;
    state.cleanedKey = key; state.cleanedBusy = true; state.cleanedTranscript = null;
    try {
      const transcript = await api(episodeURL(episode.id, '/transcript?format=json&version=cleaned'));
      if (state.detail?.id !== episode.id || state.cleanedKey !== key) return;
      state.cleanedTranscript = transcript;
    } catch (error) { if (state.detail?.id === episode.id) showError('detail-error', error); }
    finally {
      if (state.detail?.id === episode.id) { state.cleanedBusy = false; renderTranscript(true); }
    }
  }
  async function openSubscriptions() {
    showDialog('subscriptions-dialog'); await Promise.allSettled([refreshFeeds(), pollFeedRefresh(false)]);
  }
  async function refreshFeeds() {
    showError('subscriptions-error', null);
    try { const result = await api('/api/feeds'); state.feeds = result.feeds || []; renderFeeds(); }
    catch (error) { showError('subscriptions-error', error); }
  }
  function renderFeeds() {
    $('refresh-all-feeds').disabled = !state.feeds.length || state.feedBusy.size > 0 || state.feedRefreshRunning;
    $('refresh-all-feeds').textContent = state.feedRefreshRunning ? 'Refreshing podcasts...' : 'Refresh all';
    if (!state.feeds.length) { $('subscription-list').replaceChildren(el('p', 'panel-empty', 'No subscriptions yet. Add an RSS feed or import your podcast app’s OPML file.')); return; }
    $('subscription-list').replaceChildren(...state.feeds.map((feed) => {
      const row = el('article', 'subscription-row');
      const details = el('div', 'subscription-info');
      details.append(el('h3', '', feed.title || 'Podcast'), el('p', 'feed-url', feed.url_display || ''), el('small', '', `${feed.episode_count ?? 0} episodes${feed.last_checked ? ` · Checked ${date(feed.last_checked)}` : ''}`));
      if (feed.error) details.append(el('p', 'feed-error', feed.error));
      const actions = el('div', 'subscription-actions');
      const refresh = el('button', 'button subtle', state.feedBusy.has(feed.id) ? 'Refreshing…' : 'Refresh');
      refresh.disabled = state.feedBusy.has(feed.id) || state.feedRefreshRunning;
      refresh.addEventListener('click', () => refreshFeed(feed.id));
      const remove = el('button', 'text-button', 'Unsubscribe');
      remove.disabled = state.feedBusy.has(feed.id) || state.feedRefreshRunning;
      remove.addEventListener('click', async () => {
        if (!window.confirm(`Unsubscribe from ${feed.title || 'this podcast'}? Episodes already in your library will stay available.`)) return;
        remove.disabled = true;
        try { await api(`/api/feeds/${encodeURIComponent(feed.id)}`, { method: 'DELETE' }); await refreshFeeds(); toast('Subscription removed. Your episodes are still in the library.'); }
        catch (error) { showError('subscriptions-error', error); remove.disabled = false; }
      });
      actions.append(refresh, remove); row.append(details, actions); return row;
    }));
  }
  async function refreshFeed(id, silent = false) {
    if (state.feedBusy.has(id)) return;
    state.feedBusy.add(id); renderFeeds();
    try {
      const result = await api(`/api/feeds/${encodeURIComponent(id)}/refresh`, { method: 'POST', body: {} });
      if (!silent) toast(`${result.added || 0} new episode${result.added === 1 ? '' : 's'} collected.`);
      return result.added || 0;
    } catch (error) { showError('subscriptions-error', error); return 0; }
    finally { state.feedBusy.delete(id); await refreshFeeds(); if (!silent) await refreshLibrary(); }
  }
  async function pollFeedRefresh(notify = true) {
    window.clearTimeout(state.feedRefreshTimer);
    try {
      const result = await api('/api/feeds/refresh/status');
      const wasRunning = state.feedRefreshRunning;
      state.feedRefreshRunning = result.status === 'running';
      renderFeeds();
      visible('feed-refresh-result', result.status !== 'idle');
      const added = (result.results || []).reduce((total, feed) => total + (feed.added || 0), 0);
      const failed = (result.results || []).filter((feed) => feed.status === 'failed');
      $('feed-refresh-result').replaceChildren(el('p', '', state.feedRefreshRunning ? `Refreshing podcasts: ${result.completed || 0} of ${result.total || 0} checked.` : `${result.completed || 0} podcasts checked · ${added} new episodes · ${failed.length} failed.`));
      for (const failure of failed) $('feed-refresh-result').append(el('p', 'feed-error', `${state.feeds.find((feed) => feed.id === failure.feed_id)?.title || 'Podcast'}: ${failure.detail || 'Refresh failed'}`));
      if (state.feedRefreshRunning) state.feedRefreshTimer = window.setTimeout(() => pollFeedRefresh(true), 2000);
      else if (wasRunning) { await Promise.allSettled([refreshFeeds(), refreshLibrary()]); if (notify) toast(`${added} new episodes collected${failed.length ? `; ${failed.length} podcasts need attention` : ''}.`); }
    } catch (error) {
      showError('subscriptions-error', error);
      if (state.feedRefreshRunning) state.feedRefreshTimer = window.setTimeout(() => pollFeedRefresh(true), 5000);
    }
  }
  async function uploadAudio(event) {
    event.preventDefault();
    const file = $('audio-upload').files[0];
    if (!file) return;
    const body = new FormData(); body.append('file', file);
    $('upload-submit').disabled = true; $('upload-submit').textContent = 'Uploading audio…'; showError('upload-error', null);
    try {
      const result = await api('/api/audio', { method: 'POST', body });
      $('upload-dialog').close(); $('upload-form').reset();
      toast('Audio added. Choose Prepare episode to transcribe it.');
      await refreshLibrary(); const episode = result.episode || result;
      if (episode.id) await openDetail(episode.id);
    } catch (error) { showError('upload-error', error); }
    finally { $('upload-submit').disabled = false; $('upload-submit').textContent = 'Add to library'; }
  }
  async function importOPML(event) {
    event.preventDefault();
    const file = $('opml-file').files[0];
    if (!file) return;
    $('opml-submit').disabled = true; $('opml-submit').textContent = 'Importing subscriptions…'; showError('opml-error', null); visible('opml-result', false);
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error('Choose an OPML file smaller than 2 MB.');
      const result = await api('/api/feeds/opml', { method: 'POST', body: { xml: await file.text() } });
      $('opml-result').replaceChildren(el('p', '', `${result.imported || 0} subscriptions imported · ${result.added || 0} new episodes.`));
      for (const error of result.errors || []) $('opml-result').append(el('p', 'feed-error', `${error.title || 'Feed'}: ${error.error}`));
      visible('opml-result', true);
      if (!result.errors?.length) { $('opml-dialog').close(); toast(`${result.imported || 0} subscriptions imported.`); $('opml-form').reset(); }
      await refreshLibrary();
    } catch (error) { showError('opml-error', error); }
    finally { $('opml-submit').disabled = false; $('opml-submit').textContent = 'Import subscriptions'; }
  }
  const settingFields = { transcription_model: 'setting-model', transcription_batch_size: 'setting-batch-size', language: 'setting-language', detector: 'setting-detector', ai_policy: 'setting-ai-policy', auto_approve_threshold: 'setting-threshold', review_only: 'setting-review-only', ai_base_url: 'setting-ai-base', ai_model: 'setting-ai-model', ai_reasoning: 'setting-ai-reasoning' };
  function updateDetectionPolicyControls() {
    const policy = $('setting-ai-policy').value, fast = policy === 'fast';
    $('detection-policy-help').textContent = fast
      ? 'Experimental fast CUDA reads the whole episode, then checks the words at commercial boundaries. It uses its own reasoning settings. Review and save the result before exporting, even if no ads are suggested. A speech batch size of 8 is a starting point for a 24 GB GPU; speed and accuracy still need validation.'
      : policy === 'legacy'
        ? 'Legacy AI detection can miss ads or flag conversation. Review suggestions carefully.'
        : policy === 'scene'
          ? 'Local AI checks ad scenes, their exact endpoints, and word alignment. With approval off, resolved cuts are selected automatically. Unresolved episodes retain their original audio and stay out of the completed removal batch. Detection can still make mistakes.'
          : 'Contextual AI checks each suggestion in two passes. Disagreements and uncertain boundaries need review. Detection can still miss ads or flag conversation.';
    const review = $('setting-review-only'), reasoning = $('setting-ai-reasoning');
    if (fast) {
      if (review.dataset.beforeFast === undefined) review.dataset.beforeFast = String(review.checked);
      if (reasoning.dataset.beforeFast === undefined) reasoning.dataset.beforeFast = String(reasoning.checked);
      review.checked = true;
      reasoning.checked = false;
    } else if (review.dataset.beforeFast !== undefined) {
      review.checked = review.dataset.beforeFast === 'true';
      reasoning.checked = reasoning.dataset.beforeFast === 'true';
      delete review.dataset.beforeFast;
      delete reasoning.dataset.beforeFast;
    }
    review.disabled = fast || Boolean(state.settings.home_server);
    review.title = fast ? 'Experimental analysis requires saved manual review.' : '';
    reasoning.disabled = fast || policy === 'scene' || Boolean(state.settings.home_server) || (state.settings.env_overrides || []).includes('ai_reasoning');
    reasoning.title = fast ? 'Whole-episode review and boundary checks use their own fixed reasoning budgets.'
      : policy === 'scene' ? 'This detector uses fixed reasoning budgets for each stage.' : '';
  }
  async function openSettings() {
    visible('settings-loading', true);
    visible('settings-controls', false);
    visible('diagnostics', false);
    showDialog('settings-dialog'); showError('settings-error', null); $('save-settings').disabled = true;
    try {
      const settings = await api('/api/settings');
      state.settings = { ...state.settings, ...settings }; state.settingsLoaded = true;
      const home = Boolean(settings.home_server);
      $('settings-dialog').classList.toggle('home-settings', home);
      visible('home-model-summary', home);
      for (const group of $('settings-controls').querySelectorAll('[data-provider-settings]')) group.hidden = home;
      const defaults = { transcription_model: 'base', transcription_batch_size: 1, language: '', detector: 'auto', ai_policy: 'verified', auto_approve_threshold: 0.9, review_only: true, ai_base_url: '', ai_model: '', ai_reasoning: false };
      delete $('setting-review-only').dataset.beforeFast;
      delete $('setting-ai-reasoning').dataset.beforeFast;
      for (const [key, id] of Object.entries(settingFields)) {
        const input = $(id), value = settings[key] ?? defaults[key];
        if (input.type === 'checkbox') input.checked = Boolean(value);
        else {
          if (input.tagName === 'SELECT' && ![...input.options].some((option) => option.value === String(value))) {
            const label = settings.home_server && key === 'transcription_model' ? 'Large v3 · on home server' : String(value);
            input.add(new Option(label, String(value)));
          }
          input.value = value;
        }
        const managed = home && !['language', 'transcription_batch_size'].includes(key);
        input.disabled = managed || (settings.env_overrides || []).includes(key);
        input.title = input.disabled ? 'Set by the server environment' : '';
      }
      for (const option of $('setting-ai-policy').options) {
        option.disabled = Array.isArray(settings.ai_policy_options) && !settings.ai_policy_options.includes(option.value);
      }
      $('ai-key-status').textContent = settings.key_configured ? 'An API key is securely configured on the server.' : 'No server API key configured. Local AI servers may not need one. For a hosted service, set CASTWELL_AI_KEY in the server environment.';
      $('ai-configured-indicator').textContent = settings.ai_base_url && settings.ai_model ? 'Connected settings' : 'Optional';
      updateDetectionPolicyControls();
      $('settings-overrides').textContent = settings.home_server ? 'Shared settings apply to every device on this server.'
        : settings.env_overrides?.length ? 'Some settings are managed by the server environment.' : 'Settings are stored locally on this server.';
      visible('prepare-model', !home);
      $('prepare-model').disabled = home || state.modelPreparing;
      $('test-classifier').disabled = home;
      if (home) {
        $('ai-key-status').textContent = 'Qwen runs locally on your home server. No API key is needed.';
        $('model-status').textContent = 'Whisper large v3 is installed on your home server.';
      }
      visible('settings-loading', false);
      visible('settings-controls', true);
      visible('diagnostics', true);
      $('save-settings').disabled = false;
      await Promise.allSettled(home ? [loadDiagnostics()] : [loadDiagnostics(), pollModelStatus()]);
    } catch (error) { visible('settings-loading', false); showError('settings-error', error); }
  }
  async function saveSettings(showToast = true) {
    if (!$('settings-form').reportValidity()) throw new Error('Check the highlighted settings before continuing.');
    const changes = {};
    for (const [key, id] of Object.entries(settingFields)) {
      const input = $(id); if (input.disabled) continue;
      changes[key] = input.type === 'checkbox' ? input.checked : input.type === 'number' ? Number(input.value) : input.value.trim();
    }
    const result = await api('/api/settings', { method: 'PATCH', body: changes });
    state.settings = { ...state.settings, ...(result.settings || result) };
    updateDetectionPolicyControls();
    if (showToast && state.settings.home_server) $('settings-overrides').textContent = 'Saved for all devices. Existing transcripts are unchanged.';
    else if (showToast) toast('Settings saved. They’ll apply to the next processing job.');
    renderDetail(); return result;
  }
  function diagnosticDetail(check) {
    if (!state.settings.home_server) return check.detail;
    if (check.status === 'ok') {
      if (check.id === 'classifier') return 'Local Qwen is configured. Prepare an episode to test ad detection.';
      if (check.id === 'gpu') return 'CUDA is available for transcription and speech detection.';
      return check.detail;
    }
    // The managed service supplies its own binaries, models and classifier.
    switch (check.id) {
      case 'ffmpeg':
      case 'ffprobe':
      case 'transcription': return 'A required component is missing. Rebuild Castwell on the Docker host.';
      case 'model': return 'Speech model files are missing. Run setup again on the Docker host.';
      case 'gpu': return 'CUDA is unavailable. Check the NVIDIA driver and Docker GPU access on the server.';
      case 'classifier': return 'The local ad detector is unavailable. Check the server configuration and restart Castwell.';
      case 'classifier_transport': return 'The connection is unencrypted. Check that the server uses only the managed local detector.';
      case 'settings': return 'Invalid processing settings. Check the server configuration and saved settings.';
      default: return check.detail;
    }
  }
  async function loadDiagnostics() {
    $('refresh-diagnostics').disabled = true;
    $('diagnostics-list').textContent = 'Checking the server…';
    try {
      const result = await api('/api/diagnostics');
      $('diagnostics-list').replaceChildren(...(result.checks || []).map((check) => {
        const item = el('div', `diagnostic ${check.status}`);
        const mark = el('span', 'diagnostic-mark', check.status === 'ok' ? '✓' : '!');
        mark.setAttribute('aria-label', check.status);
        const content = el('div'); content.append(el('strong', '', check.label), el('p', '', diagnosticDetail(check)));
        item.append(mark, content); return item;
      }));
    } catch (error) { $('diagnostics-list').textContent = error.message; }
    finally { $('refresh-diagnostics').disabled = false; }
  }
  async function pollModelStatus() {
    try {
      const status = await api('/api/models/status');
      state.modelPreparing = ['queued', 'preparing', 'downloading', 'loading', 'running'].includes(status.status);
      $('prepare-model').disabled = state.modelPreparing;
      $('model-status').textContent = status.error || status.progress || (status.status === 'ready' ? 'Model downloaded and ready for transcription.' : 'Prepare the selected model for local transcription.');
      $('model-status').classList.toggle('has-error', Boolean(status.error));
      window.clearTimeout(state.modelTimer);
      if (state.modelPreparing) state.modelTimer = window.setTimeout(pollModelStatus, 2000);
    } catch (error) { $('model-status').textContent = error.message; $('prepare-model').disabled = false; state.modelPreparing = false; }
  }

  $('add-more').addEventListener('click', () => { const show = $('add-menu').hidden; visible('add-menu', show); $('add-more').setAttribute('aria-expanded', String(show)); if (show) $('upload-button').focus(); });
  document.addEventListener('click', (event) => { if (!event.target.closest('.add-menu-wrap')) { visible('add-menu', false); $('add-more').setAttribute('aria-expanded', 'false'); } });
  $('add-menu').addEventListener('keydown', (event) => { if (event.key === 'Escape') { visible('add-menu', false); $('add-more').setAttribute('aria-expanded', 'false'); $('add-more').focus(); event.stopPropagation(); } });
  for (const button of document.querySelectorAll('[data-close]')) button.addEventListener('click', () => $(button.dataset.close).close());
  for (const dialog of document.querySelectorAll('dialog:not(#episode-dialog)')) dialog.addEventListener('close', () => dialog._returnFocus?.focus());
  for (const id of ['sidebar-subscriptions', 'mobile-subscriptions']) $(id).addEventListener('click', openSubscriptions);
  for (const id of ['sidebar-settings', 'mobile-settings']) $(id).addEventListener('click', openSettings);
  $('subscriptions-add').addEventListener('click', () => { $('subscriptions-dialog').close(); openImport(); });
  $('refresh-all-feeds').addEventListener('click', async () => {
    $('refresh-all-feeds').disabled = true; showError('subscriptions-error', null);
    try { await api('/api/feeds/refresh', { method: 'POST', body: {} }); state.feedRefreshRunning = true; await pollFeedRefresh(); }
    catch (error) { state.feedRefreshRunning = false; renderFeeds(); showError('subscriptions-error', error); }
  });
  for (const id of ['upload-button', 'hero-upload']) $(id).addEventListener('click', () => { showError('upload-error', null); showDialog('upload-dialog'); });
  $('upload-form').addEventListener('submit', uploadAudio);
  $('import-opml-button').addEventListener('click', () => { showError('opml-error', null); visible('opml-result', false); showDialog('opml-dialog'); });
  $('opml-form').addEventListener('submit', importOPML);
  $('podcast-filter').addEventListener('change', (event) => { state.podcast = event.target.value; renderList(); });
  $('library-sort').addEventListener('change', (event) => { state.sort = event.target.value; renderList(); });
  $('hero-detail').addEventListener('click', async () => {
    if (!state.featuredId) return;
    const id = state.featuredId;
    await openDetail(id);
    if (state.detail?.id === id && state.detail.has_audio) $('audio-player').play().catch((error) => toast(`Could not play audio. ${error.message}`, true));
  });
  for (const control of document.querySelectorAll('[data-rail]')) control.addEventListener('click', () => scrollRail($(control.dataset.rail), Number(control.dataset.direction)));
  $('podcast-ad-mode').addEventListener('change', (event) => savePodcastPolicy(selectedPodcast(), event.target.value));
  $('detail-ad-mode').addEventListener('change', (event) => savePodcastPolicy(podcastFor(state.detail), event.target.value, 'detail-error'));
  $('detail-show').addEventListener('click', () => {
    const podcast = podcastFor(state.detail);
    if (!podcast) return;
    closeDetail();
    if (!$('episode-dialog').open) choosePodcast(podcast.id);
  });
  $('podcast-prepare').addEventListener('click', () => processEpisodes(state.episodes.filter((episode) => inPodcast(episode) && !episode.archived).map((episode) => episode.id)));
  $('select-visible').addEventListener('click', () => selectEpisodes(state.visibleEpisodes));
  $('select-podcast').addEventListener('click', () => selectEpisodes(state.episodes.filter((episode) => inPodcast(episode) && !episode.archived)));
  $('select-failed').addEventListener('click', () => selectEpisodes(state.episodes.filter((episode) => !episode.archived && ['error', 'cancelled'].includes(episode.status))));
  $('batch-prepare').addEventListener('click', () => processEpisodes([...state.selected]));
  $('batch-render').addEventListener('click', () => batchAction('/api/render', 'Render approved cuts'));
  $('batch-retranscribe').addEventListener('click', () => batchAction('/api/process', 'Regenerate transcripts', { retranscribe: true }));
  $('batch-redetect').addEventListener('click', () => {
    if (!window.confirm(`Find ads again in ${state.selected.size.toLocaleString()} selected episodes? Their current cuts and saved decisions will be replaced with new suggestions. Review the new suggestions before rendering.${state.selected.size >= 50 ? '\n\nAudio downloads, transcription, and ad detection run in the local queue and can take a long time.' : ''}`)) return;
    batchAction('/api/process', 'Find ads again', { remove_ads: true, redetect: true });
  });
  $('batch-retry').addEventListener('click', () => batchAction('/api/episodes/batch/retry', 'Retry failures'));
  $('batch-cancel').addEventListener('click', () => batchAction('/api/episodes/batch/cancel', 'Cancel preparation'));
  $('batch-apply-state').addEventListener('click', () => batchAction('/api/episodes/batch/state', 'Library updated', { [$('batch-state-field').value]: $('batch-state-value').value === 'true' }, 'PATCH'));
  $('batch-apply-policy').addEventListener('click', saveSelectedPodcastPolicies);
  $('batch-export').addEventListener('click', exportSelected);
  $('dismiss-batch-results').addEventListener('click', () => visible('batch-result-panel', false));
  $('archive-download-frame').addEventListener('load', (event) => {
    try {
      const text = event.target.contentDocument?.body?.textContent?.trim();
      if (!text) return;
      const result = JSON.parse(text);
      if (result.error || result.detail) {
        const message = typeof (result.error || result.detail) === 'string' ? result.error || result.detail : 'Archive could not be created. Check which audio is ready and try again.';
        $('batch-result-summary').textContent = `Archive failed: ${message}`;
        toast(message, true);
      }
    } catch (_) { /* Successful file downloads are handled by the browser. */ }
  });
  $('download-selection').addEventListener('click', () => processEpisodes([...state.selected], true));
  $('detail-download').addEventListener('click', () => detailAction('download'));
  $('detail-cancel').addEventListener('click', () => detailAction('cancel'));
  for (const [id, field] of [['detail-favorite', 'favorite'], ['detail-played', 'played'], ['detail-archive', 'archived']]) $(id).addEventListener('click', async () => {
    if (!state.detail) return;
    $(id).disabled = true;
    try { await updateEpisodeState(state.detail.id, { [field]: !state.detail[field] }); }
    catch (error) { showError('detail-error', error); }
    finally { $(id).disabled = false; }
  });
  $('skip-back').addEventListener('click', () => skipAudio(-15));
  $('skip-forward').addEventListener('click', () => skipAudio(15));
  $('mini-back').addEventListener('click', () => skipAudio(-15));
  $('mini-toggle').addEventListener('click', togglePlayback);
  $('mini-open').addEventListener('click', () => { if (state.detail) openDetail(state.detail.id); });
  $('mini-dismiss').addEventListener('click', async () => { stopCutPreview(); $('audio-player').pause(); await persistPosition(true); $('audio-player').removeAttribute('src'); $('audio-player').load(); state.detail = null; state.detailRequest++; updateMiniPlayer(); });
  try { const savedSpeed = localStorage.getItem('castwell.playbackSpeed') ?? localStorage.getItem('podgrab.playbackSpeed'); if ([...$('playback-speed').options].some((option) => option.value === savedSpeed)) $('playback-speed').value = savedSpeed; }
  catch (_) { /* Private browsing can disable storage. */ }
  $('playback-speed').addEventListener('change', () => { $('audio-player').playbackRate = Number($('playback-speed').value); try { localStorage.setItem('castwell.playbackSpeed', $('playback-speed').value); } catch (_) {} });
  $('audio-waveform').addEventListener('click', (event) => { const rect = event.currentTarget.getBoundingClientRect(); seek((event.clientX - rect.left) / rect.width * seconds(state.waveform?.duration || state.detail?.duration)); });
  $('audio-waveform').addEventListener('keydown', (event) => {
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) { event.preventDefault(); event.stopPropagation(); seek(event.key === 'Home' ? 0 : event.key === 'End' ? seconds(state.detail?.duration) : Math.max(0, playhead() + (event.key === 'ArrowLeft' ? -5 : 5))); }
  });
  if ('ResizeObserver' in window) new ResizeObserver(drawWaveform).observe($('audio-waveform'));
  $('mark-cut-start').addEventListener('click', () => { state.markStart = Number(playhead().toFixed(2)); updateMarkControls(); });
  $('mark-cut-end').addEventListener('click', () => {
    const end = Number(playhead().toFixed(2));
    if (state.markStart === null || end <= state.markStart) { toast('Move the playhead after the marked start, then mark the end.', true); return; }
    state.cuts.push({ start: state.markStart, end, reason: 'Manual cut', confidence: 1, approved: true, source: 'manual' });
    state.markStart = null; markCutsDirty(); renderCuts(); updateMarkControls();
  });
  $('cut-history-button').addEventListener('click', () => { if ($('cut-history').hidden) loadCutHistory(); else visible('cut-history', false); });
  $('transcript-version').addEventListener('change', () => { state.transcriptVersion = $('transcript-version').value; renderTranscript(true); });
  $('listen-transcript-gap').addEventListener('click', () => seek(Math.max(0, seconds($('transcript-gap').value) - 1), true));
  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.target.closest('input, textarea, select, button, a, audio, summary, [contenteditable=true], [role=tab], .episode-rail, .podcast-rail') || [...document.querySelectorAll('dialog[open]')].some((dialog) => dialog.id !== 'episode-dialog') || !state.detail?.has_audio) return;
    if (event.code === 'Space') { event.preventDefault(); togglePlayback(); }
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); skipAudio(event.key === 'ArrowLeft' ? -15 : 15); }
  });
  $('setting-ai-policy').addEventListener('change', updateDetectionPolicyControls);
  $('settings-form').addEventListener('input', () => {
    if (state.settings.home_server) $('settings-overrides').textContent = 'Unsaved changes. Saving updates every device.';
  });
  $('settings-form').addEventListener('submit', async (event) => {
    event.preventDefault(); $('save-settings').disabled = true; showError('settings-error', null);
    try { await saveSettings(); await loadDiagnostics(); }
    catch (error) { showError('settings-error', error); }
    finally { $('save-settings').disabled = false; }
  });
  $('prepare-model').addEventListener('click', async () => {
    $('prepare-model').disabled = true; showError('settings-error', null);
    try { await saveSettings(false); await api('/api/models/prepare', { method: 'POST', body: {} }); state.modelPreparing = true; await pollModelStatus(); }
    catch (error) { showError('settings-error', error); $('prepare-model').disabled = false; }
  });
  $('test-classifier').addEventListener('click', async () => {
    $('test-classifier').disabled = true; $('classifier-result').textContent = 'Testing the classifier…'; showError('settings-error', null);
    try { await saveSettings(false); const result = await api('/api/settings/test-classifier', { method: 'POST', body: {} }); $('classifier-result').textContent = result.message || (result.ok ? 'Classifier is responding.' : 'The classifier did not pass the test.'); $('classifier-result').classList.toggle('has-error', !result.ok); await loadDiagnostics(); }
    catch (error) { $('classifier-result').textContent = error.message; $('classifier-result').classList.add('has-error'); }
    finally { $('test-classifier').disabled = false; }
  });
  $('refresh-diagnostics').addEventListener('click', loadDiagnostics);

  for (const id of ['import-button', 'sidebar-import', 'empty-import']) $(id).addEventListener('click', openImport);
  $('close-import').addEventListener('click', () => $('import-dialog').close());
  $('import-form').addEventListener('submit', importFeed);
  $('import-dialog').addEventListener('close', () => state.lastFocus?.focus());
  $('hero-process').addEventListener('click', queueSelectedOrAll);
  $('process-button').addEventListener('click', queueSelectedOrAll);
  $('library-search').addEventListener('input', (event) => { state.search = event.target.value; renderList(); });
  $('show-more-episodes').addEventListener('click', () => {
    const firstNewIndex = Math.min(state.visibleEpisodes.length, state.catalogueLimit);
    state.catalogueLimit += CATALOGUE_PAGE_SIZE;
    renderList();
    const firstNew = $('episodes').children[firstNewIndex]?.querySelector('.card-open');
    firstNew?.focus({ preventScroll: true });
    firstNew?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  });
  $('clear-selection').addEventListener('click', () => { state.selected.clear(); renderList(); });
  for (const tab of document.querySelectorAll('[data-filter]')) tab.addEventListener('click', () => {
    state.filter = tab.dataset.filter;
    for (const button of document.querySelectorAll('[data-filter]')) {
      button.classList.toggle('active', button === tab);
      button.setAttribute('aria-pressed', String(button === tab));
    }
    renderList();
  });
  function closeDetail() {
    if (state.actionBusy) return;
    if (state.cutsDirty && !window.confirm('Discard unsaved cut changes? Your saved cuts will be kept.')) return;
    state.cutsDirty = false; state.cutsSignature = ''; renderDetail();
    $('episode-dialog').close();
  }
  $('close-detail').addEventListener('click', closeDetail);
  $('episode-dialog').addEventListener('cancel', (event) => { event.preventDefault(); closeDetail(); });
  $('episode-dialog').addEventListener('close', () => {
    stopCutPreview();
    persistPosition(true);
    updateMiniPlayer();
    state.lastFocus?.focus();
  });
  $('play-original').addEventListener('click', () => switchAudio('original'));
  $('play-cleaned').addEventListener('click', () => switchAudio('cleaned'));
  $('detail-process').addEventListener('click', () => detailAction('process'));
  $('detail-redetect').addEventListener('click', () => {
    if ((state.cuts.length || state.cutsDirty) && !window.confirm('Find ads again? This will replace the current cuts, including saved decisions and unsaved changes, with new suggestions. Your original audio will be preserved.')) return;
    detailAction('redetect');
  });
  $('detail-retranscribe').addEventListener('click', () => detailAction('retranscribe'));
  $('save-cuts').addEventListener('click', () => detailAction('save'));
  $('render-cuts').addEventListener('click', () => detailAction('render'));
  $('confirm-coverage-review').addEventListener('click', () => detailAction('coverage-review'));
  $('select-all-cuts').addEventListener('click', () => selectAllCuts(true));
  $('clear-cut-selection').addEventListener('click', () => selectAllCuts(false));
  $('add-cut').addEventListener('click', () => {
    const start = Number(Math.min(playhead(), Math.max(0, seconds(state.detail?.duration) - 0.1) || playhead()).toFixed(2));
    const end = Math.max(start + 0.1, Math.min(start + 30, state.detail?.duration || start + 30));
    state.cuts.push({ start, end: Number(end.toFixed(2)), reason: 'Manual cut', confidence: 1, approved: true, source: 'manual' });
    markCutsDirty(); renderCuts();
    $('cut-list').lastElementChild?.querySelector('input[type=number]')?.focus();
  });
  for (const tab of ['transcript', 'cuts']) {
    $(`tab-${tab}`).addEventListener('click', () => switchTab(tab));
    $(`tab-${tab}`).addEventListener('keydown', (event) => {
      if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        const next = event.key === 'Home' ? 'transcript' : event.key === 'End' ? 'cuts' : tab === 'transcript' ? 'cuts' : 'transcript';
        switchTab(next); $(`tab-${next}`).focus();
      }
    });
  }
  $('transcript-search').addEventListener('input', () => renderTranscript(true));
  $('transcript-file').addEventListener('change', importTranscript);
  $('audio-player').addEventListener('timeupdate', () => {
    const time = playhead();
    for (const line of $('transcript-lines').children) line.classList.toggle('active', Number(line.dataset.start) <= time && Number(line.dataset.end) > time);
    drawWaveform(); updateMiniPlayer(); persistPosition();
  });
  $('audio-player').addEventListener('loadedmetadata', () => {
    const audio = $('audio-player');
    if (state.pendingSeek !== null) {
      // A passive resume or timeline switch must not overwrite another device's
      // progress when this tab is hidden. A cleaned seek can land past a cut.
      const passive = state.lastPosition === null || state.lastPosition === Number(state.pendingSeek.toFixed(2));
      audio.currentTime = Math.min(Number.isFinite(audio.duration) ? audio.duration : Infinity, state.audioVersion === 'cleaned' ? cleanTime(state.pendingSeek) : state.pendingSeek);
      if (passive) state.lastPosition = Number(playhead().toFixed(2));
      state.pendingSeek = null;
    }
    audio.playbackRate = Number($('playback-speed').value) || 1;
    if (state.pendingPlay) { state.pendingPlay = false; audio.play().catch(() => {}); }
    drawWaveform();
  });
  $('audio-player').addEventListener('pause', () => { persistPosition(true); updateMiniPlayer(); });
  $('audio-player').addEventListener('play', () => { stopCutPreview(); updateMiniPlayer(); });
  $('audio-player').addEventListener('seeking', () => stopCutPreview());
  $('audio-player').addEventListener('ended', () => {
    if (state.detail) updateEpisodeState(state.detail.id, { played: true, position: seconds(state.detail.duration) }).catch((error) => toast(error.message, true));
  });
  window.addEventListener('beforeunload', (event) => { if (state.cutsDirty) { event.preventDefault(); event.returnValue = ''; } });
  $('episodes').replaceChildren(...Array.from({ length: 4 }, () => el('div', 'loading-card')));
  refreshLibrary();
  window.setInterval(() => { if (!document.hidden && !state.actionBusy) refreshLibrary(); }, 3500);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshLibrary(); else { stopCutPreview(); persistPosition(true); } });
})();
