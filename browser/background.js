// Clara for your browser: shows Clara the active tab when she asks, nothing else.
// It dials Clara's host (talker/browser_link.py) and answers two kinds of request:
//   ping                 -> pong (keeps this service worker awake while connected)
//   capture {id, text}   -> the visible part of the active tab as a JPEG, its title and URL,
//                           and with text: true, the page's text (document.body.innerText)
// No clicks, typing, cookies or scripts beyond reading that text. Private (incognito) tabs are
// never captured, and "Pause" in the popup stops all looks. See docs/BROWSER.md.

const VERSION = chrome.runtime.getManifest().version;
let ws = null;
let lastError = "";
let lastCapture = 0;
let flashUntil = 0;

async function settings() {
  return chrome.storage.local.get({ server: "", token: "", id: "", name: "", paused: false });
}

function isOpen() {
  return ws !== null && ws.readyState === WebSocket.OPEN;
}

async function setBadge() {
  const s = await settings();
  let text = "", color = "#6b7280", title = "Clara";
  if (Date.now() < flashUntil) { text = "look"; color = "#16a34a"; title = "Clara is looking at this tab"; }
  else if (!s.token) { text = "?"; title = "Clara: not paired yet (click to pair)"; }
  else if (s.paused) { text = "off"; title = "Clara: paused; she cannot look"; }
  else if (isOpen()) { title = "Clara: connected; she looks only when you ask her"; }
  else { text = "…"; title = "Clara: not connected (" + (lastError || "trying") + ")"; }
  await chrome.action.setBadgeText({ text });
  await chrome.action.setBadgeBackgroundColor({ color });
  await chrome.action.setTitle({ title });
}

async function connect() {
  const s = await settings();
  if (!s.token || !s.server) { await setBadge(); return; }   // paused: stay connected, refuse looks
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  let sock;
  try { sock = new WebSocket(`ws://${s.server}/link`); }
  catch (e) { lastError = "bad address"; await setBadge(); return; }
  ws = sock;
  sock.onopen = async () => {
    const w = await chrome.windows.getLastFocused().catch(() => null);
    sock.send(JSON.stringify({ type: "hello", token: s.token, version: VERSION, focused: !!(w && w.focused) }));
  };
  sock.onmessage = (ev) => { onMessage(sock, ev.data); };
  sock.onerror = () => { lastError = "Clara is not reachable"; };
  sock.onclose = async (ev) => {
    if (ws === sock) ws = null;
    if (ev.code === 4001) {                       // Clara no longer knows this browser: pair again
      lastError = "not paired any more";
      await chrome.storage.local.set({ token: "", id: "" });
    } else if (!lastError) {
      lastError = "Clara is not reachable";
    }
    await setBadge();
  };
}

async function onMessage(sock, data) {
  let m;
  try { m = JSON.parse(data); } catch (e) { return; }
  if (m.type === "ping") { sock.send('{"type":"pong"}'); return; }
  if (m.type === "welcome") { lastError = ""; await setBadge(); return; }
  if (m.type === "capture") {
    let r;
    try { r = await capture(!!m.text); }
    catch (e) { r = { ok: false, error: String((e && e.message) || e).slice(0, 200) }; }
    if (sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify(Object.assign({ type: "result", id: m.id }, r)));
  }
}

async function capture(wantText) {
  const s = await settings();
  if (s.paused) return { ok: false, error: "Clara is paused in this browser" };
  if (Date.now() - lastCapture < 1500) return { ok: false, error: "she asked again too soon" };
  lastCapture = Date.now();
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab) return { ok: false, error: "there is no open tab" };
  if (tab.incognito) return { ok: false, error: "the tab is private (incognito), so she may not look" };
  const r = { ok: true, title: tab.title || "", url: tab.url || "", jpeg: "", text: "" };
  try { r.jpeg = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 75 }); }
  catch (e) { r.jpeg = ""; }
  if (wantText) {
    try {
      const [res] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => (document.body ? document.body.innerText : "").slice(0, 200000),
      });
      r.text = (res && res.result) || "";
    } catch (e) { r.text = ""; }
  }
  if (!r.jpeg && !r.text) {
    return { ok: false, error: "this tab cannot be shown (browser pages such as settings or the extension store are off limits)" };
  }
  flashUntil = Date.now() + 3000;
  await setBadge();
  setTimeout(setBadge, 3100);
  return r;
}

// Requests go to the browser you used last: say when this one gains focus.
chrome.windows.onFocusChanged.addListener((winId) => {
  if (winId !== chrome.windows.WINDOW_ID_NONE && isOpen()) ws.send('{"type":"focus","focused":true}');
});

// The popup's questions.
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg && msg.type === "status") {
    reply({ connected: isOpen(), error: lastError });
  } else if (msg && msg.type === "unpair") {
    if (isOpen()) ws.send('{"type":"unpair"}');   // Clara forgets this browser too
    reply({ ok: true });
  }
  return false;
});

// Pairing or unpairing in the popup: start over with the new settings.
chrome.storage.onChanged.addListener((changes) => {
  if ("paused" in changes) setBadge();
  if (!("token" in changes || "server" in changes)) return;
  if (ws) { const old = ws; ws = null; try { old.close(); } catch (e) {} }
  lastError = "";
  connect();
});

// Stay connected: try again every 30 s while Clara is unreachable (alarms survive the worker sleeping).
chrome.alarms.get("clara", (a) => { if (!a) chrome.alarms.create("clara", { periodInMinutes: 0.5 }); });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === "clara") connect(); });
chrome.runtime.onStartup.addListener(connect);
chrome.runtime.onInstalled.addListener(connect);
connect();
