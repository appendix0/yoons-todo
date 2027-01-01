# Yoon's TO-DO

A personal planner after SBOS Daily (collect, clarify, plan, execute), served from Roy's own VM to his own
devices over Tailscale. No build step and no dependencies: plain HTML/CSS/JS and one Python file.

## Pages

- **Home** (`index.html`): Today, Dump and Plan (week calendar; Scheduled, Next, Revisit, Delegated, Someday).
- **Sort** (`sort.html`): one dumped thought at a time, four questions: can you act on it, is it two
  minutes, is it yours, does it have a fixed date. Each answer files it and shows the next.
- **Time box** (`today.html`): clock, quote, and today's tasks on a 15-minute grid. Tasks with a time are
  fixed; the rest are packed into free time, P1 first. Drag to move.
- **Month** (`month.html`): month goals and plans as bars across days.
- **Archive** (`archive.html`): what was done each day, and recent changes with Undo.

## Rules

- A thought stays in the **Dump** until it has a type and what that type needs: Scheduled, Revisit and
  Delegated need a date, Next needs a tag.
- **Today** = dated today, due today, or unfinished from an earlier day. The day starts at 06:00 KST.
  A Scheduled task with a clock time and no deadline does not carry over: that hour is gone.
- `date` is when to do it; `due` is the deadline.

## Server

`server.py` keeps everything in `~/.local/share/yoons-todo/planner.db` and logs every change, so each can be
undone. It listens on loopback behind `tailscale serve`. There is no password: a caller is known by who owns
its socket, and only the devices and local accounts in `~/.config/yoons-todo/config.json` get in:

```json
{"devices": {"<tailnet IP>": "iPad"}, "accounts": {"<local user>": "<name in the change log>"}}
```

API (JSON): `GET /api/state`, `/api/changes?after=N`, `/api/archive`, `/api/week?start=<Monday>`;
`POST /api/dump {text}`, `/api/put {id, patch}`, `/api/delete {id}`, `/api/undo {n}`.

Install or update: `sh deploy/install.sh`. Roll back: put `app.old` back in place of `app` and restart
`yoons-todo.service`. Tests: `python3 -m unittest tests.test_server`.

## iPhone Shortcut

1. **Ask for Input** (Text, "Dump"; allow multiple lines), or Dictate Text.
2. **Copy to Clipboard** (the input), so a failed send loses nothing.
3. **Get Contents of URL**: `https://<vm>.<tailnet>.ts.net:8775/api/dump`, Method POST, Request Body JSON,
   one Text field `text` = the input.

Run it from Back Tap, a Home Screen widget, or the share sheet. Tailscale has to be on.
