// The popup: pair with Clara (one pasted line), pause looks, turn acting on or off, unpair.
const $ = (id) => document.getElementById(id);

function defaultName() {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : "Chrome";
  const os = /Windows/.test(ua) ? "Windows" : /Mac OS X/.test(ua) ? "Mac" : /CrOS/.test(ua) ? "ChromeOS" : "Linux";
  return `${browser} on ${os}`;
}

// "192.168.1.20:8031 K7Q2M9PX" (also tolerates http://, ws:// and a trailing slash)
function parseLine(text) {
  const parts = text.trim().split(/\s+/);
  if (parts.length < 2) return null;
  const server = parts[0].replace(/^(https?|wss?):\/\//, "").replace(/\/+$/, "");
  const code = parts.slice(1).join("").replace(/-/g, "").toUpperCase();
  if (!/^[A-Za-z0-9.\-\[\]:]+:\d{2,5}$/.test(server) || code.length < 6) return null;
  return { server, code };
}

async function render() {
  const s = await chrome.storage.local.get({ server: "", token: "", name: "", paused: false, noActing: false });
  $("pair").hidden = !!s.token;
  $("paired").hidden = !s.token;
  if (!s.token) {
    if (!$("name").value) $("name").value = defaultName();
    return;
  }
  $("allow").checked = !s.paused;
  $("hands").checked = !s.noActing;
  $("hands").disabled = s.paused;
  $("where").textContent = `"${s.name}", paired with Clara at ${s.server}`;
  const st = await chrome.runtime.sendMessage({ type: "status" }).catch(() => ({ connected: false, error: "" }));
  $("dot").classList.toggle("ok", !!st.connected && !s.paused);
  $("state").textContent = s.paused ? "Paused: Clara cannot look"
    : st.connected ? "Connected to Clara" : `Not connected${st.error ? ": " + st.error : " yet"}`;
}

$("pairbtn").onclick = async () => {
  $("msg").textContent = "";
  const p = parseLine($("line").value);
  if (!p) { $("msg").textContent = "Paste the whole line from the control page, address and code."; return; }
  const name = $("name").value.trim() || defaultName();
  let r;
  try {
    r = await fetch(`http://${p.server}/pair`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: p.code, name }),
    });
  } catch (e) {
    $("msg").textContent = `Could not reach Clara at ${p.server}. Is she running, and is this computer on the same network?`;
    return;
  }
  const body = await r.json().catch(() => ({}));
  if (!r.ok || !body.token) { $("msg").textContent = body.error || `Clara said no (${r.status}).`; return; }
  await chrome.storage.local.set({ server: p.server, token: body.token, id: body.id, name: body.name, paused: false });
  $("line").value = "";
  setTimeout(render, 600);
  render();
};

$("allow").onchange = async () => {
  await chrome.storage.local.set({ paused: !$("allow").checked });
  setTimeout(render, 400);
};

$("hands").onchange = async () => {
  await chrome.storage.local.set({ noActing: !$("hands").checked });
};

$("unpair").onclick = async () => {
  await chrome.runtime.sendMessage({ type: "unpair" }).catch(() => {});
  setTimeout(async () => {
    await chrome.storage.local.set({ token: "", id: "", paused: false });
    render();
  }, 300);
};

render();
