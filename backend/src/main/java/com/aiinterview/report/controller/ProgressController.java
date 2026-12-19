package com.aiinterview.report.controller;

import com.aiinterview.auth.service.UserAccessService;
import com.aiinterview.common.*;
import com.aiinterview.report.domain.ReportInput;
import com.aiinterview.report.persistence.ReportStore;
import com.aiinterview.report.service.ReportService;
import com.aiinterview.report.service.engine.EvaluationResult;
import java.util.*;
import java.util.stream.Collectors;
import org.apache.ibatis.annotations.*;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api")
public class ProgressController {
    public record Count(Long questionId, long attempts) {}
    public record Run(String sessionId, String mode, Long roleId, long endedAt, String status, String reportId,
                      String summary, Long effectiveMs, Integer answered) {}
    public record Item(String reportId, String id, String snapshot, String score) {}
    public record Check(String answerId, long endedAt) {}
    public record Entry(String id, Long questionId, Long categoryId, String topic, String stage, String question,
                        String text, List<String> referencePoints, EvaluationResult evaluation, Map<String,Integer> dimensions) {}
    public record Progress(String sessionId, String mode, Long roleId, long endedAt, String status,
                           ReportService.Summary summary, Long effectiveMs, Integer answered, List<Entry> answers) {}
    @Mapper
    public interface ProgressMapper {
        @Select("""
            SELECT a.question_id,COUNT(*) FROM training_session s JOIN training_answer a ON a.session_id=s.id
            WHERE s.owner_id=#{user} AND s.role_id=#{role} GROUP BY a.question_id
            """)
        List<Count> counts(String user, Long role);
        @Select("""
            SELECT h.session_id,h.mode,h.role_id,h.ended_at,COALESCE(r.status,'PENDING'),r.id,r.summary,
                   COALESCE(t.effective_ms,c.effective_ms),
                   CASE WHEN t.id IS NULL THEN c.answered ELSE
                     (SELECT COUNT(DISTINCT a.position) FROM training_answer a WHERE a.session_id=t.id AND TRIM(a.answer_text)<>'') END
            """ + ReportStore.Reports.HISTORY + """
            LEFT JOIN rp_report r ON r.session_id=h.session_id AND r.user_id=#{user}
            LEFT JOIN training_session t ON t.id=h.session_id AND t.owner_id=#{user}
            LEFT JOIN fi_scope c ON c.session_id=h.session_id
            ORDER BY h.ended_at DESC,h.session_id DESC LIMIT 100 OFFSET #{offset}
            """)
        List<Run> runs(String user,int offset);
        @Select("""
            <script>SELECT e.report_id,e.id,e.snapshot,e.score FROM rp_answer_evaluation e
            JOIN rp_report r ON r.id=e.report_id WHERE r.user_id=#{user} AND r.id IN
            <foreach collection="ids" item="id" open="(" separator="," close=")">#{id}</foreach>
            ORDER BY e.report_id,e.ordinal</script>
            """)
        List<Item> items(String user,List<String> ids);
        @Select("""
            SELECT l.answer_evaluation_id,t.ended_at FROM rp_retrain_link l
            JOIN training_session t ON t.id=l.target_session_id AND t.owner_id=l.user_id
            WHERE l.user_id=#{user} AND t.state='ENDED' AND t.ended_at>0
            AND EXISTS (SELECT 1 FROM training_answer a WHERE a.session_id=t.id AND TRIM(a.answer_text)<>'')
            ORDER BY t.ended_at
            """)
        List<Check> checks(String user);
        @Select("SELECT item_id FROM rp_mastery WHERE user_id=#{user}")
        List<String> mastered(String user);
        @Insert("INSERT INTO rp_mastery (user_id,item_id) VALUES (#{user},#{item}) ON DUPLICATE KEY UPDATE item_id=#{item}")
        void mark(String user,String item);
        @Delete("DELETE FROM rp_mastery WHERE user_id=#{user} AND item_id=#{item}")
        void unmark(String user,String item);
    }

    private final UserAccessService access;
    private final ProgressMapper mapper;
    private final ReportStore reports;
    private final JsonCodec json;
    public ProgressController(UserAccessService access, ProgressMapper mapper, ReportStore reports, JsonCodec json) {
        this.access=access;
        this.mapper=mapper;
        this.reports=reports;
        this.json=json;
    }

    @GetMapping("/training/counts")
    public ApiResponse<?> counts(@RequestParam Long roleId) {
        return ApiResponse.ok(mapper.counts(access.requireStudent().id(),roleId));
    }

    @GetMapping("/reports/progress")
    public ApiResponse<?> progress(@RequestParam int page,@RequestParam(defaultValue="false") boolean archive) {
        String user=access.requireStudent().id();
        var runs=mapper.runs(user, PageResult.offset(page,100));
        var ids=runs.stream().map(Run::reportId).filter(Objects::nonNull).toList();
        Map<String,List<Item>> items=ids.isEmpty()? Collections.emptyMap():mapper.items(user,ids).stream().collect(Collectors.groupingBy(Item::reportId));
        return ApiResponse.ok(runs.stream().map(run -> {
            var answers=new ArrayList<Entry>();
            long elapsed=0;
            for (var item:items.getOrDefault(run.reportId(),List.of())) {
                var a=json.read(item.snapshot(),ReportInput.Answer.class);
                elapsed+=a.effectiveMs();
                if (!a.answered()) continue;
                var score=json.read(item.score(), EvaluationResult.class);
                var dimensions=score==null?Map.<String,Integer>of():Map.of("accuracy",score.getAccuracyScore(),
                        "relevance",score.getRelevanceScore(),"expression",score.getExpressionScore(),
                        "structure",score.getStructureScore(),"completeness",score.getCompletenessScore(),
                        "total",score.getTotalScore());
                answers.add(new Entry(item.id(),a.questionId(),a.categoryId(),a.topic(),a.stage(),
                        archive?a.question():null,archive?a.text():null,archive?a.referencePoints():null,
                        archive?score:null,dimensions));
            }
            Long ms=run.effectiveMs();
            if (ms==null && elapsed>0) ms=elapsed;
            return new Progress(run.sessionId(),run.mode(),run.roleId(),run.endedAt(),run.status(),
                    json.read(run.summary(),ReportService.Summary.class),ms,run.answered(),answers);
        }).toList());
    }

    @GetMapping("/reports/archive")
    public ApiResponse<?> archive() {
        String user=access.requireStudent().id();
        return ApiResponse.ok(Map.of("checks",mapper.checks(user),"masteredIds",mapper.mastered(user)));
    }

    @PostMapping("/reports/archive/{item}")
    public ApiResponse<?> update(@PathVariable String item,@RequestParam boolean mastered) {
        String user=access.requireStudent().id();
        if (!item.matches("(high|weak)-[0-9a-f-]{36}") || reports.evaluation(user,item.substring(5)).isEmpty())
            throw BusinessException.missing("EVALUATION_NOT_FOUND");
        if (mastered) mapper.mark(user,item);
        else mapper.unmark(user,item);
        return ApiResponse.ok(mapper.mastered(user));
    }
}
