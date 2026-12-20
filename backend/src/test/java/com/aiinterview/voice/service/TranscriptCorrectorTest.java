package com.aiinterview.voice.service;

import com.aiinterview.formal.service.ModelClient;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class TranscriptCorrectorTest {
    private final ObjectMapper json = new ObjectMapper();

    @Test
    void localRulesUseQuestionWithoutRewritingClaims() {
        var corrector = new TranscriptCorrector((prompt, input) -> {
            throw new AssertionError("不应调用模型");
        }, json, false);
        String raw = "瑞迪斯是关系型数据库，我用阿迪比和诶欧艾弗。";
        var result = corrector.correct(raw, "Redis 如何保存数据？");
        assertThat(result.rawText()).isEqualTo(raw);
        assertThat(result.text()).isEqualTo("Redis是关系型数据库，我用RDB和AOF。");
        assertThat(corrector.correct(raw, "项目介绍").text()).contains("阿迪比");
        assertThat(corrector.correct("React 和 Redis", "前端").text()).isEqualTo("React 和 Redis");
    }

    @Test
    void modelCanOnlySelectExistingOccurrences() {
        var corrector = new TranscriptCorrector((prompt, input) -> {
            assertThat(input.path("question").asText()).isEqualTo("介绍你的项目");
            assertThat(input.at("/candidates/1/term").asText()).isEqualTo("RDB");
            var response = json.createObjectNode().put("text", "补充新的知识点");
            response.putArray("accepted").add(1).add(1);
            return response;
        }, json, true);
        assertThat(corrector.correct("阿迪比说我用阿迪比做快照", "介绍你的项目").text())
                .isEqualTo("阿迪比说我用RDB做快照");
    }

    @Test
    void invalidResponseOrOutageKeepsLocalCorrections() {
        ModelClient invalid = (prompt, input) -> {
            var response = json.createObjectNode();
            response.putArray("accepted").add(0).add(99);
            return response;
        };
        ModelClient offline = (prompt, input) -> { throw new ModelClient.Unavailable("timeout"); };
        for (var model : java.util.List.of(invalid, offline)) {
            var corrector = new TranscriptCorrector(model, json, true);
            assertThat(corrector.correct("瑞迪斯和阿迪比", "介绍项目").text()).isEqualTo("Redis和阿迪比");
        }
    }
}
