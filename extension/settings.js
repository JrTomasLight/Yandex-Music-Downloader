// Вкладка «Настройки»: сколько качать сразу, качество mp3, теги и обложки.
// Значения хранятся в chrome.storage.local (settings), читаются в начале каждой загрузки (EXT.loadSettings).

(() => {
  const LABELS = {
    quality: { best: "Лучшее", 192: "Экономное" },
    numbering: { renumber: "По порядку", keep: "Сохранять" },
    tagCover: { "400x400": "400 px", "600x600": "600 px", "1000x1000": "1000 px", none: "Без обложки" },
  };
  const segments = document.querySelectorAll(".seg[data-pref]");
  const checks = document.querySelectorAll("input.check[data-pref]");
  const coverRow = $("tagCoverRow");
  const reset = $("prefsReset");
  const note = $("prefsNote");
  const initialNote = note.textContent;
  let current;
  let noteTimer = null;

  function paint(s) {
    current = s;
    for (const seg of segments) {
      const key = seg.dataset.pref;
      for (const b of seg.children) {
        b.setAttribute("aria-checked", String(b.dataset.value === String(s[key])));
        b.disabled = key === "tagCover" && !s.tags;
      }
    }
    for (const cb of checks) {
      cb.checked = s[cb.dataset.pref];
      cb.disabled = false;
    }
    coverRow.classList.toggle("off", !s.tags);
    reset.disabled = false;
  }

  async function save(changes) {
    let message;
    try {
      await EXT.saveSettings(changes);
      message = changes ? "Настройки сохранены." : "Настройки сброшены.";
    } catch {
      paint(current);
      message = "Не удалось сохранить настройки. Попробуйте ещё раз.";
    }
    clearTimeout(noteTimer);
    note.textContent = message;
    noteTimer = setTimeout(() => {
      note.textContent = initialNote;
    }, 4000);
  }

  for (const seg of segments) {
    const key = seg.dataset.pref;
    for (const value of EXT.CHOICES[key]) {
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("role", "radio");
      b.dataset.value = String(value);
      b.textContent = LABELS[key]?.[value] || String(value);
      b.disabled = true;
      b.addEventListener("click", () => save({ [key]: value }));
      seg.append(b);
    }
  }
  for (const cb of checks) {
    cb.disabled = true;
    cb.addEventListener("change", () => save({ [cb.dataset.pref]: cb.checked }));
  }
  reset.disabled = true;
  reset.addEventListener("click", () => {
    if (confirm("Вернуть настройки к значениям по умолчанию?")) save(null);
  });

  // настройки поменяли в другой вкладке загрузок
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area === "local" && ch.settings) {
      paint(EXT.normalizeSettings(ch.settings.newValue));
    }
  });

  EXT.loadSettings().then((s) => {
    if (!current) paint(s);
  });
})();
