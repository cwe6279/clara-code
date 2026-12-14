// Clara for your browser: shows Clara the active tab when she asks, and does simple things in it
// when you ask her to. It dials Clara's host (talker/browser_link.py) and answers:
//   ping                 -> pong (keeps this service worker awake while connected)
//   capture {id, text}   -> the visible part of the active tab as a JPEG, its title and URL, the
//                           things on screen she can act on (numbered), and with text: true, the
//                           page's text (document.body.innerText)
//   act {id, do, ...}    -> click, type, enter (submit), choose, scroll, back, forward, reload,
//                           open, search, key, list or read (the whole page) in the active tab;
//                           answers with the page after
// Clicks and typing are done in the page first; when a page ignores that (a second try on the
// same thing, or a key a page must see as real), Chrome's debugger sends real input for a moment,
// and Chrome shows its "started debugging this browser" bar while it does.
// Anything that would buy, pay, send, post or delete comes back as needs_confirm: Clara's host
// asks the person, and only their spoken yes sends it again with confirmed: true.
// Private (incognito) tabs are never touched, never typed into password or card fields, and the
// popup's switches stop looks or acting. See docs/BROWSER.md.

const VERSION = chrome.runtime.getManifest().version;
let ws = null;
let lastError = "";
let lastCapture = 0;
let flashUntil = 0;
let flashText = "look";
let lastAct = 0;
let lastClick = { url: "", n: 0, at: 0 };

async function settings() {
  return chrome.storage.local.get({ server: "", token: "", id: "", name: "", paused: false, noActing: false });
}

function isOpen() {
  return ws !== null && ws.readyState === WebSocket.OPEN;
}

async function setBadge() {
  const s = await settings();
  let text = "", color = "#6b7280", title = "Clara";
  if (Date.now() < flashUntil) {
    text = flashText; color = flashText === "act" ? "#ea580c" : "#16a34a";
    title = flashText === "act" ? "Clara is doing something in this tab" : "Clara is looking at this tab";
  }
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
  if (m.type === "act") {
    let r;
    try { r = await act(m); }
    catch (e) { r = { ok: false, error: String((e && e.message) || e).slice(0, 200) }; }
    if (sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify(Object.assign({ type: "result", id: m.id }, r)));
  }
}

async function flash(text) {
  flashText = text;
  flashUntil = Date.now() + 3000;
  await setBadge();
  setTimeout(setBadge, 3100);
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
  try {
    const [st] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: pageState, args: [80, 0] });
    if (st && st.result) { r.elements = st.result.elements; r.more_below = st.result.more_below; }
  } catch (e) { /* a browser page: nothing to act on */ }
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
  await flash("look");
  return r;
}

// ── acting in the tab ─────────────────────────────────────────────
// Words that mean a click or Enter could spend money, send something or destroy something.
const RISKY = "\\b(buy|purchase|pay|payment|checkout|check out|place (your )?order|order now|complete order|" +
  "subscribe|donate|send|post|publish|tweet|reply|comment|submit|delete|remove|discard|trash|erase|" +
  "unsubscribe|transfer|withdraw|confirm|sign up|book now|reserve|cancel (my |your )?(order|subscription|account|plan)|" +
  "close (my |your )?account|share|accept|agree|approve)\\b";
const KEYS = {
  enter: ["Enter", 13, "\r"], escape: ["Escape", 27], tab: ["Tab", 9], space: [" ", 32, " "],
  backspace: ["Backspace", 8], down: ["ArrowDown", 40], up: ["ArrowUp", 38], left: ["ArrowLeft", 37],
  right: ["ArrowRight", 39], pagedown: ["PageDown", 34], pageup: ["PageUp", 33], home: ["Home", 36], end: ["End", 35],
};
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

async function act(m) {
  const s = await settings();
  if (s.paused) return { ok: false, error: "Clara is paused in this browser" };
  if (s.noActing) return { ok: false, error: "this browser lets Clara look but not click or type (a switch in the Clara extension)" };
  if (Date.now() - lastAct < 400) await sleep(400);
  lastAct = Date.now();
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab) return { ok: false, error: "there is no open tab" };
  if (tab.incognito) return { ok: false, error: "the tab is private (incognito), so she may not touch it" };
  const n = parseInt(m.n, 10) || 0;
  const did = await doAct(tab, m.do, n, String(m.text || ""), !!m.confirmed, String(m.expect || ""));
  if (!did.ok) return did;
  await flash("act");
  const after = await settle(did.tabId || tab.id, m.do === "read");
  return Object.assign({ ok: true, did: did.did }, after);
}

// Runs at once, even while the page is still loading (Chrome would otherwise wait for it to
// finish, and a page that never quite does would hold the step until the host gives up).
async function inPage(tabId, func, args, ms) {
  const run = chrome.scripting.executeScript({ target: { tabId }, func, args: args || [], injectImmediately: true });
  const late = new Promise((_, no) => setTimeout(() => no(new Error("the page did not respond (still loading?)")), ms || 10000));
  const [res] = await Promise.race([run, late]);
  return res ? res.result : undefined;
}

async function doAct(tab, what, n, text, confirmed, expect) {
  const id = tab.id;
  if (what === "list") return { ok: true, did: "looked at what is on screen" };
  if (what === "read") return { ok: true, did: "read the whole page" };
  if (what === "back") { await chrome.tabs.goBack(id).catch(() => {}); return { ok: true, did: "went back a page" }; }
  if (what === "forward") { await chrome.tabs.goForward(id).catch(() => {}); return { ok: true, did: "went forward a page" }; }
  if (what === "reload") { await chrome.tabs.reload(id); return { ok: true, did: "reloaded the page" }; }
  if (what === "open") {
    let url = text.trim();
    if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) url = "https://" + url;
    if (!/^https?:\/\//i.test(url)) return { ok: false, error: "she can open only web addresses (http or https)" };
    await chrome.tabs.update(id, { url });
    return { ok: true, did: "opened " + url };
  }
  if (what === "search") {
    if (!text.trim()) return { ok: false, error: "nothing to search for" };
    await chrome.search.query({ text: text.trim(), tabId: id });
    return { ok: true, did: `searched for "${text.trim()}"` };
  }
  if (what === "scroll") {
    const r = await inPage(id, pageScroll, [text || "down"]);
    return { ok: true, did: r || "scrolled" };
  }
  if (what === "key") {
    const name = text.trim().toLowerCase().replace(/[\s_-]/g, "");
    if (!KEYS[name]) return { ok: false, error: "she can press only: " + Object.keys(KEYS).join(", ") };
    if (n) {
      const info = await inPage(id, pagePrepare, [n, RISKY, "enter"]);
      if (!info || info.error) return { ok: false, error: (info && info.error) || "that item is gone; look again" };
      if (name === "enter") return doAct(tab, "enter", n, "", confirmed, expect);
      await inPage(id, pageFocus, [n]);
    }
    await withDebugger(id, (t) => trustedKey(t, name));
    return { ok: true, did: "pressed " + KEYS[name][0] };
  }
  if (!n) return { ok: false, error: "which item? give its number from the list" };
  const info = await inPage(id, pagePrepare, [n, RISKY, what]);
  if (!info || info.error) return { ok: false, error: (info && info.error) || "that item is gone; look again" };
  const named = info.label ? `"${info.label}"` : `item ${n}`;
  if (confirmed && expect && expect !== info.label) {
    return { ok: false, error: `the page changed since she asked (item ${n} is now ${named}); look again` };
  }

  if (what === "click") {
    if (info.risky && !confirmed) return { ok: false, needs_confirm: true, what: `press ${named}`, label: info.label };
    if (info.newTab) {
      const t = await chrome.tabs.create({ url: info.newTab, openerTabId: id, index: tab.index + 1 });
      return { ok: true, did: `opened ${named} in a new tab`, tabId: t.id };
    }
    const again = lastClick.url === tab.url && lastClick.n === n && Date.now() - lastClick.at < 60000;
    lastClick = { url: tab.url, n, at: Date.now() };
    if (!again) {
      let r;
      try { r = await inPage(id, pageClick, [n]); } catch (e) { r = { changed: true }; }   // the page went away: it worked
      if (r === undefined || r === null || r.changed) return { ok: true, did: `pressed ${named}` };
    }
    await withDebugger(id, (t) => trustedClick(t, info.x, info.y));
    return { ok: true, did: `pressed ${named} (as a real mouse click)` };
  }

  if (what === "type") {
    if (info.sensitive) return { ok: false, error: `${named} is a ${info.sensitive} field; she never types there, the person must` };
    if (!info.editable) return { ok: false, error: `${named} is not a box she can type in` };
    const r = await inPage(id, pageType, [n, text]);
    if (!(r && r.ok)) {
      await inPage(id, pageFocus, [n, true]);
      await withDebugger(id, (t) => chrome.debugger.sendCommand(t, "Input.insertText", { text }));
    }
    return { ok: true, did: `typed "${text.slice(0, 80)}" into ${named}` };
  }

  if (what === "enter") {
    if (info.risky && !confirmed) {
      return { ok: false, needs_confirm: true, what: `press Enter in ${named} (it may ${info.riskWhy || "send it"})`, label: info.label };
    }
    let r;
    try { r = await inPage(id, pageSubmit, [n]); } catch (e) { r = { done: true }; }
    if (r && r.done) return { ok: true, did: `submitted ${named}` };
    await inPage(id, pageFocus, [n]);
    await withDebugger(id, (t) => trustedKey(t, "enter"));
    return { ok: true, did: `pressed Enter in ${named}` };
  }

  if (what === "choose") {
    if (!info.select) return { ok: false, error: `${named} is not a dropdown; click it, then click the choice` };
    const r = await inPage(id, pageChoose, [n, text]);
    if (!r || !r.ok) return { ok: false, error: (r && r.error) || "could not choose that" };
    return { ok: true, did: `chose "${r.chose}" in ${named}` };
  }
  return { ok: false, error: "she cannot do that in a browser: " + what };
}

// After an action: let the page load, then say what is on screen now.
async function settle(tabId, whole) {
  await sleep(500);
  for (let i = 0; i < 40; i++) {
    const t = await chrome.tabs.get(tabId).catch(() => null);
    if (!t || t.status === "complete") break;
    await sleep(200);
  }
  await sleep(300);
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const out = { title: (tab && tab.title) || "", url: (tab && tab.url) || "", elements: [], text: "", more_below: false };
  if (!tab || tab.incognito) return out;
  try {
    const st = whole ? await inPage(tab.id, pageState, [150, 12000, true]) : await inPage(tab.id, pageState, [80, 2500]);
    if (st) Object.assign(out, { elements: st.elements, text: st.text, more_below: st.more_below });
  } catch (e) { out.note = "a browser page: nothing on it she can act on"; }
  return out;
}

async function withDebugger(tabId, fn) {
  const t = { tabId };
  await chrome.debugger.attach(t, "1.3");
  try { return await fn(t); }
  finally { await chrome.debugger.detach(t).catch(() => {}); }
}

async function trustedClick(t, x, y) {
  const send = (type, extra) => chrome.debugger.sendCommand(t, "Input.dispatchMouseEvent",
    Object.assign({ type, x, y, button: "none", clickCount: 0 }, extra || {}));
  await send("mouseMoved");
  await send("mousePressed", { button: "left", clickCount: 1 });
  await send("mouseReleased", { button: "left", clickCount: 1 });
}

async function trustedKey(t, name) {
  const [key, code, text] = KEYS[name];
  const base = { key, code: key === " " ? "Space" : key, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code };
  await chrome.debugger.sendCommand(t, "Input.dispatchKeyEvent", Object.assign({ type: text ? "keyDown" : "rawKeyDown", text }, base));
  await chrome.debugger.sendCommand(t, "Input.dispatchKeyEvent", Object.assign({ type: "keyUp" }, base));
}

// ── run inside the page (each must stand alone: no outside names) ─
function pageState(maxEls, maxText, whole) {
  const SEL = 'a[href],button,input:not([type=hidden]),textarea,select,summary,[role=button],[role=link],' +
    '[role=tab],[role=menuitem],[role=checkbox],[role=radio],[role=switch],[role=option],[role=combobox],' +
    '[role=textbox],[role=searchbox],[contenteditable=""],[contenteditable=true]';
  const clean = (t) => String(t || "").replace(/\s+/g, " ").trim().slice(0, 80);
  document.querySelectorAll("[data-clara-n]").forEach((e) => e.removeAttribute("data-clara-n"));
  const vw = innerWidth, vh = innerHeight, out = [];
  for (const el of document.querySelectorAll(SEL)) {
    if (out.length >= maxEls) break;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    if (!whole && (r.bottom <= 0 || r.right <= 0 || r.top >= vh || r.left >= vw)) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.display === "none" || Number(cs.opacity) === 0) continue;
    if (el.disabled || el.closest("[aria-hidden=true],[inert]")) continue;
    if (el.parentElement && el.parentElement.closest("[data-clara-n]")) continue;   // inside one already listed
    const tag = el.tagName.toLowerCase(), type = (el.getAttribute("type") || "").toLowerCase();
    const role = el.getAttribute("role") || "";
    let kind = role || tag;
    if (tag === "a") kind = "link";
    else if (tag === "button" || tag === "summary") kind = "button";
    else if (tag === "select") kind = "dropdown";
    else if (tag === "textarea" || el.isContentEditable) kind = "text box";
    else if (tag === "input") {
      kind = ["checkbox", "radio"].includes(type) ? type
        : ["submit", "button", "reset", "image"].includes(type) ? "button"
        : type === "password" ? "password box" : type === "search" ? "search box" : "text box";
    }
    if (role === "searchbox") kind = "search box";
    if (role === "textbox") kind = "text box";
    let label = el.getAttribute("aria-label") || "";
    if (!label && el.getAttribute("aria-labelledby")) {
      label = el.getAttribute("aria-labelledby").split(/\s+/).map((i) => (document.getElementById(i) || {}).innerText || "").join(" ");
    }
    if (!label && el.labels && el.labels.length) {             // the label's own words, not the control's
      const c = el.labels[0].cloneNode(true);
      c.querySelectorAll("input,select,textarea,button").forEach((x) => x.remove());
      label = c.textContent;
    }
    if (!label && tag !== "input" && tag !== "textarea" && tag !== "select") label = el.innerText;
    if (!label) label = el.getAttribute("placeholder") || (["submit", "button", "reset"].includes(type) ? el.value : "")
      || el.getAttribute("title") || el.getAttribute("alt") || (el.querySelector("img[alt]") || {}).alt || el.getAttribute("name") || "";
    const item = { n: out.length + 1, kind, label: clean(label) };
    if (tag === "input" && ["checkbox", "radio"].includes(type)) item.value = el.checked ? "checked" : "not checked";
    else if (role === "checkbox" || role === "switch" || role === "radio") item.value = el.getAttribute("aria-checked") === "true" ? "checked" : "not checked";
    else if (tag === "select") item.value = clean((el.selectedOptions[0] || {}).text);
    else if (kind === "password box") item.value = el.value ? "(filled)" : "";
    else if (tag === "input" || tag === "textarea") item.value = clean(el.value);
    if (!item.value) delete item.value;
    el.setAttribute("data-clara-n", String(item.n));
    out.push(item);
  }
  let text = "";
  if (whole && document.body) text = document.body.innerText.replace(/\n{3,}/g, "\n\n");
  else if (maxText > 0 && document.body) {
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walk.nextNode()) && text.length < maxText) {
      const t = node.nodeValue.replace(/\s+/g, " ").trim();
      const p = node.parentElement;
      if (!t || !p || p.closest("script,style,noscript,template")) continue;
      if (p.checkVisibility && !p.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      const r = p.getBoundingClientRect();
      if (r.width === 0 || r.bottom <= 0 || r.top >= vh) continue;
      text += t + "\n";
    }
  }
  const se = document.scrollingElement || document.documentElement;
  return { elements: out, text: text.slice(0, maxText), more_below: se.scrollTop + se.clientHeight < se.scrollHeight - 40 };
}

function pagePrepare(n, risky, what) {
  const el = document.querySelector(`[data-clara-n="${n}"]`);
  if (!el) return { error: `there is no item ${n} on the page now; look again for the current numbers` };
  el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
  const r = el.getBoundingClientRect();
  const tag = el.tagName.toLowerCase(), type = (el.getAttribute("type") || "").toLowerCase();
  let own = "";
  if (el.labels && el.labels[0]) {
    const c = el.labels[0].cloneNode(true);
    c.querySelectorAll("input,select,textarea,button").forEach((x) => x.remove());
    own = c.textContent;
  }
  const label = String(el.getAttribute("aria-label") || own ||
    (tag === "input" || tag === "textarea" ? el.getAttribute("placeholder") || el.value : el.innerText) ||
    el.getAttribute("title") || el.getAttribute("name") || "").replace(/\s+/g, " ").trim().slice(0, 80);
  const RX = new RegExp(risky, "i");
  const editable = el.isContentEditable || tag === "textarea" ||
    (tag === "input" && !["checkbox", "radio", "submit", "button", "reset", "image", "file", "range", "color"].includes(type));
  const ac = (el.getAttribute("autocomplete") || "").toLowerCase();
  const id = `${el.name || ""} ${el.id || ""} ${label}`.toLowerCase();
  const sensitive = type === "password" || ac.includes("password") ? "password"
    : ac.startsWith("cc-") || /card.?num|cvv|cvc|security code|expir/.test(id) ? "payment card" : "";
  const form = el.form || el.closest("form");
  const searchy = type === "search" || el.getAttribute("role") === "searchbox" || /^(q|query|search|s|k|keywords?)$/i.test(el.name || "") ||
    (form && (form.getAttribute("role") === "search" || /search/i.test(form.getAttribute("action") || ""))) || !!el.closest("[role=search]");
  let isRisky = false, riskWhy = "";
  if (what === "enter") {
    if (searchy) isRisky = false;
    else if (tag === "textarea" || el.isContentEditable) { isRisky = true; riskWhy = "send what is written there"; }
    else if (form) {
      const words = [...form.querySelectorAll("button,input[type=submit]")].map((b) => b.innerText || b.value || b.getAttribute("aria-label") || "").join(" ")
        + " " + (form.getAttribute("aria-label") || "") + " " + (form.getAttribute("action") || "");
      if (RX.test(words)) { isRisky = true; riskWhy = "submit the form (" + words.replace(/\s+/g, " ").trim().slice(0, 60) + ")"; }
    }
  } else {
    isRisky = RX.test(label) || RX.test(el.getAttribute("value") || "");
    if (!isRisky && form && (tag === "button" && (type === "submit" || !type) || type === "submit") && !searchy) {
      isRisky = RX.test((form.getAttribute("aria-label") || "") + " " + (form.getAttribute("action") || ""));
    }
  }
  const newTab = tag === "a" && el.target === "_blank" && /^https?:/i.test(el.href) ? el.href : "";
  return { label, x: r.left + r.width / 2, y: r.top + r.height / 2, risky: isRisky, riskWhy, editable, sensitive,
           select: tag === "select", newTab };
}

function pageFocus(n, selectAll) {
  const el = document.querySelector(`[data-clara-n="${n}"]`);
  if (!el) return false;
  el.focus();
  if (selectAll) {
    if (typeof el.select === "function") el.select();
    else if (el.isContentEditable) document.execCommand("selectAll");
  }
  return true;
}

async function pageClick(n) {
  const el = document.querySelector(`[data-clara-n="${n}"]`);
  if (!el) return { changed: false };
  const before = location.href, active = document.activeElement;
  let muts = 0;
  const mo = new MutationObserver((l) => { muts += l.length; });
  mo.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  el.click();
  await new Promise((res) => setTimeout(res, 700));
  mo.disconnect();
  return { changed: muts > 0 || location.href !== before || document.activeElement !== active };
}

function pageType(n, text) {
  const el = document.querySelector(`[data-clara-n="${n}"]`);
  if (!el) return { ok: false };
  el.focus();
  if (el.isContentEditable) {
    document.execCommand("selectAll");
    document.execCommand("insertText", false, text);
    return { ok: el.innerText.includes(text) };
  }
  const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value").set.call(el, text);   // so React and friends notice
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return { ok: el.value === text };
}

function pageSubmit(n) {
  const el = document.querySelector(`[data-clara-n="${n}"]`);
  if (!el) return { done: false };
  const form = el.form;
  if (!form || el.tagName === "TEXTAREA" || el.isContentEditable) return { done: false };
  el.focus();
  if (typeof form.requestSubmit === "function") form.requestSubmit(); else form.submit();
  return { done: true };
}

function pageChoose(n, want) {
  const el = document.querySelector(`[data-clara-n="${n}"]`);
  if (!el || el.tagName !== "SELECT") return { ok: false, error: "that is not a dropdown" };
  const w = String(want || "").trim().toLowerCase();
  const opts = [...el.options];
  const o = opts.find((x) => x.text.trim().toLowerCase() === w) || opts.find((x) => x.text.toLowerCase().includes(w));
  if (!o) return { ok: false, error: "no such choice; it has: " + opts.map((x) => x.text.trim()).slice(0, 15).join(", ") };
  el.value = o.value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return { ok: true, chose: o.text.trim() };
}

function pageScroll(where) {
  const w = String(where || "down").toLowerCase();
  let target = document.scrollingElement || document.documentElement;
  if (target.scrollHeight <= target.clientHeight + 4) {          // the page itself does not scroll: an inner panel may
    let el = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    while (el && el !== document.body) {
      const cs = getComputedStyle(el);
      if (/(auto|scroll)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 4) { target = el; break; }
      el = el.parentElement;
    }
  }
  const page = Math.round(target.clientHeight * 0.8);
  if (w.startsWith("top")) target.scrollTo(0, 0);
  else if (w.startsWith("bottom")) target.scrollTo(0, target.scrollHeight);
  else target.scrollBy(0, w.startsWith("up") ? -page : page);
  return w.startsWith("top") ? "scrolled to the top" : w.startsWith("bottom") ? "scrolled to the bottom"
    : w.startsWith("up") ? "scrolled up" : "scrolled down";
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
