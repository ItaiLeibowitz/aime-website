/* AIME site-wide music player.
 *
 * One player docked at the bottom of the page that plays a queue of songs, even when
 * each song lives somewhere different (YouTube, Spotify, Suno or any audio file).
 * It keeps playing while the visitor moves around aimusicembassy.org: while music is
 * loaded, links to other pages of the site swap the page content in place instead of
 * reloading, so the player is never torn down (see "Staying alive" below).
 * Any page that should keep the music going needs these two lines:
 *   <link rel="stylesheet" href="/assets/player.css">
 *   <script src="/assets/player.js" defer></script>
 *
 * A song is any element with data-song, for example:
 *   <article data-song
 *            data-title="The Thanksgiving Miracle Baby"
 *            data-artist="Erica Heaven"
 *            data-story="/humans/erica-heaven/"
 *            data-art="/humans/erica-heaven/song-art.jpg"
 *            data-sources="youtube:wKqoSFsjo0w spotify:0eggxIWCLHiHiXdhqXYlkU">
 *
 * Sources are tried left to right, so list the free full-length ones first
 * (audio: / suno: / youtube:) and Spotify last: Spotify only plays a 30-second
 * preview to visitors who are not logged in. If a source fails (a video that
 * can't be embedded, a removed track), the player falls back to the next one.
 *
 *   audio:<url>      any mp3/m4a file
 *   suno:<song id>   a Suno song (played as audio from Suno's CDN)
 *   youtube:<id>     a YouTube video
 *   spotify:<id>     a Spotify track
 *
 * Buttons:
 *   [data-play-song]            plays the song it sits inside (or the one whose id it names),
 *                               then carries on with the songs after it on the page
 *   [data-play-song="only"]     plays just that one song
 *   [data-play-all]             plays every song on the page from the top
 *
 * Nothing loads from YouTube or Spotify until someone presses play.
 */
(function () {
  'use strict';

  var LABEL = { audio: 'Audio', suno: 'Suno', youtube: 'YouTube', spotify: 'Spotify (preview)' };

  // ---------- Reading songs off the page ----------
  function readSong(el) {
    return {
      el: el,
      key: (el.getAttribute('data-title') || '') + '|' + (el.getAttribute('data-artist') || ''),
      title: el.getAttribute('data-title') || '',
      artist: el.getAttribute('data-artist') || '',
      story: el.getAttribute('data-story') || '',
      art: el.getAttribute('data-art') || '',
      sources: (el.getAttribute('data-sources') || '').trim().split(/\s+/).filter(Boolean).map(function (s) {
        var i = s.indexOf(':');
        return { kind: s.slice(0, i), id: s.slice(i + 1) };
      })
    };
  }
  function allSongs() { return Array.prototype.map.call(document.querySelectorAll('[data-song]'), readSong); }

  // ---------- The dock ----------
  var dock, media, artImg, titleEl, artistEl, sourceEl, playBtn, prevBtn, nextBtn, closeBtn, progress;
  function buildDock() {
    if (dock) return;
    dock = document.createElement('div');
    dock.className = 'hp-dock';
    dock.setAttribute('role', 'region');
    dock.setAttribute('aria-label', 'Music player');
    dock.innerHTML =
      '<div class="hp-progress"><span></span></div>' +
      '<div class="hp-inner">' +
        '<div class="hp-media"><img class="hp-art" alt=""><div class="hp-frame"></div></div>' +
        '<div class="hp-meta"><a class="hp-title"></a><span class="hp-artist"></span><span class="hp-source"></span></div>' +
        '<div class="hp-controls">' +
          '<button type="button" class="hp-btn hp-prev" aria-label="Previous song">&#9198;</button>' +
          '<button type="button" class="hp-btn hp-play" aria-label="Pause">&#10074;&#10074;</button>' +
          '<button type="button" class="hp-btn hp-next" aria-label="Next song">&#9197;</button>' +
        '</div>' +
        '<button type="button" class="hp-close" aria-label="Close player">&times;</button>' +
      '</div>';
    document.body.appendChild(dock);
    media = dock.querySelector('.hp-frame');
    artImg = dock.querySelector('.hp-art');
    titleEl = dock.querySelector('.hp-title');
    artistEl = dock.querySelector('.hp-artist');
    sourceEl = dock.querySelector('.hp-source');
    playBtn = dock.querySelector('.hp-play');
    prevBtn = dock.querySelector('.hp-prev');
    nextBtn = dock.querySelector('.hp-next');
    closeBtn = dock.querySelector('.hp-close');
    progress = dock.querySelector('.hp-progress span');
    playBtn.addEventListener('click', function () { if (engine) engine.toggle(); });
    prevBtn.addEventListener('click', function () { go(index - 1); });
    nextBtn.addEventListener('click', function () { go(index + 1); });
    closeBtn.addEventListener('click', stop);
    document.body.classList.add('hp-has-dock');
  }

  function setPlaying(isPlaying) {
    playing = isPlaying;
    if (!playBtn) return;
    playBtn.innerHTML = isPlaying ? '&#10074;&#10074;' : '&#9654;';
    playBtn.setAttribute('aria-label', isPlaying ? 'Pause' : 'Play');
    markCurrent();
  }
  // Highlight the playing song wherever it appears on the current page (it may be a
  // different page from the one where play was pressed).
  function markCurrent() {
    var s = queue[index];
    document.querySelectorAll('[data-song]').forEach(function (el) {
      var on = !!s && readSong(el).key === s.key;
      el.classList.toggle('hp-current', on);
      el.classList.toggle('hp-paused', on && !playing);
    });
  }
  function setProgress(fraction) { if (progress) progress.style.width = Math.max(0, Math.min(1, fraction || 0)) * 100 + '%'; }

  // ---------- Queue ----------
  var queue = [], index = -1, engine = null, playing = false;

  function start(songs, at) {
    queue = songs; buildDock(); go(at || 0);
  }
  function go(i) {
    if (i < 0 || i >= queue.length) { if (i >= queue.length) { setPlaying(false); } return; }
    index = i;
    var s = queue[i];
    titleEl.textContent = s.title;
    if (s.story) titleEl.href = s.story; else titleEl.removeAttribute('href');
    artistEl.textContent = s.artist;
    artImg.src = s.art || ''; artImg.style.display = s.art ? '' : 'none';
    prevBtn.disabled = i === 0;
    nextBtn.disabled = i === queue.length - 1;
    trySource(s, 0);
  }
  function trySource(song, n) {
    if (engine) { engine.destroy(); engine = null; }
    media.innerHTML = ''; dock.classList.remove('hp-video', 'hp-spotify');
    setProgress(0);
    if (n >= song.sources.length) { sourceEl.textContent = 'Couldn’t play this one'; setTimeout(function () { go(index + 1); }, 1500); return; }
    var src = song.sources[n];
    var make = ENGINES[src.kind];
    if (!make) return trySource(song, n + 1);
    sourceEl.textContent = 'via ' + (LABEL[src.kind] || src.kind);
    var mySong = song;
    engine = make(src.id, {
      onPlay: function () { setPlaying(true); },
      onPause: function () { setPlaying(false); },
      onProgress: setProgress,
      onEnd: function () { if (queue[index] === mySong) go(index + 1); },
      onError: function () { if (queue[index] === mySong) trySource(mySong, n + 1); }
    });
  }
  function stop() {
    if (engine) { engine.destroy(); engine = null; }
    if (dock) { dock.remove(); dock = null; }
    document.body.classList.remove('hp-has-dock');
    queue = []; index = -1; setPlaying(false);
  }

  // ---------- Engines: one per kind of source ----------
  function loadScript(src, readyGlobal, cb) {
    loadScript.cb = loadScript.cb || {};
    if (loadScript.cb[src] === true) return cb();
    (loadScript.cb[src] = loadScript.cb[src] || []).push(cb);
    if (loadScript.cb[src].length > 1) return;
    var done = function () { var list = loadScript.cb[src]; loadScript.cb[src] = true; list.forEach(function (f) { f(); }); };
    var prev = window[readyGlobal];
    window[readyGlobal] = function () { if (prev) prev.apply(this, arguments); (loadScript.args = loadScript.args || {})[src] = arguments; done(); };
    var s = document.createElement('script'); s.src = src; s.async = true; document.head.appendChild(s);
  }

  var ENGINES = {
    audio: audioEngine,
    suno: function (id, cb) { return audioEngine('https://cdn1.suno.ai/' + id + '.mp3', cb); },

    youtube: function (id, cb) {
      dock.classList.add('hp-video');
      var holder = document.createElement('div'); media.appendChild(holder);
      var player = null, timer = null, dead = false;
      loadScript('https://www.youtube.com/iframe_api', 'onYouTubeIframeAPIReady', function () {
        if (dead) return;
        player = new YT.Player(holder, {
          width: '100%', height: '100%', videoId: id,
          playerVars: { autoplay: 1, playsinline: 1, rel: 0, modestbranding: 1 },
          events: {
            onReady: function (e) { e.target.playVideo(); },
            onStateChange: function (e) {
              if (e.data === YT.PlayerState.PLAYING) cb.onPlay();
              else if (e.data === YT.PlayerState.PAUSED) cb.onPause();
              else if (e.data === YT.PlayerState.ENDED) cb.onEnd();
            },
            onError: function () { cb.onError(); }
          }
        });
        timer = setInterval(function () {
          if (player && player.getDuration && player.getDuration()) cb.onProgress(player.getCurrentTime() / player.getDuration());
        }, 500);
      });
      return {
        toggle: function () { if (!player) return; player.getPlayerState() === YT.PlayerState.PLAYING ? player.pauseVideo() : player.playVideo(); },
        destroy: function () { dead = true; clearInterval(timer); try { player && player.destroy(); } catch (e) {} }
      };
    },

    spotify: function (id, cb) {
      dock.classList.add('hp-spotify');
      var holder = document.createElement('div'); media.appendChild(holder);
      var ctrl = null, dead = false, started = false, ended = false;
      loadScript('https://open.spotify.com/embed/iframe-api/v1', 'onSpotifyIframeApiReady', function () {
        if (dead) return;
        var IFrameAPI = loadScript.args['https://open.spotify.com/embed/iframe-api/v1'][0];
        IFrameAPI.createController(holder, { uri: 'spotify:track:' + id, width: '100%', height: 80 }, function (c) {
          if (dead) { c.destroy(); return; }
          ctrl = c;
          c.addListener('ready', function () { c.play(); });
          c.addListener('playback_update', function (e) {
            var d = e.data; if (!d || !d.duration) return;
            cb.onProgress(d.position / d.duration);
            if (!d.isPaused) { started = true; cb.onPlay(); }
            else if (started && !ended && d.position >= d.duration - 1500) { ended = true; cb.onEnd(); }
            else cb.onPause();
          });
        });
      });
      return {
        toggle: function () { ctrl && ctrl.togglePlay(); },
        destroy: function () { dead = true; try { ctrl && ctrl.destroy(); } catch (e) {} }
      };
    }
  };

  function audioEngine(url, cb) {
    var a = new Audio(url);
    a.preload = 'auto';
    a.addEventListener('playing', cb.onPlay);
    a.addEventListener('pause', function () { if (!a.ended) cb.onPause(); });
    a.addEventListener('ended', cb.onEnd);
    a.addEventListener('error', cb.onError);
    a.addEventListener('timeupdate', function () { if (a.duration) cb.onProgress(a.currentTime / a.duration); });
    a.play().catch(function () { cb.onPause(); });
    return {
      toggle: function () { a.paused ? a.play() : a.pause(); },
      destroy: function () { a.pause(); a.removeAttribute('src'); a.load(); }
    };
  }

  // ---------- Staying alive across pages ----------
  // While something is loaded in the player, clicking a link to another page of this
  // site fetches that page and swaps it in (title, head styles, body), keeping the
  // dock and its YouTube/Spotify frame untouched. The URL and back/forward buttons
  // behave as usual, and every page still exists as a normal page for search engines.
  // With nothing playing, links work the ordinary way.
  var PLAYER_SCRIPT = /\/assets\/player\.js(\?|$)/;

  function isSwappable(a, e) {
    if (!dock || !a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return false;
    if (a.target && a.target !== '_self') return false;
    if (a.hasAttribute('download') || a.origin !== location.origin) return false;
    if (a.pathname === location.pathname && a.search === location.search) return false; // same page (e.g. #section)
    return /\/$|\.html?$/.test(a.pathname) || !/\.[a-z0-9]+$/i.test(a.pathname);
  }

  // Links that leave the site (the story portal, sign-up forms, Instagram, Discord…)
  // open in a new tab while music is playing, so the song keeps going here.
  function isOffsite(a, e) {
    if (!dock || !a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return false;
    if (a.target && a.target !== '_self') return false; // already opens elsewhere
    return /^https?:$/.test(a.protocol) && a.origin !== location.origin;
  }

  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href]');
    if (isOffsite(a, e)) { e.preventDefault(); window.open(a.href, '_blank', 'noopener'); return; }
    if (!isSwappable(a, e)) return;
    e.preventDefault();
    visit(a.href, true);
  });
  var shownPath = location.pathname + location.search;
  window.addEventListener('popstate', function () {
    var path = location.pathname + location.search;
    if (path === shownPath) return; // only the #hash changed
    if (dock || (history.state && history.state.hp)) visit(location.href, false);
  });

  var visiting = 0;
  function visit(url, push) {
    var mine = ++visiting;
    fetch(url, { credentials: 'same-origin' }).then(function (r) {
      if (!r.ok || !/text\/html/.test(r.headers.get('content-type') || '')) throw 0;
      return r.text();
    }).then(function (html) {
      if (mine !== visiting) return;
      var doc = new DOMParser().parseFromString(html, 'text/html');
      // Only swap into pages that carry the player; anything else gets a normal load.
      var hasPlayer = Array.prototype.some.call(doc.querySelectorAll('script[src]'), function (s) { return PLAYER_SCRIPT.test(s.getAttribute('src')); });
      if (!hasPlayer) throw 0;
      shownPath = new URL(url).pathname + new URL(url).search;
      if (push) history.pushState({ hp: true }, '', url); // before inserting, so relative links resolve against the new URL
      else history.replaceState({ hp: true }, '', url);
      return swapHead(doc).then(function () { swapBody(doc); });
    }).catch(function () { if (mine === visiting) location.href = url; });
  }

  function headKey(el) { return el.outerHTML; }
  function swapHead(doc) {
    var keep = {}, waits = [];
    Array.prototype.forEach.call(document.head.children, function (el) { keep[headKey(el)] = el; });
    var incoming = Array.prototype.slice.call(doc.head.children);
    var wanted = {};
    incoming.forEach(function (el) {
      var k = headKey(el); wanted[k] = true;
      if (keep[k] || el.tagName === 'SCRIPT') return;
      var node = document.importNode(el, true);
      if (node.tagName === 'LINK' && node.rel === 'stylesheet') {
        waits.push(new Promise(function (res) { node.onload = node.onerror = res; setTimeout(res, 3000); }));
      }
      document.head.appendChild(node);
    });
    document.title = doc.title;
    return Promise.all(waits).then(function () {
      Object.keys(keep).forEach(function (k) {
        var el = keep[k];
        if (!wanted[k] && el.tagName !== 'SCRIPT' && el.parentNode) el.parentNode.removeChild(el);
      });
    });
  }

  function swapBody(doc) {
    var body = document.body;
    Array.prototype.slice.call(body.childNodes).forEach(function (n) { if (n !== dock) body.removeChild(n); });
    body.className = doc.body.className + (dock ? ' hp-has-dock' : '');
    Array.prototype.slice.call(doc.body.childNodes).forEach(function (n) { body.insertBefore(document.importNode(n, true), dock || null); });
    // Scripts inserted this way don't run, so re-create them (all but this player).
    Array.prototype.forEach.call(body.querySelectorAll('script'), function (old) {
      if (old.src && PLAYER_SCRIPT.test(old.getAttribute('src'))) { old.remove(); return; }
      var s = document.createElement('script');
      Array.prototype.forEach.call(old.attributes, function (at) { s.setAttribute(at.name, at.value); });
      s.async = false; s.textContent = old.textContent;
      old.parentNode.replaceChild(s, old);
    });
    if (location.hash) { var t = document.getElementById(decodeURIComponent(location.hash.slice(1))); if (t) { t.scrollIntoView(); } else window.scrollTo(0, 0); }
    else window.scrollTo(0, 0);
    markCurrent();
  }

  // ---------- Wiring up buttons ----------
  document.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-play-song], [data-play-all]');
    if (!btn) return;
    e.preventDefault();
    var songs = allSongs();
    if (btn.hasAttribute('data-play-all')) return start(songs, 0);
    var mode = btn.getAttribute('data-play-song');
    var el = (mode && mode !== 'only' && document.getElementById(mode)) || btn.closest('[data-song]');
    if (!el) return;
    var at = songs.findIndex(function (s) { return s.el === el; });
    // Pressing play on the song that is already loaded just pauses/resumes it.
    if (queue[index] && queue[index].key === readSong(el).key && engine) return engine.toggle();
    if (mode === 'only') return start([songs[at]], 0);
    start(songs, at);
  });
})();
