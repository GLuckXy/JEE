package com.aiinterview.formal.persistence;

import com.aiinterview.formal.domain.InterviewProblem;
import com.aiinterview.formal.domain.InterviewRecords;
import com.aiinterview.formal.domain.InterviewSession;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import org.springframework.transaction.support.TransactionTemplate;
import java.util.Optional;
import java.util.UUID;
import java.util.function.BiConsumer;
import java.util.function.Function;
import org.springframework.transaction.PlatformTransactionManager;

public final class SqlInterviewStore {
    private static final String LOCAL_AUDIO_PREFIX = "local:";
    private final InterviewMapper mapper;
    private final TransactionTemplate transactions;
    private final ObjectMapper json;
    private final BiConsumer<String, UUID> completion;
    private final Path localAudioRoot;

    public SqlInterviewStore(InterviewMapper mapper, PlatformTransactionManager manager, ObjectMapper json, BiConsumer<String, UUID> completion, Path localAudioRoot) {
        this.mapper = mapper;
        this.transactions = new TransactionTemplate(manager);
        this.json = json;
        this.completion = completion;
        this.localAudioRoot = localAudioRoot;
    }

    public void insert(InterviewSession session) {
        transactions.executeWithoutResult(status -> {
            mapper.insert(session.id.toString(), session.studentId, session.roleId, session.createdAt, session.endedAt, encode(session));
            if (session.rubric != null) mapper.scope(session.id.toString(),session.mode);
        });
    }

    private String encode(InterviewSession session) {
        try {
            return json.writeValueAsString(session);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("无法保存面试会话", e);
        }
    }

    public <T> T change(String studentId, UUID sessionId, Function<Transaction, T> change) {
        return transactions.execute(status -> {
            var session = read(studentId, sessionId, true).orElseThrow(() -> InterviewProblem.notFound("面试会话不存在"));
            boolean wasEnded = session.state == InterviewSession.State.ENDED;
            T result = change.apply(new Transaction(mapper, session, localAudioRoot));
            mapper.update(studentId, sessionId.toString(), encode(session), session.endedAt,
                    session.endReason == null ? null : session.endReason.name());
            // SessionCompleted is handled by a transactional listener after commit.
            if (!wasEnded && session.state == InterviewSession.State.ENDED) {
                if (session.rubric != null) mapper.complete(sessionId.toString(),session.turns.stream().mapToLong(t -> t.usedMillis).sum(),
                        session.turns.stream().filter(t -> t.status == InterviewRecords.AnswerStatus.TRANSCRIBED).count());
                completion.accept(studentId, sessionId);
            }
            return result;
        });
    }

    public Optional<InterviewSession> find(String studentId, UUID sessionId) {
        return read(studentId, sessionId, false);
    }

    private Optional<InterviewSession> read(String owner, UUID id, boolean lock) {
        var row = mapper.read(owner, id.toString(), lock);
        if (row == null || !owner.equals(row.studentId())) return Optional.empty();
        try {
            return Optional.of(json.readValue(row.payload(), InterviewSession.class));
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("无法读取面试会话", e);
        }
    }

    public Optional<InterviewRecords.Audio> audio(String owner, UUID sessionId, UUID turnId) {
        var row = mapper.audio(owner, sessionId.toString(), turnId.toString());
        if (row == null || !owner.equals(row.studentId())) return Optional.empty();
        var recording = row.recording();
        if (recording.length == LOCAL_AUDIO_PREFIX.length() + 36) {
            String reference = new String(recording, StandardCharsets.US_ASCII);
            if (reference.startsWith(LOCAL_AUDIO_PREFIX)) return readLocalAudio(row.mediaType(), reference);
        }
        return Optional.of(new InterviewRecords.Audio(row.mediaType(), recording));
    }

    private Optional<InterviewRecords.Audio> readLocalAudio(String mediaType, String reference) {
        if (localAudioRoot == null) return Optional.empty();
        try {
            var id = UUID.fromString(reference.substring(LOCAL_AUDIO_PREFIX.length()));
            try (var stream = Files.newInputStream(localAudioRoot.resolve(id + ".bin"))) {
                var bytes = stream.readNBytes(InterviewRecords.Audio.MAX_BYTES + 1);
                if (bytes.length == 0 || bytes.length > InterviewRecords.Audio.MAX_BYTES) {
                    throw new IllegalStateException("本机面试音频大小无效");
                }
                return Optional.of(new InterviewRecords.Audio(mediaType, bytes));
            }
        } catch (NoSuchFileException e) {
            return Optional.empty();
        } catch (IOException | IllegalArgumentException e) {
            throw new IllegalStateException("无法读取本机面试音频", e);
        }
    }

    public record Transaction(InterviewMapper mapper, InterviewSession session, Path localAudioRoot) {
        public void saveAudio(UUID turnId, InterviewRecords.Audio audio) {
            try {
                UUID fileId = localAudioRoot == null ? null : UUID.randomUUID();
                byte[] stored = fileId == null ? audio.bytes()
                        : (LOCAL_AUDIO_PREFIX + fileId).getBytes(StandardCharsets.US_ASCII);
                mapper.saveAudio(session.id.toString(), turnId.toString(), audio.mediaType(), stored);
                if (fileId != null) {
                    Files.createDirectories(localAudioRoot);
                    Files.write(localAudioRoot.resolve(fileId + ".bin"), audio.bytes(), StandardOpenOption.CREATE_NEW);
                }
            } catch (IOException e) {
                throw new IllegalStateException("无法保存面试音频", e);
            }
        }
    }
}
