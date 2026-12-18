package com.aiinterview.report.service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.*;
import java.util.stream.Collectors;

/** Frozen formal-0.2 criteria. Coefficients are stored as integer half-steps. */
public final class FormalRubric {
    private FormalRubric() {}
    public record Criterion(String id,String dimension,String label) {}
    public record Finding(String id,String verdict,String turnId,String quote,String reason) {}
    public record Mark(int group, Criterion criterion, Finding finding) {}
    public record Scores(BigDecimal total,Map<String,BigDecimal> dimensions) {}
    public static final Map<String,Integer> WEIGHTS = Map.of("technical",30,"analysis",25,"practice",20,"expression",15,"fit",10);
    public static final Set<String> VERDICTS = Set.of("met","partial","wrong","missing","pending");

    private static void add(List<Criterion> list,String dimension, String... labels) {
        for (int i=0;i<labels.length;i++) list.add(new Criterion(dimension+(i+1),dimension,labels[i]));
    }

    public static List<Criterion> criteria(int group) {
        var items=new ArrayList<Criterion>();
        switch (group) {
            case 1 -> { }
            case 2 -> add(items,"technical","说明亲自参与的一个关键步骤如何工作，或解释替代情境的处理机制");
            case 3 -> add(items,"technical","解释改动为什么有效或无效，或说明替代情境中问题的成因");
            case 4,5 -> add(items,"technical","原理和结论正确","具体例子或过程推演成立","条件变化后的判断与理由正确");
            default -> throw new IllegalArgumentException("未知题组");
        }
        if (group>=3) add(items,"analysis","识别问题与约束","方案可行且解释取舍","给出验证方法和预期结果");
        if (group==2 || group==3) add(items,"practice","说明本人做过的具体操作，不要求介绍同事分工","给出亲自实施的对象、动作与目的","给出实际交付、已观察到的结果或反思，只有预期而无实测记部分");
        add(items,"expression","回答有清晰主线","论据和结论衔接合理");
        if (group<=2) add(items,"fit","识别岗位要求","用个人经历或技能说明匹配关系");
        return List.copyOf(items);
    }

    public static int halfSteps(String verdict) {
        return switch (verdict) {
            case "met" -> 2;
            case "partial" -> 1;
            case "wrong","missing" -> 0;
            default -> throw new IllegalArgumentException("判据未确认");
        };
    }

    public static Scores calculate(List<Mark> marks) {
        var table=marks.stream().collect(Collectors.toMap(m -> m.group()+":"+m.criterion().id(),m -> m));
        // 720 is divisible by all dimension denominators (16,18,12,20,8).
        Map<String,Integer> denominators=Map.of("technical",16,"analysis",18,"practice",12,"expression",20,"fit",8);
        var units=new LinkedHashMap<String,Integer>();
        for(int g=1;g<=5;g++) for(var c:criteria(g)) {
            var m=table.remove(g+":"+c.id());
            if (m==null || !m.criterion().equals(c) || !c.id().equals(m.finding.id())) throw new IllegalArgumentException("评分表不完整");
            units.merge(c.dimension(),halfSteps(m.finding.verdict())*(720/denominators.get(c.dimension())),Integer::sum);
        }
        if (!table.isEmpty()) throw new IllegalArgumentException("额外判据");
        var dimensions=new LinkedHashMap<String,BigDecimal>();
        int total=0;
        for(String d:List.of("technical","analysis","practice","expression","fit")) {
            int value=units.get(d);
            dimensions.put(d,rounded(value*100));
            total+=value*WEIGHTS.get(d);
        }
        return new Scores(rounded(total),dimensions);
    }

    private static BigDecimal rounded(int units) {
        return BigDecimal.valueOf(units).divide(BigDecimal.valueOf(720),1,RoundingMode.HALF_UP);
    }
}
