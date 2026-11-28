// Кнопки скачивания на Яндекс Музыке:
//  - «Скачать» в шапке альбома, плейлиста и исполнителя — встаёт сразу после «Трейлер» (или «Слушать»)
//    и берёт оформление у кнопки «Трейлер»; на ней виден ход загрузки: поиск → очередь → «12 / 40» → итог;
//  - значок скачивания в строке каждого трека — рядом с «Нравится», с тем же оформлением; качает один трек.
// Вёрстку сайта не меняем: только добавляем свои кнопки и возвращаем их, когда сайт перерисовывает страницу.
(() => {
  if (window.__ymdButton) return;
  window.__ymdButton = true;

  const { parseLink, keyOfLink, isActive } = EXT;
  const IDLE_TITLE = "Скачать через Yandex Music Downloader";
  const SHOW_RESULT = 12000; // итог виден столько, потом кнопка снова «Скачать»
  const ICON_PATH = "M11 3h2v9.6l3.3-3.3 1.4 1.4L12 16.4l-5.7-5.7 1.4-1.4 3.3 3.3V3zM5 19h14v2H5z";
  const icon = (size) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" style="flex:none">` +
    `<path fill="currentColor" d="${ICON_PATH}"/></svg>`;
  const alive = () => !!(chrome.runtime && chrome.runtime.id);

  // клик по нашей кнопке не должен доходить до сайта: иначе строка трека начнёт играть
  function shield(el) {
    for (const ev of ["mousedown", "mouseup", "pointerdown", "pointerup", "dblclick", "touchstart"]) {
      el.addEventListener(ev, (e) => e.stopPropagation());
    }
  }

  // ---------------------------------------------------------------- состояния задач
  // Вкладка загрузок и фоновый скрипт пишут этап в storage (job:<ключ>); кнопки его показывают.
  const watchers = new Map(); // ключ задачи → Set(функция перерисовки)
  function watch(key, paint) {
    if (!watchers.has(key)) watchers.set(key, new Set());
    watchers.get(key).add(paint);
    chrome.storage.local.get("job:" + key).then((got) => paint(got["job:" + key] || null), () => {});
    return () => watchers.get(key) && watchers.get(key).delete(paint);
  }
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area !== "local") return;
    for (const [k, v] of Object.entries(ch)) {
      if (!k.startsWith("job:")) continue;
      const set = watchers.get(k.slice(4));
      if (set) for (const paint of set) paint(v.newValue || null);
    }
  });

  // итог показываем недолго: вызывает later через оставшееся время и возвращает null, когда пора забыть
  function fresh(s, later) {
    if (!s || isActive(s)) return s;
    const left = SHOW_RESULT - (Date.now() - (s.at || 0));
    if (left <= 0) return null;
    later(left);
    return s;
  }

  // ---------------------------------------------------------------- кнопка в шапке
  // что скачивать с этой страницы; /album/1/track/2 — это страница альбома с выделенным треком
  function pageTarget() {
    const l = parseLink(location.href);
    if (!l || l.kind === "collection") return null;
    if (l.kind === "track" && l.album) return { kind: "album", album: l.album };
    return l;
  }

  const visible = (el) => el && el.getClientRects().length > 0;
  const inTrackRow = (el) => !!el.closest('[data-test-id^="TRACK_"], [class*="CommonTrack_root"], [class*="CommonControlsBar"]');

  // Ряд кнопок шапки: родитель кнопки «Слушать», в котором есть и «Нравится» или «Трейлер».
  // У альбома это CommonPageHeader_controls, у плейлиста — PageHeaderPlaylist_mainControls: ищем по кнопкам, а не по классу.
  function headerRow() {
    for (const play of document.querySelectorAll('[data-test-id="PLAY_BUTTON"]')) {
      const row = play.parentElement;
      // карточка трека справа («Трек»: «Слушать», «Нравится», «…») — у неё своя кнопка, см. ensureModalButton
      if (!row || inTrackRow(play) || !visible(play) || play.closest('[class*="TrackModal"]')) continue;
      if (row.querySelector(':scope > [data-test-id="TRAILER_BUTTON"], :scope > [data-test-id="LIKE_BUTTON"]')) return row;
    }
    return null;
  }

  const head = document.createElement("button");
  head.type = "button";
  head.dataset.ymd = "download";
  head.title = IDLE_TITLE;
  const headLabel = document.createElement("span");
  shield(head);

  // оформление — классы кнопки с текстом («Трейлер», иначе «Нравится»), иначе своё
  function styleHead(row) {
    const sample = row.querySelector(':scope > [data-test-id="TRAILER_BUTTON"]') || row.querySelector(':scope > [data-test-id="LIKE_BUTTON"]');
    head.textContent = "";
    const inner = document.createElement("span");
    if (sample) {
      head.className = sample.className;
      const span = sample.querySelector(":scope > span");
      if (span) inner.className = span.className;
      head.removeAttribute("style");
    } else {
      Object.assign(head.style, {
        display: "inline-flex", alignItems: "center", height: "40px", padding: "0 16px", border: "0",
        borderRadius: "999px", background: "#ffcc00", color: "#151515", font: "600 14px/1 system-ui, sans-serif", cursor: "pointer",
      });
    }
    Object.assign(inner.style, { display: "inline-flex", alignItems: "center", gap: "6px", whiteSpace: "nowrap" });
    inner.innerHTML = icon(16);
    inner.append(headLabel);
    head.append(inner);
    head.style.fontVariantNumeric = "tabular-nums";
    paintHead();
  }

  let headKey = null;   // задача этой страницы
  let headJob = null;   // её последнее состояние
  let headTimer = null;
  let headUnwatch = null;
  let isArtist = false;

  function headView(s) {
    if (!s) return { text: isArtist ? "Скачать альбомы" : "Скачать", title: isArtist ? "Выбрать альбомы исполнителя для скачивания" : IDLE_TITLE };
    const more = " Нажмите, чтобы открыть вкладку загрузок.";
    switch (s.phase) {
      case "collect": {
        const m = /(\d+) трек/.exec(s.text || "");
        return { text: m ? `Найдено: ${m[1]}` : "Ищу треки…", title: (s.text || "Ищу треки") + more };
      }
      case "queued":
        return { text: "В очереди", title: (s.found != null ? `Найдено треков: ${s.found}. ` : "") + "Ждёт своей очереди во вкладке загрузок." + more };
      case "folder":
        return { text: "Выберите папку", title: "Откройте вкладку загрузок и выберите папку для сохранения." + more };
      case "sync":
        return { text: "Сверяю…", title: (s.text || "Сверяю с уже скачанным") + more };
      case "download": {
        const all = s.total || 0, ok = (s.done || 0) + (s.failed || 0);
        return { text: `Скачиваю ${s.done} / ${all}`, fill: all ? ok / all : 1,
          title: `Скачано ${s.done} из ${all}` + (s.failed ? `, ошибок: ${s.failed}` : "") + "." + more };
      }
      case "done":
        if (s.failed) return { text: `Готово, ошибок: ${s.failed}`, tone: "warn", title: `Скачано ${s.done} из ${s.total}. Что не скачалось — во вкладке загрузок.` };
        if (!s.fresh) return { text: "✓ Новых треков нет", tone: "ok", title: `Всё уже было в папке (треков: ${s.total}).` };
        return { text: `✓ Скачано: ${s.fresh}`, tone: "ok", title: `Всего треков в папке: ${s.done}.` };
      case "cancelled":
        return { text: "Отменено", title: "Загрузку отменили. Уже скачанное осталось в папке." };
      case "removed":
        return { text: "Убрано из очереди", title: "Загрузку убрали из очереди во вкладке загрузок." };
      case "failed":
      case "error":
        return { text: "Ошибка", tone: "bad", title: s.text || "Что-то пошло не так" };
    }
    return { text: "Скачать", title: IDLE_TITLE };
  }

  const TONES = { ok: ["#1a7f37", "#fff"], warn: ["#9a6700", "#fff"], bad: ["#b3261e", "#fff"] };

  function paintHead() {
    clearTimeout(headTimer);
    const s = fresh(headJob, (ms) => { headTimer = setTimeout(paintHead, ms); });
    const v = headView(s);
    headLabel.textContent = v.text;
    head.title = v.title;
    head.setAttribute("aria-label", v.text);
    const tone = TONES[v.tone];
    head.style.backgroundColor = tone ? tone[0] : "";
    head.style.color = tone ? tone[1] : "";
    // заполнение кнопки слева направо — как полоса прогресса
    head.style.backgroundImage = v.fill != null
      ? `linear-gradient(to right, rgba(127,127,127,.35) ${Math.round(v.fill * 100)}%, transparent 0)` : "";
  }

  function followHead(key) {
    if (key === headKey) return;
    if (headUnwatch) headUnwatch();
    headUnwatch = null;
    headKey = key;
    headJob = null;
    paintHead();
    if (key) headUnwatch = watch(key, (s) => { if (headKey === key) { headJob = s; paintHead(); } });
  }

  head.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!alive()) {
      headLabel.textContent = "Обновите страницу (F5)";
      return;
    }
    const t = pageTarget();
    if (!t) return;
    // уже идёт — показываем, где именно
    if (isActive(headJob)) {
      chrome.runtime.sendMessage({ type: "open" });
      return;
    }
    if (t.kind !== "artist") {
      headJob = { phase: "collect", text: "Ищу треки…", at: Date.now() };
      paintHead();
    }
    chrome.runtime.sendMessage({ type: "download", url: location.href, job: t.kind === "artist" ? null : headKey });
  });

  function ensureHead() {
    const t = pageTarget();
    if (!t) {
      head.remove();
      followHead(null);
      return;
    }
    isArtist = t.kind === "artist";
    followHead(isArtist ? null : keyOfLink(t));
    const row = headerRow();
    if (!row) return;
    if (head.parentElement === row) return;
    styleHead(row);
    // сразу после «Трейлер» (или «Слушать»): там кнопки с текстом, дальше — значки
    const anchor = row.querySelector(':scope > [data-test-id="TRAILER_BUTTON"]') || row.querySelector(':scope > [data-test-id="PLAY_BUTTON"]');
    row.insertBefore(head, anchor ? anchor.nextSibling : null);
  }

  // ---------------------------------------------------------------- значок в строке трека
  // Строка трека: панель значков CommonControlsBar («Нравится», «…») и ссылка на трек /album/X/track/Y.
  // У треков, загруженных пользователем, ссылки нет — им значок не ставим.
  const TRACK_TONES = { active: "#e0a800", ok: "#2ea043", bad: "#d93025" };

  function trackLink(rowEl) {
    for (const a of rowEl.querySelectorAll('a[href*="/track/"]')) {
      const l = parseLink(new URL(a.getAttribute("href"), location.href).href);
      if (l && l.kind === "track") return l;
    }
    return null;
  }

  function trackView(s) {
    if (!s) return { title: "Скачать трек" };
    switch (s.phase) {
      case "collect": return { tone: "active", title: "Ищу трек…" };
      case "queued": return { tone: "active", title: "Трек в очереди во вкладке загрузок. Нажмите, чтобы открыть её." };
      case "folder": return { tone: "active", title: "Откройте вкладку загрузок и выберите папку для сохранения." };
      case "sync":
      case "download": return { tone: "active", title: "Скачиваю… Нажмите, чтобы открыть вкладку загрузок." };
      case "done":
        if (s.failed) return { tone: "bad", title: "Трек не скачался — подробности во вкладке загрузок." };
        if (!s.done && s.unavailable) return { tone: "bad", title: "Трек недоступен по вашей подписке." };
        return { tone: "ok", mark: true, title: s.fresh ? "Трек скачан" : "Трек уже был в папке" };
      case "failed":
      case "error": return { tone: "bad", title: s.text || "Не удалось скачать трек" };
    }
    return { title: "Скачать трек" };
  }

  function makeTrackButton(bar, l) {
    const sample = [...bar.querySelectorAll(":scope > button, :scope > * > button")]
      .find((b) => /нравится/i.test(b.getAttribute("aria-label") || "")) || bar.querySelector("button");
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.ymd = "track";
    if (sample) b.className = sample.className;
    const svgSize = Math.round((sample && sample.querySelector("svg") && sample.querySelector("svg").getBoundingClientRect().width) || 0) || 20;
    const inner = document.createElement("span");
    const sampleSpan = sample && sample.querySelector(":scope > span");
    if (sampleSpan) inner.className = sampleSpan.className;
    Object.assign(inner.style, { display: "inline-flex", alignItems: "center", justifyContent: "center" });
    inner.innerHTML = icon(svgSize);
    b.append(inner);
    shield(b);

    const key = keyOfLink(l);
    let state = null, timer = null;
    const paint = () => {
      clearTimeout(timer);
      const s = fresh(state, (ms) => { timer = setTimeout(paint, ms); });
      const v = trackView(s);
      b.title = v.title;
      b.setAttribute("aria-label", v.title);
      b.style.color = v.tone ? TRACK_TONES[v.tone] : "";
      // пока идёт загрузка или виден итог, значок не прячется вместе с остальными (у сайта они видны при наведении)
      b.style.opacity = v.tone ? "1" : "";
      b.style.visibility = v.tone ? "visible" : "";
      b.style.animation = v.tone === "active" ? "ymd-pulse 1.2s ease-in-out infinite" : "";
      inner.innerHTML = v.mark
        ? `<svg viewBox="0 0 24 24" width="${svgSize}" height="${svgSize}" aria-hidden="true"><path fill="currentColor" d="M9.5 16.2 5.3 12l-1.4 1.4 5.6 5.6L20.1 8.4 18.7 7z"/></svg>`
        : icon(svgSize);
    };
    b._ymdUnwatch = watch(key, (s) => { state = s; paint(); });
    paint();

    b.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!alive()) {
        b.title = "Расширение обновилось — обновите страницу (F5)";
        return;
      }
      if (isActive(state)) {
        chrome.runtime.sendMessage({ type: "open" });
        return;
      }
      state = { phase: "collect", at: Date.now() };
      paint();
      chrome.runtime.sendMessage({ type: "download", url: EXT.linkUrl(l), job: key });
    });
    return b;
  }

  // пульсация значка, пока трек качается
  function ensureStyle() {
    if (document.getElementById("ymd-style")) return;
    const st = document.createElement("style");
    st.id = "ymd-style";
    st.textContent = "@keyframes ymd-pulse{0%,100%{opacity:1}50%{opacity:.35}}";
    (document.head || document.documentElement).append(st);
  }

  const trackButtons = new Set();
  function ensureTrackButtons() {
    // строки, ушедшие со страницы (список прокручивается и перерисовывается), больше не слушают storage
    for (const b of trackButtons) {
      if (b.isConnected) continue;
      if (b._ymdUnwatch) b._ymdUnwatch();
      trackButtons.delete(b);
    }
    for (const bar of document.querySelectorAll('[class*="CommonControlsBar_root"]')) {
      const rowEl = bar.closest('[data-test-id^="TRACK_"], [class*="CommonTrack_root"]');
      if (!rowEl) continue; // панель не в строке трека (например, в плеере внизу)
      const l = trackLink(rowEl);
      const mine = bar.querySelector(':scope > [data-ymd="track"]');
      // строку переиспользовали под другой трек — значок пересоздаём
      if (mine && (!l || mine.dataset.key !== keyOfLink(l))) {
        if (mine._ymdUnwatch) mine._ymdUnwatch();
        mine.remove();
      } else if (mine) continue;
      if (!l) continue;
      ensureStyle();
      const b = makeTrackButton(bar, l);
      b.dataset.key = keyOfLink(l);
      trackButtons.add(b);
      // перед «…» (меню трека), иначе в конец панели
      const menu = bar.querySelector(':scope > [class*="contextMenu"], :scope > [data-test-id="TRACK_CONTEXT_MENU_BUTTON"]');
      bar.insertBefore(b, menu || null);
    }
  }

  // Карточка трека (открывается справа по ссылке /album/X/track/Y): круглая кнопка рядом с «Нравится».
  function ensureModalButton() {
    const play = [...document.querySelectorAll('[class*="TrackModalControls"] [data-test-id="PLAY_BUTTON"]')].find(visible);
    const row = play && play.parentElement;
    if (!row) return;
    const l = parseLink(location.href);
    const mine = row.querySelector(':scope > [data-ymd="track"]');
    if (mine && (!l || l.kind !== "track" || mine.dataset.key !== keyOfLink(l))) {
      if (mine._ymdUnwatch) mine._ymdUnwatch();
      mine.remove();
    } else if (mine) return;
    if (!l || l.kind !== "track") return;
    ensureStyle();
    const b = makeTrackButton(row, l);
    b.dataset.key = keyOfLink(l);
    trackButtons.add(b);
    // перед «…»: метка меню стоит то на самом элементе ряда, то внутри его обёртки
    const MENU = '[data-test-id$="CONTEXT_MENU_BUTTON"]';
    const menu = [...row.children].find((c) => c.matches(MENU) || c.querySelector(MENU));
    row.insertBefore(b, menu || null);
  }

  // ---------------------------------------------------------------- слежение за страницей
  // сайт перерисовывает страницу без перезагрузки — следим и возвращаем кнопки на место
  let queued = false;
  const tick = () => {
    queued = false;
    try { ensureHead(); } catch { /* страница в процессе перерисовки */ }
    try { ensureTrackButtons(); } catch { /* то же */ }
    try { ensureModalButton(); } catch { /* то же */ }
  };
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(tick);
  }).observe(document.documentElement, { childList: true, subtree: true });
  tick();
})();
