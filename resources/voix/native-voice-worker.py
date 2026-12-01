"""Pinned resident faster-whisper small int8 / Kokoro-82M worker.

No network, no audio files written by the app, no transcript logs.
All audio and text stay in RAM and travel only over the authenticated local
server's stdin/stdout protocol.
"""
import sys, os, json, base64, time, socket, logging, io, wave
from pathlib import Path

sys.stdin.reconfigure(encoding="utf-8", errors="strict")
sys.stdout.reconfigure(encoding="utf-8", errors="strict")
sys.path.insert(0, sys.argv[1])
# Keep the returned handle alive: dropping it removes the DLL search directory.
DLL_DIR = None
if sys.platform == "win32":
    DLL_DIR = os.add_dll_directory(sys.argv[1])
logging.disable(logging.CRITICAL)


def no_network(*args, **kwargs):
    raise RuntimeError("network-disabled")


socket.socket.connect = no_network
# One process per role: STT and TTS never block each other (barge-in, prefetch).
ROLE = os.environ.get("ALEXA_VOICE_ROLE", "both")
if ROLE not in ("stt", "tts", "both"):
    raise RuntimeError("configuration:role")
STT_THREADS = int(os.environ.get("ALEXA_STT_THREADS", "2"))
if not 1 <= STT_THREADS <= 16:
    raise RuntimeError("configuration:threads")
# 0 = ONNX Runtime default (every physical core); the server passes its budget.
TTS_THREADS = int(os.environ.get("ALEXA_TTS_THREADS") or "0")
if not 0 <= TTS_THREADS <= 16:
    raise RuntimeError("configuration:threads")
os.environ["OMP_NUM_THREADS"] = str(TTS_THREADS if ROLE == "tts" and TTS_THREADS else STT_THREADS)

import numpy as np
from importlib.metadata import version

if ROLE != "tts" and version("faster-whisper") != "1.2.1":
    raise RuntimeError("runtime:faster-whisper")
if ROLE != "stt" and version("kokoro-onnx") != "0.6.1":
    raise RuntimeError("runtime:kokoro-onnx")

assets = Path(sys.argv[2]).resolve()
whisper_path = Path(os.environ.get("ALEXA_VOICE_STT_MODEL", assets / "faster-whisper-small"))
if not whisper_path.is_absolute():
    whisper_path = assets / whisper_path
if not whisper_path.is_dir() or not (whisper_path / "model.bin").is_file():
    raise RuntimeError("assets:stt")

kokoro_path = Path(os.environ.get("ALEXA_KOKORO_MODEL", assets / "kokoro-v1.0.fp16.onnx"))
voices_path = Path(os.environ.get("ALEXA_KOKORO_VOICES", assets / "voices-v1.0.bin"))
if not kokoro_path.is_absolute():
    kokoro_path = assets / kokoro_path
if not voices_path.is_absolute():
    voices_path = assets / voices_path
if not kokoro_path.is_file() or not voices_path.is_file():
    raise RuntimeError("assets:tts")

TTS_VOICE = os.environ.get("ALEXA_TTS_VOICE", "ff_siwis")
TTS_LANG = os.environ.get("ALEXA_TTS_LANG", "fr-fr")
HEALTH = os.environ.get("ALEXA_VOICE_HEALTH", "1") == "1"

# The directory is pinned locally; local_files_only forbids any Hub download.
whisper = None
kokoro = None
if ROLE != "tts":
    from faster_whisper import WhisperModel

    whisper = WhisperModel(
        str(whisper_path),
        device="cpu",
        compute_type="int8",
        cpu_threads=STT_THREADS,
        num_workers=1,
        local_files_only=True,
    )
if ROLE != "stt":
    import onnxruntime
    from kokoro_onnx import Kokoro
    from kokoro_onnx.session import resolve_providers

    options = onnxruntime.SessionOptions()
    options.intra_op_num_threads = TTS_THREADS
    session = onnxruntime.InferenceSession(str(kokoro_path), options, providers=resolve_providers())
    kokoro = Kokoro.from_session(session, str(voices_path))

FR_PROMPT = (
    "Alexa. Prochain patient. Dernière séance. Agenda. Ordonnance. "
    "Sertraline. Fluoxétine. Milligrammes. Anxiety. Insomnie. "
)
AR_PROMPT = "أليكسا. المريض القادم. آخر جلسة. برنامج اليوم. الدواء."


# Same loudness for every sentence: -18 dBFS RMS, peaks rounded above the knee and never past -1 dBFS.
TARGET_RMS = 10 ** (-18 / 20)
CEILING = 10 ** (-1 / 20)
KNEE = 0.6


def normalize_pcm(samples: np.ndarray) -> np.ndarray:
    audio = np.asarray(samples, dtype=np.float32)
    if audio.size == 0:
        return audio
    rms = float(np.sqrt(np.mean(np.square(audio, dtype=np.float64))))
    if rms <= 1e-4:  # silence: amplifying it would only raise noise
        return audio
    audio = audio * np.float32(TARGET_RMS / rms)
    level = np.abs(audio)
    over = level > KNEE
    audio[over] = np.sign(audio[over]) * (KNEE + (CEILING - KNEE) * np.tanh((level[over] - KNEE) / (CEILING - KNEE)))
    return audio


def wav_base64(samples: np.ndarray, rate: int) -> str:
    audio = normalize_pcm(samples)
    pcm = (audio * 32767.0).astype("<i2").tobytes()
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(rate)
        wav.writeframes(pcm)
    return base64.b64encode(buf.getvalue()).decode("ascii")


def synth(text: str, langue: str):
    if kokoro is None:
        raise ValueError("role")
    if langue != "fr":
        raise ValueError("langue-non-supportee")
    if not text.strip() or len(text) > 2000:
        raise ValueError("volume")
    samples, rate = kokoro.create(text, voice=TTS_VOICE, speed=1.0, lang=TTS_LANG)
    return wav_base64(samples, rate), rate


def stt_from_samples(samples: np.ndarray, langue: str):
    if whisper is None:
        raise ValueError("role")
    if samples.size == 0 or samples.size > 960_000:
        raise ValueError("volume")
    rms = float(np.sqrt(np.mean(samples * samples)))
    if rms < 0.004:
        raise ValueError("silence")
    language = "ar" if langue == "ar" else "fr"
    segments, info = whisper.transcribe(
        samples,
        language=language,
        task="transcribe",
        beam_size=1,
        best_of=1,
        temperature=0.0,
        condition_on_previous_text=False,
        vad_filter=False,
        without_timestamps=True,
        initial_prompt=AR_PROMPT if language == "ar" else FR_PROMPT,
    )
    segments = list(segments)
    text = "".join(segment.text for segment in segments).strip()
    # The old 0.40 average-probability gate discarded usable quiet speech.
    # Only empty output, or a segment set that is entirely non-speech, is a
    # confidence failure.
    if not text or all(float(segment.no_speech_prob) > 0.85 for segment in segments):
        raise ValueError("confiance")
    return text


def health() -> None:
    if not HEALTH:
        return
    if ROLE == "tts":
        audio, rate = synth("Bonjour. La voix locale est prête.", "fr")
        if len(audio) < 44 or rate != 24000:
            raise RuntimeError("health:tts")
        return
    health_path = assets.parent / "health" / "fr-bonjour.wav"
    if not health_path.is_file():
        raise RuntimeError("assets:health")
    with wave.open(str(health_path), "rb") as wav:
        if wav.getframerate() != 16000 or wav.getnchannels() != 1 or wav.getsampwidth() != 2:
            raise RuntimeError("assets:health")
        raw = wav.readframes(wav.getnframes())
    samples = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
    text = stt_from_samples(samples, "fr")
    if "bonjour" not in text.lower():
        raise RuntimeError("health:stt")
    if ROLE == "stt":
        return
    audio, rate = synth("Bonjour. La voix locale est prête.", "fr")
    if len(audio) < 44 or rate != 24000:
        raise RuntimeError("health:tts")


try:
    health()
    sys.stdout.write(
        json.dumps(
            {
                "ready": True,
                "role": ROLE,
                "stt": "faster-whisper-small-int8",
                "tts": "kokoro-82m-v1.0-ff_siwis",
                "voice": TTS_VOICE,
                "sampleRate": 24000,
            },
            ensure_ascii=True,
        )
        + "\n"
    )
    sys.stdout.flush()
except Exception as exc:
    sys.stdout.write(
        json.dumps({"ready": False, "error": str(exc) if isinstance(exc, ValueError) else "health"}, ensure_ascii=True)
        + "\n"
    )
    sys.stdout.flush()
    raise SystemExit(1)

for line in sys.stdin:
    if len(line) > 1_300_000:
        break
    req = None
    try:
        req = json.loads(line)
        result = {k: req[k] for k in ("id", "runId", "utteranceId")}
        start = time.monotonic()
        if req["action"] == "stt":
            raw = base64.b64decode(req["pcmBase64"], validate=True)
            if len(raw) == 0 or len(raw) > 960_000 or len(raw) % 2 or req["sampleRate"] != 16000:
                raise ValueError("volume")
            samples = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
            text = stt_from_samples(samples, req.get("langue", "fr"))
            result.update(texte=text, model="faster-whisper-small-int8")
        elif req["action"] == "tts":
            audio, rate = synth(req["texte"], req.get("langue", "fr"))
            result.update(audioBase64=audio, mimeType="audio/wav", sampleRate=rate, model="kokoro-82m-v1.0-ff_siwis")
        elif req["action"] == "health":
            health()
            result.update(ok=True, model="local", durationMs=(time.monotonic() - start) * 1000)
        elif req["action"] == "stop":
            result.update(ok=True, stopped=True)
            sys.stdout.write(json.dumps(result, ensure_ascii=True) + "\n")
            sys.stdout.flush()
            break
        else:
            raise ValueError("action")
        result.update(ok=True, durationMs=(time.monotonic() - start) * 1000)
    except Exception as exc:
        if req is None:
            break
        result = {k: req[k] for k in ("id", "runId", "utteranceId")}
        result.update(ok=False, code=str(exc) if isinstance(exc, ValueError) else "runtime")
    sys.stdout.write(json.dumps(result, ensure_ascii=True) + "\n")
    sys.stdout.flush()
    req = result = raw = samples = None
    line = ""
