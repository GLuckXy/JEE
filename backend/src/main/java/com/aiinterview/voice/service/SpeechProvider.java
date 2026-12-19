package com.aiinterview.voice.service;

import org.springframework.core.io.Resource;
import com.aiinterview.common.Transcription;

public interface SpeechProvider {
    boolean asrConfigured();
    boolean ttsConfigured();
    String transcribe(Resource audio, String mediaType);
    default Transcription transcribeRecording(Resource audio, String mediaType) {
        return new Transcription(transcribe(audio, mediaType));
    }
    default String transcribeForUser(String owner, Resource audio, String mediaType) {
        return transcribe(audio, mediaType);
    }
    byte[] speak(String text);
    /** Providers without voice-profile support retain their existing default voice. */
    default byte[] speak(String text, String voice, int speechRate) {
        return speak(text);
    }
}
