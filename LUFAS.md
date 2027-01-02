# Lufas: brand and product brief

Draft, 17 December 2026. The app has not been changed yet.

Parts marked **(added)** were not in the original brief. They are suggestions to keep, change or remove.

## 1. What Lufas is

Lufas is an AI development workspace for Windows. You talk to an agent, and it plans, builds, shows and tests your project in one window.

**Tagline:** From idea to application.

**Lufas is not an AI model.** OpenCode provides the agent and its coding skills. Lufas provides the workspace, the identity and the experience around it.

**One-line description (added):** Lufas is a free AI development workspace that takes you from idea to application, using OpenCode and the AI model you choose.

### Who it is for (added)

1. People with an idea who do not write code every day.
2. Developers who want an agent, plans, previews and a browser in one place.
3. People who want the AI to run on their own PC, without paying for each message.

### What makes it different (added)

- **Local first.** It works with models on your own graphics card. Online services are optional, and Lufas says when something leaves your PC.
- **You see the work.** The plan, the result and the running app sit beside the chat.
- **It tells you what is true.** Finished, suggested and unchecked work never look the same.
- **You choose the model.**

### Goal

Go from a first idea to a working application without switching between separate tools.

## 2. The workspace

Chat stays on the left. The other three share the right side and follow the open chat.

| Part | What it is for | Stage of the work | In the app today |
|---|---|---|---|
| **Chat** | Talk to the agent | All | Yes |
| **Artifacts** | What the agent made: plans, documents, designs, diagrams, code, 3D | Idea, plan, make | Yes |
| **Browser** | Research and using websites | Research, check | Yes |
| **Running App** | Your app, live, with its errors and restart | Test | Yes |

### One name for everything the agent makes

Everything is an **Artifact**: a plan, a design, a chart, a page or a 3D model. Do not use "Blueprint" for anything.

### How a plan works

1. You describe an idea and switch on **Plan first**.
2. The agent makes a plan, which opens in Artifacts: goal, what is included, what is not, parts and steps.
3. You ask for changes, or press **Start building**. Nothing is built before that.
4. Each step is ticked only after it is done and checked.
5. The plan stays in Your library with its ticks, so you can continue later.

OpenCode has its own "plan" agent, but our settings allow file edits everywhere, which also unlocked that agent. Lufas uses its own "planner" agent (in `opencode.json`), where changing files, running commands and making other artifacts are blocked.

### Keeping the project in mind (added)

- A plan is saved with the other artifacts. The agent can list and read it in any chat.
- Project rules go in `AGENTS.md`, which OpenCode already reads.
- The memory meter shows how full a chat is. Lufas warns before it is full.

## 3. What OpenCode does and what Lufas adds

| OpenCode | Lufas |
|---|---|
| The agent and its tools | The window, the identity and the words |
| Reading, writing and running code | Plans with steps, and Start building |
| Chats and their history | Artifacts with versions, notes and downloads |
| Permission rules | Clear permission questions |
| Sub-agents, shortening long chats | Shared browser and Running App |
| Connecting to models | Model menu, 3D models, memory meter |

Rule: check whether OpenCode can already do something before building it.

### Help for small local models (added)
OpenCode is made for any model. Small models on a PC need more help, so Lufas adds these plugins in `config/opencode/plugin`. They use OpenCode's own plugin points and do not change OpenCode.

| Plugin | What it does |
|---|---|
| `save-memory.js` | Leaves out the code of pictures and files, and lines that repeat, so they do not fill the chat's memory |
| `loop-stop.js` | Counts steps that fail in the same way: advice after 3, an order to stop after 5, refused from 7. Then the AI gets one new start with what failed, the first errors and the words of the user. If it gets stuck again, it may only report in words. Browser checks in a row after a change are counted too: advice at 20, 30 and 40, refused after 50. Reading files and commands that only read count as checks. Almost the same reading command on the same page or file counts even before any change: advice at 10 and 18, refused after 25. The same key press or click with the same result is refused after 8 in a row, until the AI looks at the page. When it got stuck twice, the AI must report and is told whether it saved anything. The page shows "Nothing was changed" when it did not |
| `better-summary.js` | Keeps the user's own words under each summary, and tells the AI to mark guesses as guesses |
| `check-work.js` | Sends the AI back once if it changed a page or code and did not look at it. It gives the addresses of the changed pages. Not when the user said "don't test", or when only a title or note changed |
| `own-files.js` | Keeps the AI out of the program of Lufas and the saved artifacts, and says which tool to use instead. Also refuses to fetch an artifact page with a command, because `artifact_read` gives the real text and the file of each photo |
| `summary-loop.js` | Pauses the AI when its memory is full again right after a summary |
| `tool-text.js` | Lets the AI try again when it wrote a tool call as normal text |
| `notes.js` | Has the AI write the project notes at the end of the summary of a full chat, and gives them to new chats in that folder (`workspace/notes-store.js`) |
| `undo.js` | Saves each file just before the AI writes, edits or downloads it, for the Undo button (`workspace/undo-store.js`). OpenCode's own undo only works in git folders. It also sends picture downloads by command to `files_download` A new photo never replaces one that was there before: it gets a free name, such as `nagoya-2.jpg`, unless the user asks to replace that file |
| `answer-first.js` | When the newest message of the user is only a question, such as "why still have this?", the AI is told to answer it, and steps that change a page or file are refused until the user writes again. Looking things up still works (`workspace/question.js`). When in doubt it is not a question |
| `human-check.js` | After each step in the browser, asks Lufas if the website only shows a "prove you're human" check (`workspace/human-check.js`). If so, the step waits up to 5 minutes while the user completes it and presses Continue or Skip (`workspace/browser.js`). No new message is needed, so it also works for helpers. When the website refuses the browser completely, the step does not wait: the AI is told so, and it cannot open that website again in this turn. Lufas never does or avoids such a check itself |
| `use-apps.js` | Tells Lufas which chat a step in a Windows app belongs to, and if the AI is an online one, so the right question can be asked (`workspace/use-apps.js`) |
| `photo-check.js` | Lets the photo checker see only the part that was asked for, such as "Day 1" (`workspace/photo-part.js`), and refuses to let it look for new photos. Also refuses to send the research helper for photos, because it only gets text |

**Undo** under an answer puts the files back as they were before it, after the user sees the list, and folds that part of the chat away. Redo stays until the next message. A file that changed after the AI's answer is left alone. Changes made by commands are not kept.

**Project notes** are one short page for each folder, kept in `lufas-notes` with the chats and not in the project. The version before is kept too. A chat gets the notes as they were when it started. Helpers do not get them. `/notes` or **Save notes** has a second AI write them from a copy of the chat. The user can change them or switch them off in the window of `workspace/notes-view.js`.

**The Changes window** (`workspace/changes-view.js`, `workspace/changes.js`) shows what is different since the last Git commit of the project that the chat changed. The helper `changes` gets only the changed lines and the newest words of the user, has no tools, and answers in a fixed form that the window reads. Its answer counts only while the files are exactly the same. Passwords and keys are hidden in the lines and never given to the helper, and their files are not ticked. Saving commits only the ticked files, refuses when a file changed since the user looked, and never pushes. An app folder without a repository gets one after the user presses **Start keeping saves**.

**When Lufas asks** is a menu under the message box: Ask, Auto and Full Dive (`MODES` in `workspace/chat.js`). opencode asks, and the page answers with "once", so commands that `opencode.json` blocks stay blocked. The rules are in `workspace/auto.js`: `isSafe()` for Auto, and `diveStop()` and `diveApp()` for what Full Dive still asks: passwords and keys, the private folder, emptying a drive or the user folder, changing or ordering Lufas itself, a step that keeps repeating, and in Notepad replacing a file or a button that can lose text. These rules only read the command and a `.ps1` script, so they are a help and not a wall. Full Dive belongs to one run of the server (`/api/run`), so it is off after Lufas closes.

**Windows apps**: Lufas can use Notepad. Opening, writing piece by piece, saving and the border were tried with the real Notepad, but with a text that was ready, not yet with a real AI. Calculator is switched off with `off` in `APPS`: it takes the focus at each button, and `Win.StayBehind` can only give it back afterwards. `enabled` of `apps` in `opencode.json` switches all of it off. This is how it works. The apps are used through `apps_open`, `apps_read`, `apps_click`, `apps_type` and `apps_save` (`workspace/app-tools.js`). `workspace/use-apps.js` holds the rules and the questions, and `workspace/use-apps.ps1` reads and presses the parts of a window with UI Automation, the list that Windows keeps for screen readers. There are no screenshots, and the user's mouse and keyboard are not used. Rules:

- Only the apps in `APPS`, without the ones that are `off`: Notepad for now. The user allows each one for a chat, and again when the AI becomes an online one.
- Notepad opens the old tabs of the user again, with private names and text. Lufas opens a window of its own, or a tab when that is not possible, and the AI gets neither the names nor the text of the others. Nothing is pressed while one of those is in front.
- Asked each time: replacing a file, saving outside Documents, Desktop, Downloads and the project, without a full path, or as something else than a text, opening a file, replacing text that Lufas did not write, and buttons that remove, send or print. In a window that the app opens itself, every button is asked except Save and Cancel. The words of buttons are known in English only.
- The border is for every app in `APPS`, not only for Notepad. Nothing is pressed or typed before the desktop app says that the border is drawn. The windows are shown only after `ready-to-show`: a see-through window that is shown earlier stays empty. A minimized app has no border, and then the chat says that it is in use. The border and the bar lie directly on the window of the app, so they are covered together with it. The part in use is marked for a moment.
- An app that opens comes in front once, so the user can watch. It only does that while the Lufas window is in front, so not when the user is busy elsewhere. "Show it" in the chat does the same.
- Text is written piece by piece with messages to the text field (`Win.Write`), because filling it with UI Automation brings the window in front. Before each piece, the field must hold exactly what Lufas wrote so far and its own tab must be in front. Otherwise Lufas stops writing, and nothing of the user is lost.
- After that the app is meant to stay behind. While a step runs, `Win.StayBehind` gives the focus back to the window the user was in. When Windows refuses that, the user is asked. The menus Save, Open and Print are refused, because they open a window in front. `apps_save` writes the file, so Notepad shows its tab as not saved.
- Never: password fields.
- The border and the bar are windows of the desktop app (`desktop/use-apps.js`), so this does not work with start.cmd. Only one chat can use an app at a time. The main AI does this itself. Helpers and the planner cannot.

**Downloads** go through `files_download` (`workspace/file-tools.js`): 4 at a time, each picture checked, the same file only once, waiting when a site says "too many requests", and Wikimedia addresses changed to a width that Wikimedia makes. After a page is saved, the AI is told when two names show the same photo, or when a .jpg is no picture.

The AI also gets to see every screenshot it takes (`workspace/browser-tools.js`), a screenshot may take 20 seconds (`workspace/browser-page.js`), and an artifact can play videos and sounds from this PC, up to 300 MB each.

**Helpers** are a second AI in a chat of its own. They cannot change files, run commands or start other helpers. The tester starts with `/test` or the Test it button and gets a copy of the chat, or a short version when the chat is more than half full. It also starts by itself when the user reported a problem ("does not open", "still the same") and the AI changed code for it, not only photos or text (`workspace/auto-test.js`). Then it gets only the page and the words of the user. When it is still broken, the AI gets one more try and one more test, and after that the chat says "Not fixed". "Do not test" in the message switches it off for that message. Research starts with `/research`, or the AI starts it with the `task` tool when the user asks for research. The photo check starts with `/photos`, or the AI starts it after it added 3 or more photos to an artifact. It sees them on a photo sheet (`workspace/photo-sheet.js`), 4 large ones at a time with the words of their rows, and the sheet says when a picture is used twice. The video watcher is only started by the AI, when the user attached a video. The roles are `tester.md`, `research.md`, `photos.md`, `video.md` and `notes.md` in `config/opencode`, the work is in `workspace/helpers.js`, and the page is `workspace/helpers-view.js`.

**Videos** are watched by the helper `video`, the only one with the tool `video_look` (`workspace/video-tools.js`). The work is in `workspace/video.js`: it opens a page that nobody sees (`workspace/video-page.js`), in a hidden window of the desktop app (`desktop/watch.js`) or, with `start.cmd`, in Chrome. That page finds where the picture changes, puts 6 pictures with their times on a sheet, and takes out the sound. A part of up to 10 seconds gets 2 larger pictures on a sheet.

- Only files in the user's project folders are opened, one video at a time. The hidden page can reach nothing but its own address, which has a secret name and is gone afterwards.
- Hearing (`workspace/hearing.js`) is a download that the user starts. Each file in `workspace/hearing.json` has its size and checksum, and a wrong file is thrown away. Whisper writes the words and runs on the processor with low priority, because the graphics card is full with the chat model. YAMNet names other sounds, which are always called guesses.
- The hidden page asks for the sound of the file as `bytes` and not as a video: a download manager, such as IDM, takes sounds and videos away from Chrome and leaves an empty answer. Then the AI is told that the sound was not checked.
- The AI shows the result with `artifact_video`. It gives only the facts, and Lufas makes the page from `workspace/video-scenes.html`. `workspace/video-view.js` is the card, the line above the message box and the progress in the chat.

**Making videos** (`workspace/video-maker.js`, card in `workspace/make-video.js`): the Make video button, + or `/video` makes a clip of 5 to 15 seconds from words. Lufas brings no video AI. It starts the ComfyUI inside the user's Kazoku and gives it the same steps as Kazoku does, with MiniMax H3 for the pictures and MMAudio for the sound.

**Making music** (`workspace/music-maker.js`, card in `workspace/make-music.js`): the Make music button, + or `/music` makes a song of 30 seconds to 4 minutes from a style and words, with ACE-Step 1.5 (`ace_step_1.5_turbo_aio.safetensors`) in the same ComfyUI. It can also go on from a song that the user has: `music-listen.py` finds the speed, the key and the last beat, and `workspace/comfy-nodes/lufas_music.py` gives the start to the song planner as if it had written it. The real start is put back at the end. When the new part begins with a long silence, Lufas makes it again, at most 3 times. ComfyUI gets that folder with `--extra-model-paths-config`, so nothing in Kazoku changes. A song under Music opens on its own page in the middle, with its player on the right. Both Make video and Make music have an "AI model" list (`MODELS` in `video-maker.js` and `music-maker.js`); a music model that is not here yet has a Download button (`workspace/model-files.js`: 8 connections, Pause and Continue, checksum). Other ACE-Step 1.5 files, and H3 files with "fl2va" in the name, show up in the list by themselves when they are put in the `diffusion_models` folder of ComfyUI.

**What the user asked for** is saved with every video and song (`made.asked`) and shown on its page, with Copy and Use again (`workspace/references-view.js`). Older ones only have their words.

**References** (`workspace/references.js`) are characters, places, picture styles and beats that the user saves once and picks for a video or song. The AI gets only their words, added before the description or to the music. The picture is for the user. They are kept in `references/`.

When a file of the page changes while a window is open, `page-news.js` shows "Lufas was changed" with a Reload button (`page` in `/api/run`). It never reloads by itself, and keeps a message that was not sent yet.

- Kazoku's own page is not used: it calls a placeholder clip "completed", deletes finished videos after an hour and cannot cancel.
- It is found beside Lufas or beside a project folder, or the user gives the folder. The button only shows when it is found.
- It waits for the chat and clears the graphics card like a 3D model does (`clearCard` in `models3d.js`). One video or 3D model at a time.
- A ComfyUI that Lufas started is closed afterwards. One that was already open stays open.
- The finished video goes in the library, and in the list Videos in the left menu (`videoNodes`). It belongs to no chat: a click opens its story in the middle, with all scenes that go on from the same first video (`rootOf`) and the box for the next one. What the program said is in `last-video.log` in the 3D models folder.
- Spoken words and music are made by H3 itself (`fullPrompt`), together with the picture, so lips can match. Without them, MMAudio makes the sounds. It gets only the sound line of the prompt (`soundWords`), because words about people made it add voices that say nothing real. Kazoku's notes call the speech of H3 in ComfyUI broken. ComfyUI changed it in 0.31, and the wiring here is that of the official template.
- **Animated version** (or **Make video** on the page of a watched video) redraws a video with the ref2va file of H3: `video-clips.py ready` cuts a part of at most 15 seconds at 24 fps, and `MiniMaxH3ReferenceToVideo` follows it as `<Video 1>`. The sound is the one of the original, a new one from MMAudio, or none. The page can only open the card, never start a video.
- **Continue** makes the next clip from the last picture of a clip (`first_frame` of `MiniMaxH3ImageToVideo`), in the same shape. **A new scene** does not get that picture, but it has the same shape and stays in the same story (`made.after`). **Join clips** puts clips in one video, and leaves out the picture that would be seen twice. **Trim** cuts the start or end and saves it as a new version, so the clip as it was stays. `workspace/video-clips.py` does the parts that read video, with the Python of ComfyUI. What a clip came from is in `made` in its `meta.json`. The first clip of a story also keeps the order that the user gave its scenes, and Join starts with that order.
- Not yet: the user's own picture to start from, characters from photos, and the AI starting a video by itself.

## 4. Telling the truth

| State | Meaning | How it looks |
|---|---|---|
| **Proposed** | Suggested, nothing has happened | Dashed outline |
| **Working** | Happening now | Violet dot |
| **Needs you** | Waiting for your answer | Amber |
| **Done** | It happened, and the tool confirmed it | Green tick |
| **Not checked** | Made, but not tested | Hollow circle, in words too |
| **Failed** | It did not work | Red, with the reason |

- Never say a command, file change, test or deployment worked unless the result shows it did.
- Take "Done" from the tool's real result, not from the AI's sentence. **(added)**
- End each piece of work with a short record: what changed, what was tested, what was not. **(added)**
- Never use colour alone. Each state also has a word or a shape. **(added)**

## 5. Personality and words

Intelligent, practical, calm, conversational and capable.

| Say | Instead of |
|---|---|
| "The app is running. I tested saving, but not on a phone." | "Your amazing app is ready!" |
| "The test failed. The port is already in use." | "Oops! Something went wrong." |
| "Let Lufas delete this file?" | "The AI wants to run a command" |
| "I have not built anything yet." | Leaving people to guess |

- Short sentences and plain words. Explain a technical word the first time. **(added)**
- No exclamation marks, emoji or praise for the user's idea. **(added)**
- The agent says "I" in chat and is called "Lufas" in buttons and questions. If asked which AI it is, it gives the real model name. **(added)**

## 6. Look

Every screen comes in dark and light, with violet and indigo accents. A small switch at the bottom of the chat list has **Dark**, **Light** and **Auto** (follows Windows). The mascot looks the same in both.

### Logo

An L with the mascot's wing in its corner. The L is for Lufas and the workspace. The wing is the idea taking off.

- Two flat shapes, with no gradient, glow, spark or robot.
- The wing is a soft red: `#E5566D` on dark, `#C4314B` on light. The L is white on dark and ink (`#1A1A28`) on light.
- The app icon is a violet tile with a white L and a pale red wing (`#FFB3C0`).
- Keep clear space around it as wide as the L's tall side.
- At 16 px, use the symbol without the name.
- Write the name "Lufas", with only the L as a capital.

### Mascot

A winged human figure with bright yellow hair and red glasses on a blank face: no eyes, nose or mouth. It wears dark clothes with a red collar, and has dark wings.

**Style:** minimalist, flat and faceless. A close-up portrait on plain deep red, made of a few solid shapes. No hair streaks, cloth folds, feather lines, highlights, outlines or gradients.

**Colours:**

| Part | Colour |
|---|---|
| Hair | `#F8DD3D` |
| Hair behind the neck | `#DC4840` |
| Glasses and collar | `#CF1B38` |
| Face | `#FDF3E4` |
| Neck and shadow under the hair | `#F0917A` |
| Wings and clothes | `#2A1420` |
| Background | `#8F0F28` |

It is an original character. Do not copy or trace one from an anime, game or film, because Lufas will be public.

How to use it **(added)**:

- **Wings open:** building, and the normal picture. **Wings folded:** waiting for you.
- Its wing is the wing in the logo.
- These colours belong to the mascot only. Apart from the wing in the logo, the app stays violet and indigo, because red means "failed" there.
- Use it on the start screen, empty screens, the README and release pictures. Keep it out of the chat and the toolbars.
- The L is the logo and the app icon. The mascot never replaces it.

### Colours (added)

| Use | Dark | Light |
|---|---|---|
| Background | `#0E0E16` | `#F4F4F8` |
| Panels | `#161621` | `#FFFFFF` |
| Lines | `#2B2B3D` | `#E1E1EA` |
| Text | `#F1F1F7` | `#1A1A28` |
| Quiet text | `#A6A6BC` | `#5C5C72` |
| Violet, main buttons | `#6D55E8` | `#5B43D6` |
| Violet, small marks | `#A99BFF` | `#5B43D6` |
| Indigo, links | `#8FA2FF` | `#3D4FC4` |
| Done | `#6FD0A0` | `#1F7A4D` |
| Needs you | `#F0BC5E` | `#8A5A00` |
| Failed | `#FF8F8F` | `#B3261E` |

Violet means "main action" or "working now". Everything else stays neutral.

### Type and space (added)

- Segoe UI, which Windows already has. Consolas for code and file names.
- Chat text 15 px. Labels never below 12 px.
- One main button in each area. Space first, boxes only when needed.

### Its own product

Claude inspires the simple conversation, and nothing else is copied: not its logo, mascot, colours, fonts, wording or layouts. The path from plan to Running App on the right side is what makes Lufas recognisable. **(added)**

## 7. Not planned for the first release (added)

- Our own AI model
- Accounts, teams or syncing
- Publishing apps to the internet
- Mac and Linux versions

## 8. Name check (added)

Checked on 17 December 2026. This is a quick search, not legal advice.

- No software company or AI product called Lufas was found.
- GitHub has a few tiny projects with the name, none known.
- npm has no package called `lufas`.
- `lufas.com` is taken. No record was found for `lufas.dev`, `lufas.ai`, `lufas.app` or `lufas.io`, so they may be free.
- A US clothing trademark "LUFAS" was filed in 1992. Its current status was not checked.
- It is close to "luffa" or "loofah", the bath sponge, so search results may mix them.

**Required note:** Lufas is an independent project. It is not affiliated with or endorsed by OpenCode, Anthropic, Ollama or the model makers.

## 9. Order of work (added)

1. **Name and look.** Done: logo, mascot, colours, name, start screen, and the dark and light versions.
2. **Artifacts.** Done: one name for everything the agent makes.
3. **Running App.** Done: its own tab, with status, stop, restart, messages and errors.
4. **Plans.** Done: a plan is an artifact, with Plan first, Start building and steps that get ticked.
5. **True states.** The end-of-work record and the six states above.
6. **Desktop app,** made with Electron.
   - Done: its own window and desktop icon, which start and stop everything.
   - Done: a real browser in the Browser tab, with tabs that can be dragged. The AI controls it too. It cannot reach the Lufas window. A purple border shows that Lufas is using the page, an orange one that it needs the user.
   - Done: Save as PDF. The window prints the page (`desktop/print.js`), and with `start.cmd` Chrome does it (`workspace/pdf.js`). `workspace/print-page.js` keeps rows together.
   - Done: one setup file, made with `installer\build.cmd`. Still to do for it: a try on another PC, and a signature.
   - Done: automatic updates from the GitHub releases, in `desktop/update.js`. The steps for a release are in the README.
7. **Release.** README, screenshots, a try on another PC and a security check.

Everything people see now says Lufas. The main folder is now `C:\Projects\Lufas`. The old name is still in some internal settings. If a `TinkerDeck` folder for new projects already exists, the app keeps using it.

## 10. Still to decide

1. How the name is said. Suggestion: "LOO-fahs".
2. The GitHub name that will own the project.
3. Which mode is used the first time Lufas opens. Suggestion: dark.
