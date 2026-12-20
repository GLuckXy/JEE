package com.aiinterview.content.service;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.util.Map;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Component;

@Component
public class QuestionExplanations {
    public record Explanation(String principle, String example, String pitfall, String practice) {}

    private final Map<String, Explanation> entries;

    /** 启动时加载两套题库共用的逐题解析。 */
    public QuestionExplanations(ObjectMapper json) throws IOException {
        try (var stream = new ClassPathResource("teaching/question-explanations.json").getInputStream()) {
            entries = json.readValue(stream, new TypeReference<Map<String, Explanation>>() {});
        }
    }

    /** 按作答时的完整题干匹配，避免同名改题后展示不相符的解析。 */
    public Explanation find(String prompt) {
        return entries.get(prompt);
    }
}
