package com.aiinterview.formal.service;

import java.util.List;
import java.util.Optional;

public interface InterviewCatalog {
    List<Role> roles(String studentId);

    List<ProjectOption> confirmedProjects(String studentId);

    List<ResumeOption> confirmedResumes(String studentId);

    Optional<Role> role(String studentId, Long roleId);

    Optional<ConfirmedProject> confirmedProject(String studentId, String projectId);

    Optional<ConfirmedResume> confirmedResume(String studentId, String resumeId);

    List<TechnicalQuestion> technicalQuestions(Long roleId);

    List<KnowledgeSnippet> knowledge(Long roleId, Long categoryId);

    List<FollowUpTemplate> questionFollowUps(Long questionId);

    List<FollowUpTemplate> projectFollowUpTemplates(Long roleId);

    record Role(Long id, String name, List<String> skills) {}

    record ProjectOption(String id, String name, String resumeId) {}

    record ResumeOption(String id, String label) {}

    // Map only confirmed training fields. Exclude identity, contact and file data.
    record ConfirmedProject(String id, String name, String responsibilities,
                            List<String> technologies, String summary) {}

    record ResumeFact(String organization, String title, String period, String description) {}

    /** A confirmed resume snapshot is the source of personalised opening questions. */
    record ConfirmedResume(String id, List<String> skills, List<ResumeFact> education,
                           List<ResumeFact> internships, List<ConfirmedProject> projects) {}

    record TechnicalQuestion(Long id, Long categoryId, String topic, String text, List<String> referencePoints,
                             String questionType) {}

    record FollowUpTemplate(String id, String purpose, String trigger, String prompt, String evaluationBasis) {}

    /** Curated retrieval result for a single technical topic; never taken from a candidate's resume. */
    record KnowledgeSnippet(String title, String content, String tags, String sourceNote) {}
}
