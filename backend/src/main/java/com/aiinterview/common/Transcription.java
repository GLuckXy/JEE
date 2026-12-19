package com.aiinterview.common;

import java.util.List;

/** Final sentences in transcript line order. Missing timings never prevent transcription. */
public record Transcription(String text, List<Timing> timings) {
    public record Timing(long startMs, long endMs) {}

    public Transcription {
        text = text.strip();
        timings = timings == null || timings.size() != text.lines().count() ? List.of() : List.copyOf(timings);
    }

    public Transcription(String text) {
        this(text, List.of());
    }
}
