# Plan: add 3D models to TinkerDeck

This plan is for an AI coding agent. All steps are built and were checked with a pretend 3D program and a pretend Tripo. No real model has been made yet: see "Not tested yet". The Tripo code is in `workspace/tripo.js`.

## How to use this plan

- Do **one step per chat**. The user says "Do step 1 of 3D-PLAN.md", then "Do step 2", and so on.
- Read this whole file first, then only the code files named in the step.
- At the end of a step, run its checks, tick its box under "Progress", and stop.
- Make small edits with the edit tool. Never rewrite an existing file from scratch.

## Rules

1. **Never download anything.** No 3D AI, model file, program, npm package or Python package. Only the user starts a download, by pressing the Download button in the app.
2. Do not start, stop or restart TinkerDeck, Ollama or any other program. The user does that.
3. Do not run the 3D AI or send anything to Tripo. Test with small made-up files and a fake server on a port from 5280 to 5299.
4. Use only Node built-ins (Node 22 or newer). Plain JavaScript, CommonJS on the server, no build step.
5. Keep the style of the existing code: short functions, `'use strict'`, two spaces, few comments.
6. Text the user sees is plain English. Call them "artifacts". Keep internal names such as `artifact_create`.
7. With 3D set to off, the app must work exactly as it does now.
8. Never print, log or send the user's Tripo key. The AI must never see it.
9. Do not touch `C:\Projects\colibri`. It is a different app.

## Progress

- [x] Step 0: backup
- [x] Step 1: PC check and suggestion
- [x] Step 2: downloader
- [x] Step 3: the maker (Python)
- [x] Step 4: jobs
- [x] Step 5: show 3D files in Artifacts
- [x] Step 6: the `make_3d` tool
- [x] Step 7: menu and setup card
- [x] Step 8: "may not turn out well" suggestion
- [x] Step 9: Tripo (online)
- [x] Step 10: documents and final check

## What the user will see

```
[ Qwen 3.6 v ]  [ 3D: off v ]  [ Send ]
```

| Group in the 3D menu | Contents |
|---|---|
| (top) | 3D: off. This is the default |
| Suggested for your PC | One model, chosen from the graphics card |
| Also available | The other local models, with a note such as "needs 24 GB, you have 16" |
| Online | Tripo, with the user's own account |

How it works, from start to end:

1. The user picks Hunyuan3D 2.0 in the menu. A setup card opens. They press Download.
2. They attach a picture of a fox and write "make this in 3D".
3. The chat AI calls `make_3d`. The tool answers at once: "started". The chat AI ends its turn.
4. The app waits until no chat is running, unloads the chat model from the graphics card and runs the 3D AI.
5. The finished model opens in Artifacts. The user can turn it, zoom it and download the GLB file.

The tool must **not** wait for the result. A model takes minutes, and the tool time limit is 30 seconds.

## The code today

| File | What matters here |
|---|---|
| `workspace/server.js` | Page and API on port 5161. Artifacts on port 5162. `FILES` lists the page's files. Helpers: `sendJson(res, code, data)`, `readBody(req, limit)`, `opencode(route, dir)`, `readFolders()` |
| `workspace/artifacts.js` | Saves artifacts in `artifacts/<id>/` as `meta.json` and `vN.html`. Helpers: `newMeta(title)`, `next(meta)`, `writeVersion(meta, name, content)`, `replaceFile(id, name, content)`, `readMeta(id)`, `file(id, name)` |
| `workspace/artifact-tools.js` | The AI's tools, in a **separate process** from the server. `TOOLS` is the list. `call()` and `handle()` are synchronous today |
| `workspace/chat.js` | The chat column. `send()`, `describeTool()`, `currentModel()`, `isOnline(model)`, `showError(text)` |
| `workspace/markdown.js` | Defines `$(id)` and `el(tag, props, ...children)`, used by all page scripts |
| `workspace/app.js` | Right column. `showArtifact()`, `refreshArtifacts()` checks for new artifacts every 2 seconds and opens them |
| `workspace/lib/three.js` | three.js on this PC. Has `THREE.show(group, options)`. It has **no** GLTFLoader |

Artifact pages cannot load anything except `/lib/` files. Do not loosen the CSP.

New files in this plan:

```
workspace/models3d.json             the list of 3D models (done)
workspace/models3d.js               PC check, downloader, jobs, Tripo
workspace/make3d.js                 the menu and the cards on the page
workspace/lib/glb.js                reads GLB files for artifacts
workspace/engines/hunyuan3d.py      runs the 3D AI once, then exits
workspace/engines/raster.py         drawing step in numpy
workspace/engines/custom_rasterizer.py   small wrapper around raster.py
models3d/                           downloads and settings, never published
```

---

## Step 0: backup

1. Copy `workspace`, `config`, `README.md` and `.gitignore` to `backups/before-3d/`.
2. Add two lines to `.gitignore`: `models3d/` and `backups/`.

**Check:** the copied files exist and have the same sizes.

---

## Step 1: PC check and suggestion

Create `workspace/models3d.js`. Read `workspace/models3d.json` first.

Fields in the list: `id`, `name`, `where` ("pc" or "online"), `ready` (works today or not), `memory` (GB of graphics memory), `driver` (lowest NVIDIA driver), `limitedRegions` (licence not valid in the EU, UK and South Korea), `free` (GB of graphics memory needed before a job starts), `space` (GB of disk space, an estimate), `files`, `unpack`.

Write:

- `DIR`: `process.env.MODELS3D_DIR`, or the folder `models3d` next to `workspace`. Tests use the variable.
- `LIST_FILE`: `process.env.MODELS3D_LIST`, or `workspace/models3d.json`.
- `readGpu()`: runs this with `execFile` (hidden window, 5 second limit) and keeps the answer for 5 minutes. No NVIDIA card or an error means `null`.
  ```
  nvidia-smi --query-gpu=name,memory.total,memory.free,driver_version --format=csv,noheader,nounits
  ```
  Memory comes in MB. Round it to whole GB, so 16376 becomes 16. With several cards, use the first one.
- `suggest(models, gpu, region)`: a pure function that returns an id.
  1. Try `hunyuan3d`, then `triposr`.
  2. Take the first one with `ready: true`, `memory` not above the card's memory, and not blocked by region.
  3. Otherwise return `tripo`.
  Never suggest `trellis2`: its makers have only tested it on Linux.
- Settings in `DIR/settings.json`: `{ picked: 'off', region: '', accepted: {} }`. `region` is `''` (not asked yet), `'limited'` (EU, UK or South Korea) or `'other'`.
- `state()`: an object for the page with `gpu`, `region`, `picked`, `suggested`, `folder`, `diskFree`, `models`, `download` and `job`. Each model has `id, name, where, ready, about, memory, maker, licence, price, keys, size, space, installed, partial, blocked, warnings`. Never include a key.
- `warnings` are short sentences, for example "Needs 24 GB of graphics memory. You have 16." Also warn about an old NVIDIA driver, and about less than 24 GB of normal memory for `hunyuan3d`. They are warnings only: the user may continue.

In `server.js` add `GET /api/3d` (returns the state) and `POST /api/3d/pick` and `POST /api/3d/region`.

**Guard for every POST to `/api/3d/...`, except `/api/3d/make`:** put it in one function, `fromUser(req)`. Refuse with 403 unless all are true:
- `req.headers.origin` is present (the server already checks that it is this page)
- the content type starts with `application/json`
- the `user-agent` does not contain `HeadlessChrome`
- no tab in `browser.state().tabs` is open on port 5161

The last two stop the AI from pressing Download or paying through its own browser.

**Check:** `node --check`, then test `suggest` with made-up PCs. "All ready" means every model has `ready: true`.

| Graphics memory | Region | List as it is now | All ready |
|---|---|---|---|
| 24 | other | hunyuan3d | hunyuan3d |
| 16 | other | hunyuan3d | hunyuan3d |
| 8 | other | tripo | triposr |
| 4 | other | tripo | tripo |
| no NVIDIA card | other | tripo | tripo |
| 16 | limited | tripo | triposr |

---

## Step 2: downloader

In `models3d.js`. One download at a time. It starts only from `POST /api/3d/download`, and **never** by itself, not even after a restart.

Routes: `download {id}`, `pause`, `delete {id}`. Refuse `download` when the model is not ready, is blocked by region, the region was not answered, the licence was not accepted, or there is too little disk space (`fs.statfsSync`).

For each entry in `files`, saved at `DIR/<id>/<to>`:

1. Skip it if the finished file already exists with the right size.
2. Download to `<to>.part`. If part of it exists, ask for the rest with `Range: bytes=<have>-`. If the answer is 200 and not 206, start that file again.
3. Use `fetch` with an `AbortController`, and write with `stream/promises` `pipeline`.
4. Check the size. Then check the contents: `sha256` is the SHA-256 of the file. `git` is the SHA-1 of the text `blob <size>\0` followed by the file. Read large files as a stream.
5. A wrong result: delete the `.part` file and show an error. A right result: rename it.
6. After a lost connection, try again up to 5 times with a pause of 3 seconds. Reset the count when new data arrives.

Then unpack (`unpack` lists the two package parts):

1. Rename `pack.001` to `pack.joined`, then add `pack.002` to the end. If `pack.joined` already exists from an interrupted try, first shorten it to the size of `pack.001`, then add again.
2. Make the empty folder `program.tmp`. Run `C:\Windows\System32\tar.exe -xf pack.joined -C program.tmp`. Windows' own `tar` should read 7z files. **This is not tested.** If it fails, show the error text and keep `pack.joined`.
3. It worked if this file exists: `program.tmp/Hunyuan3D2_WinPortable/python_standalone/python.exe`. Then rename `program.tmp` to `program`, delete the pack files and write `ready.json`.

When `program` exists, the two pack files count as finished. Progress: `{ id, phase, done, total, error }`. `phase` is `downloading`, `checking`, `unpacking`, `paused` or `error`.

`delete` removes only `DIR/<id>`. Check that the full path is inside `DIR`, and refuse while a job is running.

**Check (no internet):** write a test script in a temporary folder. It starts a fake file server on port 5280 and uses `MODELS3D_LIST` and `MODELS3D_DIR`. Test: a full download, stop and continue, a wrong fingerprint, a server without Range support, and a path outside `DIR`. Delete the test files afterwards.

---

## Step 3: the maker (Python)

There is no PyTorch on this PC, so `hunyuan3d.py` cannot be run yet. Only check its syntax. `raster.py` uses only numpy, so it **can** be tested.

### Why raster.py is needed

Colours need a part called `custom_rasterizer`. Normally people must install the CUDA Toolkit and Visual Studio to build it. We write a replacement, so users need neither.

### `raster.py`

`rasterize(pos, tri, width, height)` returns `(findices, barycentric)`.

- `pos`: float array, N x 4 (x, y, z, w). `tri`: int array, F x 3.
- `findices`: int32, height x width. 0 means empty, otherwise the triangle number plus 1.
- `barycentric`: float32, height x width x 3.

It must give the same result as the original:

```
MAXINT = 2147483647
screen x = (x/w * 0.5 + 0.5) * (width - 1) + 0.5
screen y = (0.5 + 0.5 * y/w) * (height - 1) + 0.5
depth    = z/w * 0.49999 + 0.5

For each triangle, for each pixel in its bounding box (kept inside the picture):
  test the pixel centre (px + 0.5, py + 0.5)
  signed_area(a, b, c) = (c.x-a.x)*(b.y-a.y) - (b.x-a.x)*(c.y-a.y)
  area  = signed_area(a, b, c); skip the triangle if it is 0
  beta  = signed_area(a, p, c) / area
  gamma = signed_area(a, b, p) / area
  alpha = 1 - beta - gamma
  skip unless alpha, beta and gamma are all from 0 to 1
  d = alpha*depth_a + beta*depth_b + gamma*depth_c; skip if d < 0
  token = int(d * 262144) * MAXINT + (triangle number + 1)
  keep the smallest token for each pixel

Then for each filled pixel:
  triangle = token % MAXINT - 1
  divide alpha, beta and gamma by the w of their corner, then scale so they add up to 1
```

Do not loop over triangles in Python: 40,000 triangles would take too long. Work in groups of up to about 4 million pixels: use `np.repeat` to give each pixel its triangle number, and `np.minimum.at` to keep the smallest token. Use int64 for tokens.

### `custom_rasterizer.py`

Imports torch and `raster.py`. Two functions:

- `rasterize(pos, tri, resolution, clamp_depth=None, use_depth_prior=0)`: `pos` has an extra first dimension, so use `pos[0]`. `resolution` is `(height, width)`. Returns two tensors on the same device as `pos`.
- `interpolate(col, findices, barycentric, tri)`: for each pixel, mix the corner values of its triangle: `f = findices - 1`, with empty pixels using triangle 0. The result is the sum over the 3 corners of `barycentric * col[0][tri[f]]`, with an extra first dimension.

### `hunyuan3d.py --program <folder> --image in.png --out out.glb`

`<folder>` is `DIR/hunyuan3d/program/Hunyuan3D2_WinPortable`.

1. Start a background thread that reads `sys.stdin` to its end and then calls `os._exit(1)`. This closes the 3D AI when TinkerDeck closes.
2. Put `<folder>/Hunyuan3D-2-vanilla` first in `sys.path`, or `<folder>/Hunyuan3D-2` if it is missing. Put the script's own folder before it, so our `custom_rasterizer` is used.
3. Open the picture as RGBA. If it has no transparency, remove the background with `BackgroundRemover` from `hy3dgen.rembg`. If nothing is left, stop with "No clear object was found in the picture."
4. Shape:
   ```python
   from hy3dgen.shapegen import Hunyuan3DDiTFlowMatchingPipeline, FloaterRemover, DegenerateFaceRemover, FaceReducer
   pipe = Hunyuan3DDiTFlowMatchingPipeline.from_pretrained('tencent/Hunyuan3D-2', subfolder='hunyuan3d-dit-v2-0', use_safetensors=True, variant='fp16')
   mesh = pipe(image=image)[0]
   ```
   Then run the three clean-up tools on the mesh, in that order.
5. Delete `pipe`, then run `gc.collect()` and `torch.cuda.empty_cache()`.
6. Colours:
   ```python
   from hy3dgen.texgen import Hunyuan3DPaintPipeline
   paint = Hunyuan3DPaintPipeline.from_pretrained('tencent/Hunyuan3D-2', subfolder='hunyuan3d-paint-v2-0')
   paint.enable_model_cpu_offload()
   mesh = paint(mesh, image=image)
   ```
   Use exactly this subfolder. The default is the "turbo" one, which is not in the download list. If this part fails, keep the shape without colours and report why.
7. Save with `mesh.export(out)`.

Print one line per event, with `flush=True`: `STEP <text for the user>`, `DONE colours`, `DONE plain <reason>` or `ERROR <text>`. Everything else goes to stderr.

**Check:** `python -m py_compile` on all three files. Test `raster.py` with numpy (Python 3.11 on this PC has it): compare it with a simple slow version of the rules above on 50 random triangles at 64 x 64, with different `w` values. Also test two overlapping triangles and one partly outside the picture. Then time 40,000 small triangles at 2048 x 2048; it should take a few seconds at most.

---

## Step 4: jobs

In `models3d.js`. One job at a time.

```
job = { id, model, title, picture, status, step, note, error, started, artifact }
status: asking | waiting | making | done | failed | cancelled
```

Routes: `POST /api/3d/picture {url}` (a PNG data address; returns `{ id }`), `POST /api/3d/make {picture, title, id}`, `POST /api/3d/cancel`, `POST /api/3d/dismiss`.

- Pictures go to `DIR/pictures/<8 random hex characters>.png`. Check the PNG signature. Limit: 20 MB. Keep the newest 50.
- `make` is called by the AI's tool, so it has no Origin header. Refuse it when the Origin header is present. Check that `picture` matches `/^[0-9a-f]{8}$/` and exists, that 3D is on and installed, and that no other job is active. Errors are clear sentences, because the AI reads them.

Running a local job:

1. `waiting`: every 2 seconds, ask opencode's `/session/status` for each folder. Go on when no chat is busy. Give up after 30 minutes.
2. Unload the chat model: `GET http://127.0.0.1:11434/api/ps`, then for each model `POST /api/generate` with `{ "model": name, "keep_alive": 0 }`.
3. Wait up to 20 seconds until the card has `free` GB free. If not, fail with "Another program is using the graphics card. Close it and try again." and say how much is free.
4. `making`: start `<program>/python_standalone/python.exe -s hunyuan3d.py ...` with `spawn`, a hidden window and an open stdin pipe. Set these and remove `PYTHONPATH` and `PYTHONHOME`:
   ```
   HY3DGEN_MODELS   = DIR/hunyuan3d/models
   HF_HUB_OFFLINE=1   TRANSFORMERS_OFFLINE=1     stops silent downloads
   HF_HOME          = DIR/hunyuan3d/cache
   U2NET_HOME       = <program>/extras
   PYTHONUTF8=1   PYTHONNOUSERSITE=1
   ```
5. Show `STEP` lines in `job.step`. Save stderr to `DIR/last-run.log`. Stop after 40 minutes.
6. On `DONE`, save the GLB as an artifact (step 5). For `plain`, put "Made without colours" and the reason in `job.note`.

`cancel` stops only the child process that this code started.

**Check:** `node --check`, and a test with a fake engine: a small Node script that prints STEP and DONE lines and writes a tiny GLB. Test success, ERROR, cancel and a wrong picture id.

---

## Step 5: show 3D files in Artifacts

### `workspace/lib/glb.js`

Adds `THREE.readGLB(base64)`, which returns a promise of a `THREE.Group`. Wrap the file in a function so it adds no other global names. It must not contain the text `</script`.

Support:
- the GLB header (`glTF`, version 2), the JSON part and the BIN part
- nodes with `matrix`, or `translation`, `rotation` and `scale`; children; the default scene
- accessors of all number types, `byteStride`, `normalized`, and sparse accessors
- triangles (mode 4); skip points and lines
- `POSITION`, `NORMAL`, `TEXCOORD_0`, `COLOR_0` and indices; compute normals when they are missing
- `MeshStandardMaterial`: base colour, metal and roughness values and textures, normal map, glow, two-sided, transparent
- textures from the BIN part, also `EXT_texture_webp`. Use `createImageBitmap`, `flipY = false`, and `SRGBColorSpace` for base colour and glow

If a material has neither `metallicFactor` nor a metal texture, use metalness 0. The file standard says 1, but files from the 3D AI would look black.

For Draco or meshopt files, throw "This 3D file is packed in a way this app cannot read."

### `artifacts.js`

Add `saveModel({ id, title, glb })`. It writes `vN.glb` first, then the page with `writeVersion`. New ones get `kind: 'model'` in the details. With an `id`, it saves a new version of that model. Check that the file starts with `glTF`. The page:

```html
<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>3D model</title></head>
<body>
<script src="/lib/three.js"></script>
<script src="/lib/glb.js"></script>
<script type="application/octet-stream" id="glb" data-file="v1.glb"></script>
<script>
THREE.readGLB(document.getElementById('glb').textContent)
  .then(model => THREE.show(model, { background: '#e9e7e1' }))
  .catch(error => { document.body.textContent = `This 3D file could not be shown. ${error.message}`; });
</script>
</body>
</html>
```

Use the right version number in `data-file`. If the AI later edits the page, the new version still points to the old GLB, and that is correct.

Add `withModel(id, html)`: finds `data-file="vN.glb"></script>`, allows only names that match `/^v\d{1,6}\.glb$/`, and puts the file's base64 text before `</script>`. Use a function as the replacement, not a string.

### `server.js` and `app.js`

- Serve `/lib/glb.js` like `/lib/three.js`, but with `no-store`.
- Use `withModel` for `/page/`, `/save/` and the page download. Do **not** use it for the Code view or the AI's `read` tool: the file would fill the chat memory.
- `sendPage` must also put `glb.js` inside the downloaded page.
- Add `GET /api/artifacts/<id>/<version>/3d`, which downloads the GLB named in that version's page.
- Add a button "Download 3D file" next to Download, shown only when `item.kind === 'model'`.

**Check:** make a tiny GLB in code (one triangle, then one with a vertex colour, then one with a moved node). Run `three.js` and `glb.js` in Node and check the positions. Confirm that the old three kinds of artifact (page, board, 3D page made from code) give the same output as before.

---

## Step 6: the `make_3d` tool

In `artifact-tools.js`:

- Add the tool `make_3d` with `picture` (the picture id), `title`, and an optional `id` to replace an earlier 3D model. Description: "Make a detailed 3D model of one object, animal or person from a picture the user attached. The result is a still model without moving parts."
- Make `call()` and `handle()` async, and `await` them where they are used. All other tools must give the same answers as before.
- It sends `POST http://127.0.0.1:5161/api/3d/make`.
- Answer for a local model: "The 3D model is queued. It starts when you end your turn, because both AIs need the graphics card. It opens in Artifacts when it is ready, usually after several minutes. Tell the user this in one sentence and stop. Do not wait, check or build it another way."
- Without a picture id: "Ask the user to attach a picture of the object with the Add picture button. Do not build it another way unless they ask."

In `chat.js`:

- In `send()`, when 3D is on, installed and pictures are attached: save each picture with `/api/3d/picture`, then add one part per picture to the message:
  `{ type: 'text', synthetic: true, text: 'The user attached "fox.png". Its picture id for make_3d is 1a2b3c4d.' }`
  Parts with `synthetic` are already hidden in the chat.
- Always send `tools: { artifact_make_3d: <true or false> }` with the message. opencode accepts this field. It is true only when 3D is on and installed, so the AI does not see the tool when 3D is off.
- In `describeTool`, add `['Make 3D model', input.title || '']`.
- While a local job has the status `making`, do not send messages to a **local** chat model. Show "The 3D AI is using the graphics card. Wait until it is ready, or press Cancel." Online chat models may continue.

In `config/opencode/AGENTS.md`, add to "3D models":
- If you have the `artifact_make_3d` tool, use it for animals, people, characters and other detailed objects. It needs a picture from the user.
- Build with `THREE` code when the model needs moving parts, exact sizes or separate parts, or when you do not have the tool.

**Check:** send `initialize`, `tools/list` and one call of each old tool to `artifact-tools.js` on its standard input, with `ARTIFACTS_DIR` set to a temporary folder.

---

## Step 7: menu and setup card

Create `workspace/make3d.js`. Load it in `index.html` after `chat.js`, and add it to `FILES` in `server.js`. Add styles to `blocks.css`.

- Put `<select id="model3d" aria-label="3D model">` after `#model`, and a small button "3D setup" next to it, shown when 3D is not off.
- Put `<div id="card3d" hidden>` just above the `composer` form.
- Read `/api/3d` every 2 seconds. Redraw a card only when something other than the progress changed. Otherwise a half-typed key or a tick would be lost.
- Models with `ready: false` stay in the menu, switched off, with "(not ready yet)". Today these are TripoSR and TRELLIS.2.

The card shows the first one that fits:

1. **A job:** the current step, the minutes so far and Cancel. After a failure: the reason and Close.
2. **A download:** a progress bar, "4.2 of 17.9 GB", Pause or Continue, and Delete.
3. **Setup of a local model:**
   - what it is, who made it and its warnings
   - "Download: 17.9 GB. Needs about 32 GB of free space. You have 210 GB."
   - the folder it is saved in, and "Nothing downloads until you press the button."
   - "Where do you live?": "EU, UK or South Korea" or "Somewhere else". For the first one, say that the licence of Hunyuan3D is not valid there, and hide Download.
   - a tick box "I accept the licence", with a link to it. Never tick it for the user.
   - Download
4. **Installed, opened with "3D setup":** size, folder, and Delete with a second question.

Use normal labels and buttons that work with the keyboard. It must look right in light and dark mode, and in a chat column 320 pixels wide: the buttons go to a second row.

**Check:** `node --check`. Ask the user to look at it on screen.

---

## Step 8: "may not turn out well" suggestion

In `make3d.js`, with fixed rules. Do not ask the AI.

**Before sending**, when 3D is off, the chat model is local, and the message asks for a 3D model of an animal, a person, a character or a detailed machine:

> This may not turn out well. Qwen 3.6 builds 3D models from simple shapes. A 3D AI can make a detailed one from a picture.
> [Turn on 3D] [Send anyway] [Don't suggest this again]

Use the real model name. Keep the user's text in the message box until they choose.

If the message also asks for moving parts (words such as walk, move, animate, drive, game), show this instead:

> 3D AIs make still models. For moving parts, a bigger chat AI usually does better. You can pick one in the AI menu.
> [Send anyway] [Don't suggest this again]

**After a result**, show the first card when the chat has a 3D page made from code, and either the user writes that it looks bad ("looks ugly", "it's just a box", "terrible"), or the same page was changed 3 times.

Show a suggestion at most once per chat. Remember the last 100 chat ids and "Don't suggest this again" in `localStorage`.

**Check:** put the word rules in a pure function and test it.

| Message | Result |
|---|---|
| make a detailed 3D fox | 3D AI |
| create a 3d model of a dragon | 3D AI |
| 3D tank that drives around | bigger chat AI |
| make a 3D bar chart | nothing |
| write a story about a fox | nothing |
| fix the login page | nothing |

---

## Step 9: Tripo (online)

In `models3d.js`. Base address: `https://openapi.tripo3d.ai/v3`. Send `Authorization: Bearer <key>`.

| Action | Request | Answer |
|---|---|---|
| Check the key | `GET /account/balance` | 401 means a wrong key |
| Send the picture | `POST /files`, form field `file` | `data.file_token` |
| Start | `POST /generation/image-to-model` with `{ "input": file_token, "model": "v3.1-20260211", "texture": true, "pbr": true }` | `data.task_id` |
| Progress | `GET /tasks/<task_id>` every 3 seconds | `data.status`, `data.progress`, `data.output.model_url`, `data.credits_consumed` |

Status values: `queued`, `running`, `success`, `failed`, `cancelled`. Treat `banned` and `expired` as failed. Error 2010 means there is not enough money on the account. Failed tasks are not charged.

Price for this version with colours: **$0.30 a model**, read on Tripo's price page on 16 December 2026.

- **Key:** the user makes an account and a key on Tripo's site, then types the key in the setup card (a password field). Routes: `POST /api/3d/key` and `POST /api/3d/forget-key`. Check the key with the balance request before saving.
- **Saving the key:** encrypt it for this Windows account with PowerShell and `System.Security.Cryptography.ProtectedData` (scope `CurrentUser`). Give the key to PowerShell through standard input, never as a command argument. Save it in `DIR/tripo.key`.
- **Asking first:** every Tripo job starts as `asking`. The card says: "Make this with Tripo? Your picture is sent to Tripo, and it costs about $0.30 from your Tripo account." Buttons: "Yes, make it" and "No". Route: `POST /api/3d/confirm {id}`. **Send nothing, not even the picture, before the user presses Yes.** Ask again for every model.
- The tool's answer to the AI for Tripo: "The user is now asked to approve the price. Tell them in one sentence and stop."
- Download `model_url` only over https, with a 200 MB limit, and check that it starts with `glTF`. Cancel after sending cannot promise a refund, so say that.
- If progress is lost, do not start a second task: it could charge twice. Show the task id and fail.
- A Tripo job does not use the graphics card, so skip waiting, unloading and the memory check.

**Check:** use a fake Tripo server on port 5281, with the base address from an environment variable that only tests use. Confirm that nothing is sent before `confirm`, and that no answer from `/api/3d` contains the key.

---

## Step 10: documents and final check

1. `README.md`: describe the 3D menu, the 17.9 GB download, the 16 GB card, the licence limits (EU, UK, South Korea), and that Tripo costs money. Do not say it works on a card that nobody has tried.
2. `config/opencode/AGENTS.md`: check that the 3D text matches the finished tool.
3. Run `node --check` on every `workspace/*.js` file and check that both JSON files can be read.
4. Search for leftovers: test files, `console.log`, private paths such as `C:\Users\`, and keys.

**The user then tries this:**

1. 3D off: chat works as before, and nothing is downloaded.
2. "Make a detailed 3D fox": the suggestion appears once.
3. Pick Hunyuan3D 2.0 and press Download. Pause it, then continue.
4. Attach a picture of a fox and write "make this in 3D". It opens in Artifacts and can be turned, zoomed and downloaded.
5. Send a normal message afterwards: the chat AI answers again.
6. Tripo: the price question appears, and "No" sends nothing.

## Not tested yet

Tell the user about these. Do not claim they work.

- Unpacking the 7z package with Windows' own `tar`.
- Running Hunyuan3D at all, including speed and memory use on a 16 GB card.
- Colours with our own `custom_rasterizer`.
- Tripo with a real account.

## Later

TripoSR for 6 GB cards (one of its parts must be compiled on Windows), TRELLIS.2 (24 GB, Linux only so far), and AMD or Intel cards.
