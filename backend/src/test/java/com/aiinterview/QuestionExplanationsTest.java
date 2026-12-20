package com.aiinterview;

import com.aiinterview.content.service.QuestionExplanations;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.HashSet;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class QuestionExplanationsTest {
    /** 验证两套题库的全部题干都有完整解析，改写后的陌生题干不会误匹配。 */
    @Test void coversBothBanksByExactPrompt() throws Exception {
        var json = new ObjectMapper();
        var explanations = new QuestionExplanations(json);
        var prompts = new HashSet<String>();
        try (var core = getClass().getResourceAsStream("/teaching/four-role-core-bank.json");
             var samples = getClass().getResourceAsStream("/teaching/content-samples.json")) {
            for (var question : json.readTree(core).required("核心题目")) {
                prompts.add(question.required("题目").asText());
            }
            for (var job : json.readTree(samples).required("jobs")) {
                for (var category : job.required("categories")) {
                    for (var question : category.required("questions")) {
                        prompts.add(question.required("content").asText());
                    }
                }
            }
        }
        // 48 道核心题与 46 道教学题共享 24 个题干。
        assertThat(prompts).hasSize(70);
        for (var prompt : prompts) {
            var item = explanations.find(prompt);
            assertThat(item).as(prompt).isNotNull();
            assertThat(item.principle()).isNotBlank();
            assertThat(item.example()).isNotBlank();
            assertThat(item.pitfall()).isNotBlank();
            assertThat(item.practice()).isNotBlank();
        }
        assertThat(explanations.find("管理员改写的题干")).isNull();
    }
}
