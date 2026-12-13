"""Derived low-frequency stream for the whole-song spectrum display (PBI-OPT-04).

The browser analyses the spectrum at 11,025 Hz, so sending the full 44.1 kHz
stereo source only to resample it locally wastes ~3/4 of the transfer. This
module derives a 16-bit PCM WAV at that rate, keeping up to two channels
because the display averages per-channel power (a mono sum would cancel
antiphase bass), and caches it OUTSIDE the work tree: it is disposable,
rebuilt on demand, and must never enter backups or be mistaken for the
original playback audio.
"""
from __future__ import annotations

import hashlib
import json
import os
import tempfile
import threading
import uuid
from pathlib import Path
from typing import Callable

import numpy as np

SPECTRUM_AUDIO_RATE = 11025  # Must match frontend SPECTRUM_RATE.
SPECTRUM_AUDIO_FORMAT = 'spectrum-stereo-pcm16-v1'
DEFAULT_MAX_ENTRIES = 12

Decoder = Callable[[Path, int], np.ndarray]


class SpectrumSourceChanged(Exception):
    """The source file changed while it was being derived."""


def decode_channels(path: Path, rate: int) -> np.ndarray:
    """Return resampled audio shaped (channels, samples) without downmixing."""
    import librosa  # Heavy import kept off the module import path.

    samples, _ = librosa.load(str(path), sr=rate, mono=False)
    return samples


def spectrum_cache_root(work_dir: Path, configured: str | None) -> Path:
    """Resolve the cache directory, refusing any location inside the work tree."""
    root = Path(configured) if configured else Path(tempfile.gettempdir()) / 'guitarscribe-spectrum-audio'
    work, resolved = Path(work_dir).resolve(), root.resolve()
    if resolved == work or work in resolved.parents:
        raise ValueError('Spectrum cache must stay outside the backed-up work directory')
    return root


def _stat_key(path: Path) -> tuple:
    st = path.stat()
    return (str(path.resolve()), st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns)


class SpectrumAudioCache:
    def __init__(self, root: Path, *, decoder: Decoder = decode_channels, max_entries: int = DEFAULT_MAX_ENTRIES):
        self.root = Path(root)
        self.decoder = decoder
        self.max_entries = max(1, max_entries)
        self._guard = threading.Lock()
        self._locks: dict[str, threading.Lock] = {}

    def _key(self, stat_key: tuple) -> str:
        identity = json.dumps([SPECTRUM_AUDIO_FORMAT, SPECTRUM_AUDIO_RATE, *stat_key])
        return hashlib.sha256(identity.encode()).hexdigest()

    def _lock_for(self, key: str) -> threading.Lock:
        with self._guard:
            return self._locks.setdefault(key, threading.Lock())

    def derive(self, source: Path) -> Path:
        before = _stat_key(source)
        key = self._key(before)
        target = self.root / f'{key}.wav'
        with self._lock_for(key):
            if target.is_file():
                os.utime(target)  # Mark as recently used for pruning.
                return target
            self.root.mkdir(parents=True, exist_ok=True)
            temporary = self.root / f'.{key}.{uuid.uuid4().hex}.tmp'
            try:
                samples = np.atleast_2d(np.asarray(self.decoder(source, SPECTRUM_AUDIO_RATE), dtype=np.float32))
                if samples.ndim != 2 or samples.size == 0:
                    raise ValueError('Spectrum decoder must return non-empty (channels, samples) audio')
                samples = samples[:2]  # Same channel limit as the browser spectrum.
                if _stat_key(source) != before:
                    raise SpectrumSourceChanged('Source audio changed while deriving the spectrum stream')
                import soundfile as sf

                sf.write(temporary, np.clip(samples.T, -1.0, 1.0), SPECTRUM_AUDIO_RATE,
                         subtype='PCM_16', format='WAV')
                os.replace(temporary, target)
            finally:
                temporary.unlink(missing_ok=True)
        self._prune(keep=target)
        return target

    def _prune(self, keep: Path) -> None:
        with self._guard:
            entries = sorted((p for p in self.root.glob('*.wav') if p != keep),
                             key=lambda p: p.stat().st_mtime_ns, reverse=True)
            for stale in entries[self.max_entries - 1:]:
                stale.unlink(missing_ok=True)
