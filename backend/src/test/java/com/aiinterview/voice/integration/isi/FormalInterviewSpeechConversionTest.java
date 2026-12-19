package com.aiinterview.voice.integration.isi;

import com.aiinterview.common.Transcription;

import com.aiinterview.formal.service.ModelClient;
import com.aiinterview.user.persistence.User;
import com.aiinterview.user.persistence.UserMapper;
import com.aiinterview.voice.service.SpeechProvider;
import com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PreDestroy;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.autoconfigure.web.servlet.MockMvcPrint;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.mock.http.client.MockClientHttpResponse;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.web.client.RestClient;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@ActiveProfiles("test")
class FormalInterviewSpeechConversionTest {
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired UserMapper users;
    @Autowired IsiRealtimeTranscriber asr;
    @Autowired ConverterFixture converterFixture;
    @MockitoBean ModelClient model;

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry properties) {
        properties.add("spring.datasource.url",
                () -> "jdbc:h2:mem:formal_speech_conversion_test;MODE=MySQL;DB_CLOSE_DELAY=-1;DATABASE_TO_LOWER=TRUE");
    }

    @Test
    void formalSubmitAndRetryConvertInMemoryAudioThroughRealFfmpegPcmConverter() throws Exception {
        reset(asr);
        Files.deleteIfExists(converterFixture.logFile());

        String student = actor(false);
        String admin = actor(true);
        long jobId = createQuestionFixture(admin);
        String projectId = confirmedProject(student);

        when(model.available()).thenReturn(true);
        when(model.completeJson(anyString(), any()))
                .thenReturn(json.createObjectNode().put("question", "你在课程项目中如何排查性能瓶颈？"),
                        json.createObjectNode().put("question", "优化索引后你是如何验证耗时改善的？"));

        byte[] introWav = FfmpegPcmConverterTest.sampleWav((byte) 0x12, (byte) 0x34);
        byte[] projectWav = FfmpegPcmConverterTest.sampleWav((byte) 0x56, (byte) 0x78);

        when(asr.transcribe(eq("formal-test-app"), eq("formal-test-token"), eq(introWav), any()))
                .thenReturn(new Transcription("你好，我叫测试同学，主要负责后端接口开发。"));
        when(asr.transcribe(eq("formal-test-app"), eq("formal-test-token"), eq(projectWav), any()))
                .thenThrow(new IllegalStateException("temporary ASR outage"))
                .thenReturn(new Transcription("我通过慢查询日志定位索引问题并优化了接口耗时。"));

        String root = "/api/formal-interviews";
        JsonNode session = parse(send(post(root), student, Map.of("roleId", jobId, "projectId", projectId))
                .andExpect(status().isCreated()));
        String sessionPath = root + "/" + session.path("id").asText();

        // Turn 1: direct upload converts in-memory ByteArrayResource via real FfmpegPcmConverter.
        String introTurn = sessionPath + "/turns/" + session.at("/turn/id").asText();
        good(post(introTurn + "/start"), student, null);
        good(post(introTurn + "/stop"), student, null);
        JsonNode afterIntro = good(multipart(introTurn + "/audio")
                .file(new MockMultipartFile("audio", "intro.wav", "audio/wav", introWav)), student, null);
        assertThat(afterIntro.at("/turn/text").asText()).contains("课程项目");

        // Turn 2: first transcription fails after saving audio, then retry converts stored bytes cleanly.
        String projectTurn = sessionPath + "/turns/" + afterIntro.at("/turn/id").asText();
        good(post(projectTurn + "/start"), student, null);
        good(post(projectTurn + "/stop"), student, null);
        send(multipart(projectTurn + "/audio")
                .file(new MockMultipartFile("audio", "project.wav", "audio/x-wav", projectWav)), student, null)
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("ASR_UNAVAILABLE"));
        assertThat(good(get(sessionPath), student, null).path("state").asText()).isEqualTo("PROCESSING");

        JsonNode afterRetry = good(post(projectTurn + "/retry"), student, null);
        assertThat(afterRetry.at("/turn/text").asText()).contains("如何验证");
        assertThat(afterRetry.at("/turn/stage").isMissingNode()).isTrue();

        verify(asr).transcribe(eq("formal-test-app"), eq("formal-test-token"), eq(introWav), any());
        List<String> conversions = Files.readAllLines(converterFixture.logFile(), StandardCharsets.UTF_8);
        assertThat(conversions).hasSize(3);
        for (String entry : conversions) {
            String[] parts = entry.trim().split("\\|", 2);
            assertThat(parts).hasSize(2);
            assertThat(parts[0]).isEqualTo("wav");
            assertThat(Files.exists(Path.of(parts[1]))).isFalse();
        }
    }

    private long createQuestionFixture(String admin) throws Exception {
        long job = good(post("/api/admin/content/jobs"), admin, Map.of(
                "name", "正式模拟转换岗位-" + UUID.randomUUID(),
                "description", "岗位介绍",
                "requirements", "Java",
                "interviewFocus", "项目深挖",
                "enabled", true,
                "sortOrder", 0)).path("id").asLong();
        long category = good(post("/api/admin/content/categories"), admin, Map.of(
                "jobId", job,
                "name", "后端基础",
                "description", "后端核心问题",
                "enabled", true,
                "sortOrder", 0)).path("id").asLong();
        good(post("/api/admin/content/questions"), admin, Map.of(
                "jobId", job,
                "categoryId", category,
                "title", "事务隔离级别",
                "content", "请说明常见事务隔离级别及其解决的问题",
                "difficulty", "MEDIUM",
                "referencePoints", "脏读、不可重复读、幻读",
                "sourceNote", "自动化测试",
                "enabled", true));
        good(post("/api/admin/content/questions"), admin, Map.of(
                "jobId", job, "categoryId", category, "title", "索引原理",
                "content", "请说明数据库索引的用途", "difficulty", "MEDIUM",
                "referencePoints", "查询效率和维护开销", "sourceNote", "自动化测试", "enabled", true));
        return job;
    }

    private String confirmedProject(String student) throws Exception {
        byte[] pdf;
        try (var doc = new PDDocument(); var buffer = new ByteArrayOutputStream()) {
            doc.addPage(new PDPage());
            doc.save(buffer);
            pdf = buffer.toByteArray();
        }
        var resume = good(multipart("/api/resumes")
                .file(new MockMultipartFile("file", "resume.pdf", "application/pdf", pdf)), student, null);
        String path = "/api/resumes/" + resume.at("/summary/id").asText();
        var draft = good(put(path + "/parsed-data"), student, Map.of(
                "expectedRevision", resume.at("/summary/revision").asInt(),
                "payload", Map.of(
                        "education", List.of(),
                        "skills", List.of("Java"),
                        "internships", List.of(),
                        "projects", List.of(Map.of(
                                "name", "课程项目",
                                "goal", "实现业务系统",
                                "responsibility", "后端接口与性能调优",
                                "techStack", List.of("Java", "MySQL"),
                                "difficulty", "",
                                "solution", "",
                                "result", "",
                                "improvement", "")))));
        good(post(path + "/confirm"), student, Map.of("expectedRevision", draft.at("/summary/revision").asInt()));
        return good(get(path + "/projects"), student, null).at("/0/id").asText();
    }

    private String actor(boolean administrator) throws Exception {
        String account = "fc" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        String password = "T9-" + UUID.randomUUID();
        var registered = good(post("/api/auth/register"), null,
                Map.of("account", account, "password", password, "nickname", "测试账号"));
        if (administrator) {
            users.update(null, new UpdateWrapper<User>().eq("id", registered.path("id").asText()).set("role", "ADMIN"));
        }
        return "Bearer " + good(post("/api/auth/login"), null, Map.of("account", account, "password", password))
                .path("accessToken").asText();
    }

    private ResultActions send(MockHttpServletRequestBuilder request, String auth, Object body) throws Exception {
        if (auth != null) request.header("Authorization", auth);
        if (body != null) request.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body));
        return mvc.perform(request);
    }

    private JsonNode good(MockHttpServletRequestBuilder request, String auth, Object body) throws Exception {
        return parse(send(request, auth, body).andExpect(status().is2xxSuccessful()));
    }

    private JsonNode parse(ResultActions result) throws Exception {
        return json.readTree(result.andExpect(jsonPath("$.code").value("OK")).andReturn()
                .getResponse().getContentAsByteArray()).path("data");
    }

    static final class ConverterFixture {
        private final Path dir;
        private final Path logFile;
        private final Path executable;

        ConverterFixture() throws IOException {
            this.dir = Files.createTempDirectory("formal-ffmpeg-test-");
            this.logFile = dir.resolve("conversions.log");
            this.executable = FfmpegPcmConverterTest.createFakeFfmpeg(dir, logFile, false);
        }

        Path logFile() {
            return logFile;
        }

        Path executable() {
            return executable;
        }

        @PreDestroy
        void cleanup() throws IOException {
            Files.deleteIfExists(logFile);
            Files.deleteIfExists(executable);
            Files.deleteIfExists(dir);
        }
    }

    @TestConfiguration
    static class RealConverterSpeechConfiguration {
        @Bean
        ConverterFixture converterFixture() throws IOException {
            return new ConverterFixture();
        }

        @Bean
        IsiRealtimeTranscriber isiRealtimeTranscriber() {
            return mock(IsiRealtimeTranscriber.class);
        }

        @Bean
        SpeechProvider realConverterSpeechProvider(IsiRealtimeTranscriber asr, ConverterFixture fixture) {
            RestClient tokenClient = RestClient.builder()
                    .requestFactory((uri, method) -> new org.springframework.mock.http.client.MockClientHttpRequest(method, uri) {
                        @Override
                        protected org.springframework.http.client.ClientHttpResponse executeInternal() {
                            var response = new MockClientHttpResponse(
                                    "{\"Token\":{\"Id\":\"formal-test-token\",\"ExpireTime\":4102444800}}"
                                            .getBytes(StandardCharsets.UTF_8),
                                    HttpStatus.OK);
                            response.getHeaders().set(HttpHeaders.CONTENT_TYPE, MediaType.APPLICATION_JSON_VALUE);
                            return response;
                        }
                    }).build();
            var tokens = new IsiTokenService(tokenClient, "https://token.example.test/",
                    "test-ak-id", "test-ak-secret", Clock.fixed(Instant.ofEpochSecond(1000), ZoneOffset.UTC));
            return new IsiSpeechProvider(asr, tokenClient, "https://isi.example.test", "formal-test-app", tokens,
                    new FfmpegPcmConverter(fixture.executable().toString(), 300)::convert);
        }
    }
}
