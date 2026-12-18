package com.aiinterview.config;

import java.nio.file.Path;
import java.security.SecureRandom;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.context.config.ConfigDataEnvironmentPostProcessor;
import org.springframework.boot.env.EnvironmentPostProcessor;
import org.springframework.core.Ordered;
import org.springframework.core.env.ConfigurableEnvironment;
import org.springframework.core.env.MapPropertySource;

public final class LocalSpeechLaunchEnvironment implements EnvironmentPostProcessor, Ordered {
    static final String PROPERTY_SOURCE = "localSpeechLaunch";

    @Override
    public int getOrder() {
        return ConfigDataEnvironmentPostProcessor.ORDER + 1;
    }

    @Override
    public void postProcessEnvironment(ConfigurableEnvironment environment, SpringApplication application) {
        if (!environment.matchesProfiles("local-speech")) return;
        if (environment.getActiveProfiles().length != 1) {
            throw new IllegalStateException("Select only the local-speech profile when using local speech mode.");
        }
        if (environment.containsProperty("bootstrap-admin")) {
            throw new IllegalStateException("Administrator bootstrap is unavailable in local speech mode.");
        }

        String runId = UUID.randomUUID().toString();
        String localAppData = System.getenv("LOCALAPPDATA");
        Path root = localAppData == null || localAppData.isBlank()
                ? Path.of("var", "local-speech", runId)
                : Path.of(localAppData, "AIInterview", "runs", runId);
        Map<String, Object> settings = new LinkedHashMap<>();
        settings.put("server.address", "127.0.0.1");
        settings.put("spring.h2.console.enabled", "false");
        settings.put("spring.datasource.url", "jdbc:h2:mem:local-speech-" + runId
                + ";MODE=MySQL;DB_CLOSE_DELAY=-1;DATABASE_TO_LOWER=TRUE");
        settings.put("spring.datasource.username", "sa");
        settings.put("spring.datasource.password", randomSecret());
        settings.put("spring.datasource.driver-class-name", "org.h2.Driver");
        settings.put("spring.sql.init.mode", "always");
        settings.put("spring.sql.init.continue-on-error", "false");
        settings.put("spring.sql.init.schema-locations", String.join(",",
                "classpath:schema-h2.sql", "classpath:migrations/004_content.sql",
                "classpath:migrations/005_training_voice.sql", "classpath:migrations/006_formal.sql",
                "classpath:migrations/007_report.sql", "classpath:migrations/008_operation_log.sql",
                "classpath:migrations/009_knowledge_chunks.sql", "classpath:migrations/010_question_bank_metadata.sql", "classpath:migrations/011_interview_progress.sql"));
        settings.put("app.jwt-secret", randomSecret());
        settings.put("app.storage-root", root.resolve("files").toAbsolutePath().toString());
        settings.put("training.audio-dir", root.resolve("training-audio").toAbsolutePath().toString());
        settings.put("training.speech.provider", "isi");
        settings.put("training.speech.isi-access-key-id",
                environment.getProperty("training.speech.isi-access-key-id", ""));
        settings.put("training.speech.isi-access-key-secret",
                environment.getProperty("training.speech.isi-access-key-secret", ""));
        settings.put("training.speech.isi-app-key", environment.getProperty("training.speech.isi-app-key", ""));
        settings.put("training.speech.isi-region", environment.getProperty("training.speech.isi-region", "cn-shanghai"));
        settings.put("training.speech.ffmpeg-path", environment.getProperty("training.speech.ffmpeg-path", "ffmpeg"));
        environment.getPropertySources().addFirst(new MapPropertySource(PROPERTY_SOURCE, settings) {
            @Override
            public String toString() {
                return getName();
            }
        });
    }

    private static String randomSecret() {
        byte[] bytes = new byte[32];
        new SecureRandom().nextBytes(bytes);
        return HexFormat.of().formatHex(bytes);
    }
}
