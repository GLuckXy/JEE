# 简历解析测试样本

本目录供开发和课程验收时使用，共 42 份测试简历，包括随仓库提供的 40 份中文 PDF 和 2 份英文高校示例链接。

| 样本 | 数量 | 用途 |
| --- | ---: | --- |
| [chinese-contrast](chinese-contrast/) | 8 | Java 后端、Web 前端、软件测试、网络工程四组中文对照简历 |
| [synthresume](synthresume/) | 32 | 测试不同模板、复杂排版和字段识别 |
| [synthresume-labels](synthresume-labels/) | 32 | 对应合成简历的原始 JSON 标注 |
| 英文高校示例 | 2 | 英文章节、教育和项目识别，见下方链接 |

如需重新下载公开数据和两份英文高校示例，在仓库根目录执行：

```powershell
pwsh -NoProfile -File backend/tests/fixtures/resumes/download-samples.ps1
```

脚本从公开数据源下载 34 份 PDF 和 32 份原始标注到本目录的 downloaded 文件夹。SynthResume 数据来自公开合成简历库，保留其原始内容与标注。重新下载的目录已加入 Git 忽略规则，避免重复提交。

chinese-contrast 中每组 A 为标准章节，B 仅替换项目章节标题。人物、学校、实习单位及经历均为虚构。

## 手动验收

1. 按仓库根目录 README 启动本地 H2 验收环境，注册独立测试账号。
2. 上传 C02A.pdf，预期识别两个项目，分别为校园无障碍地图和独立音乐展演日历。
3. 上传 C02B.pdf，预期初次未识别到项目。在「查看解析候选与填表建议」中指定「校内实践」标题，预期识别出与 A 相同的两个项目。
4. 核对解析候选，确认填入草稿并保存，刷新后检查项目和已有手填内容。

其他三组采用相同流程。C01B、C03B、C04B 分别选择「项目经验与实践」「个人项目」「作品集」。

## 基线结果

[parse-results.csv](parse-results.csv) 记录了提交 `5e9de79` 下本机 H2 环境的 42 次上传及章节映射预览。

- 4 份标准中文样本均识别两个项目，4 份标题变体均从零个项目恢复为两个项目。
- S11、S16 可用于检查章节边界和项目名误识别，S18 可用于检查多栏内容混杂。
- S31 有可见内容但未提取到文字，可用于验证解析失败后人工填写的入口。
- CSV 的候选数和识别文本为程序实际输出，SUCCESS 代表解析流程完成。原始 JSON 的字段口径与面序不同，不能直接用作项目数标准答案。

本次记录覆盖上传和映射预览，第 4 步为建议人工验收项。

## 数据来源

- [SynthResume](https://github.com/jijunhao/SyntheticResumeData) 是公开合成简历数据集。本目录 S1 至 S32 的 PDF 和 JSON 均取自 [固定版本 3ecd091](https://github.com/jijunhao/SyntheticResumeData/tree/3ecd09129f65955e743aacf67f2785fcee10d461)，保留原文件内容及 [Apache-2.0 许可证](LICENSE-SynthResume.txt)。
- U02 英文简历 [Embry-Riddle — Computing Resume Sample](https://careerservices.erau.edu/-/media/files/career-services/resume-samples/computingresume---sample.pdf)。
- U03 英文简历 [SUNY Brockport — Computer Science Sample Resume](https://www.brockport.edu/live/files/6105-computersciencesampleresumepdf)。

两份英文高校示例通过原网站下载即可，已包含在 CSV 的测试记录中。课程验收使用独立测试环境。
