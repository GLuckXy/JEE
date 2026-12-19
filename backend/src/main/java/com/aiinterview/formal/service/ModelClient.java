package com.aiinterview.formal.service;

import com.fasterxml.jackson.databind.JsonNode;

public interface ModelClient {
    default boolean available() { return true; }
    default String modelName() { return "unspecified"; }
    JsonNode completeJson(String systemPrompt, JsonNode input);

    final class Unavailable extends RuntimeException {
        public Unavailable(String message) {
            super(message);
        }
    }
}
