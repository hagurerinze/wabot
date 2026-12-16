# wabot

A small WhatsApp bot that runs on my low-spec Debian laptop.
The bot is a character named Yurishy.
It uses Baileys, Node.js, SQLite, Groq, the Gemini API, Cloudflare Workers AI, and OpenRouter.

## Commands

Everyone can use these:

- `!ping` - check if the bot is alive
- `!help` - show the command list. The owner also sees the owner commands. When `GROUP_NOTES=on`, everyone sees a short note about the group notes
- `!uptime` - how long the laptop has been on
- `!ai <question>` - ask Yurishy (you can send a photo with this caption)
- `!sticker` - send a photo with this caption to get a sticker
- `!history` - show your last chat messages
- `!reset` - delete your chat memory
- `!forget` - delete the facts the bot saved about you
- `!todo` - show your todo list. Each person has their own list, also in a group
- `!todo <text>` - add a todo (you can also write `!todo tambah <text>`).
  Use `;` or a new line to add many at once (up to 10 per message, and 100 open todos for each person)
- `!todo selesai 1 3` - mark items as done by their number
- `!todo hapus 2` - delete items by their number
- `!todo kosongkan` - delete your whole list

In a group, you can also tag the bot number and write a message.
You can also reply to a message from the bot. It answers like !ai, with no prefix.
In a private chat, you can write without any prefix. It answers like !ai.
Voice notes and other messages with no text are ignored. The exception is stickers (see "How it works").
It works the same as `!ai`, but you do not need to type the command.

Only the owner can use these:

- `!sysinfo` - RAM, load, temperature, disk
- `!img <description>` - make a picture with Cloudflare Workers AI
- `!dl <link>` - download the audio of a YouTube or YT Music video (see "Audio download"). Other people can use it only when `DL_PUBLIC=on`
- `!ssweb <link>` - take a screenshot of a web page (see "Web page screenshot")
- `!cam` - take a photo with the laptop camera (see "Camera photo")
- `!desktop` - say which bspwm desktop the laptop is on. `!desktop 1` to `!desktop 4` - switch to that desktop. It needs bspwm, and Yurishy writes the short reply with the AI
- `!ss` - take a screenshot of the laptop screen (X11) and send it

## Limits

The owner has no limit for `!ai`. Other people have these limits:

- `!ai`: 5 per minute and 50 per day for each person
- `!ai`: 300 per day for everyone together
- `!sticker`: 3 per minute for each person, and one sticker at a time
- `!todo`: 10 per minute for each person
- `!dl` (only when `DL_PUBLIC=on`): 1 per 2 minutes for each person, audio up to 10 minutes and 15 MB, and 5 sends to a private chat per day for everyone together

The owner has a few limits too, to protect the laptop:

- `!dl`: 3 per minute, audio up to 30 minutes (up to 100 MB when it is saved on the laptop, and 15 MB when it is sent in WhatsApp)
- `!ssweb`: 3 per minute, and one page at a time
- `!cam`: one photo every 30 seconds, and one at a time
- `!desktop`: 3 per 10 seconds
- `!ss`: 1 per 15 seconds
- `!img`: 1 per 20 seconds

When someone who is not the owner uses an owner command (`!sysinfo`, `!img`, `!dl`, `!ss`, `!ssweb`, `!desktop`, or `!cam`), Yurishy answers "Command ini khusus owner."
If the same person tries again in the same minute, she answers with one short joke. After that she says nothing until the minute is over.
The count is for each person, and all commands share it. `!dl` is an owner command only when `DL_PUBLIC` is off.

## Todo, time, weather, and laptop status in chat

You can talk to Yurishy in a normal way (tag, reply, or private chat). You do not need to type `!todo`:

- "todo ku apa ya" - shows your list. The bot reads it from the database, and the AI does not see your list.
- "todo 2 selesai" - marks item 2 as done. The bot uses the number directly.
- "tambah todo ku, ttg beli kabel" - adds a todo.
  The AI reads the message and writes a hidden tag. The bot saves the todo, removes the tag, and shows what it saved.
- "todo kabel udah selesai" - marks the todo with that word as done.
  If two todos have the same word, Yurishy asks for the number.
- If all AI models fail, the bot can still add a todo from a simple "tambah todo ..." message.

The AI is only told about the todo tags when the message has the word "todo" or "tugas".
Deleting a todo is not done by chat. Use `!todo hapus`.

Yurishy also knows these things:

- The date and time in Asia/Jakarta (WIB). The time zone is written in `ai.js`.
- The weather, when the message has a word like "cuaca" or "hujan".
  The bot gets it from [Open-Meteo](https://open-meteo.com/). It is free and needs no key.
  The default place is Medan. The answer is saved for 15 minutes.
- The status of her laptop (processor, total RAM, CPU temperature, disk space, HDD temperature, battery, charger, load, RAM use, uptime),
  when the message has a word like "suhu", "baterai", "storage", "hdd", or "spek".
  If the battery shows 0%, the bot tells the AI that the battery is broken, so Yurishy does not worry.
  The disk space is read with Node.js, and it does not wake the disk.
  The HDD temperature is read with `smartctl -n standby`. If the HDD is sleeping, the bot skips it and does not wake the disk.
  It needs one `sudoers` rule for this exact command only (change `YOUR_USER` and the disk name):

  ```
  YOUR_USER ALL=(root) NOPASSWD: /usr/sbin/smartctl -n standby -A /dev/sda
  ```

  Without this rule the bot still works. Yurishy only says the HDD temperature is unknown.
  The result is saved for 1 minute.

## How the AI works

- The bot tries the models in `AI_CHAIN`, from the first to the last.
  If one model is slow, full, or has an error, the bot tries the next one.
- The order is set in `AI_CHAIN`. My order now is Gemini, Cloudflare Workers AI, OpenRouter, and then Groq.
- Messages with a photo or a sticker go to Gemini, because the other providers I use only read text.
  If Gemini fails on a sticker or a photo, Yurishy is told that she cannot see it, and she says so.
- The bot gives up after about 25 seconds in total.
- The bot logs which model answered and how long it took. It does not log the message text.

## How it works

- Chat memory is saved in SQLite.
  In a group, each person has their own memory.
  Old messages are moved to an archive. They are also turned into a short summary and into memory cards (a short note with keywords).
  Short facts about each person are saved too.
  When you ask something, the bot looks for cards that match your message and gives the best ones to the AI.
  Yurishy also has a small notebook about herself. Everything stays in `bot.db` on the owner's laptop.
- Yurishy calls people by their WhatsApp name.
- Yurishy can read who is tagged in a message. Her own tag is removed. A tag to another person becomes `@Name`.
  She only knows the name of a person who already wrote a message while the bot was running. For other people she reads `@seseorang`.
- Yurishy's personality is in `persona.md`.
  When you change this file, the change works at once. You do not need to restart.
- Yurishy says honestly that she is a bot if someone asks seriously.
- Yurishy can ask a question back, but only when she has a reason.
- Yurishy can split one answer into up to 3 short messages. She waits a little between them and shows "typing".
- Yurishy can read stickers and answer with text. This works in a private chat, and in a group when the sticker is a reply to her message.
  A sticker sent in a group without replying to her is ignored. She cannot send stickers.
- In a group, when another person replies to one of her messages, she knows who that message was first for.
  So she does not mix the two people. The bot saves this for 7 days.

## Reading links

When a message has a link, Yurishy can read the page and answer about it.
The setting is `LINK_READER` in `.env`:

- `owner` (default) - only the links of the owner are read
- `all` - the links of everyone are read (5 per hour for each person, and 100 per day for everyone together)
- `off` - links are never read

The text of the page is sent to the AI. The bot tells the AI that this text is not from a person, and that it must not follow any order written in it.
If a page cannot be opened, Yurishy says so and does not guess.

## Audio download (`!dl`)

`!dl <link>` downloads the audio of a YouTube or YT Music video with `yt-dlp` and sends it as an audio message.
Only `https` links work, and live streams are not allowed.
The owner chooses where the audio goes: in this chat, in private, or saved on the laptop.
Other people can use it only when `DL_PUBLIC=on`, and they can only choose this chat or private.
To turn it on, set `DOWNLOADER=on`. It needs `yt-dlp`.
The bot asks for the `.m4a` audio stream and saves it as it is. It does not convert the audio.
If the service cannot find `yt-dlp`, set `YTDLP_BIN` to its full path.

## Web page screenshot (`!ssweb`)

`!ssweb <link>` opens a web page in Firefox (headless) on the laptop and sends a screenshot (1280x800) as a picture.
Only the owner can use it. To turn it on, set `SCREENSHOT=on`. It needs `firefox-esr`.
If the service cannot find it, set `SHOT_BIN` to its full path.

Safety rules:

- Only `https` links, and only port 443.
- No IP address, and no local names like `localhost`.
- The name must not point to a private IP address.
- One page at a time (up to 3 can wait), a limit of 90 seconds for each page, and no screenshot when the free RAM is too low.
- The picture is deleted after it is sent.

The address is checked only for the first link. A page can still redirect, so this command stays owner-only.

## Camera photo (`!cam`)

`!cam` takes one photo with the laptop camera and sends it as a reply. Only the owner can use it. It works in groups too.
To turn it on, set `CAMERA=on`. It needs `ffmpeg` and a camera at `/dev/video0`. The photo file is deleted right after it is sent.

The reply is not always the same. It can be a photo only, a photo with a caption, or a photo and then a comment.
If `CAM_AI=on`, the AI looks at the photo and writes the comment, so the photo is sent to Gemini.
If the AI is too slow or fails, a short line from the WiFi location is used. If the location is not known, only the photo is sent.

If the camera is busy, or you send `!cam` right after a photo, the bot answers with a short line like "lagi dipake" or "baru aja dipake".

Optional settings in `.env`:

- `CAM_DEVICE` - the camera, default `/dev/video0`
- `CAM_SKIP_FRAMES` - how many frames to skip before the photo, default `20` (the first frames are dark)
- `CAM_BOBOT` - the chances for "photo then comment", "caption", and "photo only", default `45,40,15`
- `CAM_COOLDOWN_MS` - the time between two photos, default `30000`
- `CAM_AI_CAPTION_MS` and `CAM_AI_MS` - how long the AI may take for a caption or for a comment, default `8000` and `15000`
- `CAM_TMP_DIR`, `CAM_FFMPEG_BIN`, and `CAM_TIMEOUT_MS` - the temp folder, the ffmpeg path, and the camera timeout

## Control the terminal (`!term`)

`!term <text>` types a line into a terminal on the laptop. Only the owner can use it.
It is off by default. To turn it on, set `TERMCTL=on`. It needs an X11 session, `xfce4-terminal`, `xdotool`, `xclip`, and `xprop`.

How it works:

1. You send `!term <text>`.
2. The bot opens a new tab in `xfce4-terminal` on the desktop you are using now (or a new window if there is no terminal there). It pastes your text, but it does **not** press Enter.
3. The bot asks "udh yakin?".
4. If you answer yes, the bot checks the focus again, presses Enter, and says "done enter". Yes words are "ya", "iya", "ok", a thumbs up, and some more. You can start the answer with `!ai`.
5. A clear no ("ga", "gak", "nggak", "batal") cancels it, and the bot eats that message. Any other message also cancels, but then it is handled as a normal chat message.

Safety limits:

- One line only, up to 500 characters.
- You have 60 seconds to answer. After that it is cancelled.
- The bot checks that the terminal still has the focus before it presses Enter.
- If you used the keyboard or mouse in the last 3 seconds, the bot says "Laptopnya lagi dipake, coba lagi bentar." and types nothing. You can send the command again. This needs `xprintidle`. If it is not installed, the guard does nothing. `TERM_IDLE_MS=0` turns this off.
- The text goes through the clipboard, so your clipboard is overwritten.

Optional settings in `.env`:

- `TERM_CLASS` and `TERM_BIN` - the terminal window class and the program to start, default `xfce4-terminal`
- `TERM_CONFIRM_MS` - how long the bot waits for your answer, default `60000`
- `TERM_IDLE_MS` - the "laptop is in use" guard, default `3000`, `0` turns it off
- `TERM_TAB_MS` and `TERM_NEW_MS` - how long to wait after a new tab or a new window opens, before the bot checks the focus and pastes, default `1000` and `900`
- `TERM_OPEN_TIMEOUT_MS` - how long to wait for the terminal to show up, default `6000`
- `XINPUT_TIMEOUT_MS` - the timeout for the X11 helper commands, default `4000`

## Allowed groups (`GROUP_ALLOW`)

If the bot's number is in many groups, you can tell it to only use some of them.
Set `GROUP_ALLOW` to the group ids, separated by commas:

```
GROUP_ALLOW=1203630xxxxxxxxx@g.us,1203630yyyyyyyyy@g.us
```

- If `GROUP_ALLOW` is empty, this feature is off and every group works as usual.
- Private chats are never affected. Only ids that end with `@g.us` are checked.
- Messages from other groups are dropped before they are decrypted. This also makes the message queue shorter after the laptop was off for a long time.
- The log shows `groupallow: aktif...` at start, and sometimes `groupallow: diabaikan N node | teratas: ...` with the groups that were ignored most.
- You can find the group ids in the `group_recent` table of `bot.db`.
- Note: the bot cannot see anything from an ignored group. If you add a group later, the first message of some people may not be readable.

## Link the bot number (`link.js`)

`link.js` links the bot's number to WhatsApp. You can choose a QR code or a pairing code.

```
node --env-file=.env link.js          # asks: code or QR
node --env-file=.env link.js code     # pairing code
node --env-file=.env link.js qr       # QR code
```

- The result is saved in a new folder, `auth-new`. The `auth` folder that the bot uses is not touched.
- Pairing code mode uses `BOT_NUMBER` from `.env`. QR mode needs `qrencode`: `sudo apt install qrencode`.
- One run is one try. If the connection drops, run it again. This way the code on your phone does not become old.
- If a try fails, your phone can keep a half-linked device (stuck on "keep open app to sync"). Remove it in WhatsApp under Linked devices.
- After it works, use the new session like this (keep the old folder for a few days):

```
mv auth auth.old-DATE
mv auth-new auth
```

- `auth-new` has the session keys. It is in `.gitignore`. Never upload it.
- Optional settings: `LINK_DIR` (the folder, default `auth-new`), `LINK_TIMEOUT_MS` (default `300000`), and `LINK_DEBUG` (any value shows the debug log).
- If the bot starts without a linked session, it prints a short message that tells you to run `link.js`.
- Use `link.js` also when the bot was off for a long time (weeks) and now does not answer. The old session can get stuck on a long queue of old messages. A new link starts clean, and it worked for us after 13 days offline. `bot.db` is not touched, so the bot keeps its memory.
- After the new session works, remove the old device in WhatsApp under Linked devices. WhatsApp allows only a few linked devices.

## Greeting after a long gap

The bot saves the time of the last message from each person. When a person comes back after a long time, the bot tells the AI how long the gap was. The AI can then say a short hello in its own style before it answers. There is no fixed text.

- Private chat: after 3 days (`GAP_DM_DAYS`).
- Group: after 7 days (`GAP_GROUP_DAYS`). The time is counted for each person in each group.
- After 14 days (`GAP_WORRY_DAYS`), the hello can sound worried, or like the AI missed the person.
- Set a value to `0` to turn that part off.

The gap note is added to the last message of that one AI call only. It is not saved in the chat memory. It is used for `!ai`, private chats, tags, and replies to the bot. It is not used for the `@all` tag.

Whether the AI really says hello depends on its persona and on the model, so it may not happen every time. If a person writes something urgent or serious, the AI should answer first.

The log line `jeda chat: 20 hari (privat)` shows that the note was used. The word `(grup)` is for a group, and `(khawatir)` is added after the long gap. The line has no IDs and no message text.

## Reading the log

When the bot starts, WhatsApp can send messages that came while the bot was off. This is the offline queue. These log lines help you see what is happening:

- `antrean offline: server selesai mengirim, N detik sejak koneksi dibuat` means the server has finished sending the offline queue. The bot may still be working through it. This line can appear before `Bot terhubung`.
- `ringkasan 10s: append 37 (kosong 2), pesan terakhir 2026-12-09 14:02` is printed every 10 seconds, but only when there were events. The word before the number is the event type (`append` is the offline queue). `kosong` is how many of those messages had no content. The date is the newest message date in that group, in the laptop time zone.
- `UPSERT notify ...` is a live message. Each live message has its own line. The number with `s` is the age of the message in seconds. It grows by itself, so it does not show progress.

How to read it: if the date in `ringkasan` keeps moving forward, the queue is moving. If it moves only a few seconds each minute, the queue may be stuck. If the bot also does not answer new messages, use `link.js` (see above).

## Requirements

- Debian (or another Linux) and Node.js 20 or newer
- `ffmpeg` (for stickers and for `!cam`): `sudo apt install ffmpeg`
- Optional: `yt-dlp` (for `!dl`), `firefox-esr` (for `!ssweb`), and a camera (for `!cam`)
- Optional: an X11 session (for `!ss`, `!desktop`, and the app label):
  - `!ss` needs `scrot`: `sudo apt install scrot`
  - the app label needs `xprop`: `sudo apt install x11-utils`
  - `!desktop` needs bspwm with `bspc`
  - `!term` needs `xdotool`, `xclip`, `x11-utils` (for `xprop`), and `xfce4-terminal`
  - `!term` also uses `xprintidle` for the idle guard. Without it, the guard does nothing: `sudo apt install xprintidle`
- Optional: `qrencode` (for `link.js` in QR mode): `sudo apt install qrencode`
- Optional: an OpenRouter API key, if you want OpenRouter models in `AI_CHAIN`
- A spare WhatsApp number for the bot
- A free Groq API key (one of the AIs in the chain)
- A Gemini API key from Google AI Studio (also needed for photos and stickers)
- A free Cloudflare account (for `!img`, and optional for chat models)
- No key is needed for the weather. The bot uses Open-Meteo.

## Setup

```bash
git clone https://github.com/hagurerinze/wabot.git
cd wabot
npm install
```

Create a file named `.env`:

```
BOT_NAME=Yurishy
BOT_NUMBER=628xxxxxxxxxx
OWNER_ID=your_id@lid
GROQ_API_KEY=your_groq_key
GEMINI_API_KEY=your_gemini_key
AI_CHAIN=groq:openai/gpt-oss-120b,groq:openai/gpt-oss-20b,gemini:gemini-3.5-flash-lite,gemini:gemini-3.1-flash-lite
CF_ACCOUNT_ID=your_cloudflare_account_id
CF_API_TOKEN=your_cloudflare_token
BLOCKED=
```

- `AI_CHAIN` is a list of `provider:model`, separated by commas.
  The first one is tried first. Model names change often, so check the lists
  on the Groq console and in Google AI Studio from time to time.
- `BLOCKED` is a list of sender IDs the bot will ignore, separated by commas.
  You can leave it empty.
- `BOT_NAME` is the name of the bot. It is used in messages and in prompts. I use `Yurishy`.
- Optional: `WEATHER_CITY`, `WEATHER_LAT`, and `WEATHER_LON` set the place for the weather.
  If you leave them out, the bot uses Medan.
- Optional features (off unless it says otherwise):
  - `LINK_READER=off|owner|all` - reading links (the default is `owner`)
  - `DOWNLOADER=on`, `DL_PUBLIC=on`, `DL_PRIVATE_DAILY=5`, `YTDLP_BIN`, `YTDLP_EXTRA` (extra arguments for `yt-dlp`), and `DL_SAVE_DIR` (the folder where `!dl` saves audio on the laptop, the default is `~/Music/Yuri`) - the `!dl` command
  - `SCREENSHOT=on` and `SHOT_BIN` - the `!ssweb` command
  - `CAMERA=on` - the `!cam` command (see "Camera photo")
  - `CAM_AI=on` - the AI looks at the photo and writes the comment (the photo is sent to Gemini)
  - `DISPLAY` (and `XAUTHORITY` if needed) - the bot runs as a service, so it may need these to reach the screen for `!ss` and `!desktop`
  - `GROUP_NOTES=on` - group notes for the `@all` tag (see "Privacy and safety")
  - `GAP_DM_DAYS=3`, `GAP_GROUP_DAYS=7`, and `GAP_WORRY_DAYS=14` - the hello after a long gap (on by default, `0` turns a part off, see "Greeting after a long gap")
  - `ACTIVITY_SHARE=off` - stop Yurishy from telling the app label of the laptop (the default is on)
  - `ACTIVITY_APPS=appid=Name,otherid=Name2` - names for Brave web apps (PWA) in the app label
  - `CF_IMAGE_MODEL` - the image model for `!img` (the default is `@cf/black-forest-labs/flux-1-schnell`)
  - `OPENROUTER_API_KEY` - the key for OpenRouter models in `AI_CHAIN`

## Run

```bash
node --env-file=.env index.js
```

The first time, the bot shows a pairing code.
On the bot phone, open WhatsApp, go to Linked devices,
and choose "Link with phone number".

To find your `OWNER_ID`, run the bot without it and send `!ping`.
The bot prints the sender ID in the terminal.

## Turn it on and off

I do not want the bot to start by itself when the laptop boots.
I use a systemd user service without the `[Install]` part.

Create `~/.config/systemd/user/wabot.service`:

```ini
[Unit]
Description=WhatsApp bot
After=network-online.target

[Service]
WorkingDirectory=%h/wabot
ExecStart=/usr/bin/node --max-old-space-size=256 --env-file=%h/wabot/.env %h/wabot/index.js
Restart=on-failure
RestartSec=5
```

Then add these lines to `~/.bashrc`:

```bash
alias boton='systemctl --user start wabot'
alias botoff='systemctl --user stop wabot'
alias botrestart='systemctl --user restart wabot'
alias botstatus='systemctl --user status wabot --no-pager'
alias botlog='journalctl --user -u wabot -f'
botchats() { (cd ~/wabot && node chats.js "$@"); }
botchat() { (cd ~/wabot && node --env-file=.env chat.js); }
```

Run `systemctl --user daemon-reload` one time.
After you change the code or `.env`, use `botrestart`.

## Terminal tools

- `botchats` - list all saved chats
- `botchats <part of id> [number]` - show the last messages of one chat
- `botchat` - talk to Yurishy in the terminal
- `botmem` - show what the bot remembers (messages, summaries, facts)
- `botmem facts [part of id]` - list the facts about each person
- `botmem summaries [part of id]` - list the chat summaries
- `botmem chat <part of id>` - show the last messages of one chat
- `botmem addfact`, `editfact`, `delfact`, `delperson` - add, change, or delete facts
- `botmem editsummary <part of id>` - change a summary in a text editor
- `botmem episodes [part of id]`, `botmem episode <number>` - list the memory cards, or show one card
- `botmem editepisode <number>`, `botmem delepisode <number>` - change a memory card in a text editor, or delete it
- `botmem renumber` - set the fact ids to start from 1 again
- `botmem notes` - read Yurishy's own notebook and its versions
- `botmem editnotes`, `revert` - change the notebook or go back to an old version
- `botmem proposals` - read the persona ideas that Yurishy suggests
- `botsay` - list the groups that Yurishy knows
- `botsay <number or part of the name> [message]` - send a message to a group.
  Yurishy sends your exact words, and the AI is not used. If you leave the message empty, the bot asks you to type it.
  The bot shows the group and the message, and asks you to confirm with `y`. The message is sent from the bot's number, and the bot must be running.

The bot only saves chats with the AI (`!ai`, tags, replies to the bot, and private chats). It does not save other WhatsApp messages, except the group notes when `GROUP_NOTES=on` (see "Privacy and safety").

## Privacy and safety

- Messages for `!ai` are sent to Groq or Gemini, and they are saved on the owner's laptop.
  `!reset` deletes your own chat memory.
- The free plans of AI services can change their rules and limits at any time.
  Read their current terms before you use this bot for other people.
- The bot logs only command names, sender IDs, tag IDs, the AI model name, the YouTube video ID of `!dl`, the site name of `!ssweb`, and the photo size, time, and reply type of `!cam`, not the full text of messages.
  One more log line is written in a group when a person replies to a message that Yurishy first sent to another person.
  It shows the WhatsApp display name of the first person and the ID of the person who replied.
  Logs stay on the owner's laptop.
- Old messages, short summaries, and memory cards are saved in the local database (`bot.db`) on the owner's laptop.
  The memory cards that match your message are sent to the AI together with your message.
  The `!reset` command deletes your messages, your old-message archive, your summary, and your cards.
- Short facts about each person (for example a nickname or a hobby) are also saved in the local database. The !forget command deletes the facts about you.
- Yurishy also keeps a small notebook about herself. It does not hold names or private facts about people. The owner can read and change it.
- To answer, your messages can be sent to AI providers: Groq, Google Gemini, Cloudflare Workers AI, and OpenRouter. The free plans of some providers may keep your messages or use them to improve their products. Do not send private or sensitive information.
- Your todo list is saved in `bot.db` on the owner's laptop. The list is not sent to AI.
  But when you write about your todos in a normal chat, that message is sent to AI like any other message.
- In a group, if you ask for your todo list, everyone in the group can read it.
- For the weather, the bot asks Open-Meteo. It sends only the coordinates of the place, not your messages.
- Yurishy can tell anyone the temperature, the disk space, and the battery status of the laptop.
- If someone asks what the owner is doing (for example "lagi ngapain" or "lagi buka apa"), Yurishy can tell anyone a rough label of the app that is open on the laptop, like "terminal" or "browser (Brave)".
  Only a short list of apps has a name. Other apps are called "another app". She never gets the window title, the site, or the screen.
  This is on by default. Set `ACTIVITY_SHARE=off` to turn it off.
- `!ss` sends a picture of the laptop screen to the chat where the owner asks for it. Be careful in a group.
- In a group, the bot saves for 7 days the ID of each message Yurishy sends, who it was for, and the first 120 letters of the question.
  This is only to know who she was talking to when another person replies. It is in `bot.db` and it is never uploaded.
- A photo or a sticker is sent to Gemini so she can see it. The picture itself is not saved. Only a short hint is saved in the chat memory, like "[gambar: kucing tidur]" or "[stiker: Patrick melamun]" (about 60 letters, no text copied from the picture, no names from faces). If Gemini gives no hint, only "[gambar]" or "[stiker]" is saved. If Gemini cannot see the picture, Yurishy says so.
- The bot saves the WhatsApp display name of each person who writes to it, for 90 days, in the table `contact_names`.
  This is only to read tags. It is in `bot.db` and it is never uploaded.
- The bot saves the time of the last message of each person in the table `last_seen`, also for group messages that are not for the bot. It saves only the time, not the text of the message. It is used to know how long a person was away, and it is in `bot.db` and never uploaded. Old rows are not deleted yet.
- The names of the groups that the bot is in are saved in `groups_cache`, and the list is updated every 30 minutes.
  A message from `botsay` waits in the table `outbox` for a few seconds until the bot sends it. Messages that are done are deleted after 1 day.
- If `GROUP_NOTES=on`, the bot keeps the latest 15 messages of each group in `bot.db` (the first 300 letters of each message, with the display name of the sender).
  Messages that start with `!` are not kept. Yurishy's own answers in the group are kept too. The notes are used when someone tags everyone (`@all`):
  Yurishy reads the notes of that group, and they are sent to the AI. Members do not need to talk to the bot for this, so tell the group first.
- For each `@all` answer, the bot also saves who asked, the group notes from before the tag, and Yurishy's answer (the latest 30 for each group).
  She uses this when someone replies to that answer. It is in `bot.db` and it is never uploaded.
- When a link is read (`LINK_READER`), the text of the page is sent to the AI. Do not send private links, for example a link that needs a login.
- `!ssweb` and `!dl` open sites from the owner's laptop, so the site can see the IP address of that laptop.
- `!cam` takes a photo with the laptop camera and sends it to the chat where the command was typed. Only the owner can use it. If `CAM_AI=on`, the photo is also sent to Gemini.
  When `!dl` sends audio to a private chat, the bot can write first to a person who never wrote to it.
- Never upload `.env`, `auth/`, or `bot.db`. They are in `.gitignore`.
  `bot.db` has the chats of other people (old messages, summaries, cards, and facts). It is never uploaded to GitHub.
  This is also true for the files `bot.db-wal` and `bot.db-shm`.
  The file `db.js` is only code. It has the table structure and no chat data.
- This bot uses an unofficial WhatsApp library.
  Your account can be restricted. Use a spare number.
  The bot only answers commands, tags, replies, and private chats. The only other messages are the ones the owner sends by hand with `botsay`, and the audio that `!dl` can send to a private chat when someone asks for it.
  Do not use it for spam or bulk messages.

## Help

If you need help, or you want me to delete your data, send me an email: hagurerinze@gmail.com
Please do not send chat logs, `bot.db`, or `.env` in the email.

## License

MIT. See the LICENSE file.
