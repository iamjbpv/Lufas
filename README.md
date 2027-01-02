<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
    <img src="assets/logo-light.svg" alt="Lufas" width="330">
  </picture>
</p>

<p align="center"><b>From idea to application.</b></p>

<p align="center"><a href="https://github.com/iamjbpv/Lufas/releases"><b>Download Lufas for Windows (beta)</b></a></p>

Lufas is a free AI agent for Windows that builds things with you. Ask for an app, a game, a design or a plan, and watch it appear beside the chat. The AI runs on your own graphics card, so you need no account and pay nothing per message.

> **Early beta.** Expect rough edges. So far it has only been used on one PC.

<!-- Add a screenshot or a 20-second video here. -->

## What it does

- **Add the models you want.** Use one already on your PC, download one that suits your graphics card, or connect an online one with your own key. Switch between them from a menu: see [Add a model](#add-a-model).
- **Its own window.** Open Lufas with its desktop icon. It starts and stops everything for you. If Ollama closes, Lufas starts it again when a chat needs it, and the AI goes on with its work.
- **Builds and edits real projects.** The AI reads your files, writes code, runs commands and fixes its mistakes.
- **Artifacts.** Plans, designs, charts, small games and 3D scenes open beside the chat, with photos, videos and sounds from your PC. Move around, zoom, leave notes, go back to older versions, view the code or download them. Each chat shows only its own artifacts. **Your library** lists all of them and takes you to the chat that made one. Press **Play** to use a board of screens like an app: one screen at a time, with buttons that open the next one.
- **Plan first.** Switch it on, and the AI writes a plan instead of building. It cannot change files or run commands until you press **Start building**. Then each step is ticked after the AI has tested it.
- **A question gets an answer.** Ask "why is this here?" or "did you update the total?", and the AI explains it without changing anything. Say "yes" or "change it" when you want it done.
- **Undo.** Under each answer that changed files, press **Undo** to put them back as they were. You see the list first, and **Redo** brings the AI's version back.
- **Multi-agent.** Your AI can get help from a second AI for big jobs. Each helper works in its own chat, so yours stays short, and only its answer comes back.
- **Research.** Ask for research in normal words, or type `/research` and your question. A second AI reads the websites in its own chat and brings back a short answer with links, so your own chat stays short.
- **Test it.** Type `/test`, or press **Test it** after a build. A second AI tries your app in the browser and tells you what works, what is broken and what it did not check. When you report a problem and the AI changes the code for it, this test starts by itself with your own words. If it is still broken, the AI gets one more try, and then Lufas tells you plainly that it is not fixed. It works in its own chat, so yours stays short, and it cannot change your files.
- **Changes window.** Press **Changes** above a chat to see which files are different since your last save. Press **Check changes** (or type `/changes`) and a second AI explains them in plain words. Then choose the files and save them. Files that may hold a password are left out unless you tick them. A save is a Git commit on your PC, and nothing is sent to GitHub. Move the window, resize it, or put it on the right side. It needs [Git](https://git-scm.com).
- **Use Windows apps.** Say "open Notepad and write …" and watch Lufas write it, piece by piece. Notepad is the only app for now. Lufas asks first, shows a purple border around the app while it works, and does not use your mouse or keyboard. Notepad opens in front. Click another window and Lufas goes on writing behind it. Move your mouse over the app to pause, or press **Stop** to end it. Lufas asks again before it replaces a file or text that it did not write. With an online model, what is in that window is sent to its company, and Lufas says so before you allow it.
- **Project notes.** When a chat is full, the AI writes down what was built, what you decided and what is still open. New chats in the same folder read that first, so you can start fresh without explaining everything again. Type `/notes` to save them earlier, and read, change or switch them off under **Read them** in a new chat.
- **Check the photos.** When the AI adds several photos to an artifact, a second AI looks at them and tells it which ones don't show what their row names. You can also type `/photos`. It needs an AI that can see pictures, and places that look alike can still slip through.
- **Watch a video.** Attach a video and ask what happens in it. A second AI looks at pictures from the whole video and gets what is said, with times. The result opens in Artifacts: the video with its scenes to jump to, what is heard in each, what could not be checked, and, if you ask, a prompt for an animated version. When the video AI is set up, **Make video** there makes that version as anime, 3D cartoon or comic book, up to 15 seconds, and shows it next to the original. See [Videos](#videos).
- **Make videos and songs.** With your own ComfyUI, Lufas makes short clips from words, goes on with a clip, trims and joins them, and makes songs. Lufas does not bring these AIs: see [Make videos and music](#make-videos-and-music).
- **Optional 3D AI.** Turn a picture into a detailed 3D model. It is off until you choose one: see [3D models](#3d-models).
- **A real browser you share with the AI.** It is built into the Lufas window. Ask the AI to open a page, then click, scroll or type in it yourself. Drag its tabs into any order. What the AI looks up on its own stays in the background, and **Show Lufas's pages** brings it up. A glowing purple border means that Lufas is using the page, and **Stop** is right above it.
- **"Prove you're human" checks.** When a website shows one, Lufas opens the page with an orange border and waits up to 5 minutes. You complete the check and press **Continue**, and the AI reads the page. Or press **Skip**. Lufas never does such a check for you, and some websites keep asking or refuse Lufas completely. Then open the page in your own browser and paste its text into the chat.
- **Save as PDF.** One button in the Artifacts tab, or ask for it in the chat. Rows stay in one piece, and titles stay with what follows them where possible.
- **Running App.** The apps the AI starts open in their own tab. See if an app is running, read its messages and errors, restart or stop it, and press **Ask AI to fix it** when something breaks.
- **Each chat has its own tabs.** You see only the apps and pages that belong to the open chat, by name.
- **Send while it works.** You can write to the AI while it is busy. It reads your message after its current step.
- **Dark and light.** Switch at the bottom of the chat list, or choose Auto to follow Windows.
- **Files and pictures.** Add them with the + button, or drop or paste them. Pictures and large files are copied into an `attachments` folder in your project.
- **Several chats.** Keep separate sessions for different projects, search them and pin the ones you use most.
- **A memory meter.** See how full a chat is before it runs out of room.

## What you need

| | Tested with |
|---|---|
| System | Windows 11 |
| Graphics card | NVIDIA RTX 4070 Ti SUPER, 16 GB |
| Memory | 32 GB |
| Free space | About 25 GB for the default model |

### Speed on this PC

| | Qwen 4 35B A3B (now) | Qwen 4 35B A3B (before) | Qwen 3.6 (default) |
|---|---|---|---|
| **Context size** | **128K** | 64K | 64K |
| **Typical speed** | **202 tokens a second** | 212 tokens a second | 53 tokens a second |
| **Most replies** | 177 to 244 | 161 to 291 | 35 to 59 |
| **Wait for the first word** | 3.7 s | 3.3 s | 6.3 s |
| **Measured on** | 100 replies, 355,336 tokens | 363 replies, 1,307,047 tokens | 45 replies, 111,884 tokens |
| **Runs through** | Strata, with MTP on | Strata, with MTP on | Ollama |
| **Version** | `gsq-rco-iq3_xxs`, about 3-bit, uncensored | the same | `qwen3.6`, 23 GB |

The longest chat measured at 128K held 111,000 tokens. You can change the context size in **Add a model**.

These come from real building chats on this PC, from 15 to 17 December 2026. They count every reply of 300 tokens or more, thinking included, from its first word to its last. Typical is the middle reply, and "most replies" leaves out the slowest and fastest 10%.

Smaller PCs need a smaller model: see [Add a model](#add-a-model). Lufas does not install Strata or Qwen 4.

## Install

1. Download `Lufas-Setup.exe` from the [Releases page](https://github.com/iamjbpv/Lufas/releases) and open it. You need no Node.js, Chrome or administrator rights.
2. Windows may warn about an unknown publisher, because the file is not signed yet. Press **More info**, then **Run anyway**.
3. Choose an AI in the menu of the message box:
   - **On your PC:** install [Ollama](https://ollama.com/download), then open **Add a model** to download one that suits your graphics card.
   - **Online:** the free ones work right away, without a graphics card. Your messages go to the company that runs the model.

Closing the window stops Lufas. It asks first when the AI is still working. Press **Alt** for the menu, which can restart Lufas. Links to websites open in your own browser.

Lufas updates itself. It looks for a new version on GitHub when it opens and every 4 hours, downloads it, and shows **Restart** at the bottom of the chat list. If you do not press it, the update installs when you close Lufas. Your chats and settings stay. To look yourself, press **Alt** and choose **Lufas**, then **Check for updates**. Versions before 0.1.2 cannot do this yet, so install the newer setup file over them once.

New projects go in a `Lufas` folder in your Windows user folder. To work on something else, press **+** in the message box and choose **Add folder**.

## Install from the source

For people who want to change Lufas. You need [Node.js](https://nodejs.org) 22 or newer and [Ollama](https://ollama.com/download).

1. Get the files:

   ```powershell
   git clone https://github.com/iamjbpv/Lufas.git
   cd Lufas
   ```

2. Run the installer. It checks what is missing, installs opencode, the browser tool and the Lufas window, puts a Lufas icon on your desktop, then asks before downloading the default model (about 24 GB):

   ```powershell
   .\install.cmd
   ```

3. Double-click the **Lufas** icon on your desktop.

To update, get the new files with `git pull`, then run `.\install.cmd` again.

To use Lufas in your own browser instead, run `.\start.cmd`. It opens `http://127.0.0.1:5161`. Keep the black window open while you work, and close it to stop. This way, the Browser tab needs [Google Chrome](https://www.google.com/chrome/) and shows a live picture of each page, so it is less sharp and smooth than in the window.

## Try it

- "Make a small space game I can play with the arrow keys."
- "Design three phone screens for a coffee shop app."
- "Write a plan for my game, with a timeline."
- "Open my app in the browser and fix anything that looks broken."

## 3D models

The chat AI can build simple 3D models from code. For animals, people and other detailed objects, choose a 3D AI in the **3D** menu next to the AI menu. Then attach a picture and write "make this in 3D", or ask without one and choose **Find one on the web**. The finished model opens in Artifacts, where you can turn it, zoom and download the 3D file (GLB).

| Choice | What you need | Cost |
|---|---|---|
| 3D: off | Nothing. This is the default | Free |
| Hunyuan3D 2.0, on your PC | NVIDIA card with 16 GB, a 17.9 GB download and about 32 GB of free space | Free |
| Tripo, online | Your own Tripo account and key | About $0.30 a model, paid to Tripo |

- **Not proven yet:** making a model with Hunyuan3D or a real Tripo account has not been tried. So far only the app around them has been tested, with stand-ins.
- **Licence:** the Hunyuan3D licence is not valid in the EU, the UK or South Korea, so Lufas does not offer the download there.
- **Nothing downloads or is paid by itself.** You press Download, and Lufas asks before every Tripo model.
- **The chat AI and the local 3D AI take turns** on the graphics card. A local chat AI cannot answer while a model is being made.
- **The results are still models** without moving parts.
- TripoSR and TRELLIS.2 are listed, but do not work yet.

## Videos

Attach an `.mp4`, `.webm` or `.mov` with the + button, and ask "What happens in this video?" or "I want an anime version of this".

- **Pictures:** needs an AI that can see pictures, such as the default model. Lufas takes up to 24 pictures from the video, most of them where the picture changes, so something very short can be missed. Small text can be read wrong.
- **Sound:** press **Download hearing** above the message box once (612 MB, free). After that, Lufas hears speech in many languages and guesses other sounds, such as music. It can miss some, and it can mishear names. It runs on the processor, not the graphics card. Without it, the AI says that the sound was not checked. It hears at most 10 minutes of a video at a time, and the AI is told which part.
- **Private:** with a local model, the video, its pictures and its sound stay on your PC. With an online model, the pictures and the words go to that provider. The line above the message box says which one it is.
- **Animated version:** Lufas writes the prompt, in an anime, 3D cartoon or comic book style. It does not make the new video itself. Copy the prompt to a program that does.
- A 10-second video takes about one to two minutes on the PC above.
- **Not tried yet:** videos longer than 10 seconds, other languages than English, and people who talk at the same time.

## Make videos and music

The **Make video** and **Make music** buttons only show when Lufas finds a ComfyUI: in a folder `Kazoku\ComfyUI` beside Lufas or beside one of your projects, with its Python in `venv`. Lufas starts it, uses it and closes it again.

- **Video:** MiniMax H3 makes clips of 5 to 15 seconds from words, with sound, speech or music. Choose fast, or high quality, which is much slower. Its files are not downloaded by Lufas, and [its licence](https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE) does not allow using it in the US, EU, UK or South Korea.
- **Stories:** a clip opens with all its scenes. Make the next one from its last picture or as a new scene, change the order, trim clips and join them into one video.
- **What you asked for:** every video and song shows its words and settings, except joined videos. **Copy** them, or press **Use again** to change something and make a new one.
- **References:** save a character, place, picture style or beat once, and pick it for new videos and songs. The AI gets its words, not its picture, so a character can still change a little.
- **Music:** ACE-Step 1.5 makes songs of 30 seconds to 4 minutes from a style and your words. Press **Download** in the card to get a model (10 GB each, free).
- **Going on from your own song:** Lufas keeps your part and the AI makes the rest. The new part can sound like another song with another singer.
- **Your own model files:** other ACE-Step 1.5 files, and H3 files with "fl2va" in the name, show up in the list when you put them in the `diffusion_models` folder of ComfyUI.
- They need the graphics card, so a local chat AI cannot answer meanwhile. It was only tried on the PC above. A finished high-quality video, and XL Turbo, are not tried yet.

## Add a model

Open the AI menu in the message box and press **Add a model…** It has three tabs:

| Tab | What it adds | Cost |
|---|---|---|
| **On this PC** | Models Ollama already has. Nothing is downloaded | Free |
| **Download** | A model suggested for your graphics card, or any other from Ollama or Hugging Face, such as `gemma4:12b` | Free |
| **Online** | Models from OpenRouter, Anthropic, OpenAI, Google, DeepSeek, Z.AI (GLM) or NVIDIA, with your own key | You pay that company directly. NVIDIA is a free trial with limits, for testing and not for private files |

The menu also has free online models from opencode, which need no key.

**Online models get your messages.** Windows encrypts your key for your user account, and Lufas adds it to each request itself, so opencode and the AI never get it. The Online tab has only been tested with stand-ins so far, not with a real key.

For a model on this PC, Lufas picks a context size and tests whether the model can read and change a file. One that cannot is offered as **Chat only**. Press **Remove** in the same window to take a model out again.

**Context size**, in the same list, is how much of a chat a model remembers before Lufas summarizes it. Lufas marks the size it recommends for your PC. It is saved in `config/opencode/opencode.json`.

The suggested models are in `workspace/chatmodels.json`.
Models in Strata, such as Qwen 4, appear in the menu by themselves on a PC that has Strata. [STRATA.md](STRATA.md) explains how to add one, and what to do when one does not start.

Bigger models usually give better results. Small ones struggle with long tasks and detailed 3D.

## Privacy and safety

- **Local models keep your chats on your PC.** If you choose an online model, your messages go to that provider.
- **Tripo gets your picture** only after you press Yes. Your Tripo key is stored encrypted for your Windows account, and the AI never sees it.
- **The AI can use the internet** when it opens pages in the Browser tab. It shares that browser with you, so it can also use a site you are signed in to there. Closing Lufas signs you out.
- **In the Lufas window, pages in the Browser tab cannot control Lufas**, or use your camera, microphone or location.
- **The AI can edit files in the folder you open without asking.** Use Git or keep a backup.
- **It asks before running commands**, unless you turn on Auto. Auto still asks about risky ones, such as deleting or installing, and says why. When the AI wants to run a PowerShell script from your project folder, Auto reads the script first and uses the same rules on what is inside. It lets the AI tidy up temporary files and screenshots it made itself.
- **Full Dive Mode almost never asks.** Choose it under the message box, where you also find Ask and Auto. The AI can then delete, install, stop programs, send data and use files outside your folder without asking, in all your chats. Use it only with a backup. Lufas still asks before a command that names passwords, keys or its own private folder, before emptying a whole drive, and when the AI keeps repeating a step. It cannot see what a program does after it starts. Full Dive turns off when you close Lufas.
- **It is meant for one person on one PC.** Its local connections have no password, so don't open them to your network or the internet.

AI makes mistakes. Check its work before you rely on it.

## Common problems

Lufas usually says on screen what is wrong and what to do. For the rest:

| Problem | Try this |
|---|---|
| Replies are very slow | Close games and other programs that use the graphics card. Or choose a smaller context size in **Add a model**, or a smaller model |
| Lufas does not start | Make sure nothing else is using ports 5160 to 5163. The reason is often in `engine.log` or `page.log`, in the `.opencode-home` folder |

## Your data

Lufas from the setup file keeps your data in `%LOCALAPPDATA%\Lufas`, apart from the program. Updating or uninstalling Lufas does not touch it. Delete that folder yourself to remove everything.

From the git folder, chats, saved Artifacts and settings stay in that folder, in `.opencode-home`, `artifacts` and `workspace/folders.json`. Downloaded 3D AIs, attached pictures for them and your Tripo key are in `models3d`. The hearing download is in `hearing`: delete that folder to remove it. Git ignores them, so they are not uploaded by accident.

## Make the setup file

Run `install.cmd` once, then `installer\build.cmd`. It makes `dist\Lufas-Setup.exe` (about 170 MB), which installs Lufas for one Windows user, without Node.js, Chrome or administrator rights. Ollama and a model are still separate.

For a release, raise `version` in `desktop/package.json` first. Then put these three files from `dist` in a GitHub release with the tag `v` and that version, such as `v0.1.2`: `Lufas-Setup.exe`, `Lufas-Setup.exe.blockmap` and `latest.yml`. Without `latest.yml`, Lufas does not find the update.

## Built with

- [opencode](https://github.com/anomalyco/opencode), the agent (MIT)
- [Electron](https://www.electronjs.org), the window (MIT)
- [Ollama](https://ollama.com), which runs the models
- [Playwright MCP](https://github.com/microsoft/playwright-mcp), browser control (Apache 2.0)
- [three.js](https://threejs.org), 3D (MIT)
- Optional, downloaded only if you ask: [Hunyuan3D 2.0](https://huggingface.co/tencent/Hunyuan3D-2) by Tencent, in a [Windows package](https://github.com/YanWenKun/Hunyuan3D-2-WinPortable) by YanWenKun
- Optional, for videos and music: [ComfyUI](https://github.com/comfyanonymous/ComfyUI) with [MiniMax H3](https://huggingface.co/MiniMaxAI/MiniMax-H3) and [ACE-Step 1.5](https://github.com/ACE-Step/ACE-Step-1.5) (MIT). You install ComfyUI and H3 yourself
- Optional, downloaded only if you ask, to hear videos: [whisper.cpp](https://github.com/ggml-org/whisper.cpp) with the Whisper model by OpenAI and the Silero voice finder (MIT), and [MediaPipe](https://github.com/google-ai-edge/mediapipe) with YAMNet by Google (Apache 2.0)

AI models have their own licences. Check them before commercial use.

Lufas is an independent project. It is not affiliated with or endorsed by OpenCode, Anthropic, Ollama or the model makers.

## Licence

Lufas is free to use, change and share under the [MIT licence](LICENSE). The included copy of three.js has [its own MIT licence](workspace/lib/three.LICENSE.txt).
