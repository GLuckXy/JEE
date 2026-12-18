package com.aiinterview.formal.persistence;

import org.apache.ibatis.annotations.*;

@Mapper
public interface InterviewMapper {
    record SessionRow(String studentId, String payload) {}
    record Sound(String studentId, String mediaType, byte[] recording) {}

    @Insert("""
        INSERT INTO fi_session (session_id,student_id,role_id,created_at,ended_at,payload)
        VALUES (#{id},#{owner},#{role},#{created},#{ended},#{payload})
        """)
    void insert(String id, String owner, Long role, long created, long ended, String payload);

    @Select("""
        <script>SELECT student_id, payload FROM fi_session WHERE session_id=#{id} AND student_id=#{owner}
        <if test="lock"> FOR UPDATE</if></script>
        """)
    SessionRow read(String owner, String id, boolean lock);

    @Insert("INSERT INTO fi_scope(session_id,mode) VALUES(#{id},#{mode})")
    void scope(String id,String mode);

    @Update("UPDATE fi_scope SET effective_ms=#{ms},answered=#{answered} WHERE session_id=#{id}")
    void complete(String id,long ms,long answered);

    @Update("""
        UPDATE fi_session SET payload=#{payload},ended_at=#{ended},end_reason=#{reason}
        WHERE session_id=#{id} AND student_id=#{owner}
        """)
    void update(String owner, String id, String payload, long ended, String reason);

    @Select("""
        SELECT s.student_id,a.media_type,a.recording FROM fi_audio a JOIN fi_session s ON s.session_id=a.session_id
        WHERE s.student_id=#{owner} AND a.session_id=#{id} AND a.turn_id=#{turn}
        """)
    Sound audio(String owner, String id, String turn);

    @Insert("""
        INSERT INTO fi_audio (session_id,turn_id,media_type,recording)
        VALUES (#{id},#{turn},#{type},#{bytes})
        """)
    void saveAudio(String id, String turn, String type, byte[] bytes);
}
