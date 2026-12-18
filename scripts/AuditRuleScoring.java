import com.aiinterview.report.service.engine.DimensionWeights;
import com.aiinterview.report.service.engine.ReferencePointAnalyzer;
import com.aiinterview.report.service.engine.RuleBasedEvaluator;
import java.util.List;

/** Diagnostic samples for the current rule fallback, not an accepted scoring rubric. */
class AuditRuleScoring {
    public static void main(String[] args) {
        var analyzer = new ReferencePointAnalyzer();
        var evaluator = new RuleBasedEvaluator(analyzer);
        var weights = new DimensionWeights(30, 30, 15, 15, 10);
        String points = "相等对象必须具有相同哈希值；哈希值相同不保证相等；哈希集合先定位桶再比较；仅重写equals可能违反集合预期";
        var cases = List.of(
                new String[]{"exact_reference", "首先，相等对象必须具有相同哈希值；其次，哈希值相同不保证相等；然后，哈希集合先定位桶再比较；最后，仅重写equals可能违反集合预期。"},
                new String[]{"equivalent_paraphrase", "如果两个实例用 equals 判断是一样的，它们的 hashCode 就得一致。反过来，相同的 hashCode 也可能只是发生了碰撞，不能据此认定两个实例一样。HashMap 查找时先用 hashCode 找到存放位置，再调用 equals 确认是哪一个键。只改 equals 而保留按实例生成的 hashCode，可能使本来一样的键落到不同位置，出现放进去却取不出来或者无法去重的问题。"},
                new String[]{"negated_reference", "首先，相等对象不必具有相同哈希值；其次，哈希值相同保证相等；然后，哈希集合并非先定位桶再比较；最后，仅重写equals不可能违反集合预期。"},
                new String[]{"partial_but_correct", "两个实例只要 equals 为 true，hashCode 就必须相同，否则 HashMap 可能找不到已经放入的键。"},
                new String[]{"short_intro", "我负责登录接口和权限校验，用 Java 和 MySQL 完成课程平台，重点处理了重复提交和事务回滚。"}
        );
        System.out.println("case\ttotal\tcompleteness\taccuracy\tstructure\trelevance\texpression\tcovered\tpoints");
        for (var item : cases) {
            String reference = item[0].equals("short_intro") ? "岗位相关经历；个人能力；条理清晰" : points;
            var analysis = analyzer.analyze(item[1], reference);
            var score = evaluator.evaluate(item[1], reference, null, weights, 30);
            System.out.printf("%s\t%d\t%d\t%d\t%d\t%d\t%d\t%d\t%d%n", item[0], score.getTotalScore(),
                    score.getCompletenessScore(), score.getAccuracyScore(), score.getStructureScore(), score.getRelevanceScore(),
                    score.getExpressionScore(), analysis.getCovered().size(), analysis.getCovered().size() + analysis.getMissing().size());
        }
    }
}
