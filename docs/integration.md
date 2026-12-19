# 整合运行与验收

本机 H2 验收和 MySQL 启动步骤见[本机启动与验收](team-test.md)。

## 数据库与首次演示

- 新库按顺序执行 `backend/db/mysql/001_schema.sql` 至 `010_question_bank_metadata.sql`。已有基础表的库先确认 `003_resume_soft_delete.sql` 已执行，再执行尚未应用的迁移；已经运行到 `009` 的库应单独审核并执行 `010`。数据库默认字符集和排序规则使用 `utf8mb4` / `utf8mb4_0900_ai_ci`，与 `001` 中用户主键的外键规则一致。
- 本地 H2 验收自动导入题库并发布四份虚构教学示范。MySQL 模式由管理员在 `#/admin/content` 创建内容或导入[教学样例](../backend/src/main/resources/teaching/content-samples.json)。导入新增带「测试」标记的 Java 后端、Web 前端、软件测试和网络工程岗位，启用其专题、题目和岗位知识片段，并发布配有示范回答、回答结构与原因的典型示范；管理员可撤回或编辑。同名岗位跳过且不覆盖已有内容。每个岗位提供 5–6 道首批题目，技术追问会按专题检索知识片段；评价规则默认使用五维权重。管理员可按训练模式发布规则，新规则作用于之后生成的报告。
- 学生使用同一个入口登录：先在 `#/demos` 观看示范，在 `#/training` 选题、作答并结束，然后从 `#/reports` 查看报告和发起专项复练。在 `#/resumes` 确认本人的简历后可进入 `#/formal`。正式模拟以语音作答，面试官语音可用时默认语音提问并提供字幕开关；项目追问优先从岗位题库保存的项目模板中选择，并把模板的考察目的和评价依据保存为该追问的评分依据；每次提交的首份录音不会被覆盖。

## 可选外部服务

本机 MySQL 运行时可在 `backend/config/local/application.yml` 配置外部服务，也可以使用下列环境变量。

| 环境变量 | 用途 |
| --- | --- |
| `TRAINING_SPEECH_PROVIDER=isi` | 选择阿里云语音服务，未选择时普通文字训练仍可用 |
| `TRAINING_ISI_ACCESS_KEY_ID`、`TRAINING_ISI_ACCESS_KEY_SECRET`、`TRAINING_ISI_APP_KEY` | 已有的阿里云语音凭据 |
| `TRAINING_ISI_REGION`、`TRAINING_FFMPEG_PATH` | 默认 `cn-shanghai`；浏览器录音 WAV 可直接处理，不需要 FFmpeg；其他压缩音频格式需要 FFmpeg，可从 `PATH` 查找或指定绝对路径 |
| `TRAINING_AUDIO_DIR` | 可选，普通训练音频默认在私有存储目录的 `training-audio` 下 |
| `INTERVIEW_AI_KEY`、`INTERVIEW_AI_URL`、`INTERVIEW_AI_MODEL` | 正式模拟真实 DeepSeek；默认接口路径 `/chat/completions`，默认模型 `deepseek-chat` |
| `APP_EVALUATION_AI_ENABLED`、`APP_EVALUATION_AI_BASE_URL`、`APP_EVALUATION_AI_API_KEY`、`APP_EVALUATION_AI_MODEL` | 可选的报告 AI 评价，不配置或调用失败时使用规则评分 |

正式模拟需要语音转写和模型服务，语音播报可选；任一必需服务未配置时页面提示，服务调用失败时可重试。学生选择目标岗位和已确认简历，系统随机抽取并保存本场面试官风格；简历须包含项目，岗位须至少有两道可用技术题。普通入口从该简历的项目中选取一个，项目详情入口可指定本简历内的项目。系统先做自我介绍，有实习或教育经历时增加一道简短开场问题，再安排两道项目主问题和两道不同岗位技术主问题。项目和技术主问题各可根据同一主问题下的回答连续追问最多两次；模型也可以决定不追问。整场有效作答预算为 10 分钟，每道主问题最多 60 秒、追问最多 30 秒，时间用尽时提前结束。

面试中隐藏阶段和追问标签，报告仍保存这些信息。语音合成启用时使用阿里云音色与语速预设，浏览器阻止自动播放时可手动播放；不可用时展示文字。项目开题和动态追问由模型根据本场风格组织措辞及追问侧重点；其他固定主问题也批量交由模型按风格改写，要求保留原题考点。会话保存原题及实际问题，评分点不变；格式、长度、代码标识或数字检查失败，以及改写服务失败时回退原题。上述检查不能保证语义完全等价，需人工抽样验证。启用外部服务后，语音转写处理录音；风格改写会提交固定主问题（可能包含简历中的学校或实习单位名称），项目模型收到岗位、所选项目业务内容与该主问题下的问答，技术追问模型收到岗位、题目、相关知识片段和该主问题下的问答，不传简历文件或账号信息。启用外部报告评分会额外提交相应的题目、参考要点和作答文本。

## 正式模拟人像分析与表达评分

在正式模拟设置中点“开启摄像头”，允许浏览器访问视频后，自然说话约 10 秒完成校准。也可以直接开始，系统会在录音期间继续收集校准样本。面试房间只预览镜像画面。关闭摄像头、离开页面或结束面试会释放视频轨道。摄像头不可用时，语音作答照常进行。

浏览器按需加载同源的 MediaPipe Face Landmarker 模型和 WebAssembly，在独立 Worker 中识别单人画面。采样上限为每秒 10 帧，首次 90 个有效样本用于建立基线。只记录持续多帧的眉部、眼睑、唇角或头部动作区间。采样不足时提示无法分析。该功能不识别身份、微表情类别或心理状态。

逐题回顾按登录用户、场次和原始题次 `sourceId` 读取本标签页的摘要。最多推荐两处回听片段，优先展示动作与长停顿重合的区间。视频、帧、关键点均不存盘或上传。动作摘要和两项可选自评仅存于 `sessionStorage`，同标签页刷新可恢复，退出账号或清除记录后不可恢复。换设备查看历史报告仍可读取服务端评分与录音。

正式模拟内置权重为完整度 25%、准确性 30%、结构 15%、相关性 15%、表达 15%。优先使用已启用、已发布的专用 `FORMAL` 规则，否则采用该内置权重。通用 `ALL` 规则仍适用于普通和专项训练。已生成的历史报告使用原有快照。

开启报告 AI 评价且录音与分句时间可核对时，系统可根据原话和停顿证据调整表达得分。“判断与依据”和“中断后恢复”各限 ±1 分，合计不超过 ±2 分，且不超出表达项分值范围。接口中的 `evaluation.expressionReview` 记录实际贡献、上限、调整值与证据。无时间证据或回退至规则评分时只使用五维基础分。摄像头和自评始终不参与评分。

在 `frontend` 目录运行 `node --experimental-strip-types --test tests/portrait.test.mjs` 测试动作筛选、片段合并和数据隔离。启动前端后运行 `node tests/browser-portrait.mjs`，默认以 Edge 虚拟摄像头验证无人的降级路径。可用 `PORTRAIT_FIXTURE` 指定有权使用的单人测试图片以验证真实模型校准，`FRONTEND_URL` 可指定本地开发或预览地址。该脚本模拟面试 API，不使用真实账号。

## 正式模拟答题节奏分析

正式模拟的浏览器录音会转换为 16 kHz 单声道 PCM WAV。转写成功后，系统在本地基于音量活动和转写文本生成逐题节奏信息：题目展示至开始有效表达的时间、录音时长、有效表达时长、超过 1.5 秒的中段长停顿、填充表达次数及单独的节奏分数和建议。该分数不并入知识内容总分，避免录音设备和环境对内容评价造成影响。

节奏分析不识别或推断语调、情绪、口音、身份和心理状态；对非标准 WAV 或未检测到稳定人声的录音，会显示不可分析，但仍保留原有转写和内容评价流程。

## 模块接口

| 入口 | 行为 |
| --- | --- |
| `/api/content`、`/api/admin/content` | 已登录用户浏览启用的岗位、题目与已发布示范；管理员管理公共内容 |
| `POST /api/admin/content/teaching-content` | 管理员显式安装内置测试题库，无请求体；返回新增的岗位、分类、题目、已发布示范数和跳过岗位数 |
| `POST /api/admin/content/core-question-bank` | 管理员导入四岗位结构化核心题库；保存题目、知识片段、评分元数据、追问模板和资料来源 |
| `/api/training`、`/api/voice` | 普通/专项训练及私有音频；选题使用数值 `roleId`（内容岗位 ID）、`questionIds`，只接受服务器校验的启用题 |
| `/api/formal-interviews` | 正式模拟选项、开始/停止录音、上传、重试、结束；创建接收 `roleId`、已确认的 `resumeId`，项目入口可附带属于该简历的 `projectId`；候选人接口不暴露内部阶段或追问标记 |
| `/api/reports/history`、`/api/reports/sessions/{id}` | 分页历史与报告详情，仅学生本人；结束后后台生成，可 `POST /api/reports/sessions/{id}/generate` 补生成或重试 |
| `POST /api/reports/sessions/{id}/retrain` | 请求体为该报告的 `{ "answerId": "…" }`；创建同类别专项训练，返回 `targetSessionId`，原题停用也不影响既有报告 |
| `/api/admin/evaluation-rules` | 规则新建、编辑、启停和发布；管理员无权查看学生报告或录音 |

JSON 接口沿用 `code`、`message`、`data`。音频和其他私有文件以 Bearer JWT 请求二进制资源，禁止作为公共静态文件发布。已结束报告的评分和作答快照不会随题库改动而改变；只有录音、无转写的答题保留状态但不计分。

## 回归命令

```powershell
mvn -f backend/pom.xml test
```

后端跨模块回归使用 H2 和测试替身验证限时、转写重试、录音保留、项目追问、报告与权限。也可向测试进程提供 `VERIFY_PLATFORM_MYSQL_URL`、`VERIFY_PLATFORM_MYSQL_USER`、`VERIFY_PLATFORM_MYSQL_PASSWORD`，再运行 `mvn -f backend/pom.xml -Dtest=PlatformIntegrationTest test`。这组测试会写入验收数据，URL 应指向本机已迁移的独立库，库名由 URL 指定。

已安装前端项目依赖和 Microsoft Edge 时，从项目根目录运行下面的浏览器验收。它启动独立 H2 后端和 Vite，测试管理员导入和发布、学生注册、训练、反馈、报告、复练及权限；不修改现有数据库。

```powershell
$env:VERIFY_PLATFORM_BROWSER = 'true'
mvn -f backend/pom.xml -Dtest=PlatformBrowserVerificationTest test
```

实际阿里云与 DeepSeek 需要在已配置的环境单独联调。自动化测试和本机隔离数据库验收不代表已验证真实云端服务。

## 上轮整合验收

- Maven 打包通过：52 项测试通过，原有 5 项依赖历史 MySQL 验收数据的可选测试未运行；新加入的完整浏览器流程通过。
- MySQL 8.0.36 的独立 `ai_interview_integration_test` 已通过 `001`–`007` 和 3 项跨模块回归。现有业务库未执行迁移。
- Vue 生产构建、5 项前端单测和 12 项已有页面状态检查通过。真实阿里云和 DeepSeek 本轮未验收。

## 初版发布验收

- 已对本机现有 `ai_interview` 核对 `003` 并续跑 `004`–`007`；迁移前保存基础表结构，新增 14 张表，未写入原有业务表。测试数据未写入该库。
- 发布包现位于 `backend/target/mianxu-product.jar`。初版发布时 52 项后端测试、前端生产构建及 5 项前端单测通过，6 项可选测试跳过。
- 发布 JAR 在独立 MySQL 8.0.36 的 `ai_interview_integration_test` 通过单地址浏览器回归：管理员导入测试题库、重复导入不新增、发布示范、学生注册与训练、暂停恢复、报告、同类复练和权限校验。实际阿里云与 DeepSeek 仍需单独配置和验收。
