package com.aiinterview.report.service.engine;

import com.aiinterview.common.Transcription.Timing;
import com.aiinterview.formal.domain.SpeechRhythm;
import com.aiinterview.report.domain.ReportInput;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class ExpressionReviewTest {
    private final DimensionWeights weights = new DimensionWeights(25, 30, 15, 15, 15);
    private final ObjectMapper json = new ObjectMapper();
    private static final String FIRST = "我核对过服务日志";
    private static final String SECOND = "我接着解释重试过程";
    private final SpeechRhythm rhythm = new SpeechRhythm(true, 200, 10000, 4000, 6000,
            List.of(new SpeechRhythm.Pause(1600,3300),new SpeechRhythm.Pause(4400,6100)),0,80,"",
            List.of(new Timing(100,1500), new Timing(6200,9100)));

    private EvaluationResult evaluate(int points, int expression, boolean timedOut, SpeechRhythm recording,
                                      String secondQuote, int sentence) {
        var result = EvaluationResult.builder().completenessScore(80).accuracyScore(90).structureScore(80)
                .relevanceScore(80).expressionScore(expression).source("AI").build();
        var answer = new ReportInput.Answer("turn", null, null, null, "PROJECT", false, 0, 1,
                "如何验证", List.of(), FIRST + "\n" + SECOND, "turn", 10000, timedOut, "ANSWERED", recording);
        var observations = json.createObjectNode();
        observations.putObject("judgment").put("sentence",1).put("quote",FIRST).put("reason","依据")
                .put("points",points).put("independent",true);
        observations.putObject("recovery").put("sentence",sentence).put("quote",secondQuote).put("reason","恢复")
                .put("points",points).put("independent",true);
        ExpressionReview.apply(result, weights, answer, observations);
        return result;
    }

    @Test void appliesAtMostTwoPointsAndRoundsOnce() {
        var positive = evaluate(1,70,false,rhythm,SECOND,2);
        assertThat(positive.getTotalScore()).isEqualTo(84);
        assertThat(positive.getExpressionReview().contribution()).isCloseTo(12.7, org.assertj.core.data.Offset.offset(1e-8));
        assertThat(positive.getExpressionReview().evidence().get(1).startMs()).isEqualTo(6200);
        assertThat(evaluate(-1,70,false,rhythm,SECOND,2).getTotalScore()).isEqualTo(80);
        assertThat(evaluate(1,99,false,rhythm,SECOND,2).getExpressionReview().contribution()).isEqualTo(14.36);
        assertThat(evaluate(-1,1,false,rhythm,SECOND,2).getExpressionReview().contribution()).isEqualTo(2.44);
    }

    @Test void scoresComponentsAndMarksUnavailableMeasurements() {
        var evaluated = evaluate(1,70,false,rhythm,SECOND,2).getExpressionReview();
        assertThat(evaluated.parts()).extracting(ExpressionReview.Part::maximum).containsExactly(5d,4d,3d,3d);
        assertThat(evaluated.parts()).extracting(ExpressionReview.Part::score).containsExactly(4.5,2.8,2.4,3d);
        assertThat(evaluated.adjustment()).isEqualTo(1.9);
        var fallback = evaluate(1,70,false,null,SECOND,2).getExpressionReview();
        assertThat(fallback.parts()).extracting(ExpressionReview.Part::fallback).containsExactly(false,true,true,true);
        assertThat(fallback.contribution()).isEqualTo(10.5);
    }

    @Test void continuityIsIndependentOfSentenceTimingsAndScalesWithPublishedWeights() {
        var answer = new ReportInput.Answer("turn", null, null, null, "PROJECT", false, 0, 1,
                "如何验证", List.of(), FIRST, "turn", 10000, false, "ANSWERED", null);
        var result = EvaluationResult.builder().expressionScore(50).source("AI").build();
        var custom = new DimensionWeights(25, 25, 10, 10, 30);
        ExpressionReview.apply(result, custom, answer, json.createObjectNode().put("continuityScore", 100));
        assertThat(result.getExpressionReview().parts().get(1).score()).isEqualTo(8);
        assertThat(result.getExpressionReview().parts().get(1).fallback()).isFalse();
        assertThat(result.getExpressionReview().maximum()).isEqualTo(30);
        assertThat(result.getTotalScore()).isEqualTo(19);
        assertThat(result.getExpressionScore()).isEqualTo(63);
    }

    @Test void missingTimingBadQuotesAndTimeoutCannotCreateUnsupportedAdjustments() {
        assertThat(evaluate(1,70,false,null,SECOND,2).getTotalScore()).isEqualTo(82);
        assertThat(evaluate(2,70,false,rhythm,SECOND,2).getExpressionReview().evidence()).isEmpty();
        assertThat(evaluate(1,70,false,rhythm,"虚构的一段话",2).getExpressionReview().evidence()).hasSize(1);
        assertThat(evaluate(-1,70,true,rhythm,SECOND,2).getTotalScore()).isEqualTo(81);
    }
}
