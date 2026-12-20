package com.aiinterview.formal.service;

import com.aiinterview.formal.domain.InterviewProblem;
import com.aiinterview.formal.domain.InterviewRecords;
import com.aiinterview.formal.domain.InterviewSession;
import com.aiinterview.formal.persistence.SqlInterviewStore;
import com.aiinterview.voice.service.TranscriptCorrector;
import java.time.Clock;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import static com.aiinterview.formal.domain.InterviewRecords.AnswerStatus.NO_ANSWER;
import static com.aiinterview.formal.domain.InterviewRecords.AnswerStatus.TRANSCRIBED;
import static com.aiinterview.formal.domain.InterviewSession.State.*;

public final class InterviewService implements InterviewRecords {
    private final SqlInterviewStore store;
    private final InterviewCatalog catalog;
    private final SpeechTranscriber speech;
    private final ProjectDeepDive projects;
    private final SpeechRhythmAnalyzer rhythm;
    private final Clock clock;
    private final TranscriptCorrector corrector;

    public InterviewService(SqlInterviewStore store, InterviewCatalog catalog, SpeechTranscriber speech,
                     ProjectDeepDive projects, SpeechRhythmAnalyzer rhythm, Clock clock, TranscriptCorrector corrector) {
        this.store = store;
        this.catalog = catalog;
        this.speech = speech;
        this.projects = projects;
        this.rhythm = rhythm;
        this.clock = clock;
        this.corrector = corrector;
    }

    public Options options(String studentId) {
        return new Options(catalog.roles(studentId), catalog.confirmedProjects(studentId), catalog.confirmedResumes(studentId),
                speech.available(), projects.available());
    }

    public record Opening(String text, String style) {}

    public Opening opening(String owner, Long roleId, String resumeId) {
        var role = catalog.role(owner,roleId).orElseThrow(() -> InterviewProblem.notFound("岗位不存在"));
        var resume = catalog.confirmedResume(owner,resumeId).orElseThrow(() -> InterviewProblem.notFound("简历不存在"));
        return new Opening(introductionQuestion(role,resume), style(roleId,resumeId));
    }

    private String style(Long roleId, String resumeId) {
        return List.of("balanced","gentle","direct").get(Math.floorMod(java.util.Objects.hash(roleId,resumeId),3));
    }

    public View create(String studentId, Long roleId, String resumeId, String projectId) {
        if (roleId == null || (blank(resumeId) && blank(projectId))) {
            throw InterviewProblem.badRequest("请选择岗位和已确认简历");
        }
        String selectedStyle = style(roleId,resumeId);
        if (!speech.available()) {
            throw InterviewProblem.speechUnavailable();
        }
        if (!projects.available()) throw InterviewProblem.modelUnavailable();
        var role = catalog.role(studentId, roleId).orElseThrow(() -> InterviewProblem.notFound("岗位不存在"));
        final String requestedProject = projectId;
        var resume = !blank(resumeId) ? catalog.confirmedResume(studentId, resumeId)
                : catalog.confirmedResumes(studentId).stream()
                    .map(option -> catalog.confirmedResume(studentId, option.id()))
                    .flatMap(Optional::stream)
                    .filter(item -> item.projects().stream().anyMatch(project -> project.id().equals(requestedProject)))
                    .findFirst();
        var confirmedResume = resume.orElseThrow(() -> InterviewProblem.notFound("当前学生没有该已确认简历"));
        InterviewSession session = new InterviewSession();
        session.id = UUID.randomUUID();
        var selected = !blank(projectId) ? confirmedResume.projects().stream().filter(item -> item.id().equals(requestedProject)).findFirst()
                .orElseThrow(() -> InterviewProblem.notFound("该项目不属于所选简历")) : null;
        boolean deep = selected != null;
        session.mode = deep ? "DEEP_DIVE" : "FORMAL";
        session.rubric = deep ? "project-1" : "formal-0.2";
        session.studentId = studentId;
        session.roleId = roleId;
        session.resumeId = confirmedResume.id();
        session.projectId = deep ? selected.id() : null;
        session.interviewerStyle = selectedStyle;
        session.roleSnapshot = role;
        session.resumeSnapshot = confirmedResume;
        session.projectSnapshot = selected;
        var questions = new ArrayList<InterviewSession.Question>();
        var evidence = confirmedResume.projects();
        var first = deep ? selected : evidence.isEmpty() ? experience(confirmedResume) : evidence.getFirst();
        var second = !deep && evidence.size() > 1 ? evidence.get(1) : first;
        session.practiceContexts = List.of(first, second);
        if (!deep) {
            questions.add(new InterviewSession.Question(Stage.INTRODUCTION, null, null, null,
                    introductionQuestion(role, confirmedResume), List.of("岗位动机", "经历与岗位关联", "条理清晰")));
        }
        String scenario = evidence.isEmpty() ? "也可用课程实践举例。若没有相关开发经历，请另外说明一次接口请求如何被处理。" : "";
        questions.add(new InterviewSession.Question(Stage.PROJECT, null, null, first.name(),
                "围绕「" + first.name() + "」，你亲自负责了什么？请说说交付结果、关键步骤的原理，以及与岗位的联系。" + scenario,
                List.of("个人职责", "关键步骤与原理", "交付结果")));
        questions.add(new InterviewSession.Question(Stage.PROJECT, null, null, second.name(),
                "在「" + second.name() + "」中遇到过什么困难？你如何定位、权衡方案、解释原因并验证效果？实际结果或反思是什么？"
                        + (evidence.isEmpty() ? "若没有技术难点，请另外分析接口超时如何定位与处理。" : ""),
                List.of("实际困难与定位", "个人决策与原理", "验证与反思")));
        if (!deep) {
            for (var technical : selectTechnicalQuestions(roleId, session.id)) {
                questions.add(new InterviewSession.Question(Stage.TECHNICAL, technical.id(), technical.categoryId(), technical.topic(),
                        technical.text(), technical.referencePoints()));
            }
        }
        session.originalQuestions = List.copyOf(questions);
        session.questions = questions.stream().map(q -> {
            if (q.stage() != Stage.TECHNICAL) return q;
            String extension = q.text().contains("volatile") && q.text().contains("线程")
                    ? "如果第一个线程跑完才启动第二个，结果还会一样吗？为什么？"
                    : "请举例推演原理，改变一个关键条件再判断，并说明方案与验证办法。";
            return new InterviewSession.Question(q.stage(),q.id(),q.categoryId(),q.topic(),q.text() + " " + extension,q.referencePoints());
        }).toList();
        session.createdAt = clock.millis();
        session.show(session.questions.get(0), false, session.createdAt);
        store.insert(session);
        return view(session);
    }

    public View get(String studentId, UUID id) {
        return store.change(studentId, id, tx -> {
            tx.session().applyDeadlines(clock.millis());
            return view(tx.session());
        });
    }

    public View start(String studentId, UUID id, UUID turnId) {
        return store.change(studentId, id, tx -> {
            var session = tx.session();
            session.applyDeadlines(clock.millis());
            if (!session.current().id.equals(turnId) || session.state == ENDED) {
                throw InterviewProblem.conflict("当前题目已变更，请刷新会话");
            }
            if (session.state == AWAITING_AUDIO && clock.millis() > session.current().uploadBy) {
                // Replace a failed recording with a new turn id, retaining its time cost.
                if (session.remainingMillis <= 0) throw InterviewProblem.conflict("作答时间已用尽，请恢复上传或结束面试");
                var lost = session.turns.removeLast();
                session.endAfterUpload = null;
                session.show(lost.question,lost.followUp,clock.millis());
            }
            if (session.state == READY) {
                session.start(clock.millis());
            }
            return view(session);
        });
    }

    public View stop(String studentId, UUID id, UUID turnId, boolean finish) {
        return store.change(studentId, id, tx -> {
            var session = tx.session();
            long now = clock.millis();
            session.applyDeadlines(now);
            if (session.current().id.equals(turnId) && session.state != ENDED) {
                if (session.state == RECORDING) {
                    session.stop(now);
                }
                if (finish && session.state == AWAITING_AUDIO) {
                    session.endAfterUpload = EndReason.EARLY_EXIT;
                }
            }
            return view(session);
        });
    }

    public View submit(String studentId, UUID id, UUID turnId, Audio audio) {
        store.change(studentId, id, tx -> {
            var session = tx.session();
            long now = clock.millis();
            session.applyDeadlines(now);
            if (session.turns.stream().anyMatch(turn -> turn.id.equals(turnId) && turn.audioAvailable)) {
                return null;
            }
            if (!session.current().id.equals(turnId) || session.state != AWAITING_AUDIO) {
                throw InterviewProblem.conflict("录音未停止或题目已变更");
            }
            tx.saveAudio(turnId, audio);
            session.current().audioAvailable = true;
            session.state = AUDIO_SAVED;
            return null;
        });
        return retry(studentId, id, turnId);
    }

    public View retry(String studentId, UUID id, UUID turnId) {
        var session = store.find(studentId, id)
                .orElseThrow(() -> InterviewProblem.notFound("面试会话不存在"));
        if (isCurrent(session, turnId, AUDIO_SAVED)) {
            Audio audio = store.audio(studentId, id, turnId)
                    .orElseThrow(() -> InterviewProblem.notFound("当前设备上找不到原录音，请在上传录音的设备上重试"));
            String transcript;
            try {
                transcript = speech.transcribe(audio.bytes(), audio.mediaType()).strip();
                if (transcript.isBlank() || transcript.length() > 12_000) {
                    throw InterviewProblem.speechUnavailable();
                }
            } catch (RuntimeException e) {
                throw InterviewProblem.speechUnavailable();
            }
            var question = session.current().question;
            var corrected = corrector.correct(transcript, question.topic() + " " + question.text());
            session = store.change(studentId, id, tx -> {
                var current = tx.session();
                if (isCurrent(current, turnId, AUDIO_SAVED)) {
                    var turn = current.current();
                    turn.rawTranscript = transcript;
                    turn.transcript = corrected.text().length() <= 12_000 ? corrected.text() : transcript;
                    turn.status = transcript.isEmpty() ? NO_ANSWER : TRANSCRIBED;
                    turn.rhythm = rhythm.analyze(audio.bytes(), audio.mediaType(), turn.shownAt, turn.startedAt, transcript);
                    if ((turn.question.stage() == Stage.PROJECT || turn.question.stage() == Stage.TECHNICAL)
                            && followUpsUsed(current) < 2
                            && turn.status == TRANSCRIBED && current.endAfterUpload == null
                            && current.remainingMillis >= ProjectQuestions.MIN_FOLLOW_UP_MILLIS) {
                        current.state = NEEDS_FOLLOW_UP;
                    } else {
                        current.advance(clock.millis());
                    }
                }
                return current;
            });
        }
        if (isCurrent(session, turnId, NEEDS_FOLLOW_UP)) {
            var turn = session.current();
            Optional<ProjectDeepDive.GeneratedFollowUp> question = followUp(session, turn);
            return completeFollowUp(studentId, id, turnId, question);
        }
        return view(session);
    }

    public View completeFollowUp(String studentId, UUID id, UUID turnId, Optional<ProjectDeepDive.GeneratedFollowUp> question) {
        return store.change(studentId, id, tx -> {
            var session = tx.session();
            if (isCurrent(session, turnId, NEEDS_FOLLOW_UP)) {
                if (question.isPresent()) {
                    var origin = session.current().question;
                    session.show(new InterviewSession.Question(origin.stage(), origin.id(), origin.categoryId(), origin.topic(),
                            question.get().text(), question.get().referencePoints()), true, clock.millis());
                } else {
                    session.advance(clock.millis());
                }
            }
            return view(session);
        });
    }

    public View end(String studentId, UUID id, EndReason reason) {
        if (reason != EndReason.EARLY_EXIT && reason != EndReason.INTERRUPTED) {
            throw InterviewProblem.badRequest("结束原因须为 EARLY_EXIT 或 INTERRUPTED");
        }
        return store.change(studentId, id, tx -> {
            var session = tx.session();
            if (session.state != ENDED) {
                session.end(reason, clock.millis());
            }
            return view(session);
        });
    }

    @Override
    public Optional<CompletedInterview> findCompleted(String studentId, UUID sessionId) {
        return store.find(studentId, sessionId).filter(session -> session.state == ENDED)
                .map(session -> new CompletedInterview(session.id, session.studentId, session.mode, session.roleId,
                        session.projectId, session.endReason, session.createdAt, session.endedAt,
                        session.questions.size() + (int) session.turns.stream().filter(turn -> turn.followUp).count(),
                        session.turns.stream().map(turn -> new Answer(turn.id, turn.question.stage(), turn.followUp,
                                turn.question.id(), turn.question.categoryId(), turn.question.topic(), turn.question.text(), turn.question.referencePoints(),
                                turn.transcript, turn.usedMillis, turn.timedOut, turn.audioAvailable, turn.status, turn.rhythm))
                                .toList(),session));
    }

    @Override
    public Optional<Audio> findAudio(String studentId, UUID sessionId, UUID turnId) {
        return store.audio(studentId, sessionId, turnId);
    }

    private boolean isCurrent(InterviewSession session, UUID turnId, InterviewSession.State state) {
        return session.state == state && session.current().id.equals(turnId);
    }

    private String introductionQuestion(InterviewCatalog.Role role, InterviewCatalog.ConfirmedResume resume) {
        var facts = new ArrayList<String>();
        if (!resume.education().isEmpty()) facts.add(label(resume.education().getFirst(),"学习经历"));
        if (!resume.internships().isEmpty()) facts.add(label(resume.internships().getFirst(),"实习经历"));
        if (!resume.skills().isEmpty()) facts.add(shortName(resume.skills().getFirst()));
        String context = facts.isEmpty() ? "简历里的经历" : String.join("、", facts);
        return "请结合" + context + "做一段简短的自我介绍。为什么选择" + shortName(role.name()) + "岗位，你有哪些匹配的能力？";
    }

    private static String shortName(String value) {
        return value.substring(0,Math.min(26,value.length()));
    }

    private String label(InterviewCatalog.ResumeFact fact,String fallback) {
        String name = blank(fact.organization()) ? fact.title() : fact.organization();
        return blank(name) ? fallback : shortName(name);
    }

    private InterviewCatalog.ConfirmedProject experience(InterviewCatalog.ConfirmedResume resume) {
        var fact = !resume.internships().isEmpty() ? resume.internships().getFirst()
                : !resume.education().isEmpty() ? resume.education().getFirst() : null;
        return new InterviewCatalog.ConfirmedProject(null, fact == null ? "你实际参与过的一次实践" : label(fact,"学习或实习经历"),
                fact == null || blank(fact.description()) ? "请以本次实际陈述为准" : fact.description(),resume.skills(),"");
    }

    private boolean blank(String value) { return value == null || value.isBlank(); }

    private Optional<ProjectDeepDive.GeneratedFollowUp> followUp(InterviewSession session, InterviewSession.Turn turn) {
        var history = currentHistory(session);
        int used = followUpsUsed(session);
        if (turn.question.stage() == Stage.PROJECT) {
            return projects.followUp(session.roleSnapshot, session.practiceContexts.isEmpty() ? session.projectSnapshot
                    : session.practiceContexts.get(session.questionIndex - ("FORMAL".equals(session.mode) ? 1 : 0)),
                    history, catalog.projectFollowUpTemplates(session.roleId), used, session.remainingMillis, session.interviewerStyle);
        }
        if (turn.question.stage() == Stage.TECHNICAL) {
            var original = session.originalQuestions == null ? session.questions.get(session.questionIndex)
                    : session.originalQuestions.get(session.questionIndex);
            var question = new InterviewCatalog.TechnicalQuestion(original.id(), original.categoryId(), original.topic(),
                    original.text(), original.referencePoints(), "技术题");
            return projects.technicalFollowUp(session.roleSnapshot, question,
                    catalog.knowledge(session.roleId, turn.question.categoryId()),
                    catalog.questionFollowUps(turn.question.id()), history, used, session.remainingMillis, session.interviewerStyle);
        }
        return Optional.empty();
    }

    private int followUpsUsed(InterviewSession session) {
        int count = 0;
        for (int i = session.turns.size() - 1; i >= 0 && session.turns.get(i).followUp; i--) count++;
        return count;
    }

    private List<ProjectDeepDive.Exchange> currentHistory(InterviewSession session) {
        int start = session.turns.size() - 1;
        while (start > 0 && session.turns.get(start).followUp) start--;
        return session.turns.subList(start, session.turns.size()).stream()
                .map(item -> new ProjectDeepDive.Exchange(item.question.text(), item.transcript)).toList();
    }

    /**
     * Keep the formal interview broad, while retaining a graceful fallback for legacy or
     * administrator-created question banks, while requiring two distinct technical questions.
     */
    private List<InterviewCatalog.TechnicalQuestion> selectTechnicalQuestions(Long roleId, UUID sessionId) {
        var available = new ArrayList<>(catalog.technicalQuestions(roleId));
        var scoredTechnical = available.stream().filter(question -> !Set.of("项目经历追问题", "行为或沟通题")
                .contains(question.questionType())).toList();
        available = new ArrayList<>(scoredTechnical);
        if (available.size() < 2) throw InterviewProblem.conflict("该岗位至少需要两道可用技术题，请先补充题库");

        Collections.shuffle(available, new java.util.Random(sessionId.getMostSignificantBits() ^ sessionId.getLeastSignificantBits()));
        var byTopic = new LinkedHashMap<Long, InterviewCatalog.TechnicalQuestion>();
        for (var question : available) byTopic.putIfAbsent(question.categoryId(), question);
        var selected = new ArrayList<>(byTopic.values());
        for (var question : available) {
            if (selected.size() >= 2) break;
            if (!selected.contains(question)) selected.add(question);
        }
        return selected.subList(0, 2);
    }

    private View view(InterviewSession session) {
        var turn = session.current();
        long now = clock.millis();
        long left = session.remainingMillis;
        if (session.state == RECORDING) {
            left -= Math.max(0, Math.min(now, turn.deadlineAt) - turn.startedAt);
        }
        return new View(session.id, session.state, session.roleId, session.resumeId, session.projectId, session.interviewerStyle, session.questionIndex + 1,
                session.questions.size(), left, now, session.endReason,
                session.state == ENDED ? null : new Prompt(turn.id, turn.question.stage(),
                        turn.question.text(), turn.followUp, turn.deadlineAt, turn.uploadBy));
    }

    public record Options(List<InterviewCatalog.Role> roles, List<InterviewCatalog.ProjectOption> projects,
                          List<InterviewCatalog.ResumeOption> resumes, boolean asrReady, boolean modelReady) {}

    public record Prompt(UUID id, Stage stage, String text, boolean followUp, long deadlineAt, long uploadBy) {}

    /** The candidate endpoint intentionally excludes scoring-only workflow details. */
    public CandidateView candidateView(View session) {
        CandidatePrompt prompt = session.turn() == null ? null : new CandidatePrompt(session.turn().id(), session.turn().text(),
                session.turn().deadlineAt(), session.turn().uploadBy());
        return new CandidateView(session.id(), candidateState(session.state()), session.roleId(), session.resumeId(), session.interviewerStyle(),
                session.remainingMillis(), session.serverTime(), session.endReason(), prompt);
    }

    private String candidateState(InterviewSession.State state) {
        return switch (state) {
            case AUDIO_SAVED, NEEDS_FOLLOW_UP -> "PROCESSING";
            default -> state.name();
        };
    }

    public record CandidatePrompt(UUID id, String text, long deadlineAt, long uploadBy) {}

    public record CandidateView(UUID id, String state, Long roleId, String resumeId, String interviewerStyle,
                                long remainingMillis, long serverTime, EndReason endReason, CandidatePrompt turn) {}

    public record View(UUID id, InterviewSession.State state, Long roleId, String resumeId, String projectId, String interviewerStyle, int index, int total,
                long remainingMillis, long serverTime, EndReason endReason, Prompt turn) {}
}
