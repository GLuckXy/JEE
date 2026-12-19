package com.aiinterview.report.service.engine;

import com.aiinterview.report.domain.ReportInput;
import com.fasterxml.jackson.databind.JsonNode;
import java.util.ArrayList;
import java.util.List;

import static com.aiinterview.report.service.engine.DimensionWeights.*;

/** Only transcript and audio timing can influence the two formal-interview adjustments. */
public record ExpressionReview(double contribution, double maximum, double adjustment, List<Evidence> evidence,
                               List<Part> parts) {
    public record Part(String name, double score, double maximum, boolean fallback) {}
    public record Evidence(String kind, int points, long startMs, long endMs, String quote, String reason) {}

    public static void apply(EvaluationResult result, DimensionWeights weights, ReportInput.Answer answer,
                             JsonNode candidates) {
        long total = weights.total(), weight = weights.get(EXPRESSION);
        if (total <= 0) return;

        var evidence = new ArrayList<Evidence>();
        var rhythm = answer.rhythm();
        if (weight > 0 && candidates != null && "AI".equals(result.getSource()) && rhythm != null
                && rhythm.available() && rhythm.effectiveSpeechMs() > 0 && !rhythm.timings().isEmpty()) {
            var lines = answer.text().lines().toList();
            if (rhythm.timings().size() == lines.size()) {
                for (String kind : List.of("judgment", "recovery")) {
                    var item = validate(candidates.path(kind), kind, lines, answer, result);
                    if (item != null && evidence.stream().noneMatch(other -> other.quote().equals(item.quote())
                            || (other.startMs() < item.endMs() && item.startMs() < other.endMs()))) evidence.add(item);
                }
            }
        }
        // Keep all four components inside the published expression weight. Missing
        // measurements inherit the text score, never a zero for a missing sensor.
        int clarity = result.getExpressionScore();
        JsonNode continuity = candidates == null ? null : candidates.path("continuityScore");
        boolean measured = "AI".equals(result.getSource()) && continuity != null && continuity.isInt()
                && continuity.intValue() >= 0 && continuity.intValue() <= 100;
        int coherent = measured ? continuity.intValue() : clarity;
        boolean timed = rhythm != null && rhythm.available() && rhythm.effectiveSpeechMs() > 0
                && rhythm.recordingMs() >= rhythm.effectiveSpeechMs() && rhythm.score() >= 0 && rhythm.score() <= 100;
        int pace = timed ? rhythm.score() : clarity;
        double scale = 100.0 * weight / total / 15;
        int judgment = points(evidence, "judgment"), recovery = points(evidence, "recovery");
        // Keep the unscaled components in hundredths until the final rounding.
        int clearUnits = Math.clamp(5 * clarity + 100 * judgment, 0, 500);
        int coherentUnits = 4 * coherent;
        int paceUnits = 3 * pace;
        int recoveryUnits = Math.clamp(3 * clarity + 100 * recovery, 0, 300);
        var parts = List.of(
                part("表达清晰度", 5, clearUnits, scale, false),
                part("表达连贯性", 4, coherentUnits, scale, !measured),
                part("语音节奏", 3, paceUnits, scale, !timed),
                part("应答与恢复", 3, recoveryUnits, scale, recovery == 0));
        long units = clearUnits + coherentUnits + paceUnits + recoveryUnits;
        double contribution = units * scale / 100;
        double base = (8 * clarity + 4 * coherent + 3 * pace) * scale / 100;
        long other = (long) result.getCompletenessScore() * weights.get(COMPLETENESS)
                + (long) result.getAccuracyScore() * weights.get(ACCURACY)
                + (long) result.getStructureScore() * weights.get(STRUCTURE)
                + (long) result.getRelevanceScore() * weights.get(RELEVANCE);
        result.setTotalScore((int) Math.round((other * 15 + units * weight) / (15.0 * total)));
        if (weight > 0) result.setExpressionScore((int) Math.round(units / 15.0));
        result.setExpressionReview(new ExpressionReview(contribution, 15 * scale,
                Math.round((contribution - base) * 10000) / 10000.0, List.copyOf(evidence), parts));
    }

    private static int points(List<Evidence> evidence, String kind) {
        return evidence.stream().filter(item -> kind.equals(item.kind())).mapToInt(Evidence::points).sum();
    }

    private static Part part(String name, int max, int units, double scale, boolean fallback) {
        return new Part(name, units * scale / 100, max * scale, fallback);
    }

    private static Evidence validate(JsonNode node, String kind, List<String> lines,
                                     ReportInput.Answer answer, EvaluationResult score) {
        if (!node.path("points").isInt() || !node.path("sentence").isInt()
                || !node.path("independent").isBoolean() || !node.path("independent").asBoolean()) return null;
        int points = node.path("points").asInt();
        int index = node.path("sentence").asInt() - 1;
        String quote = node.path("quote").asText("").strip();
        String reason = node.path("reason").asText("").strip();
        if ((points != 1 && points != -1) || index < 0 || index >= lines.size()
                || quote.length() < 4 || quote.length() > 240 || !lines.get(index).contains(quote)
                || reason.isBlank() || reason.length() > 180) return null;
        var rhythm = answer.rhythm();
        var time = rhythm.timings().get(index);
        if (time.startMs() < 0 || time.endMs() <= time.startMs() || time.endMs() > rhythm.recordingMs()) return null;
        if ("recovery".equals(kind)) {
            var pauses = rhythm.longPauses().stream().filter(p -> p.endMs() <= time.endMs()).toList();
            if (points < 0 && (answer.timedOut() || pauses.size() < 2)) return null;
            if ((points < 0 || !answer.followUp()) &&
                    pauses.stream().noneMatch(p -> p.endMs() >= time.startMs() - 1500)) return null;
        } else if (points > 0 && score.getAccuracyScore() < 60) return null;
        return new Evidence(kind, points, time.startMs(), time.endMs(), quote, reason);
    }
}
