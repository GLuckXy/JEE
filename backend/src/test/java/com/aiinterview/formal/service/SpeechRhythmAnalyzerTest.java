package com.aiinterview.formal.service;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class SpeechRhythmAnalyzerTest {
    private final SpeechRhythmAnalyzer analyzer = new SpeechRhythmAnalyzer();

    @Test
    void measuresSpeechStartLongPausesAndTranscriptFillersFromPcmWav() {
        byte[] recording = wav(segment(1_000, (short) 0), segment(1_200, (short) 6_000),
                segment(1_800, (short) 0), segment(1_000, (short) 6_000));

        var rhythm = analyzer.analyze(recording, "audio/wav", 1_000, 2_000, "嗯，我先说明方案。呃，然后补充结果。那个部分由我负责。");

        assertThat(rhythm.available()).isTrue();
        assertThat(rhythm.questionToSpeechMs()).isBetween(1_950L, 2_050L);
        assertThat(rhythm.recordingMs()).isEqualTo(5_000L);
        assertThat(rhythm.effectiveSpeechMs()).isBetween(2_150L, 2_250L);
        assertThat(rhythm.longPauses()).hasSize(1);
        assertThat(rhythm.longPauses().getFirst().startMs()).isBetween(2_150L, 2_250L);
        assertThat(rhythm.longPauses().getFirst().endMs()).isBetween(3_950L, 4_050L);
        assertThat(rhythm.fillerCount()).isEqualTo(2);
        var later = analyzer.analyze(recording,"audio/wav",1_000,26_000,"金额、余额、限额。嗯，额。");
        assertThat(later.fillerCount()).isEqualTo(2);
        assertThat(later.score()).isEqualTo(rhythm.score());
        assertThat(rhythm.score()).isLessThan(100);
        assertThat(rhythm.suggestion()).contains("长停顿");
    }

    @Test
    void keepsContentScoringAvailableWhenAudioCannotBeMeasured() {
        var rhythm = analyzer.analyze(new byte[] {1, 2, 3}, "audio/wav", 0, 0, "正常回答文本");

        assertThat(rhythm.available()).isFalse();
        assertThat(rhythm.suggestion()).contains("不影响原有内容评分");
    }

    private static short[] segment(int millis, short value) {
        short[] samples = new short[millis * 16];
        java.util.Arrays.fill(samples, value);
        return samples;
    }

    private static byte[] wav(short[]... segments) {
        int samples = java.util.Arrays.stream(segments).mapToInt(segment -> segment.length).sum();
        ByteBuffer output = ByteBuffer.allocate(44 + samples * 2).order(ByteOrder.LITTLE_ENDIAN);
        text(output, "RIFF");
        output.putInt(36 + samples * 2);
        text(output, "WAVE");
        text(output, "fmt ");
        output.putInt(16);
        output.putShort((short) 1);
        output.putShort((short) 1);
        output.putInt(16_000);
        output.putInt(32_000);
        output.putShort((short) 2);
        output.putShort((short) 16);
        text(output, "data");
        output.putInt(samples * 2);
        for (short[] segment : segments) for (short sample : segment) output.putShort(sample);
        return output.array();
    }

    private static void text(ByteBuffer target, String value) {
        target.put(value.getBytes(StandardCharsets.US_ASCII));
    }
}
