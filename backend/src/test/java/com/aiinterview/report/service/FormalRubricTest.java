package com.aiinterview.report.service;

import com.aiinterview.formal.domain.InterviewSession;
import com.aiinterview.formal.integration.DeepSeekClient;
import com.aiinterview.formal.service.InterviewCatalog;
import com.aiinterview.report.domain.ReportInput;
import com.aiinterview.report.service.FormalRubric.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.URI;
import java.nio.file.Path;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import static org.assertj.core.api.Assertions.*;

class FormalRubricTest {
    @Test void allHalfStepsAreBoundedAndOrderIndependent() {
        var full = new ArrayList<Mark>();
        for (int g=1;g<=5;g++) for(var c:FormalRubric.criteria(g))
            full.add(new Mark(g,c,new Finding(c.id(),"met","a","原话","依据")));
        assertThat(FormalRubric.calculate(full).total()).isEqualByComparingTo("100.0");
        assertThat(full.stream().filter(m -> m.criterion().dimension().equals("technical"))).hasSize(8);
        for (var mark:full) {
            var changed=new ArrayList<>(full);
            changed.remove(mark);
            assertThatThrownBy(() -> FormalRubric.calculate(changed)).isInstanceOf(IllegalArgumentException.class);
            changed.add(new Mark(mark.group(),mark.criterion(),new Finding(mark.criterion().id(),"partial","a","原话","差距")));
            var score=FormalRubric.calculate(changed);
            assertThat(score.total().doubleValue()).isBetween(98.0,99.99);
            if (mark.criterion().dimension().equals("technical")) assertThat(score.total()).isEqualByComparingTo("98.1");
            Collections.reverse(changed);
            assertThat(FormalRubric.calculate(changed)).isEqualTo(score);
        }
    }

    private ReportInput sample() {
        var answers = new ArrayList<ReportInput.Answer>();
        String[][] turns={
            {"为什么选择后端岗位，你的优势是什么？","我喜欢把复杂的业务整理成可靠的接口。课程系统用的是Java，我做过并发测试，可以用在后端开发上。"},
            {"你负责什么，怎么实现的，有什么结果，与岗位有什么联系？","我负责下单接口，同学写页面。我为订单号建唯一索引，重复提交就返回已有结果。压测没出现重复订单，能用在后端接口设计上。"},
            {"具体困难、定位、方案取舍、原理和验证？","线上重复扣库存，我看日志发现重试。我用请求号唯一约束代替单机锁，因为有多台服务。先插入请求号再扣库存，放在一个事务里。两个客户端同时请求只扣一次。"},
            {"两个线程对volatile变量各自自增一万次一定到两万吗，为什么，举例推演，如何修复验证？顺序执行呢？","能看到新值也不代表读、加、写是一起做完的。两个人都拿到8，各写回9，就少了一次。顺序执行没有覆盖就能到两万。用原子计数器代替普通变量，等待两个线程完成，重复检查结果是否两万。"},
            {"两个对象equals相等时散列值如何，推演冲突，再说明只重写equals的影响，修复和验证？","相等就得有相同散列值，反过来不一定。两个键进同一个桶还会再比是否相等。只改相等判断可能让相同键进不同桶，查找失败。按同一组字段算散列值，放入相等的两个键后检查集合大小为一。"}
        };
        int i=0;
        for (var turn:turns) {
            i++;
            answers.add(new ReportInput.Answer("a"+i,null,null,null,i==1?"INTRODUCTION":i<4?"PROJECT":"TECHNICAL",
                    false,i,i,turn[0],List.of(),turn[1],null,20000,false,"ANSWERED",null));
        }
        return new ReportInput("sample","FORMAL",1L,null,0,1,100000,"COMPLETED",5,answers);
    }

    private ReportInput heldOut() {
        var base=sample();
        var questions=List.of("为什么选择后端岗位？请用个人经历说明岗位适配度。",
                "你负责什么，关键步骤原理、交付和岗位的关系是什么？",
                "你遇到的难点是什么？你怎么定位、权衡方案并验证？",
                "接口超时一定代表写入失败吗？给出具体过程、条件变化、方案及验证。",
                "读多写少的商品查询如何加缓存？说明过程、取舍、条件变化和验证。");
        var responses=List.of("我喜欢做稳定的数据服务。后端开发要求处理故障，我在课程系统做过接口重试与监控，正好用上故障定位能力。",
                "我负责通知服务，同学写前端。我先把消息保存到数据库再发，重启后能从待发记录继续处理。验收时关机重启后所有消息都发出了，这和后端可靠性要求一致。",
                "我查慢日志发现按手机号查询全表扫描。加索引会增加写入成本，但读取比写入多得多，所以我加了手机号索引，让查询能直接定位记录。对比同一批查询的执行计划，确认走了索引，平均耗时从一秒降到二十毫秒。",
                "不一定。比如订单已经提交了，回包途中网络断了，客户端就超时了。如果请求根本没发出去，就不会写入。可以按唯一订单号查询状态，再决定是否重试。模拟丢弃回包，检查同一订单只写入一次。",
                "我用商品编号作键，先查缓存，没命中就查库再缓存，下次直接返回，减少查库但会有短暂旧数据。若库存要求强一致就直接查主库，避免读旧库存。用一批重复请求对照压测，预期读库次数和延迟都下降。");
        var answers=new ArrayList<ReportInput.Answer>();
        for(int i=0;i<5;i++) answers.add(new ReportInput.Answer("b"+i,null,null,null,base.answers().get(i).stage(),
                false,i+1,i+1,questions.get(i),List.of(),responses.get(i),null,20000,false,"ANSWERED",null));
        return new ReportInput("held-out","FORMAL",1L,null,0,1,100000,"COMPLETED",5,answers);
    }

    private ReportInput reversed(boolean correct) {
        var original=sample();
        var answers=new ArrayList<>(original.answers());
        var question=answers.get(3);
        answers.set(3,new ReportInput.Answer("a4",null,null,null,"TECHNICAL",false,4,4,question.question(),List.of(),
                "volatile 能保证每次自增都是不可分割的，两个线程同时加也一定到两万。",null,6000,false,"ANSWERED",null));
        if(correct) answers.add(4,new ReportInput.Answer("a4b",null,null,null,"TECHNICAL",true,4,5,
                "你确定原来的判断吗？请推演一次。",List.of(),"我刚才说错了，不能保证。"+question.text(),null,18000,false,"ANSWERED",null));
        return new ReportInput("reversal","FORMAL",1L,null,0,1,100000,"COMPLETED",5,answers);
    }

    private InterviewSession paper() {
        var paper=new InterviewSession();
        paper.rubric="formal-0.2";
        paper.roleSnapshot=new InterviewCatalog.Role(1L,"Java后端",List.of("Java","并发"));
        paper.resumeSnapshot=new InterviewCatalog.ConfirmedResume("example",List.of("Java"),List.of(),List.of(),
                List.of(new InterviewCatalog.ConfirmedProject("p","课程系统","下单接口",List.of("Java"),"解决重复提交")));
        return paper;
    }

    @Test void invalidQuotesAndFailureCannotProduceAScore() {
        var json=new ObjectMapper();
        var review=new FormalReview(json,(prompt,input) -> json.createObjectNode());
        try {
            var report=review.evaluate(sample(),paper(),null,false);
            assertThat(report.scores()).isNull();
            assertThat(report.groups()).allMatch(group -> group.problem()!=null);
            var response=json.createObjectNode().put("group",4);
            var findings=response.putArray("findings");
            for(var c:FormalRubric.criteria(4)) findings.addObject().put("id",c.id()).put("verdict","met")
                    .put("turnId","a4").put("quote","各写回9").put("reason","过程");
            assertThat(review.validate(4,sample().answers(),response)).hasSize(8);
            ((com.fasterxml.jackson.databind.node.ObjectNode)findings.get(0)).put("turnId","a3");
            assertThatThrownBy(() -> review.validate(4,sample().answers(),response)).isInstanceOf(RuntimeException.class);
            ((com.fasterxml.jackson.databind.node.ObjectNode)findings.get(0)).put("turnId","a4").put("quote","保证两万");
            assertThatThrownBy(() -> review.validate(4,sample().answers(),response)).isInstanceOf(RuntimeException.class);
        } finally { review.shutdown(); }
    }

    @Test @EnabledIfEnvironmentVariable(named="VERIFY_FORMAL_BLIND",matches="true")
    void fiveIndependentReviews() throws Exception {
        var json=new ObjectMapper();
        var live=new DeepSeekClient(json,URI.create(System.getenv("INTERVIEW_AI_URL")),System.getenv("INTERVIEW_AI_KEY"),
                System.getenv("INTERVIEW_AI_MODEL"));
        assertThat(live.available()).isTrue();
        var reviewer=new FormalReview(json,live);
        try {
            var cases=Map.of("natural",sample(),"held-out",heldOut(),"wrong",reversed(false),"corrected",reversed(true));
            for (var entry:cases.entrySet()) {
                String scenario=System.getenv("FORMAL_SCORING_CASE");
                if (scenario!=null && !entry.getKey().equals(scenario)) continue;
                var file=Path.of("target","blind-"+entry.getKey()+".json").toFile();
                var results=new ArrayList<FormalReview.Review>();
                for(int i=0;i<5;i++) {
                    var frozen=paper();
                    if (entry.getKey().equals("held-out")) frozen.resumeSnapshot=new InterviewCatalog.ConfirmedResume("other",List.of("Java","SQL"),List.of(),List.of(),
                            List.of(new InterviewCatalog.ConfirmedProject("p","课程系统","通知服务与查询优化",List.of("SQL"),"可靠性与性能")));
                    var review=reviewer.evaluate(entry.getValue(),frozen,null,false);
                    results.add(review);
                    json.writeValue(file,results);
                    System.out.println(entry.getKey()+" independent review "+(i+1)+" "+review.scores());
                }
            }
        } finally { reviewer.shutdown(); }
    }
}
