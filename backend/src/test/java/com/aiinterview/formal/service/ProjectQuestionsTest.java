package com.aiinterview.formal.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class ProjectQuestionsTest {
    private final ObjectMapper json = new ObjectMapper();

    @Test
    void rewritesActualQuestionsWithEachStyleAndPreservesInputOrder() {
        var originals = List.of("请介绍项目职责。", "volatile 能保证两万次 count++ 的结果吗？请解释原因。");
        var captured = new java.util.ArrayList<String>();
        ModelClient model = (system, input) -> {
            captured.add(system);
            assertThat(input.at("/questions/1/question").asText()).isEqualTo(originals.get(1));
            var result = json.createObjectNode();
            var array = result.putArray("questions");
            array.addObject().put("id", 1).put("question", "两个线程执行 count++ 时，volatile 能保证两万次结果吗？请说明原因。");
            array.addObject().put("id", 0).put("question", "可以具体聊聊你在项目中的职责吗？");
            return result;
        };
        var questions = new ProjectQuestions(model, json);
        for (String style : List.of("gentle", "balanced", "direct")) {
            var result = questions.rewriteQuestions(originals, style);
            assertThat(result).containsExactly("可以具体聊聊你在项目中的职责吗？", "两个线程执行 count++ 时，volatile 能保证两万次结果吗？请说明原因。");
            assertThat(result.getFirst()).isNotEqualTo(originals.getFirst());
        }
        assertThat(captured.get(0)).contains("温和引导", "保留原题全部事实");
        assertThat(captured.get(1)).contains("专业客观");
        assertThat(captured.get(2)).contains("严谨直接");
    }

    @Test
    void rejectsInvalidBatchAndFallsBackPerQuestionOnLostIdentifiersOrOutage() {
        var originals = List.of("请说明 MySQL 在这个项目中的作用。", "请介绍个人职责。");
        // Construct the malformed batch explicitly to avoid depending on model ordering.
        ModelClient missing = (system, input) -> { var node = json.createObjectNode(); node.putArray("questions").addObject().put("id", 0).put("question", "请说明作用"); return node; };
        assertThat(new ProjectQuestions(missing, json).rewriteQuestions(originals, "gentle")).isEqualTo(originals);
        ModelClient changed = (system, input) -> { var node = json.createObjectNode(); var list = node.putArray("questions");
            list.addObject().put("id", 0).put("question", "请说明数据库在这个项目中的作用。");
            list.addObject().put("id", 1).put("question", "请详细介绍你承担的职责。"); return node; };
        assertThat(new ProjectQuestions(changed, json).rewriteQuestions(originals, "direct"))
                .containsExactly(originals.getFirst(), "请详细介绍你承担的职责。");
        ModelClient failed = (system, input) -> { throw new ModelClient.Unavailable("offline"); };
        assertThat(new ProjectQuestions(failed, json).rewriteQuestions(originals, "balanced")).isEqualTo(originals);
    }

    @Test
    void groundsProjectFollowUpInCuratedTemplates() {
        var model = new CapturingModel();
        var questions = new ProjectQuestions(model, json);
        var project = new InterviewCatalog.ConfirmedProject("p1", "在线选课系统", "负责选课接口和重复提交校验",
                List.of("Java", "MySQL"), "实现选课功能并记录数据库结果");
        var template = new InterviewCatalog.FollowUpTemplate("JAVA-PF-4", "效果验证", "声称效果改善",
                "针对你提到的 {{change}}，优化前后如何验证？", "关注可比条件和验证证据");

        var result = questions.followUp(new InterviewCatalog.Role(1L, "Java 后端", List.of("Java")), project,
                List.of(new ProjectDeepDive.Exchange("请介绍项目", "我们优化了接口性能")), List.of(template), 0, 30_000, "gentle");

        assertThat(result).isPresent();
        assertThat(result.orElseThrow().text()).isEqualTo("请说明验证方式");
        assertThat(result.orElseThrow().referencePoints()).anyMatch(point -> point.contains("效果验证"));
        assertThat(model.input.path("followUpTemplates").get(0).path("id").asText()).isEqualTo("JAVA-PF-4");
        assertThat(model.system).contains("优先选择一个触发条件与最近回答匹配的模板");
        assertThat(model.system).contains("语气温和", "本人职责", "不要暗示答案");
    }

    @Test
    void technicalFollowUpUsesTheWholeConversationAndStopsAtTheLimit() {
        var model = new CapturingModel();
        var questions = new ProjectQuestions(model, json);
        var role = new InterviewCatalog.Role(1L, "Java 后端", List.of("Java"));
        var technical = new InterviewCatalog.TechnicalQuestion(2L, 3L, "事务", "什么是事务？", List.of("原子性"), "技术题");
        var history = List.of(new ProjectDeepDive.Exchange("什么是事务？", "事务包含原子性"),
                new ProjectDeepDive.Exchange("如何保证原子性？", "使用日志进行恢复"));

        var result = questions.technicalFollowUp(role, technical, List.of(), List.of(), history, 1, 30_000, "direct");
        assertThat(result).isPresent();
        assertThat(model.input.path("history")).hasSize(2);
        assertThat(model.system).contains("专业、直接", "边界", "不贬低");
        assertThat(questions.technicalFollowUp(role, technical, List.of(), List.of(), history, 2, 30_000, "direct")).isEmpty();
    }

    @Test
    void skipsFollowUpForCommonRecognitionsOfNotKnowing() {
        var role = new InterviewCatalog.Role(1L, "Java 后端", List.of("Java"));
        var technical = new InterviewCatalog.TechnicalQuestion(2L, 3L, "事务", "什么是事务？", List.of("原子性"), "技术题");
        var project = new InterviewCatalog.ConfirmedProject("p1", "在线选课系统", "负责选课接口", List.of("Java"), "实现选课功能");
        for (String answer : List.of("我不知道。", "嗯，我不知道怎么回答", "这个问题我暂时没思路", "回答不上来，下一题吧")) {
            var model = new CapturingModel();
            var questions = new ProjectQuestions(model, json);
            var history = List.of(new ProjectDeepDive.Exchange("题目", answer));

            assertThat(questions.technicalFollowUp(role, technical, List.of(), List.of(), history, 0, 30_000, "direct"))
                    .as("technical answer: %s", answer).isEmpty();
            assertThat(questions.followUp(role, project, history, List.of(), 0, 30_000, "direct"))
                    .as("project answer: %s", answer).isEmpty();
            assertThat(model.input).isNull();
        }
    }

    @Test
    void doesNotTreatAnAnswerWithSomeTechnicalReasoningAsAnEmptyAnswer() {
        var model = new CapturingModel();
        var questions = new ProjectQuestions(model, json);
        var role = new InterviewCatalog.Role(1L, "Java 后端", List.of("Java"));
        var technical = new InterviewCatalog.TechnicalQuestion(2L, 3L, "事务", "什么是事务？", List.of("原子性"), "技术题");
        var history = List.of(new ProjectDeepDive.Exchange("什么是事务？", "我不知道完整原因，但我觉得可能和线程调度有关。"));

        assertThat(questions.technicalFollowUp(role, technical, List.of(), List.of(), history, 0, 30_000, "direct"))
                .isPresent();
        assertThat(model.input).isNotNull();
    }

    private static final class CapturingModel implements ModelClient {
        private JsonNode input;
        private String system;

        @Override
        public JsonNode completeJson(String systemPrompt, JsonNode input) {
            this.system = systemPrompt;
            this.input = input;
            return new ObjectMapper().createObjectNode().put("question", "请说明验证方式").put("templateId", "JAVA-PF-4");
        }
    }
}
