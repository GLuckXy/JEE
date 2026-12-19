package com.aiinterview.formal.service;

import com.aiinterview.formal.domain.SpeechRhythm;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Performs a small, local voice-activity analysis on browser-produced PCM WAV.
 * It intentionally keeps its output explainable and never makes judgments about
 * tone, emotion, identity, or mental state.
 */
public final class SpeechRhythmAnalyzer {
    private static final int FRAME_MILLIS = 20;
    private static final int LONG_PAUSE_MILLIS = 1_500;
    private static final int BRIDGED_GAP_MILLIS = 180;
    private static final Pattern FILLERS = Pattern.compile("嗯+|呃+|唔+|(?<![\\p{L}\\p{N}])(?:额+|啊+|那个)(?![\\p{L}\\p{N}])");

    public SpeechRhythm analyze(byte[] audio, String mediaType, long questionShownAt, long recordingStartedAt,
                                String transcript) {
        Wav wav = readWav(audio, mediaType);
        if (wav == null || wav.samples.length == 0) {
            return SpeechRhythm.unavailable();
        }
        int samplesPerFrame = Math.max(1, wav.sampleRate / 1_000 * FRAME_MILLIS);
        int frameCount = (wav.samples.length + samplesPerFrame - 1) / samplesPerFrame;
        boolean[] voiced = new boolean[frameCount];
        double[] energy = new double[frameCount];
        for (int frame = 0; frame < frameCount; frame++) {
            int from = frame * samplesPerFrame;
            int to = Math.min(wav.samples.length, from + samplesPerFrame);
            long sum = 0;
            for (int sample = from; sample < to; sample++) {
                long value = wav.samples[sample];
                sum += value * value;
            }
            energy[frame] = Math.sqrt(sum / (double) Math.max(1, to - from));
        }
        double floor = percentile(energy, 0.20);
        double threshold = Math.max(500, Math.min(4_000, floor * 3.2 + 180));
        for (int frame = 0; frame < frameCount; frame++) {
            voiced[frame] = energy[frame] >= threshold;
        }
        bridgeBriefQuietGaps(voiced, Math.max(1, BRIDGED_GAP_MILLIS / FRAME_MILLIS));

        long recordingMs = millis(wav.samples.length, wav.sampleRate);
        int firstVoice = firstVoicedFrame(voiced);
        if (firstVoice < 0) {
            return new SpeechRhythm(true, -1, recordingMs, 0, recordingMs, List.of(), fillers(transcript), 0,
                    "录音中没有检测到稳定的人声。请检查麦克风、音量和环境后重新作答。", List.of());
        }

        long effectiveSpeechMs = 0;
        for (int frame = 0; frame < frameCount; frame++) {
            if (voiced[frame]) {
                effectiveSpeechMs += frameDuration(frame, samplesPerFrame, wav.samples.length, wav.sampleRate);
            }
        }
        long silenceMs = Math.max(0, recordingMs - effectiveSpeechMs);
        List<SpeechRhythm.Pause> pauses = pauses(voiced, samplesPerFrame, wav.samples.length, wav.sampleRate);
        long beforeRecording = questionShownAt > 0 && recordingStartedAt >= questionShownAt
                ? recordingStartedAt - questionShownAt : 0;
        long questionToSpeechMs = beforeRecording + frameStart(firstVoice, samplesPerFrame, wav.sampleRate);
        int fillerCount = fillers(transcript);
        int score = score(questionToSpeechMs - beforeRecording, recordingMs, effectiveSpeechMs, pauses, fillerCount);
        return new SpeechRhythm(true, questionToSpeechMs, recordingMs, effectiveSpeechMs, silenceMs, pauses,
                fillerCount, score, advice(questionToSpeechMs - beforeRecording, recordingMs, effectiveSpeechMs, pauses, fillerCount), List.of());
    }

    private List<SpeechRhythm.Pause> pauses(boolean[] voiced, int samplesPerFrame, int totalSamples, int sampleRate) {
        List<SpeechRhythm.Pause> pauses = new ArrayList<>();
        boolean sawSpeech = false;
        int quietStart = -1;
        for (int frame = 0; frame < voiced.length; frame++) {
            if (voiced[frame]) {
                if (quietStart >= 0 && sawSpeech) {
                    long start = frameStart(quietStart, samplesPerFrame, sampleRate);
                    long end = frameStart(frame, samplesPerFrame, sampleRate);
                    if (end - start >= LONG_PAUSE_MILLIS) {
                        pauses.add(new SpeechRhythm.Pause(start, end));
                    }
                }
                quietStart = -1;
                sawSpeech = true;
            } else if (sawSpeech && quietStart < 0) {
                quietStart = frame;
            }
        }
        return List.copyOf(pauses);
    }

    private void bridgeBriefQuietGaps(boolean[] voiced, int maxFrames) {
        int index = 0;
        while (index < voiced.length) {
            if (voiced[index]) {
                index++;
                continue;
            }
            int from = index;
            while (index < voiced.length && !voiced[index]) index++;
            if (from > 0 && index < voiced.length && index - from <= maxFrames) {
                Arrays.fill(voiced, from, index, true);
            }
        }
    }

    private int score(long questionToSpeechMs, long recordingMs, long effectiveSpeechMs,
                      List<SpeechRhythm.Pause> pauses, int fillerCount) {
        int result = 100;
        if (questionToSpeechMs > 15_000) {
            result -= Math.min(25, 8 + (int) ((questionToSpeechMs - 15_000) / 5_000) * 5);
        }
        double speakingRatio = recordingMs == 0 ? 0 : effectiveSpeechMs / (double) recordingMs;
        if (speakingRatio < 0.35) result -= 18;
        else if (speakingRatio < 0.50) result -= 8;
        for (SpeechRhythm.Pause pause : pauses) {
            result -= Math.min(12, 5 + (int) (pause.durationMs() - LONG_PAUSE_MILLIS) / 1_000 * 3);
        }
        result -= Math.min(15, fillerCount * 2);
        return Math.max(0, Math.min(100, result));
    }

    private String advice(long questionToSpeechMs, long recordingMs, long effectiveSpeechMs,
                          List<SpeechRhythm.Pause> pauses, int fillerCount) {
        List<String> advice = new ArrayList<>();
        if (questionToSpeechMs > 15_000) {
            advice.add("题目出现到开始有效表达用时较长，可先用“结论—依据—细节”快速起句，再逐步展开。");
        }
        if (!pauses.isEmpty()) {
            advice.add("回答中出现 " + pauses.size() + " 处超过 1.5 秒的长停顿，可把技术方案预先拆成两到三个要点后连续表达。");
        }
        if (fillerCount >= 3) {
            advice.add("转写中出现 " + fillerCount + " 次填充表达，停顿时可改用短暂静默整理思路。");
        }
        if (recordingMs > 0 && effectiveSpeechMs / (double) recordingMs < 0.5) {
            advice.add("有效表达占比较低，建议先给结论，再补充证据和结果，减少反复组织语言的空档。");
        }
        if (advice.isEmpty()) {
            advice.add("本题表达节奏较稳定。下一步可在不增加语速的前提下，练习用更清晰的层次承接追问。");
        }
        return String.join(" ", advice);
    }

    private int fillers(String transcript) {
        if (transcript == null || transcript.isBlank()) return 0;
        Matcher matcher = FILLERS.matcher(transcript);
        int count = 0;
        while (matcher.find()) count++;
        return count;
    }

    private int firstVoicedFrame(boolean[] voiced) {
        for (int index = 0; index < voiced.length; index++) if (voiced[index]) return index;
        return -1;
    }

    private static long frameStart(int frame, int samplesPerFrame, int sampleRate) {
        return millis((long) frame * samplesPerFrame, sampleRate);
    }

    private static long frameDuration(int frame, int samplesPerFrame, int totalSamples, int sampleRate) {
        int from = frame * samplesPerFrame;
        return millis(Math.min(samplesPerFrame, Math.max(0, totalSamples - from)), sampleRate);
    }

    private static long millis(long samples, int sampleRate) {
        return Math.round(samples * 1_000.0 / sampleRate);
    }

    private static double percentile(double[] input, double percentile) {
        List<Double> sorted = new ArrayList<>(input.length);
        for (double value : input) sorted.add(value);
        Collections.sort(sorted);
        int index = Math.min(sorted.size() - 1, Math.max(0, (int) Math.floor((sorted.size() - 1) * percentile)));
        return sorted.get(index);
    }

    private Wav readWav(byte[] audio, String mediaType) {
        if (audio == null || audio.length < 44 || mediaType == null
                || !(mediaType.equals("audio/wav") || mediaType.equals("audio/x-wav"))
                || !ascii(audio, 0, "RIFF") || !ascii(audio, 8, "WAVE")) {
            return null;
        }
        ByteBuffer data = ByteBuffer.wrap(audio).order(ByteOrder.LITTLE_ENDIAN);
        int format = -1;
        int channels = -1;
        int sampleRate = -1;
        int bits = -1;
        int pcmOffset = -1;
        int pcmLength = -1;
        int offset = 12;
        while (offset + 8 <= audio.length) {
            int size = (int) Integer.toUnsignedLong(data.getInt(offset + 4));
            long end = (long) offset + 8 + size;
            if (end > audio.length) return null;
            if (ascii(audio, offset, "fmt ") && size >= 16) {
                format = Short.toUnsignedInt(data.getShort(offset + 8));
                channels = Short.toUnsignedInt(data.getShort(offset + 10));
                sampleRate = data.getInt(offset + 12);
                bits = Short.toUnsignedInt(data.getShort(offset + 22));
            } else if (ascii(audio, offset, "data")) {
                pcmOffset = offset + 8;
                pcmLength = size;
            }
            offset = (int) end + (size & 1);
        }
        if (format != 1 || channels != 1 || sampleRate <= 0 || bits != 16 || pcmOffset < 0 || pcmLength <= 1
                || pcmLength % 2 != 0) {
            return null;
        }
        short[] samples = new short[pcmLength / 2];
        for (int index = 0; index < samples.length; index++) samples[index] = data.getShort(pcmOffset + index * 2);
        return new Wav(sampleRate, samples);
    }

    private static boolean ascii(byte[] input, int offset, String value) {
        return offset >= 0 && offset + value.length() <= input.length
                && value.equals(new String(input, offset, value.length(), StandardCharsets.US_ASCII));
    }

    private record Wav(int sampleRate, short[] samples) {}
}
