package com.aiinterview.report.persistence;

import com.aiinterview.common.JsonCodec;
import com.aiinterview.common.PageResult;
import com.aiinterview.report.domain.ReportInput;
import com.aiinterview.report.service.EvaluationRules;
import com.aiinterview.report.service.ReportService;
import com.aiinterview.report.service.engine.EvaluationResult;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.apache.ibatis.annotations.*;
import org.springframework.stereotype.Repository;

@Repository
public class ReportStore {
    public record Revision(int revision,long recordedAt,String payload) {}
    public record Row(String id, String status, String rule, String summary, long generatedAt) {}
    public record Evaluation(String id, ReportInput.Answer answer, EvaluationResult score) {}

    public record Saved(String id, String snapshot, String score) {}

    @Mapper
    public interface Reports {
        String HISTORY = """
             FROM (SELECT id AS session_id,mode,role_id,created_at,ended_at,NULL AS end_reason FROM training_session
                     WHERE owner_id=#{user} AND state='ENDED'
                   UNION ALL
                   SELECT s.session_id,COALESCE(c.mode,'FORMAL'),role_id,created_at,ended_at,end_reason FROM fi_session s LEFT JOIN fi_scope c ON c.session_id=s.session_id
                     WHERE student_id=#{user} AND ended_at>0) h
            """;
        String FILTER = " WHERE (#{mode} IS NULL OR h.mode=#{mode}) ";
        String SCORES = """
            SELECT e.id,e.snapshot,e.score FROM rp_answer_evaluation e JOIN rp_report r ON r.id=e.report_id
            WHERE r.user_id=#{user}
            """;
        @Select("SELECT id,status,rule_snapshot,summary,generated_at FROM rp_report WHERE user_id=#{user} AND session_id=#{session}")
        Row find(String user, String session);
        @Select(SCORES + " AND r.id=#{report} ORDER BY e.ordinal")
        List<Saved> evaluations(String user, String report);
        @Select(SCORES + " AND e.id=#{id}")
        Saved evaluation(String user, String id);

        @Select("""
            SELECT v.revision,v.recorded_at,v.payload FROM rp_revision v JOIN rp_report r ON r.id=v.report_id
            WHERE r.user_id=#{user} AND r.session_id=#{session} ORDER BY v.revision
            """)
        List<Revision> revisions(String user,String session);
        @Insert("INSERT INTO rp_revision(report_id,revision,recorded_at,payload) VALUES(#{report},#{revision},#{now},#{payload})")
        void append(String report,int revision,long now,String payload);
        @Delete("DELETE FROM rp_answer_evaluation WHERE report_id=#{id}")
        void clearPending(String id);

        @Insert("""
            INSERT INTO rp_report (id,user_id,session_id,status,rule_snapshot,summary,generated_at)
            VALUES (#{row.id},#{user},#{session},#{row.status},#{row.rule},#{row.summary},#{row.generatedAt})
            """)
        void insert(String user, String session, Row row);
        @Update("""
            UPDATE rp_report SET status=#{row.status},rule_snapshot=#{row.rule},summary=#{row.summary},generated_at=#{row.generatedAt}
            WHERE id=#{row.id} AND user_id=#{user} AND status!='COMPLETED'
            """)
        int update(String user, Row row);
        @Insert("""
            <script>INSERT INTO rp_answer_evaluation (id,report_id,ordinal,snapshot,score) VALUES
              <foreach collection="results" item="item" index="idx" separator=",">
                (#{item.id},#{report},#{idx},#{item.snapshot},#{item.score})
              </foreach>
            </script>
            """)
        void insertResults(String report, List<Saved> results);
        @Select("SELECT COUNT(*)" + HISTORY + FILTER)
        long count(String user, String mode);
        @Select("SELECT h.*,COALESCE(r.status,'PENDING') AS status " + HISTORY
                + " LEFT JOIN rp_report r ON r.session_id=h.session_id AND r.user_id=#{user} " + FILTER
                + " ORDER BY h.ended_at DESC,h.session_id DESC LIMIT #{size} OFFSET #{offset}")
        List<ReportService.HistoryItem> history(String user,String mode,int size,int offset);
        @Insert("""
            INSERT INTO rp_retrain_link (id,user_id,report_id,answer_evaluation_id,target_session_id,created_at)
            VALUES (#{link.id},#{user},#{report},#{link.answerId},#{link.targetSessionId},#{link.createdAt})
            """)
        void link(String user, String report, ReportService.RetrainLink link);
        @Select("""
            SELECT id,answer_evaluation_id,target_session_id,created_at FROM rp_retrain_link
            WHERE user_id=#{user} AND report_id=#{report} ORDER BY created_at DESC,id
            """)
        List<ReportService.RetrainLink> links(String user,String report);
    }

    private final Reports mapper;
    private final JsonCodec json;
    ReportStore(Reports mapper, JsonCodec json) {
        this.mapper = mapper;
        this.json = json;
    }

    private Evaluation decode(Saved row) {
        return new Evaluation(row.id(), json.read(row.snapshot(), ReportInput.Answer.class), json.read(row.score(), EvaluationResult.class));
    }

    public Optional<Row> find(String user, String session) {
        return Optional.ofNullable(mapper.find(user, session));
    }

    public List<Evaluation> evaluations(String user, String report) {
        return mapper.evaluations(user, report).stream().map(this::decode).toList();
    }

    public Optional<Evaluation> evaluation(String user, String id) {
        return Optional.ofNullable(mapper.evaluation(user, id)).map(this::decode);
    }

    public List<Revision> revisions(String user,String session) { return mapper.revisions(user,session); }

    public void append(String id,int revision,String payload) {
        mapper.append(id,revision,System.currentTimeMillis(),payload);
    }

    public String save(String user, String session, String status, EvaluationRules.Rule rule, ReportService.Summary summary,
                List<Evaluation> results) {
        var existing = find(user, session);
        if (existing.filter(row -> "COMPLETED".equals(row.status())).isPresent()) return existing.get().id();
        long now = System.currentTimeMillis();
        String ruleJson = rule == null ? null : json.write(rule);
        String summaryJson = summary == null ? null : json.write(summary);
        String id = existing.map(Row::id).orElseGet(() -> UUID.randomUUID().toString());
        var row = new Row(id, status, ruleJson, summaryJson, now);
        if (existing.isEmpty()) mapper.insert(user, session, row);
        else if (mapper.update(user, row) == 0) return id;
        else mapper.clearPending(id);
        if (!results.isEmpty()) mapper.insertResults(id, results.stream()
                .map(e -> new Saved(e.id(), json.write(e.answer()), e.score() == null ? null : json.write(e.score()))).toList());
        return id;
    }

    public PageResult<ReportService.HistoryItem> history(String user, String mode, int page, int size) {
        int offset = PageResult.offset(page, size);
        return new PageResult<>(mapper.count(user, mode), page, size, mapper.history(user, mode, size, offset));
    }

    public ReportService.RetrainLink link(String user, String report, String evaluation, String target) {
        var link = new ReportService.RetrainLink(UUID.randomUUID().toString(), evaluation, target, System.currentTimeMillis());
        mapper.link(user, report, link);
        return link;
    }

    public List<ReportService.RetrainLink> links(String user, String report) {
        return mapper.links(user, report);
    }
}
