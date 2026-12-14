# Show Clara your browser

Clara can look at the tab you are on when you ask her:

- "What's on my screen?" or "Look at my browser": she sees the visible part of the tab and
  tells you about it.
- "Read me this page": she gets the page's text, and reads it out or summarises it.

It takes a small browser extension, in `browser/`, and a one-time pairing. It works in
Chrome and Edge (version 116 or later), on Clara's own computer or any other on your network.

## Set it up

1. **Install the extension.** In the browser, open `chrome://extensions` (Edge:
   `edge://extensions`). Turn on **Developer mode**, press **Load unpacked**, and choose the
   `browser` folder of clara-code. On another computer, copy that folder over first.
2. **Pair it.** On Clara's control page, open the **Browser** tab and press **Pair a browser**.
   It shows a line like `192.168.1.20:8031 K7Q2M9PX`. Click the Clara icon in the browser's
   toolbar (pin it from the puzzle-piece menu), paste the line, and press **Pair**. The line
   works once, for 10 minutes. On the same computer as Clara, `localhost:8031` works as the
   address.
3. Ask her "what's on my screen?".

The popup shows whether the extension is connected. If Clara restarts, it reconnects by itself
within about 30 seconds.

## What she can and cannot see

- She looks **only when you ask**. Each time, the extension's icon shows **look** for a few
  seconds.
- She gets the visible part of the active tab, its title and address, and, for "read me this
  page", the page's text. Nothing else: no other tabs, history, passwords, cookies or form
  contents, and the extension cannot click or type.
- **Private (incognito) windows are never shown.** Neither are browser pages such as settings
  or the extension store.
- **Pause** in the popup ("Let Clara look when I ask") stops all looks; she says it is paused.
  **Unpair** in the popup, or **Forget** on the control page, ends the pairing for good.
- With several paired browsers, she looks at the one you used last.
- The screenshot is described by the same vision model as the board's photos
  (`--vision-backend`) and then thrown away. Nothing is saved.

Page text is treated as content, not as instructions: Clara is told never to act on what a page
says, and not to start errands because a page asks. A page you show her can still say anything,
so be mindful of what is on screen when you ask.

## How it works

The extension dials Clara's host on port 8031 (`talker/browser_link.py`). Nothing listens on
the browsing computer. Pairing exchanges the one-time code for a long random token, which the
extension keeps and Clara stores only as a hash (in `settings.json`). Web pages cannot use the
port: requests that come from a web page are refused, and an unpaired connection gets nothing.
The connection is plain `ws://` on your network, so screenshots cross your Wi-Fi unencrypted;
keep it to a network you trust.

Settings: `--browser-port` (default 8031; 0 turns it off) and `--browser-host` (default all
interfaces; `127.0.0.1` keeps it to Clara's own computer). It is on for faces with errands or
memory, such as Clara, and off with `--no-vision`. If the host has a firewall, allow port 8031
from your network, as for the board's port 8030.

Tests: `tests/test_browser_link.py` covers pairing, tokens, refusing web pages, captures and
unpairing, with a fake extension.
