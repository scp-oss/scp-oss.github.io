/* Лампа: «Смотреть сразу» — одна кнопка: лучшая раздача → плеер.
 * Выбор: живые раздачи → лучшее качество → в нём самая большая из хорошо сидируемых → проверка живых сидов.
 * Сериал: раздача с нужным сезоном → сразу первая недосмотренная серия.
 * NETH, v1.8 (2026-12-26): качество важнее сидов; в качестве — самая большая из сидируемых */
(function () {
  'use strict';
  if (window.neth_quick_play) return;
  window.neth_quick_play = '1.8';

  var S = Lampa.Storage;
  var CAM = /\b(cam|camrip|ts|tc|telesync|telecine|hdts|hdtc|экранк|звук с ts)\b/i;
  var REMUX = /remux|bdmv|blu-?ray\s*disc|\biso\b/i;
  var VIDEO = /\.(mkv|mp4|avi|m4v|ts|m2ts|mov|wmv|webm|vob|mpg|mpeg|flv)$/i;
  var quick = null; // {type:'movie'|'serial', season, episode}

  function field(n, d) { var v = S.get(n, d); return v === undefined || v === null || v === '' ? d : v; }
  function num(n, d) { var v = parseFloat(field(n, d)); return isNaN(v) ? d : v; }
  function noty(t) { try { Lampa.Noty.show(t); } catch (e) {} }

  // ---------- настройки ----------
  function settings() {
    Lampa.SettingsApi.addComponent({
      component: 'neth_quick', name: 'Смотреть сразу',
      icon: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>'
    });
    var P = function (name, type, values, def, title, descr) {
      Lampa.SettingsApi.addParam({
        component: 'neth_quick',
        param: { name: name, type: type, values: values, default: def },
        field: { name: title, description: descr }
      });
    };
    P('nq_quality', 'select', { any: 'Любое', '2160': 'До 4K', '1080': 'До 1080p', '720': 'До 720p' }, 'any',
      'Качество', 'Не выше выбранного');
    P('nq_maxgb', 'select', { '0': 'Без ограничения', '10': '10 ГБ', '20': '20 ГБ', '40': '40 ГБ', '60': '60 ГБ', '100': '100 ГБ' }, '0',
      'Максимальный размер', 'Для фильма; у сериала — на один сезон');
    P('nq_browser', 'select', { auto: 'Авто', off: 'Выключено' }, 'auto',
      'Режим браузера', 'Во встроенном плеере браузера без ремуксов, 4K и HEVC — браузер их не тянет');
    P('nq_minseeds', 'select', { '0': 'Авто', '3': '3', '10': '10', '25': '25', '50': '50' }, '0',
      'Минимум сидов', 'Раздачи слабее не берутся (авто — 5 или 2 % от самой сидируемой)');
    P('nq_live', 'trigger', null, true, 'Проверять сиды', 'Перед выбором подключиться к лучшим раздачам и посчитать живых сидов (5–8 с)');
    P('nq_autoplay', 'trigger', null, true, 'Запускать сразу', 'Фильм — самый большой видеофайл, сериал — первая недосмотренная серия');
    P('nq_first', 'trigger', null, true, 'Кнопка первой', 'Ставить «Смотреть сразу» первой в карточке');
    P('nq_nofiles', 'trigger', null, true, 'Без окна «Файлы»', 'При внешнем плеере сразу оставаться на карточке фильма');
    P('nq_remember', 'trigger', null, true, 'Помнить раздачу', 'Повторно открывать ту же раздачу фильма — плеер (nPlayer, mpv) продолжит с места. Другую раздачу можно выбрать в «Торрентах»');
  }

  // ---------- выбор раздачи ----------
  function html5() {
    if (field('nq_browser', 'auto') === 'off') return false;
    var p = Lampa.Platform;
    if (S.field('player_torrent') && S.field('player_torrent') !== 'inner') return false;
    try { if (p.is('android') || p.is('tizen') || p.is('webos') || p.is('apple_tv') || (p.tv && p.tv())) return false; } catch (e) {}
    return true;
  }

  function quality(r) {
    var q = r.info && r.info.quality;
    if (q) return q;
    var t = r.Title || '';
    if (/2160|4k|uhd/i.test(t)) return 2160;
    if (/1080/.test(t)) return 1080;
    if (/720/.test(t)) return 720;
    return 480;
  }

  function hevc(r) {
    if (r.ffprobe && r.ffprobe.length) {
      return r.ffprobe.some(function (s) { return s.codec_type === 'video' && /hevc|h265|av1/i.test(s.codec_name || ''); });
    }
    return /hevc|h\.?265|x265|\bdv\b|dolby vision|hdr/i.test(r.Title || '');
  }

  function seasonsOf(r) {
    if (r.info && r.info.seasons && r.info.seasons.length) return r.info.seasons;
    var t = r.Title || '', m, out = [];
    if ((m = t.match(/сезон[ы]?:?\s*(\d+)\s*-\s*(\d+)/i)) || (m = t.match(/s(\d+)\s*-\s*s?(\d+)/i))) {
      for (var i = +m[1]; i <= +m[2]; i++) out.push(i);
    } else if ((m = t.match(/сезон[ы]?:?\s*(\d+)/i)) || (m = t.match(/(\d+)\s*сезон/i)) || (m = t.match(/\bs(\d{1,2})(e\d+)?\b/i))) {
      out.push(+m[1]);
    }
    return out;
  }

  function filter(list, movie, season) {
    var year = parseInt(((movie.release_date || movie.first_air_date || '') + '').slice(0, 4)) || 0;
    var maxq = field('nq_quality', 'any'), maxgb = num('nq_maxgb', 0), web = html5(), serial = !!movie.name;
    return list.filter(function (r) {
      if (!(r.MagnetUri || r.Link)) return false;
      var t = r.Title || '';
      if (CAM.test(t)) return false;
      if (/\b3d\b/i.test(t) && !/3d/i.test(movie.title || movie.name || '')) return false;
      if (!r.Size || r.Size < 300 * 1048576) return false;
      var q = quality(r);
      if (maxq !== 'any' && q > +maxq) return false;
      if (!serial && year) {
        var ry = (r.info && r.info.relased) || +((t.match(/\b(19|20)\d{2}\b/) || [0])[0]);
        if (ry && Math.abs(ry - year) > 1) return false;
      }
      var gb = r.Size / 1073741824, ns = 1;
      if (serial) {
        var ss = seasonsOf(r);
        if (season && ss.length && ss.indexOf(season) < 0) return false;
        if (season && !ss.length) return false;
        ns = Math.max(1, ss.length);
      }
      r.nq_gb_unit = gb / ns; // размер на сезон
      if (maxgb && r.nq_gb_unit > maxgb) return false;
      if (web) {
        if (q > 1080 || REMUX.test(t) || hevc(r)) return false;
        if (r.nq_gb_unit > 30) return false;
      }
      return true;
    });
  }

  // одна раздача на TorrServer: добавить без сохранения, подождать, посчитать сидов
  function probe(r, wait, done) {
    var url = Lampa.Torserver.url(), net = new Lampa.Reguest(), fin = false;
    function end(v) { if (!fin) { fin = true; done(v); } }
    net.timeout(15000);
    net.silent(url + '/torrents', function (j) {
      var h = j && j.hash;
      if (!h) return end(null);
      r.nq_hash = h;
      setTimeout(function () {
        var n2 = new Lampa.Reguest(); n2.timeout(5000);
        n2.silent(url + '/torrents', function (s) {
          end({ seeds: s.connected_seeders || 0, peers: s.active_peers || 0, total: s.total_peers || 0 });
        }, function () { end(null); }, JSON.stringify({ action: 'get', hash: h }));
      }, wait);
    }, function () { end(null); }, JSON.stringify({ action: 'add', link: r.MagnetUri || r.Link, title: '[LAMPA] ' + r.Title, save_to_db: false }));
  }

  function drop(h) {
    if (!h) return;
    var net = new Lampa.Reguest();
    net.silent(Lampa.Torserver.url() + '/torrents', function () {}, function () {}, JSON.stringify({ action: 'drop', hash: h }), { dataType: 'text' });
  }

  function hasRu(r) {
    if (r.info && r.info.voices && r.info.voices.length) return true;
    return /(дубляж|\bдб\b|\bd\b|\bп[дмо]\b|\bp\d?\b|\bmvo\b|\bavo\b|рус|rus|многоголос|одноголос|lostfilm|newstudio|hdrezka|кубик|jaskier|tvshows|amedia|ozz)/i.test(r.Title || '');
  }

  // рейтинг: живые → лучшее качество → (в нём) самая большая из хорошо сидируемых
  function rank(list) {
    var maxSeeds = Math.max.apply(null, list.map(function (r) { return r.Seeders || 0; }).concat([0]));
    var minSeeds = Math.max(num('nq_minseeds', 0) || 5, Math.round(maxSeeds * 0.02));
    var ok = list.filter(function (r) { return (r.Seeders || 0) >= minSeeds; });
    if (!ok.length) ok = list.filter(function (r) { return (r.Seeders || 0) > 0; });
    if (!ok.length) ok = list.slice();
    var ru = ok.filter(hasRu);
    if (ru.length) ok = ru;
    var tiers = {};
    ok.forEach(function (r) { var q = quality(r); (tiers[q] = tiers[q] || []).push(r); });
    var out = [];
    Object.keys(tiers).map(Number).sort(function (a, b) { return b - a; }).forEach(function (q) {
      var t = tiers[q], top = Math.max.apply(null, t.map(function (r) { return r.Seeders || 0; }));
      var strong = t.filter(function (r) { return (r.Seeders || 0) >= top * 0.3; });
      var weak = t.filter(function (r) { return strong.indexOf(r) < 0; });
      strong.sort(function (a, b) { return b.nq_gb_unit - a.nq_gb_unit; });
      weak.sort(function (a, b) { return (b.Seeders || 0) - (a.Seeders || 0); });
      out = out.concat(strong, weak);
    });
    return out;
  }

  function choose(list, done) {
    var ranked = rank(list);
    var top = ranked.slice(0, 4);
    function finish(best) {
      top.forEach(function (r) { if (r !== best && r.nq_hash) drop(r.nq_hash); });
      done(best, ranked);
    }
    if (!S.get('nq_live', true) || !Lampa.Torserver.url() || !top.length) return finish(ranked[0]);
    var left = top.length;
    // по одной с паузой: одновременные добавления роняют DLNA в TorrServer (panic close of closed channel → все add = 500)
    top.forEach(function (r, i) { setTimeout(function () {
      probe(r, 6000, function (v) {
        r.nq_live = v;
        if (--left) return;
        // живость — по числу пиров в сети (трекеры+DHT): подключённых сидов за 6 с мало и они случайны
        // (раздача 74 ГБ с 509 пирами через 3 с имела 0 подключённых). Отсеиваются только мёртвые.
        var alive = top.filter(function (x) { return x.nq_live && (x.nq_live.total >= 5 || x.nq_live.seeds >= 1); });
        finish(alive[0] || ranked[0]);
      });
    }, i * 700); });
  }

  // ---------- поиск ----------
  function search(movie, season, done, fail) {
    var year = ((movie.first_air_date || movie.release_date || '0000') + '').slice(0, 4);
    var orig = movie.original_title || movie.original_name, title = movie.title || movie.name;
    var comb = {
      df: orig, df_year: orig + ' ' + year, df_lg: orig + ' ' + title, df_lg_year: orig + ' ' + title + ' ' + year,
      lg: title, lg_year: title + ' ' + year, lg_df: title + ' ' + orig, lg_df_year: title + ' ' + orig + ' ' + year
    };
    var q = comb[S.field('parse_lang')] || orig || title;
    var card = movie;
    if (!card.genres) card = Object.assign({ genres: [] }, movie);
    Lampa.Parser.get({ search: q, search_one: title, search_two: orig, movie: card, page: 1 }, function (data) {
      done((data && data.Results) || []);
    }, fail);
  }

  function lastSeason(movie) {
    // сезон последней просмотренной серии по таймлайну Лампы; иначе первый
    var n = movie.number_of_seasons || 1, best = 1;
    try {
      for (var s = 1; s <= n; s++) {
        for (var e = 1; e <= 60; e++) {
          var h = Lampa.Utils.hash([s, s > 10 ? ':' : '', e, movie.original_name || movie.original_title].join(''));
          var v = Lampa.Timeline.view(h);
          if (v && v.percent > 0) best = s;
        }
      }
    } catch (x) {}
    return best;
  }

  function askSeason(movie, done) {
    var n = movie.number_of_seasons || 0;
    if (n <= 1) return done(1);
    var cur = lastSeason(movie), items = [];
    for (var s = 1; s <= n; s++) items.push({ title: 'Сезон ' + s + (s === cur ? ' • продолжить' : ''), season: s, selected: s === cur });
    var ctrl = Lampa.Controller.enabled().name;
    Lampa.Select.show({
      title: 'Какой сезон', items: items,
      onSelect: function (a) { Lampa.Controller.toggle(ctrl); done(a.season); },
      onBack: function () { Lampa.Controller.toggle(ctrl); }
    });
  }

  // ---------- свой плеер на каждом устройстве ----------
  // Синхронизация настроек (аккаунт, облачные плагины) переносит «Тип плеера» между устройствами:
  // с iPhone приезжает infuse, на Android такого нет — Лампа открывает встроенный. Каждое устройство помнит
  // свой плеер (ключ с именем платформы) и возвращает его, если пришло значение, которого здесь не бывает.
  var PKEYS = ['player', 'player_torrent', 'player_iptv'];
  function platformName() { try { var P = Lampa.Platform; return P.is('android') ? 'android' : (P.is('apple') || P.is('apple_tv')) ? 'apple' : ''; } catch (e) { return ''; } }
  function validPlayer(pf, v) {
    if (!v) return false;
    if (pf === 'android') return v === 'inner' || v === 'android';
    if (pf === 'apple') return !/^(android|tizen|webos|orsay|netcast|mpv|vlc_win)$/.test(v);
    return true;
  }
  function guardPlayer() {
    var pf = platformName(); if (!pf) return;
    PKEYS.forEach(function (k) {
      var v = Lampa.Storage.get(k, ''), mine = 'nq_' + pf + '_' + k;
      if (validPlayer(pf, v)) { if (Lampa.Storage.get(mine, '') !== v) Lampa.Storage.set(mine, v); return; }
      var back = Lampa.Storage.get(mine, '') || (pf === 'android' ? 'android' : '');
      if (back && back !== v) { Lampa.Storage.set(k, back); console.log('neth_quick', 'плеер', k, v, '→', back); }
    });
  }
  try {
    guardPlayer();
    Lampa.Storage.listener.follow('change', function (e) { if (e && PKEYS.indexOf(e.name) >= 0) setTimeout(guardPlayer, 50); });
  } catch (e) {}

  // ---------- память раздачи ----------
  // Плееры (nPlayer, mpv, VLC) помнят позицию по адресу потока. Чтобы фильм продолжался с места,
  // при повторном «Смотреть сразу» открываем ту же раздачу, что и в прошлый раз.
  function memKey(movie, season) { return (movie.name ? 'tv' : 'mv') + (movie.id || movie.original_title || movie.title) + (movie.name ? ':s' + season : ''); }
  function memGet(movie, season) {
    if (!S.get('nq_remember', true)) return null;
    var all = S.get('nq_last', {}) || {}, r = all[memKey(movie, season)];
    return r && (r.MagnetUri || r.Link) && Date.now() - (r.at || 0) < 180 * 864e5 ? r : null;
  }
  function memSet(movie, season, b) {
    var all = S.get('nq_last', {}) || {}, keys = Object.keys(all);
    if (keys.length > 300) keys.sort(function (a, c) { return (all[a].at || 0) - (all[c].at || 0); }).slice(0, keys.length - 300).forEach(function (k) { delete all[k]; });
    all[memKey(movie, season)] = { MagnetUri: b.MagnetUri, Link: b.Link, Title: b.Title, Size: b.Size, size: b.size, at: Date.now() };
    S.set('nq_last', all);
  }

  function run(movie) {
    if (!Lampa.Torserver.url()) return noty('Не задан TorrServer в настройках');
    var serial = !!movie.name;
    var go = function (season) {
      Lampa.Loading.start(function () { Lampa.Loading.stop(); quick = null; });
      var open = function (best, again) {
        Lampa.Loading.stop();
        var live = best.nq_live ? ' · пиров в сети ' + best.nq_live.total : '';
        noty((again ? 'Та же раздача, что в прошлый раз: ' : '') + (best.Title || '').slice(0, 90) + ' · ' + (best.size || Lampa.Utils.bytesToSize(best.Size)) + live);
        memSet(movie, season, best);
        quick = { serial: serial, season: season, at: Date.now() };
        if (S.get('nq_autoplay', true) && S.get('nq_nofiles', true)) hush(true);
        // раздача уже добавлена при проверке — открываем по хэшу, без повторного добавления
        if (best.nq_hash && Lampa.Torrent.open) Lampa.Torrent.open(best.nq_hash, movie);
        else Lampa.Torrent.start(best, movie);
      };
      var prev = memGet(movie, season);
      if (prev) {
        if (Lampa.Loading.setText) Lampa.Loading.setText('Открываю ту же раздачу…');
        var r = JSON.parse(JSON.stringify(prev));
        return probe(r, 4000, function (v) {
          r.nq_live = v;
          if (r.nq_hash && (!v || v.total >= 1 || v.seeds >= 1)) return open(r, true);
          if (r.nq_hash) drop(r.nq_hash);
          if (Lampa.Loading.setText) Lampa.Loading.setText('Прошлая раздача мертва — ищу другую…');
          find();
        });
      }
      find();
      function find() {
      Lampa.Loading.setText ? Lampa.Loading.setText('Ищу раздачи…') : 0;
      search(movie, season, function (res) {
        var cands = filter(res, movie, season);
        if (!cands.length) { Lampa.Loading.stop(); return noty('Подходящих раздач не нашлось (' + res.length + ' всего) — открой «Торренты»'); }
        if (Lampa.Loading.setText) Lampa.Loading.setText('Проверяю сиды…');
        choose(cands, function (best) {
          Lampa.Loading.stop();
          if (!best) return noty('Не выбрал раздачу');
          open(best, false);
        });
      }, function (e) { Lampa.Loading.stop(); noty('Парсер не ответил: ' + (e || '')); });
      }
    };
    if (serial) askSeason(movie, go); else go(0);
  }

  // ---------- автозапуск файла ----------
  var listItems = [];
  Lampa.Listener.follow('torrent_file', function (e) {
    if (!quick || Date.now() - quick.at > 120000 || !S.get('nq_autoplay', true)) return;
    if (e.type === 'list_open') {
      listItems = [];
    } else if (e.type === 'render') {
      listItems.push({ el: e.element, item: e.item });
      if (listItems.length === e.items.length) {
        var q = quick; quick = null;
        setTimeout(function () { autoplay(q, listItems.slice()); }, 50);
      }
    }
  });

  // ---------- без окна «Файлы» ----------
  // На время запуска окно списка файлов скрыто; после старта внешнего плеера (mpv, nPlayer, VLC) оно закрывается
  // и остаётся карточка фильма. Torrent.close() не зовём: он удаляет раздачу из TorrServer и рвёт поток.
  var hushTimer = 0;
  function hush(on) {
    if (!document.getElementById('nq-hush-css')) {
      var st = document.createElement('style'); st.id = 'nq-hush-css';
      st.textContent = 'body.nq-hush .modal{visibility:hidden!important}';
      document.head.appendChild(st);
    }
    clearTimeout(hushTimer);
    document.body.classList.toggle('nq-hush', !!on);
    if (on) hushTimer = setTimeout(function () { hush(false); }, 25000); // запуск не удался — показываем список
  }
  // Надпись «Ждите…» на карточке, пока внешний плеер запускается (до потери фокуса окном или 20 с)
  function waitBanner() {
    var old = document.getElementById('nq-wait'); if (old) old.remove();
    var d = document.createElement('div'); d.id = 'nq-wait';
    d.style.cssText = 'position:fixed;left:50%;bottom:8%;transform:translateX(-50%);z-index:9999;padding:1em 1.8em;border-radius:1em;' +
      'background:rgba(0,0,0,.85);color:#fff;font-size:1.6em;display:flex;align-items:center;gap:.8em;box-shadow:0 0 2em rgba(0,0,0,.6)';
    d.innerHTML = '<span style="width:1em;height:1em;border:.18em solid rgba(255,255,255,.3);border-top-color:#fff;border-radius:50%;display:inline-block;animation:nqspin 1s linear infinite"></span>Ждите, плеер скоро откроется…';
    if (!document.getElementById('nq-spin-css')) { var st = document.createElement('style'); st.id = 'nq-spin-css'; st.textContent = '@keyframes nqspin{to{transform:rotate(360deg)}}'; document.head.appendChild(st); }
    document.body.appendChild(d);
    var t0 = Date.now(), done = function () { if (d.parentNode) d.remove(); window.removeEventListener('blur', blur); document.removeEventListener('visibilitychange', vis); clearTimeout(tm); };
    var blur = function () { if (Date.now() - t0 > 500) done(); };
    var vis = function () { if (document.hidden) done(); };
    var tm = setTimeout(done, 20000);
    window.addEventListener('blur', blur); document.addEventListener('visibilitychange', vis);
  }

  function closeFiles() {
    setTimeout(function () {
      var inner = false;
      try { inner = Lampa.Player.opened && Lampa.Player.opened(); } catch (e) {}
      if (!inner && S.get('nq_nofiles', true)) {
        try { Lampa.Modal.close(); } catch (e) {}
        try { Lampa.Controller.toggle('content'); } catch (e) {}
        waitBanner();
      }
      hush(false);
    }, 900);
  }

  function autoplay(q, list) {
    var vids = list.filter(function (x) { return VIDEO.test(x.el.path || ''); });
    if (!vids.length) return hush(false);
    var pick;
    if (q.serial) {
      var eps = vids.filter(function (x) { return x.el.episode && (!q.season || !x.el.season || x.el.season == q.season); });
      if (!eps.length) eps = vids;
      eps.sort(function (a, b) { return (a.el.episode || 0) - (b.el.episode || 0); });
      pick = eps.filter(function (x) { return !(x.el.timeline && x.el.timeline.percent >= 90); })[0] || eps[0];
    } else {
      pick = vids.slice().sort(function (a, b) { return (b.el.length || 0) - (a.el.length || 0); })[0];
    }
    if (pick) { pick.item.trigger('hover:enter'); closeFiles(); } else hush(false);
  }

  // ---------- кнопка ----------
  function button(e) {
    var render = e.object.activity.render(), movie = e.data.movie;
    if (render.find('.button--neth-quick').length) return;
    var btn = $('<div class="full-start__button selector button--neth-quick"><svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg><span>Смотреть сразу</span></div>');
    btn.on('hover:enter', function () { run(movie); });
    var box = render.find('.full-start-new__buttons');
    if (!box.length) box = render.find('.full-start__buttons');
    if (S.get('nq_first', true)) box.prepend(btn); else box.append(btn);
  }

  function start() {
    settings();
    Lampa.Listener.follow('full', function (e) { if (e.type === 'complite') try { button(e); } catch (x) { console.log('neth_quick', x); } });
    window.neth_quick = { run: run, filter: filter, choose: choose, rank: rank, search: search };
  }


  // Название в «Расширениях»: Лампа берёт его из списка плагинов, а при добавлении по ссылке оно пустое.
  // Плагин находит себя в списке по ссылке и вписывает название и автора (один раз, своё имя пользователя не трогает).
  function selfName() {
    try {
      Lampa.Manifest.plugins = { type: 'other', name: 'Смотреть сразу', description: 'Одна кнопка: лучшая раздача и сразу плеер', author: '@scp-oss' };
    } catch (e) {}
    try {
      var list = Lampa.Plugins.get(), changed = false;
      list.forEach(function (p) {
        if (p && typeof p.url === 'string' && /quick\.js(\?|$)/i.test(p.url) && (!p.name || p.name === p.url)) {
          p.name = 'Смотреть сразу'; p.author = '@scp-oss'; changed = true;
        }
      });
      if (changed) Lampa.Plugins.save();
    } catch (e) {}
  }
  if (window.appready) selfName(); else Lampa.Listener.follow('app', function (e) { if (e.type === 'ready') selfName(); });
  if (window.appready) start();
  else Lampa.Listener.follow('app', function (e) { if (e.type === 'ready') start(); });
})();
