package com.aiinterview.formal.config;

import com.aiinterview.formal.integration.DeepSeekClient;
import com.aiinterview.voice.service.TranscriptCorrector;
import com.aiinterview.formal.persistence.SqlInterviewStore;
import com.aiinterview.formal.service.InterviewCatalog;
import com.aiinterview.formal.service.InterviewService;
import com.aiinterview.formal.service.ModelClient;
import com.aiinterview.formal.service.ProjectDeepDive;
import com.aiinterview.formal.service.ProjectQuestions;
import com.aiinterview.formal.service.SpeechTranscriber;
import com.aiinterview.formal.service.SpeechRhythmAnalyzer;
import com.aiinterview.report.domain.SessionCompleted;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.URI;
import java.time.Clock;
import com.aiinterview.formal.persistence.InterviewMapper;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration(proxyBeanMethods = false)
public class FormalInterviewModule {
    @Bean
    @ConditionalOnMissingBean(ModelClient.class)
    ModelClient formalInterviewModel(ObjectMapper json,
                                    @Value("${interview.ai.url:https://api.deepseek.com/chat/completions}") URI url,
                                    @Value("${interview.ai.key:}") String key,
                                    @Value("${interview.ai.model:deepseek-chat}") String model) {
        return new DeepSeekClient(json, url, key, model);
    }

    @Bean
    ProjectDeepDive projectDeepDive(ModelClient client, ObjectMapper json) {
        return new ProjectQuestions(client, json);
    }

    @Bean
    InterviewService formalInterviewService(InterviewMapper mapper, PlatformTransactionManager manager, ObjectMapper json, InterviewCatalog catalog,
                                            SpeechTranscriber speech, ProjectDeepDive projects, TranscriptCorrector corrector,
                                            ObjectProvider<Clock> clock, ApplicationEventPublisher events) {
        return new InterviewService(new SqlInterviewStore(mapper, manager, json,
                (owner, id) -> events.publishEvent(new SessionCompleted(owner, id.toString())), null), catalog, speech, projects,
                new SpeechRhythmAnalyzer(), clock.getIfAvailable(Clock::systemUTC), corrector);
    }
}
