package com.aiinterview.config;

import org.junit.jupiter.api.Test;
import org.springframework.boot.SpringApplication;
import org.springframework.mock.env.MockEnvironment;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class LocalSpeechLaunchEnvironmentTest {
    @Test
    void localSpeechUsesEphemeralH2AndPreservesOptionalLocalAiConfiguration() {
        var environment = new MockEnvironment()
                .withProperty("training.speech.isi-access-key-id", "synthetic-id")
                .withProperty("training.speech.isi-access-key-secret", "synthetic-secret")
                .withProperty("training.speech.isi-app-key", "synthetic-app")
                .withProperty("server.address", "0.0.0.0")
                .withProperty("spring.datasource.url", "jdbc:mysql://example.invalid/prod")
                .withProperty("app.evaluation.ai.enabled", "true")
                .withProperty("app.evaluation.ai.api-key", "synthetic-deepseek-key")
                .withProperty("interview.ai.key", "synthetic-deepseek-key");
        environment.setActiveProfiles("local-speech");

        new LocalSpeechLaunchEnvironment().postProcessEnvironment(environment, new SpringApplication());

        assertThat(environment.getProperty("server.address")).isEqualTo("127.0.0.1");
        assertThat(environment.getProperty("spring.datasource.url")).startsWith("jdbc:h2:mem:local-speech-");
        assertThat(environment.getProperty("spring.sql.init.schema-locations"))
                .contains("008_operation_log.sql", "009_knowledge_chunks.sql", "010_question_bank_metadata.sql");
        assertThat(environment.getProperty("training.speech.provider")).isEqualTo("isi");
        assertThat(environment.getProperty("training.speech.isi-access-key-id")).isEqualTo("synthetic-id");
        assertThat(environment.getProperty("training.speech.isi-access-key-secret")).isEqualTo("synthetic-secret");
        assertThat(environment.getProperty("training.speech.isi-app-key")).isEqualTo("synthetic-app");
        assertThat(environment.getProperty("app.evaluation.ai.enabled")).isEqualTo("true");
        assertThat(environment.getProperty("app.evaluation.ai.api-key")).isEqualTo("synthetic-deepseek-key");
        assertThat(environment.getProperty("interview.ai.key")).isEqualTo("synthetic-deepseek-key");
        assertThat(environment.getProperty("app.jwt-secret")).matches("[0-9a-f]{64}");
    }

    @Test
    void localSpeechCannotBeCombinedWithAnotherProfileOrAdminBootstrap() {
        var multipleProfiles = new MockEnvironment();
        multipleProfiles.setActiveProfiles("local-speech", "prod");
        assertThatThrownBy(() -> new LocalSpeechLaunchEnvironment()
                .postProcessEnvironment(multipleProfiles, new SpringApplication()))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("only the local-speech profile");

        var bootstrap = new MockEnvironment().withProperty("bootstrap-admin", "true");
        bootstrap.setActiveProfiles("local-speech");
        assertThatThrownBy(() -> new LocalSpeechLaunchEnvironment()
                .postProcessEnvironment(bootstrap, new SpringApplication()))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("unavailable");
    }

    @Test
    void unrelatedProfilesRemainUntouched() {
        var environment = new MockEnvironment().withProperty("training.speech.provider", "none");
        environment.setActiveProfiles("demo");

        new LocalSpeechLaunchEnvironment().postProcessEnvironment(environment, new SpringApplication());

        assertThat(environment.getProperty("training.speech.provider")).isEqualTo("none");
        assertThat(environment.getPropertySources().contains(LocalSpeechLaunchEnvironment.PROPERTY_SOURCE)).isFalse();
    }
}
