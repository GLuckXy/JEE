package com.aiinterview.formal.integration;

import com.aiinterview.auth.service.UserAccessService;
import com.aiinterview.common.BusinessException;
import com.aiinterview.content.entity.Job;
import com.aiinterview.content.service.ContentService;
import com.aiinterview.content.service.QuestionQueryService;
import com.aiinterview.formal.service.InterviewCatalog;
import com.aiinterview.report.service.engine.ReferencePointAnalyzer;
import com.aiinterview.resume.service.ResumeQueryService;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Stream;
import org.springframework.stereotype.Component;

@Component
public class InterviewCatalogAdapter implements InterviewCatalog {
    private final ContentService content;
    private final QuestionQueryService questions;
    private final ReferencePointAnalyzer points;
    private final ResumeQueryService resumes;
    private final UserAccessService access;
    private final ObjectMapper json;

    public InterviewCatalogAdapter(ContentService content, QuestionQueryService questions, ReferencePointAnalyzer points,
                                   ResumeQueryService resumes, UserAccessService access, ObjectMapper json) {
        this.content = content;
        this.questions = questions;
        this.points = points;
        this.resumes = resumes;
        this.access = access;
        this.json = json;
    }

    @Override public List<Role> roles(String studentId) {
        requireOwner(studentId);
        return content.activeJobs().stream().map(this::roleView).toList();
    }

    @Override public Optional<Role> role(String studentId, Long roleId) {
        requireOwner(studentId);
        return content.activeJobs().stream().filter(job -> job.getId().equals(roleId)).findFirst().map(this::roleView);
    }

    @Override public List<ProjectOption> confirmedProjects(String studentId) {
        requireOwner(studentId);
        return resumes.listConfirmedResumes().stream().flatMap(resume -> resumes.listConfirmedProjects(resume.id()).stream()
                .map(project -> new ProjectOption(project.id(), project.name(), resume.id()))).toList();
    }

    @Override public List<ResumeOption> confirmedResumes(String studentId) {
        requireOwner(studentId);
        return resumes.listConfirmedResumes().stream()
                .map(resume -> new ResumeOption(resume.id(), resume.originalName() + " · V" + resume.version())).toList();
    }

    @Override public Optional<ConfirmedProject> confirmedProject(String studentId, String projectId) {
        requireOwner(studentId);
        try {
            var project = resumes.getConfirmedProject(projectId);
            String summary = String.join("；", Stream.of(project.goal(), project.difficulty(), project.solution(),
                    project.result(), project.improvement()).filter(value -> value != null && !value.isBlank()).toList());
            return Optional.of(new ConfirmedProject(project.id(), project.name(), project.responsibility(), project.techStack(), summary));
        } catch (BusinessException error) {
            if (error.status.value() == 404 || error.status.value() == 409) return Optional.empty();
            throw error;
        }
    }

    @Override public Optional<ConfirmedResume> confirmedResume(String studentId, String resumeId) {
        requireOwner(studentId);
        try {
            var resume = resumes.getConfirmedResume(resumeId).payload();
            var projects = resumes.listConfirmedProjects(resumeId).stream().map(this::projectView).toList();
            var education = resume.education().stream().map(item -> new ResumeFact(item.organization(), item.title(), item.period(), item.description())).toList();
            var internships = resume.internships().stream().map(item -> new ResumeFact(item.organization(), item.title(), item.period(), item.description())).toList();
            return Optional.of(new ConfirmedResume(resumeId, resume.skills(), education, internships, projects));
        } catch (BusinessException error) {
            if (error.status.value() == 404 || error.status.value() == 409) return Optional.empty();
            throw error;
        }
    }

    @Override public List<TechnicalQuestion> technicalQuestions(Long roleId) {
        // A formal interview picks a small, varied subset.  Do not reduce the catalog to its
        // first row here: the same catalog is also the source for focused practice.
        return questions.selectForTraining(roleId, null, null, 100, Set.of()).stream().map(question -> {
            var metadata = content.questionMetadata(question.id());
            return new TechnicalQuestion(question.id(), question.categoryId(), content.getCategory(question.categoryId(), false).getName(),
                    question.content(), points.splitPoints(question.referencePoints()),
                    metadata == null ? "技术题" : metadata.getQuestionType());
        }).toList();
    }

    @Override public List<FollowUpTemplate> questionFollowUps(Long questionId) {
        var row = content.questionMetadata(questionId);
        return row == null ? List.of() : parseFollowUps(row.getFollowUpTemplates());
    }

    @Override public List<FollowUpTemplate> projectFollowUpTemplates(Long roleId) {
        return content.activeQuestionMetadata(roleId, "项目经历追问题").stream()
                .flatMap(row -> parseFollowUps(row.getFollowUpTemplates()).stream())
                .toList();
    }

    @Override public List<KnowledgeSnippet> knowledge(Long roleId, Long categoryId) {
        return content.activeKnowledge(roleId, categoryId, 3).stream().map(chunk ->
                new KnowledgeSnippet(chunk.getTitle(), chunk.getContent(), chunk.getTags(), chunk.getSourceNote())).toList();
    }

    private Role roleView(Job job) {
        String focus = job.getInterviewFocus();
        return new Role(job.getId(), job.getName(), focus == null || focus.isBlank() ? List.of() : List.of(focus));
    }

    private ConfirmedProject projectView(com.aiinterview.resume.dto.ResumeViews.Project project) {
        String summary = String.join("；", Stream.of(project.goal(), project.difficulty(), project.solution(),
                project.result(), project.improvement()).filter(value -> value != null && !value.isBlank()).toList());
        return new ConfirmedProject(project.id(), project.name(), project.responsibility(), project.techStack(), summary);
    }

    private List<FollowUpTemplate> parseFollowUps(String raw) {
        if (raw == null || raw.isBlank()) return List.of();
        try {
            JsonNode root = json.readTree(raw);
            if (!root.isArray()) return List.of();
            var result = new java.util.ArrayList<FollowUpTemplate>();
            for (JsonNode item : root) {
                String id = item.path("模板ID").asText(item.path("追问ID").asText("")).strip();
                String purpose = item.path("考察目的").asText("").strip();
                String trigger = item.path("触发条件").asText("").strip();
                String prompt = item.path("模板").asText(item.path("追问").asText("")).strip();
                String basis = item.path("评价依据").asText("").strip();
                if (!prompt.isBlank()) result.add(new FollowUpTemplate(id, purpose, trigger, prompt, basis));
            }
            return List.copyOf(result);
        } catch (Exception ignored) {
            return List.of();
        }
    }

    private void requireOwner(String studentId) {
        if (!access.requireStudent().id().equals(studentId)) throw BusinessException.missing("STUDENT_NOT_FOUND");
    }
}
