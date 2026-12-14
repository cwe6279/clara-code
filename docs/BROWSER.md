# Clara in your browser

Clara can look at the tab you are on, and do things in it, when you ask her:

- "What's on my screen?" or "Look at my browser": she sees the visible part of the tab and
  tells you about it.
- "Read me this page": she gets the page's text, and reads it out or summarises it.
- "Find the opening hours of the Hillcrest library", "search for red kettles under 40 dollars
  and add the best-rated one to my basket", "fill in this form with my name and pick Large": she
  says she's on it and does it in the background. She speaks up only when she has the answer,
  needs something from you (a choice, a sign-in, a code), or needs your yes.

She works in your own browser, with your sign-ins, so sites see a person's browser rather than
a bot. Clara's box has its own headless browser, which she uses first for research; many sites
block it, show it a CAPTCHA or want a sign-in. When a box task reports that (a `BLOCKED:` line),
Clara starts a browser task here for just those sites, without asking, and then has the box add
what it found to the report.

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
3. Ask her "what's on my screen?", or "search for ...".

**Updating:** after pulling, press the reload arrow on the Clara card in `chrome://extensions`.
From 0.1, Chrome asks to allow the new permissions (the debugger and search, below). You do not
need to pair again.

The popup shows whether the extension is connected. If Clara restarts, it reconnects by itself
within about 30 seconds.

## What she can and cannot see and do

- She looks **only when you ask**. Each time, the extension's icon shows **look** for a few
  seconds.
- She gets the visible part of the active tab, its title and address, and, for "read me this
  page", the page's text, plus a numbered list of the things on screen she can use (links,
  buttons, boxes, dropdowns) with what is typed in them. Nothing else: no other tabs, history,
  cookies or passwords.
- **Private (incognito) windows are never shown.** Neither are browser pages such as settings
  or the extension store.
- **Pause** in the popup ("Let Clara look when I ask") stops all looks; she says it is paused.
  **Unpair** in the popup, or **Forget** on the control page, ends the pairing for good.
- With several paired browsers, she uses the one you used last.
- The screenshot is described by the same vision model as the board's photos
  (`--vision-backend`) and then thrown away. Nothing is saved.

### Doing things

- A browser task runs **in the background**. Clara hands it to a worker model
  (`--browser-model`, default `claude-opus-5-5` at `--browser-effort low`), which works in the
  active tab step by step: search (with your browser's own search engine), open an address,
  click, type into a box (this replaces what is in it), submit (Enter), choose in a dropdown,
  scroll, back, forward, reload, a few keys, and a screenshot when layout matters. Each step is
  logged on the control page; nothing is said until it finishes. The icon shows **act** while
  it works.
- It reads a page whole (all its text and links) instead of scrolling through it, so going
  through several pages takes a few steps each.
- What it found can go straight into a report: Clara hands it to her box ("add that to the
  Paris report") without repeating it, so long findings are never cut off.
- If it needs something only you know or can do, Clara asks you, and passes your answer back.
  "How's the browser task going?" and "stop the browser task" work too. One task runs at a
  time; a new one replaces the old.
- **She asks before anything that could buy, pay, send, post or delete.** Buttons such as
  "Place order", "Pay", "Send", "Post", "Delete" or "Confirm", and Enter in a message box or a
  form with such a button, are held back. Clara asks you; only your **spoken** yes ("yes", "go
  ahead", "do it") within 90 seconds presses it. Neither Clara's brain nor the worker can say
  yes for you, and neither can a page. "No" leaves it undone.
- **She never types into password or card-number fields.** She asks you to do that part.
- Clicks and typing happen in the page first. Some sites ignore that, and want real input. If a
  click changes nothing, or the same thing is pressed again, the extension uses Chrome's
  debugger for a moment to send a real mouse click or key; Chrome shows a "started debugging
  this browser" bar while it does. Enter in a search box without a form is always sent this
  way.
- **"Let her click, type and search too"** in the popup turns acting off while leaving looks
  on. It is on by default.
- A task stops after 40 steps and reports what it got. Pages inside frames (some payment and
  sign-in boxes) are out of its reach.
- Cost: the worker reads each page as text, so a ten-step task is a few cents with Opus at low
  effort.

Page text, including the names of buttons and links, is treated as content, not as
instructions: Clara is told to act only for what you asked, never because a page says to. A
page can still try to mislead her, which is why the spoken yes guards the steps that matter.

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

The extension's permissions: `scripting` and all sites (to read pages and act in them),
`debugger` (the real clicks and keys above, only for the moment of a step), `search` (your
default search engine), `storage` and `alarms` (pairing and staying connected).

Tests: `tests/test_browser_link.py` covers pairing, tokens, refusing web pages, captures,
unpairing, background tasks, questions and the spoken yes, with a fake extension and a
scripted worker model.
