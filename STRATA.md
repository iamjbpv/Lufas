# Models in Strata

How Lufas uses Strata, how to add a model, and what to do when one does not start. Written 17 December 2026, with Strata terminal 0.1.82 and engine 0.1.83.

Lufas does not install Strata. Without it, use Ollama: see **Add a model** in the [README](README.md#add-a-model).

## How Lufas uses it

- **You do not open Strata yourself.** Lufas starts it when you send a message to a Strata model.
- **The first message waits about a minute** while the model loads.
- **Only one local model is loaded at a time.** Sending a message to another one closes the first. If a chat is still using it, Lufas asks you to wait and send again.
- **Lufas closes the model after 10 minutes without use**, which frees the graphics card.
- **New models appear in the menu by themselves** the next time Lufas opens. Lufas looks for `strata-*.json` in `C:\Strata\install`, and leaves out a model whose files were deleted.

| What | Where |
|---|---|
| Strata | `C:\Strata` |
| Model files | `E:\colibri-models\strata` |
| Address | `http://127.0.0.1:5290` |
| Why the last start failed | `C:\Strata\start.log` |

The folders and the port are set at the top of `workspace/strata.js`. The context size is in `opencode.json`.

## The two Qwen 4 models on this PC

| | Qwen 4 Uncensored | Fable 5 Coding |
|---|---|---|
| **Context size** | 128K | 64K |
| **Pictures and tools** | Yes | Yes |
| **Typical speed** | 202 tokens a second | 210 tokens a second |
| **Measured on** | 100 replies | 7 replies, 21,040 tokens |
| **Comes from** | Strata's own list | [Hugging Face](https://huggingface.co/banyohavlusu23/Qwen4-35B-A3B-Fable-5-Coding-Distilled-GGUF), file `IQ2_XS` |

Speeds count replies of 300 tokens or more. Seven replies are too few to say which one is really faster, and nobody has compared which one codes better.

### Why they are fast

1. **They use a small part of themselves for each token:** about 3 of 35 billion numbers.
2. **They are stored very compactly,** so about 90% of Fable's expert parts stay on the graphics card. Strata found the one it needed there over 99% of the time.
3. **They guess ahead.** The main model checks several guessed tokens at once (MTP).
4. **They reuse what they already read** in the chat, and only read what is new.

### What Fable uses

Measured for two minutes during a real building chat, on an RTX 4070 Ti SUPER with 32 GB of main memory. Another Lufas test ran at the same time, so the processor and memory figures may be a little high.

| | Reading |
|---|---|
| Graphics card memory | 15.1 to 15.6 of 16.4 GB |
| Highest temperature | 67 °C |
| Processor | Up to 100% while writing |
| Free main memory | 10 to 11 GB |
| Memory Windows could still promise to programs | 4 to 6 GB |

**Close the model before a game or another big program.** The graphics card is nearly full, and programs can crash if Windows has no memory left to promise.

## Add a model

**From Strata's own list:** open Strata's setup screens, choose a model, then open Lufas again. These lines tell Strata which folders this PC uses:

```powershell
$env:STRATA_DATA_DIR='C:\Strata'; $env:STRATA_COMPONENTS_DIR='C:\Strata\components'; $env:STRATA_HOME='C:\Strata\home'; $env:LOCALAPPDATA='C:\Strata\local'
& 'C:\Strata\terminal\current\bin\strata.cmd' launch --data-dir 'E:\colibri-models\strata'
```

Use the same first line before any other Strata command. To close a model, end the second line with `launch --stop` instead.

**From Hugging Face:** it must be a version of a family Strata knows, as GGUF files, and small enough for the graphics card. For Qwen 4 35B on a 16 GB card, that is about 13 to 16 GB.

### Qwen 4 files with F16 parts

Some files pass Strata's setup and then stop while loading:

```
native dense: no supported GDN/QSA matrices in supplied shards
```

The engine cannot read those parts in the F16 format. `tools/convert-f16.py` saves them as Q8_0, copies everything else unchanged, and compares the new file with the original:

```powershell
C:\Strata\terminal\current\python\python.exe tools\convert-f16.py original.gguf converted.gguf
```

It must end with `missing 0 bad 0`. Then run Strata's setup again with the new file. For Fable it converted 220 of 911 parts, and the rounding error was at most 0.75% in each. The script has only been used on this one model.

## When a model does not start

Lufas says "did not start" and names `C:\Strata\start.log`. The reason is on its last line.

| The log says | What it means | What to do |
|---|---|---|
| `Port 5290 is already in use` | Another model is still loaded, and Lufas could not close it | Close it with `launch --stop` (see [Add a model](#add-a-model)), from the program that started it |
| `no supported GDN/QSA matrices` | The file has F16 parts | Convert it, as above |
| It needs more GB than are free | The drive is full, or setup did not find files that are already there | Free some space, or check the file names |

**Why Lufas may not be able to close a model:** Strata keeps its list of running models in `%APPDATA%\Strata\profiles`. A program started from inside some apps, such as the Claude desktop app, gets its own private copy of that folder. The installed Lufas then cannot see a model started from there. Always open Lufas from Windows.

From the version after 0.1.1, Lufas checks that the old model closed. If it did not, Lufas says so and does not start the new one. It also says when another program uses port 5290. Version 0.1.1 starts the new model anyway, which gives the port error above.

## Not tested

- Fable in a chat longer than 34,000 tokens
- Other models from Strata's list, apart from Qwen 4 Uncensored
- Strata's own setup screens
- Strata models on another PC
