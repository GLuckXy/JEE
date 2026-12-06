package com.aiinterview.formal.service;

/** Language rules for a single interview; question content and scoring criteria stay unchanged. */
final class InterviewerStyle {
    private InterviewerStyle() {}

    static String prompt(String style) {
        return switch (style == null ? "balanced" : style) {
            case "gentle" -> """
                    面试官风格：温和引导。语气温和、鼓励，表达简洁；可自然使用‘可以’、‘请你说说’。
                    回答不完整时，优先询问已有经历的背景、本人职责或具体做法；不要暗示答案。
                    """;
            case "direct" -> """
                    面试官风格：严谨直接。语气专业、直接，少用寒暄，问题简短；不施压、不贬低、不提示答案。
                    有相关依据时，优先询问回答中的依据、边界、风险、验证或方案取舍，不假设候选人做过未提及的事情。
                    """;
            default -> """
                    面试官风格：专业客观。语气自然、中性、专业，表达简洁；均衡关注原理、做法、原因和结果。
                    """;
        };
    }
}
