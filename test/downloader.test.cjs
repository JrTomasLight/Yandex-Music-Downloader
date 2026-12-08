// Загрузка плейлиста через downloadItem с поддельными ответами сайта и папкой в памяти.
const test = require("node:test");
const assert = require("node:assert/strict");
const { chromeStub, dumpDir, loadScripts, memoryDir } = require("./stub.cjs");

const view = {
  status() {}, note() {}, update() {},
  error: (message) => assert.fail(message), skipped: (message) => assert.fail(message),
};

function playlist(count) {
  return {
    id: "playlists/test", kind: "playlist", title: "Тест", root: "Плейлист",
    expected: count, url: "https://music.yandex.ru/playlists/test",
    tracks: Array.from({ length: count }, (_, i) => ({
      id: String(i + 1), stem: `${i + 1}. Трек`, title: `Трек ${i + 1}`, artists: "Тест",
    })),
  };
}

function setup(settings, fetch, globals = {}) {
  const { chrome } = chromeStub({ local: { settings } });
  const batches = [], notifications = [];
  chrome.runtime.sendMessage = async (message) => {
    if (message.type !== "links") return null;
    batches.push(message);
    return { links: Object.fromEntries(message.ids.map((id) => [id, { url: `https://audio.test/${id}` }])) };
  };
  chrome.notifications.create = (_id, options) => notifications.push(options);
  const root = memoryDir();
  const nodes = new Map();
  const document = { hidden: true, getElementById(id) {
    if (!nodes.has(id)) nodes.set(id, { children: [], addEventListener() {} });
    return nodes.get(id);
  } };
  const { __result } = loadScripts(["common.js", "files.js", "downloader.js"],
    { chrome, document, fetch, folder: root, ...globals },
    '(root = folder, { downloadItem, notify, start: () => { activeSignal = new AbortController().signal; } })');
  return { ...__result, root, batches, notifications };
}

test("downloadItem: большой плейлист скачивается пачками с заданным пределом параллельности", async () => {
  let active = 0, peak = 0;
  const count = 2419;
  const env = setup({ parallel: 2, tags: false, quality: "192", notify: false }, async (url) => {
    peak = Math.max(peak, ++active);
    await new Promise((resolve) => setImmediate(resolve));
    active--;
    return new Response(`Данные трека ${new URL(url).pathname.slice(1)}`);
  });
  env.start();
  const data = playlist(count);
  const result = await env.downloadItem(data, view);
  assert.equal(result.fresh, count);
  assert.equal(result.failed, 0);
  assert.equal(peak, 2);
  assert.equal(env.batches.length, Math.ceil(count / 10));
  assert.ok(env.batches.every((b) => b.ids.length <= 10 && b.quality === "192"));
  const files = dumpDir(env.root);
  assert.equal(files["Плейлист/2419. Трек.mp3"], "Данные трека 2419");
  assert.match(files["Плейлист/Тест.m3u8"], /2419\. Трек\.mp3/);
  assert.equal((await env.downloadItem(playlist(count), view)).fresh, 0);
  assert.equal(env.batches.length, Math.ceil(count / 10));
  await env.notify("Готово", "Плейлист скачан");
  assert.equal(env.notifications.length, 0);
});

test("downloadItem: зависшая обложка не блокирует скачивание трека", async () => {
  let aborted = false;
  const env = setup({ parallel: 1 }, async (url, { signal }) => {
    if (url.startsWith("https://cover.test/")) {
      return new Promise((_, reject) => signal.addEventListener("abort", () => {
        aborted = true;
        reject(signal.reason);
      }, { once: true }));
    }
    return new Response("Данные трека");
  }, { AbortSignal: { any: AbortSignal.any, timeout(ms) {
    assert.equal(ms, 10000);
    const timer = new AbortController();
    setTimeout(() => timer.abort(), 5);
    return timer.signal;
  } } });
  env.start();
  const data = playlist(1);
  data.tracks[0].cover = "cover.test/%%";
  assert.equal((await env.downloadItem(data, view)).fresh, 1);
  assert.equal(aborted, true);
  assert.match(dumpDir(env.root)["Плейлист/1. Трек.mp3"], /^ID3/);
  await env.notify("Готово", "Плейлист скачан");
  assert.equal(env.notifications.length, 1);
});
