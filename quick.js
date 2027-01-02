/* Лампа: «Смотреть сразу» — одна кнопка: лучшая раздача → плеер.
 * Выбор: живые раздачи → лучшее качество → в нём самая большая из хорошо сидируемых → проверка живых сидов.
 * Сериал: раздача с нужным сезоном → сразу первая недосмотренная серия.
 * NETH, v1.10.1 (2027-01-02): язык озвучки — по настоящим дорожкам раздачи, а не по слову «Rus» в названии; пункт в меню */
(function () {
  'use strict';
  if (window.neth_quick_play) return;
  window.neth_quick_play = '1.10.1';

  // Сборки Лампы из магазинов приложений прячут торренты и разделы «Парсер» и «TorrServer». Без них плагин не работает — включаем.
  try {
    if (window.lampa_settings) window.lampa_settings.torrents_use = true;
    if (!localStorage.getItem('parser_use')) localStorage.setItem('parser_use', 'true');
  } catch (e) {}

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
    P('nq_lang', 'select', { ru: 'Русский', uk: 'Украинский', en: 'Английский', orig: 'Язык оригинала', any: 'Любой' }, 'ru',
      'Язык озвучки', 'Раздачи без этой озвучки не берутся без вопроса. Дорожку включает встроенный плеер; внешний (Vimu, VLC, MX) выбирает её по своим настройкам');
    P('nq_quality', 'select', { auto: 'Авто', any: 'Любое', '2160': 'До 4K', '1080': 'До 1080p', '720': 'До 720p' }, 'auto',
      'Качество', 'Авто — по экрану и железу этого устройства. Остальное — не выше выбранного');
    P('nq_screen', 'select', { auto: 'Определять', '2160': '4K', '1080': 'Full HD', '720': 'HD' }, 'auto',
      'Экран', 'Для «Авто». Приставки на Android не сообщают разрешение телевизора — укажите его здесь');
    Lampa.SettingsApi.addParam({
      component: 'neth_quick', param: { name: 'nq_device', type: 'button' },
      field: { name: 'Это устройство', description: 'Нажмите, чтобы забыть, какое видео здесь не пошло' },
      onRender: function (item) { setTimeout(function () { item.find('.settings-param__descr').text(describe() + '. Нажмите, чтобы забыть, какое видео здесь не пошло'); }, 10); },
      onChange: function () { devSet({}); noty('Забыто. ' + describe()); }
    });
    P('nq_maxgb', 'select', { '0': 'Без ограничения', '10': '10 ГБ', '20': '20 ГБ', '40': '40 ГБ', '60': '60 ГБ', '100': '100 ГБ' }, '0',
      'Максимальный размер', 'Для фильма; у сериала — на один сезон');
    P('nq_browser', 'select', { auto: 'Авто', off: 'Выключено' }, 'auto',
      'Режим браузера', 'Во встроенном плеере браузера без ремуксов, 4K и HEVC — браузер их не тянет');
    P('nq_minseeds', 'select', { '0': 'Авто', '3': '3', '10': '10', '25': '25', '50': '50' }, '0',
      'Минимум сидов', 'Раздачи слабее не берутся (авто — 5 или 2 % от самой сидируемой)');
    P('nq_live', 'trigger', null, true, 'Проверять сиды', 'Перед выбором подключиться к лучшим раздачам и посчитать живых сидов (5–8 с)');
    P('nq_autoplay', 'trigger', null, true, 'Запускать сразу', 'Фильм — самый большой видеофайл, сериал — первая недосмотренная серия');
    P('nq_first', 'trigger', null, true, 'Кнопка первой', 'Ставить «Смотреть сразу» первой в карточке');
    P('nq_menu', 'trigger', null, true, 'Пункт в меню', 'Показывать «Смотреть сразу» в главном меню Лампы, оттуда открываются эти настройки. Сработает после перезапуска');
    P('nq_nofiles', 'trigger', null, true, 'Без окна «Файлы»', 'При внешнем плеере сразу оставаться на карточке фильма');
    P('nq_remember', 'trigger', null, true, 'Помнить раздачу', 'Повторно открывать ту же раздачу фильма — плеер (nPlayer, mpv) продолжит с места. Другую раздачу можно выбрать в «Торрентах»');
  }

  // ---------- железо и экран ----------
  // Память об устройстве — прямо в localStorage с именем модели: синхронизация настроек Лампы не должна
  // переносить пределы слабой приставки на другие устройства.
  var hw = { info: [], maxq: 0, nohdr: false, nohevc: false, screen: 0 };
  function is(n) { try { return !!Lampa.Platform.is(n); } catch (e) { return false; } }
  function model() {
    var ua = navigator.userAgent || '', m = ua.match(/Android[^;)]*;\s*([^;)]+?)(?:\s+Build\/[^;)]*)?[;)]/);
    return m ? m[1].trim() : is('tizen') ? 'Samsung TV' : is('webos') ? 'LG TV' : (ua.match(/iPhone|iPad|Apple TV|Macintosh|Windows|Linux/) || ['?'])[0];
  }
  function devKey() { return 'nq_dev_' + model().replace(/[^\w+-]+/g, '_'); }
  function devGet() { try { return JSON.parse(localStorage.getItem(devKey()) || '{}') || {}; } catch (e) { return {}; } }
  function devSet(v) { try { localStorage.setItem(devKey(), JSON.stringify(v)); } catch (e) {} }

  // Проверенные вручную устройства: декодер HK1 (RK3368) принимает HEVC 10 бит, но пиксели не отдаёт; 8 или 10 бит, по названию раздачи не узнать
  var KNOWN = [{ re: /^HK1 Max/i, maxq: 1080, nohdr: true, nohevc: true }];

  function detect() {
    var m = model();
    KNOWN.forEach(function (k) { if (k.re.test(m)) { hw.maxq = k.maxq || 0; hw.nohdr = !!k.nohdr; hw.nohevc = !!k.nohevc; } });
    // телевизоры говорят о своей панели прямо
    try {
      if (is('tizen') && window.webapis) {
        hw.screen = (webapis.productinfo.isUdPanelSupported && webapis.productinfo.isUdPanelSupported()) ? 2160 : 1080;
        try { if (!webapis.avinfo.isHdrTvSupport()) hw.nohdr = true; } catch (e) {}
      }
      if (is('webos') && window.webOS && webOS.deviceInfo) webOS.deviceInfo(function (d) {
        if (d.uhd !== undefined || d.screenWidth) hw.screen = d.uhd || d.screenWidth >= 3840 ? 2160 : 1080;
        if (d.hdr10 === false && !d.dolbyVision) hw.nohdr = true;
      });
    } catch (e) {}
    // телефоны, планшеты, компьютеры: физические точки экрана. У приставок на Android это размер интерфейса, а не телевизора
    if (!hw.screen && window.screen) {
      var k = window.devicePixelRatio || 1, a = Math.round(screen.width * k), b = Math.round(screen.height * k), long = Math.max(a, b), short = Math.min(a, b);
      hw.px = long + '×' + short;
      if (is('android') && tvBox()) { if (short >= 2100) hw.screen = 2160; }
      else if (!is('apple_tv') && long) hw.screen = long >= 2500 && short >= 1390 ? 2160 : long >= 1700 || short >= 1000 ? 1080 : 720;
    }
    decoders();
  }
  function tvBox() {
    try { if (Lampa.Platform.tv && Lampa.Platform.tv()) return true; } catch (e) {}
    return !/Mobile/i.test(navigator.userAgent || '') && !('ontouchstart' in window && screen.width < 900);
  }
  // Браузер спрашиваем осторожно: верим отказу, только если тот же кодек в меньшем размере он поддерживает
  function decoders() {
    var mc = navigator.mediaCapabilities;
    if (!is('android') || !mc || !mc.decodingInfo) return;
    var res = {}, ask = function (n, codec, w, h) {
      try { mc.decodingInfo({ type: 'file', video: { contentType: 'video/mp4; codecs="' + codec + '"', width: w, height: h, bitrate: 2e7, framerate: 24 } })
        .then(function (r) { res[n] = r.supported; if (res.fhd && res.uhd === false && (!hw.maxq || hw.maxq > 1080)) hw.maxq = 1080; if (res.fhd && res.ten === false) hw.nohdr = true; }, function () {}); } catch (e) {}
    };
    ask('fhd', 'hvc1.1.6.L120.B0', 1920, 1080); ask('uhd', 'hvc1.1.6.L153.B0', 3840, 2160); ask('ten', 'hvc1.2.4.L120.B0', 1920, 1080);
  }

  // Предел для этого устройства: железо (заявленное, известное, выученное) и экран
  function limits() {
    var set = field('nq_quality', 'auto'), L = { maxq: 0, nohdr: false, nohevc: false, soft: 0, why: '' };
    if (set !== 'auto') { L.maxq = set === 'any' ? 0 : +set; return L; }
    var d = devGet(), sc = field('nq_screen', 'auto'), scr = sc === 'auto' ? hw.screen : +sc;
    var h = Math.min(hw.maxq || 9999, d.maxq || 9999); L.maxq = h === 9999 ? 0 : h;
    L.nohdr = !!(hw.nohdr || d.nohdr); L.nohevc = !!(hw.nohevc || d.nohevc);
    if (scr && scr < 2160 && (!L.maxq || scr < L.maxq)) L.soft = scr;
    L.why = L.soft ? 'экран ' + name(L.soft) : L.maxq ? (d.maxq && d.maxq <= L.maxq ? '4K здесь не пошло' : 'железо') : '';
    return L;
  }
  function name(q) { return q >= 2160 ? '4K' : q >= 1080 ? '1080p' : q + 'p'; }
  function describe() {
    var L = limits(), q = L.soft || L.maxq, auto = field('nq_quality', 'auto') === 'auto';
    if (!auto) return model() + ': выбрано вручную, «Авто» выключено';
    return model() + (hw.px ? ', экран ' + hw.px : '') + ': ' + (q ? 'до ' + name(q) + (L.why ? ' (' + L.why + ')' : '') : 'без ограничения') + (L.nohdr ? ', без HDR' : '') + (L.nohevc ? ', без HEVC' : '');
  }
  function fits(r, L, noSoft) {
    var q = quality(r);
    if (L.maxq && q > L.maxq) return false;
    if (!noSoft && L.soft && q > L.soft) return false;
    if (L.nohdr && hdr(r)) return false;
    if (L.nohevc && hevc(r)) return false;
    return true;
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
    return /hevc|h\.?265|x265/i.test(r.Title || '') || hdr(r);
  }

  // HDR, Dolby Vision и 10 бит. «HDRezka» и «HDRip» — не HDR
  function hdr(r) {
    if (r.ffprobe && r.ffprobe.length) {
      var v = r.ffprobe.filter(function (s) { return s.codec_type === 'video'; })[0];
      if (v && (v.color_transfer || v.pix_fmt)) return /2084|b67/.test(v.color_transfer || '') || /10(le|be)/.test(v.pix_fmt || '');
    }
    return /\bhdr(10)?(\+|\b)|\bdv\b|dolby.?vision|\b10.?bit/i.test(r.Title || '');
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

  function filter(list, movie, season, noSoft) {
    var year = parseInt(((movie.release_date || movie.first_air_date || '') + '').slice(0, 4)) || 0;
    var L = limits(), maxgb = num('nq_maxgb', 0), web = html5(), serial = !!movie.name;
    return list.filter(function (r) {
      if (!(r.MagnetUri || r.Link)) return false;
      var t = r.Title || '';
      if (CAM.test(t)) return false;
      if (/\b3d\b/i.test(t) && !/3d/i.test(movie.title || movie.name || '')) return false;
      if (!r.Size || r.Size < 300 * 1048576) return false;
      var q = quality(r);
      if (!fits(r, L, noSoft)) return false;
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

  // ---------- язык озвучки ----------
  var L3 = { rus: 'ru', ru: 'ru', ukr: 'uk', uk: 'uk', ua: 'uk', eng: 'en', en: 'en', fre: 'fr', fra: 'fr', ger: 'de', deu: 'de', spa: 'es', ita: 'it', jpn: 'ja', kor: 'ko', chi: 'zh', zho: 'zh', por: 'pt',
    pol: 'pl', tur: 'tr', hin: 'hi', swe: 'sv', dan: 'da', nor: 'no', fin: 'fi', dut: 'nl', nld: 'nl', cze: 'cs', ces: 'cs', hun: 'hu', heb: 'he', ara: 'ar', tha: 'th', bel: 'be', kaz: 'kk' };
  var LNAME = { ru: 'русской', uk: 'украинской', en: 'английской' };
  function code(v) { v = String(v || '').toLowerCase().split(/[-_]/)[0]; return v === 'und' ? '' : L3[v] || v; }
  function wantLang(movie) {
    var v = field('nq_lang', 'ru');
    return v === 'any' ? '' : v === 'orig' ? code(movie && movie.original_language) : v;
  }
  // Языки дорожек раздачи, если парсер их знает; '' — дорожка без указания языка
  function audio(r) {
    if (r.nq_aud) return r.nq_aud;
    var a = (r.ffprobe || []).filter(function (s) { return s && s.codec_type === 'audio'; }).map(function (s) { var t = s.tags || {}; return code(t.language || t.LANGUAGE); });
    return a.length ? a : (r.languages || []).map(code);
  }
  // Русская ли озвучка, судя по названию. «Sub Rus» — это субтитры: вырезаем их до проверки
  function ruTitle(r) {
    var t = (r.Title || '').replace(/(?:\bsubs?|\bsubtitles?|субтитры|сабы)(?![a-zа-яё])[\s:]*(?:\([^)]*\)|(?:(?:\d\s*x\s*)?(?:rus?|ukr?|eng?|рус|укр|анг)[a-zа-яё]*[\s,\/+&]*)+)?/gi, ' ');
    if (/ukr\b|[іїєґ]/i.test(t) && !/\brus\b|рус|дубляж|lostfilm|hdrezka|jaskier|tvshows/i.test(t)) return false;
    if (/дубляж|\bdub\b|\b[mda]vo\b|рус|\brus\b|многоголос|двухголос|одноголос|закадров|lostfilm|newstudio|hdrezka|linefilm|кубик|колобок|jaskier|tvshows|amedia|\bozz\b/i.test(t)) return true;
    if (/(?:^|[\s,\/(])(?:ДБ|[ПЛА][ДМО])(?=[\s,\/()]|$)/.test(t)) return true;   // rutor: ДБ, ПМ, ЛМ…
    return t.split(/[|\/]/).slice(1).some(function (p) { return /^\s*(?:D|[PLA]\d?)(?:\s*,\s*(?:D|[PLA]\d?))*\s*$/.test(p); }) || // megapeer: D, P, L2
      !!(r.info && r.info.voices && r.info.voices.length);
  }
  // 2 — нужная озвучка есть, 1 — неизвестно, 0 — нет
  function speaks(r, lang) {
    if (!lang) return 2;
    var a = audio(r), t = r.Title || '';
    if (a.indexOf(lang) >= 0) return 2;
    var open = !a.length || a.indexOf('') >= 0; // о дорожках ничего не известно или часть без языка
    if (!open) return 0;
    if (lang === 'ru') return ruTitle(r) ? 2 : /original|[іїєґ]|ukr\b|(?:^|[\s,\/(])СТ(?=[\s,\/()]|$)/i.test(t) ? 0 : 1;
    if (lang === 'uk') return /ukr\b|[іїєґ]/i.test(t.replace(/\bsubs?\b.*/i, '')) ? 2 : 1;
    if (lang === 'en') return /original|\beng\b/i.test(t.replace(/\bsubs?\b[\s:]*(\([^)]*\)|[a-z]{3}([\s,\/]+[a-z]{3})*)/gi, '')) ? 2 : 1;
    return 1;
  }
  function byLang(list, lang) {
    var live = list.filter(function (r) { return (r.Seeders || 0) > 0; }), best = 0, src = live.length ? live : list;
    src.forEach(function (r) { best = Math.max(best, speaks(r, lang)); });
    return src.filter(function (r) { return speaks(r, lang) === best; });
  }

  // рейтинг: живые → лучшее качество → (в нём) самая большая из хорошо сидируемых
  function rank(list, lang) {
    list = byLang(list, lang === undefined ? wantLang() : lang); // сначала язык: живая русская 1080p лучше английской 4K
    var maxSeeds = Math.max.apply(null, list.map(function (r) { return r.Seeders || 0; }).concat([0]));
    var minSeeds = Math.max(num('nq_minseeds', 0) || 5, Math.round(maxSeeds * 0.02));
    var ok = list.filter(function (r) { return (r.Seeders || 0) >= minSeeds; });
    if (!ok.length) ok = list.filter(function (r) { return (r.Seeders || 0) > 0; });
    if (!ok.length) ok = list.slice();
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

  function choose(list, done, lang) {
    var ranked = rank(list, lang);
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
    return r && (r.MagnetUri || r.Link) && fits(r, limits()) && (speaks(r, wantLang(movie)) || r.okl === wantLang(movie)) && Date.now() - (r.at || 0) < 180 * 864e5 ? r : null;
  }
  function memSet(movie, season, b) {
    var all = S.get('nq_last', {}) || {}, keys = Object.keys(all);
    if (keys.length > 300) keys.sort(function (a, c) { return (all[a].at || 0) - (all[c].at || 0); }).slice(0, keys.length - 300).forEach(function (k) { delete all[k]; });
    all[memKey(movie, season)] = { MagnetUri: b.MagnetUri, Link: b.Link, Title: b.Title, Size: b.Size, size: b.size, nq_aud: audio(b), okl: b.okl, at: Date.now() };
    S.set('nq_last', all);
  }

  function run(movie) {
    if (!Lampa.Torserver.url()) return noty('Не задан TorrServer в настройках');
    var serial = !!movie.name, lang = wantLang(movie);
    var go = function (season) {
      Lampa.Loading.start(function () { Lampa.Loading.stop(); quick = null; });
      var open = function (best, again) {
        Lampa.Loading.stop();
        var live = best.nq_live ? ' · пиров в сети ' + best.nq_live.total : '';
        noty((again ? 'Та же раздача, что в прошлый раз: ' : '') + (best.Title || '').slice(0, 90) + ' · ' + (best.size || Lampa.Utils.bytesToSize(best.Size)) + live + lim());
        memSet(movie, season, best);
        sound = { lang: lang, at: Date.now(), done: {} };
        quick = { serial: serial, season: season, at: Date.now(), movie: movie, best: best };
        if (S.get('nq_autoplay', true) && S.get('nq_nofiles', true)) hush(true);
        // раздача уже добавлена при проверке — открываем по хэшу, без повторного добавления
        if (best.nq_hash && Lampa.Torrent.open) Lampa.Torrent.open(best.nq_hash, movie);
        else Lampa.Torrent.start(best, movie);
      };
      var lim = function () { var L = limits(), q = L.soft || L.maxq; return q ? ' · авто: до ' + name(q) : L.nohdr ? ' · авто: без HDR' : ''; };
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
        // меньше экрана ничего нет — лучше показать крупнее, чем ничего (железо при этом учитывается)
        if (!cands.length && limits().soft) cands = filter(res, movie, season, true);
        if (!cands.length) { Lampa.Loading.stop(); return noty('Подходящих раздач не нашлось (' + res.length + ' всего' + (limits().maxq || limits().nohdr ? ', устройство: ' + describe() : '') + ') — открой «Торренты»'); }
        // нужная озвучка нашлась только крупнее экрана — это лучше, чем другой язык
        var has = function (l) { return l.some(function (r) { return speaks(r, lang) === 2 && (r.Seeders || 0) > 0; }); };
        if (limits().soft && !has(cands)) { var more = filter(res, movie, season, true); if (has(more)) cands = more; }
        var pick = function () {
          if (Lampa.Loading.setText) Lampa.Loading.setText('Проверяю сиды…');
          choose(cands, function (best) {
            Lampa.Loading.stop();
            if (!best) return noty('Не выбрал раздачу');
            if (!speaks(best, lang)) best.okl = lang; // согласились на другой язык: в следующий раз не спрашивать
            open(best, false);
          }, lang);
        };
        if (speaks(byLang(cands, lang)[0], lang)) return pick();
        Lampa.Loading.stop();
        var ctrl = Lampa.Controller.enabled().name;
        Lampa.Select.show({
          title: 'Раздач с ' + (LNAME[lang] || 'нужной') + ' озвучкой нет', items: [{ title: 'Не открывать' }, { title: 'Открыть с другим языком', yes: true }],
          onSelect: function (a) {
            Lampa.Controller.toggle(ctrl);
            if (a.yes) { Lampa.Loading.start(function () { Lampa.Loading.stop(); quick = null; }); pick(); }
          },
          onBack: function () { Lampa.Controller.toggle(ctrl); }
        });
      }, function (e) { Lampa.Loading.stop(); noty('Парсер не ответил: ' + (e || '')); });
      }
    };
    if (serial) askSeason(movie, go); else go(0);
  }

  // ---------- дорожка во встроенном плеере ----------
  // Один раз на файл: если потом дорожку сменили руками, не мешаем
  var sound = null;
  function setSound(e) {
    var t = [].slice.call((e && e.tracks) || []), d = {};
    if (!sound || !sound.lang || t.length < 2) return;
    try { d = Lampa.Player.playdata() || {}; } catch (x) {}
    if (!d.torrent_hash || sound.done[d.url]) return;
    if (!sound.hash) { if (Date.now() - sound.at > 180000) return; sound.hash = d.torrent_hash; }
    if (sound.hash !== d.torrent_hash) return;
    sound.done[d.url] = 1;
    var lg = function (x) { return code(x.language || x.lang); }, now = t.filter(function (x) { return x.selected === true || x.enabled === true; })[0];
    if (now && lg(now) === sound.lang) return;
    var need = t.filter(function (x) { return lg(x) === sound.lang; })[0];
    if (!need) return;
    t.forEach(function (x) { x.selected = false; if (window.AudioTrack && x instanceof window.AudioTrack) x.enabled = x === need; });
    need.enabled = true; need.selected = true;
  }
  try {
    Lampa.PlayerVideo.listener.follow('tracks', setSound);
    Lampa.PlayerVideo.listener.follow('webos_tracks', setSound);
  } catch (e) {}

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
    var tm = setTimeout(done, 20000), tk = Date.now(), iv = setInterval(function () { var n = Date.now(); if (n - tk > 3000 || document.hidden || !d.parentNode) { clearInterval(iv); done(); } tk = n; }, 700); // на приставках таймеры стоят, пока плеер поверх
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
    if (pick) { watch(q, pick.el); pick.item.trigger('hover:enter'); closeFiles(); } else hush(false);
  }

  // ---------- пошло ли видео ----------
  // Прошивки обещают больше, чем умеют, поэтому после внешнего плеера на Android смотрим, сдвинулось ли время.
  // Тяжёлое видео (4K, HDR, HEVC) закрыли за 5 минут с нулём — спрашиваем и запоминаем для этого устройства.
  var trial = null;
  function seen(hash) { try { var v = Lampa.Timeline.view(hash); return v ? +v.time || 0 : 0; } catch (e) { return 0; } }
  function watch(q, el) {
    trial = null;
    if (!is('android') || !q.best || field('nq_quality', 'auto') !== 'auto') return;
    var b = q.best, k = { q: quality(b), hdr: hdr(b), hevc: hevc(b) };
    if (k.q < 2160 && !k.hdr && !k.hevc) return;
    if (devGet()['ok' + kind(k)]) return;
    var hash = el.timeline && el.timeline.hash; if (!hash) return;
    trial = { k: k, movie: q.movie, hash: hash, was: seen(hash), at: Date.now(), left: false, tick: Date.now() };
    var t = trial, timer = setInterval(function () {
      if (trial !== t) return clearInterval(timer);
      var now = Date.now(), gap = now - t.tick; t.tick = now;
      var away = document.hidden || (document.hasFocus && !document.hasFocus());
      if (away || gap > 4000) t.left = true;                 // плеер поверх: окно скрыто или таймеры стояли
      if (t.left && !away) { clearInterval(timer); setTimeout(function () { back(t); }, 1500); }
      else if (!t.left && now - t.at > 60000) { clearInterval(timer); trial = null; }
    }, 1000);
  }
  function kind(k) { return (k.q >= 2160 ? '4k' : 'fhd') + (k.hdr ? 'hdr' : k.hevc ? 'hevc' : ''); }
  function back(t) {
    if (trial !== t) return; trial = null;
    var inner = false; try { inner = Lampa.Player.opened(); } catch (e) {}
    if (inner) return;
    var now = seen(t.hash), d = devGet();
    if (now - t.was > 30 || (now > 30 && now !== t.was)) { d['ok' + kind(t.k)] = 1; return devSet(d); }
    if (Date.now() - t.at > 300000) return;
    var items = [];
    if (t.k.hdr) items.push({ title: 'Не показало — открыть без HDR', act: 'nohdr' });
    if (t.k.q >= 2160) items.push({ title: 'Не показало — открыть в 1080p', act: 'fhd' });
    else if (!t.k.hdr) items.push({ title: 'Не показало — открыть без HEVC', act: 'nohevc' });
    items.push({ title: 'Всё показывало, больше не спрашивать', act: 'ok' }, { title: 'Закрыть', act: '' });
    var ctrl = Lampa.Controller.enabled().name;
    Lampa.Select.show({
      title: 'Видео пошло?', items: items,
      onSelect: function (a) {
        Lampa.Controller.toggle(ctrl);
        if (!a.act) return;
        if (a.act === 'ok') d['ok' + kind(t.k)] = 1;
        else {
          if (t.k.hdr) d.nohdr = true;
          if (a.act === 'fhd') d.maxq = 1080;
          if (a.act === 'nohevc') d.nohevc = true;
        }
        devSet(d);
        if (a.act !== 'ok') { noty('Запомнил: ' + describe()); run(t.movie); }
      },
      onBack: function () { Lampa.Controller.toggle(ctrl); }
    });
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

  function menu() {
    if (!S.get('nq_menu', true) || !Lampa.Menu || !Lampa.Menu.addButton) return;
    Lampa.Menu.addButton('<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>', 'Смотреть сразу', function () {
      Lampa.Controller.toggle('settings');
      Lampa.Settings.create('neth_quick');
    });
  }

  function start() {
    try { detect(); } catch (e) { console.log('neth_quick', e); }
    settings();
    try { menu(); } catch (e) { console.log('neth_quick', e); }
    Lampa.Listener.follow('full', function (e) { if (e.type === 'complite') try { button(e); } catch (x) { console.log('neth_quick', x); } });
    window.neth_quick = { run: run, filter: filter, choose: choose, rank: rank, search: search, limits: limits, describe: describe, hdr: hdr, hw: hw, watch: watch, speaks: speaks, setSound: setSound };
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
