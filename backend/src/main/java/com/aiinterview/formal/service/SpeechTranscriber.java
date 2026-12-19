package com.aiinterview.formal.service;

import com.aiinterview.common.Transcription;

public interface SpeechTranscriber {
    boolean available();

    Transcription transcribe(byte[] audio, String mediaType);
}
