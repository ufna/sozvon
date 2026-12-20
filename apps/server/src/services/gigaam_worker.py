"""Decode a quota-limited recording locally with the installed GigaAM model."""
import json
import subprocess
import sys
import tempfile
import wave
from pathlib import Path

import gigaam
import numpy as np
import torch

RATE = 16000
MODEL = "multilingual_large_ctc"


def chunks(audio):
    # GigaAM short-form input must fit in 25 seconds. Prefer a quiet boundary
    # inside the last six seconds of each window to avoid cutting a word.
    window = 23 * RATE * 2
    buffered = b""
    offset = 0
    while True:
        buffered += audio.read(window - len(buffered))
        if not buffered:
            return
        end = len(buffered)
        if end == window:
            block = RATE // 20
            tail = np.frombuffer(buffered, dtype="<i2")[-6 * RATE:].astype(np.float32)
            power = np.mean(tail.reshape(-1, block) ** 2, axis=1)
            quiet = np.convolve(power, np.ones(3), mode="valid").argmin()
            end = 2 * (17 * RATE + (int(quiet) + 1) * block + block // 2)
        yield offset // (2 * RATE), buffered[:end]
        buffered = buffered[end:]
        offset += end


def transcribe(file, seconds):
    cache = Path.home() / ".cache" / "gigaam"
    if not (cache / (MODEL + ".ckpt")).is_file():
        raise FileNotFoundError("Install the GigaAM checkpoint before starting the pilot")
    model = gigaam.load_model(MODEL, device="cuda" if torch.cuda.is_available() else "cpu",
                              download_root=str(cache))
    command = ["ffmpeg", "-nostdin", "-v", "error", "-i", file, "-t", str(seconds),
               "-vn", "-ac", "1", "-ar", str(RATE), "-f", "s16le", "pipe:1"]
    rows = []
    with tempfile.TemporaryDirectory(prefix="sozvon-speech-") as directory:
        path = str(Path(directory) / "chunk.wav")
        with subprocess.Popen(command, stdout=subprocess.PIPE) as decoder:
            for at, pcm in chunks(decoder.stdout):
                if len(pcm) < RATE // 2 or not any(pcm):
                    continue
                with wave.open(path, "wb") as out:
                    out.setparams((1, 2, RATE, 0, "NONE", ""))
                    out.writeframes(pcm)
                text = model.transcribe(path).text.strip()
                if text:
                    rows.append({"at": at, "text": text})
            if decoder.wait():
                raise RuntimeError("Audio decoding failed")
    return rows


if __name__ == "__main__":
    print(json.dumps(transcribe(sys.argv[1], float(sys.argv[2])), ensure_ascii=False))
