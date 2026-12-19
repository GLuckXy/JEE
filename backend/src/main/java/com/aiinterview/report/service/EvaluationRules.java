package com.aiinterview.report.service;

import com.aiinterview.common.BusinessException;
import com.aiinterview.common.JsonCodec;
import com.aiinterview.report.service.engine.DimensionWeightParser;
import com.aiinterview.report.service.engine.DimensionWeights;
import com.fasterxml.jackson.databind.JsonNode;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.apache.ibatis.annotations.*;
import org.springframework.stereotype.Service;

@Service
public class EvaluationRules {
    public record Rule(String id, String name, String modeScope, JsonNode weights, boolean enabled, boolean published, long updatedAt) {}
    public record Write(@NotBlank @Size(max = 80) String name, @NotNull @Pattern(regexp = "ALL|NORMAL|SPECIAL|FORMAL") String modeScope,
                        @NotNull Map<String, Integer> weights, boolean enabled, boolean published) {}

    public record Stored(String id, String name, String modeScope, String weights, boolean enabled, boolean published, long updatedAt) {}

    @Mapper
    public interface RulesMapper {
        String COLUMNS = "SELECT id,name,mode_scope,dimension_weights,enabled,published,updated_at FROM rp_evaluation_rule ";
        @Select(COLUMNS + "ORDER BY updated_at DESC,id DESC")
        List<Stored> list();
        @Select(COLUMNS + "WHERE id=#{id}")
        Stored find(String id);
        @Select(COLUMNS + """
            WHERE enabled=TRUE AND published=TRUE AND mode_scope IN (#{mode},'ALL')
            ORDER BY CASE WHEN mode_scope=#{mode} THEN 0 ELSE 1 END, updated_at DESC,id DESC LIMIT 1
            """)
        Stored resolve(String mode);
        @Insert("""
            INSERT INTO rp_evaluation_rule (id,name,mode_scope,dimension_weights,enabled,published,updated_at)
            VALUES (#{id},#{name},#{modeScope},#{weights},#{enabled},#{published},#{updatedAt})
            """)
        void insert(Stored row);
        @Update("""
            UPDATE rp_evaluation_rule SET name=#{name},mode_scope=#{modeScope},dimension_weights=#{weights},
            enabled=#{enabled},published=#{published},updated_at=#{updatedAt} WHERE id=#{id}
            """)
        int update(Stored row);
        @Update("UPDATE rp_evaluation_rule SET enabled=#{enabled},published=#{published},updated_at=#{now} WHERE id=#{id}")
        int status(String id, boolean enabled, boolean published, long now);
    }

    private final RulesMapper mapper;
    private final JsonCodec json;
    private final DimensionWeightParser weights;

    public EvaluationRules(RulesMapper mapper, JsonCodec json, DimensionWeightParser weights) {
        this.mapper = mapper;
        this.json = json;
        this.weights = weights;
    }

    private Rule decode(Stored row) {
        return new Rule(row.id(), row.name(), row.modeScope(), json.tree(row.weights()), row.enabled(), row.published(), row.updatedAt());
    }

    public List<Rule> list() {
        return mapper.list().stream().map(this::decode).toList();
    }

    public Rule find(String id) {
        var row = mapper.find(id);
        if (row == null) throw BusinessException.missing("RULE_NOT_FOUND");
        return decode(row);
    }

    public Rule resolve(String mode) {
        var row = mapper.resolve(mode);
        return row != null ? decode(row) : new Rule(null, "默认五维规则", "ALL",
                json.tree(weights.format(weights.defaultWeights())), true, true, 0);
    }

    public Rule save(String id, Write input) {
        var row = new Stored(id == null ? UUID.randomUUID().toString() : id, input.name().strip(), input.modeScope(),
                weights.validateAndSerialize(input.weights()), input.enabled(), input.published(), System.currentTimeMillis());
        if (id == null) mapper.insert(row);
        else if (mapper.update(row) == 0) throw BusinessException.missing("RULE_NOT_FOUND");
        return find(row.id());
    }

    public Rule status(String id, boolean enabled, boolean published) {
        if (mapper.status(id, enabled, published, System.currentTimeMillis()) == 0) throw BusinessException.missing("RULE_NOT_FOUND");
        return find(id);
    }
}
