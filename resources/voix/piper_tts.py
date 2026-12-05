"""Piper (VITS) French speech for the native voice worker — WP-G1.

Dedicated phonemizer path (VOICE_ARCHITECTURE, plan D1): espeak-ng « fr-fr » through `phonemizer`, punctuation and stress
kept, NO Kokoro tokenizer and its vocabulary filter in between. Every phoneme is looked up in the voice's own
`phoneme_id_map`; a phoneme missing from it is COUNTED, never silently dropped, so a benchmark can require zero.
No network, nothing written to disk: audio stays in RAM.
"""
import json
import unicodedata
from pathlib import Path

import numpy as np


class PiperVoice:
    def __init__(self, model_path: Path, threads: int = 0):
        import onnxruntime
        import espeakng_loader
        from phonemizer.backend import EspeakBackend
        from phonemizer.backend.espeak.wrapper import EspeakWrapper

        # The packaged espeak-ng (same as Kokoro's), never a system install.
        EspeakWrapper.set_library(espeakng_loader.get_library_path())
        EspeakWrapper.set_data_path(espeakng_loader.get_data_path())

        config = json.loads(Path(str(model_path) + ".json").read_text(encoding="utf-8"))
        self.ids = config["phoneme_id_map"]
        self.rate = int(config["audio"]["sample_rate"])
        inference = config.get("inference", {})
        self.scales = np.array([inference.get("noise_scale", 0.667), inference.get("length_scale", 1.0), inference.get("noise_w", 0.8)], dtype=np.float32)
        language = config.get("espeak", {}).get("voice", "fr-fr")
        if language not in EspeakBackend.supported_languages():
            language = "fr-fr"
        self.backend = EspeakBackend(language, preserve_punctuation=True, with_stress=True, language_switch="remove-flags")
        options = onnxruntime.SessionOptions()
        options.intra_op_num_threads = threads
        self.session = onnxruntime.InferenceSession(str(model_path), options, providers=["CPUExecutionProvider"])
        self.unmapped: dict[str, int] = {}

    def phonemes(self, text: str) -> str:
        # French quotes and typographic apostrophes are punctuation the voice knows in their plain form.
        text = text.replace("«", '"').replace("»", '"').replace("’", "'").replace(" ", " ").replace(" ", " ")
        # NFC: espeak may return decomposed marks; the id map keys are composed code points.
        return unicodedata.normalize("NFC", self.backend.phonemize([text], strip=True, njobs=1)[0])

    def phoneme_ids(self, text: str) -> list[int]:
        """BOS, then each phoneme followed by the pad, then EOS — Piper's training layout."""
        pad = self.ids["_"]
        ids = list(self.ids["^"]) + list(pad)
        for ch in self.phonemes(text):
            mapped = self.ids.get(ch)
            if mapped is None:
                self.unmapped[ch] = self.unmapped.get(ch, 0) + 1
                continue
            ids += mapped + pad
        return ids + list(self.ids["$"])

    def synth(self, text: str, length_scale: float | None = None) -> tuple[np.ndarray, int]:
        ids = self.phoneme_ids(text)
        scales = self.scales.copy()
        if length_scale is not None:
            scales[1] = length_scale
        audio = self.session.run(None, {"input": np.array([ids], dtype=np.int64), "input_lengths": np.array([len(ids)], dtype=np.int64), "scales": scales})[0]
        return np.asarray(audio, dtype=np.float32).squeeze(), self.rate
