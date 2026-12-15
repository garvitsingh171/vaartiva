"""Debounce SFU active-speaker metadata without subscribing to human audio."""

import re

Speaker = tuple[str, str, str]  # API-issued identity, participant SID, microphone SID


class BargeInDetector:
    def __init__(self, activation_seconds: float, silence_seconds: float):
        self.activation, self.silence = activation_seconds, silence_seconds
        self.current: Speaker | None = None
        self.started = 0.0
        self.last_active = float("-inf")
        self.consumed = False
        self.active = False

    def observe(self, speakers: tuple[Speaker, ...], now: float) -> Speaker | None:
        humans = [s for s in speakers if re.fullmatch(r"r_[0-9a-f-]{36}", s[0])]
        if len(humans) != 1:
            self.active = False
            if now - self.last_active >= self.silence:
                self.current, self.consumed = None, False
            return None
        speaker = humans[0]
        if self.current != speaker or now - self.last_active >= self.silence:
            self.current, self.started, self.consumed = speaker, now, False
        elif not self.active:
            self.started = now
        self.active = True
        self.last_active = now
        if not self.consumed and now - self.started >= self.activation:
            self.consumed = True
            return speaker
        return None
