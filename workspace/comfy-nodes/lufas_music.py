# Two steps for ComfyUI that Make music needs (music-maker.js starts ComfyUI with this folder).
# ComfyUI can make a new song with ACE-Step 1.5, but cannot go on from a song that exists.
import torch
import torchaudio
import comfy.model_management as mm
import comfy.utils

FIRST_CODE = 151669   # the number of the first sound code in the words of the song planner
CODES, LATENTS = 5, 25  # in one second


def stereo(audio, rate):
    sound = audio["waveform"][:1]
    if audio["sample_rate"] != rate:
        sound = torchaudio.functional.resample(sound, audio["sample_rate"], rate)
    return sound[:, :2] if sound.shape[1] > 1 else sound.repeat(1, 2, 1)


class LufasContinueSong:
    """The planner gets the start of the song as if it had written it, and writes the rest. The start itself is kept."""
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "model": ("MODEL",), "clip": ("CLIP",), "vae": ("VAE",), "audio": ("AUDIO",),
            "tags": ("STRING", {"multiline": True}), "lyrics": ("STRING", {"multiline": True}),
            "seed": ("INT", {"default": 0, "min": 0, "max": 0xffffffffffffffff}),
            "bpm": ("INT", {"default": 120, "min": 10, "max": 300}), "keyscale": ("STRING", {"default": "E minor"}),
            "language": ("STRING", {"default": "en"}),
            "keep": ("FLOAT", {"default": 30, "min": 1, "max": 600, "step": 0.2}), "duration": ("FLOAT", {"default": 120, "min": 5, "max": 600}),
        }}
    RETURN_TYPES = ("CONDITIONING", "LATENT", "MODEL")
    FUNCTION = "go_on"
    CATEGORY = "lufas"

    def go_on(self, model, clip, vae, audio, tags, lyrics, seed, bpm, keyscale, language, keep, duration):
        rate = getattr(vae, "audio_sample_rate", 48000)
        start = vae.encode(stereo(audio, rate)[..., :int(keep * rate)].movedim(1, -1))
        codes = min(int(keep * CODES), start.shape[-1] * CODES // LATENTS)
        kept, total = codes * LATENTS // CODES, round(duration * LATENTS)
        start = start[..., :kept]

        mm.load_models_gpu([model])
        tokenizer = model.model.diffusion_model.tokenizer
        with torch.no_grad():
            ready = model.model.process_latent_in(start).movedim(-1, -2).to(device=model.load_device, dtype=model.model.get_dtype_inference())
            heard = tokenizer.tokenize(ready)[1].flatten().tolist()[:codes]

        tokens = clip.tokenize(tags, lyrics=lyrics, bpm=bpm, duration=duration, timesignature=4, language=language, keyscale=keyscale, seed=seed)
        for part in ("lm_prompt", "lm_prompt_negative"):
            tokens[part] = [list(line) + [(FIRST_CODE + code, 1.0) for code in heard] for line in tokens[part]]
        left = max(1, int(tokens["lm_metadata"]["max_tokens"]) - len(heard))
        tokens["lm_metadata"].update(min_tokens=left, max_tokens=left)
        positive = clip.encode_from_tokens_scheduled(tokens)
        for _, extra in positive:
            extra["audio_codes"] = [heard + list(extra["audio_codes"][0])]

        latent = torch.zeros([1, start.shape[1], total], device=start.device, dtype=start.dtype)
        latent[..., :kept] = start
        mask = torch.ones([1, 1, total])
        mask[..., :kept] = 0

        # ComfyUI lets the AI hear either the plan or a voice to copy. Here it hears both, so the singer stays the same.
        voice = model.model.process_latent_in(start)[..., :30 * LATENTS]

        def with_voice(run, given):
            extra = given["c"]
            if extra.get("refer_audio") is not None:
                hear = extra["refer_audio"].clone()
                size = min(voice.shape[-1], hear.shape[-1])
                hear[..., :size] = voice[..., :size].to(hear)
                extra = {**extra, "refer_audio": hear}
            return run(given["input"], given["timestep"], **extra)

        model = model.clone()
        model.set_model_unet_function_wrapper(with_voice)
        return (positive, {"samples": latent, "noise_mask": mask, "type": "audio"}, model)


class LufasKeepStart:
    """Puts the real start back in the finished song, because the copy that the AI worked with is a little less clear."""
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"song": ("AUDIO",), "start": ("AUDIO",), "keep": ("FLOAT", {"default": 30, "min": 1, "max": 600, "step": 0.2})}}
    RETURN_TYPES = ("AUDIO",)
    FUNCTION = "put"
    CATEGORY = "lufas"

    def put(self, song, start, keep):
        rate, made = song["sample_rate"], song["waveform"].clone()
        real = stereo(start, rate).to(made)
        end, fade = min(int(keep * rate), real.shape[-1], made.shape[-1]), int(0.25 * rate)
        if end <= fade * 2:
            return (song,)
        # The finished song can have another loudness than the real start.
        same = real[..., :end].pow(2).mean().sqrt() / made[..., :end].pow(2).mean().sqrt().clamp(min=1e-5)
        made *= same.clamp(0.25, 4)
        made *= 1 / max(1.0, float(made.abs().max()))
        down = torch.linspace(1, 0, fade).to(made)
        made[..., :end - fade] = real[..., :end - fade]
        made[..., end - fade:end] = real[..., end - fade:end] * down + made[..., end - fade:end] * (1 - down)
        return ({"waveform": made, "sample_rate": rate},)


NODE_CLASS_MAPPINGS = {"LufasContinueSong": LufasContinueSong, "LufasKeepStart": LufasKeepStart}
