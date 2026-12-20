#Requires -Version 7.0
$ErrorActionPreference = 'Stop'

# 固定公开合成数据集的版本，保证下载样本与解析记录对应。
$source = 'https://raw.githubusercontent.com/jijunhao/SyntheticResumeData/3ecd09129f65955e743aacf67f2785fcee10d461'
$destination = Join-Path $PSScriptRoot 'downloaded'
$syntheticPdfs = Join-Path $destination 'synthresume'
$syntheticLabels = Join-Path $destination 'synthresume-labels'
$englishPdfs = Join-Path $destination 'english'
New-Item -ItemType Directory -Force -Path $syntheticPdfs, $syntheticLabels, $englishPdfs | Out-Null

foreach ($number in 1..32) {
    Invoke-WebRequest -Uri "$source/resume_list_pdf/$number.pdf" -OutFile (Join-Path $syntheticPdfs "S$number.pdf")
    Invoke-WebRequest -Uri "$source/result_gt/$number.json" -OutFile (Join-Path $syntheticLabels "S$number.json")
}

$englishSources = @{
    'U02.pdf' = 'https://careerservices.erau.edu/-/media/files/career-services/resume-samples/computingresume---sample.pdf'
    'U03.pdf' = 'https://www.brockport.edu/live/files/6105-computersciencesampleresumepdf'
}
foreach ($item in $englishSources.GetEnumerator()) {
    Invoke-WebRequest -Uri $item.Value -OutFile (Join-Path $englishPdfs $item.Key)
}
Write-Output "已下载 34 份 PDF 和 32 份原始标注到 $destination"
