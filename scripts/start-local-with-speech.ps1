# Loads this Windows user's DPAPI-protected Alibaba and DeepSeek credentials for this process only.
[CmdletBinding()]
param(
    [ValidateRange(1, 65535)][int]$Port = 8080,
    [switch]$VerifyScoring,
    [switch]$CheckOnly
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
$credentialPath = Join-Path $env:LOCALAPPDATA 'AIInterview\speech-credentials.dpapi'
$jar = Join-Path $projectRoot 'backend\target\mianxu-product.jar'
if (-not (Test-Path -LiteralPath $credentialPath -PathType Leaf)) {
    throw 'Protected Alibaba speech credentials were not found for this Windows user.'
}
if (-not (Test-Path -LiteralPath $jar -PathType Leaf)) {
    throw 'Product JAR not found. Build it with scripts/build-product.ps1 first.'
}

$credential = Get-Content -LiteralPath $credentialPath -Raw | ConvertFrom-Json
$speechVariables = @(
    'TRAINING_SPEECH_PROVIDER', 'TRAINING_ISI_ACCESS_KEY_ID', 'TRAINING_ISI_ACCESS_KEY_SECRET',
    'TRAINING_ISI_APP_KEY', 'TRAINING_ISI_REGION',
    'INTERVIEW_AI_KEY', 'INTERVIEW_AI_URL', 'INTERVIEW_AI_MODEL',
    'APP_EVALUATION_AI_ENABLED', 'APP_EVALUATION_AI_API_KEY',
    'APP_EVALUATION_AI_BASE_URL', 'APP_EVALUATION_AI_MODEL'
)
$previousValues = @{}
foreach ($name in $speechVariables) {
    $previousValues[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
}
function Read-ProtectedValue([string]$Name) {
    $protected = [string]$credential.$Name
    if ([string]::IsNullOrWhiteSpace($protected)) {
        return $null
    }
    return ConvertTo-SecureString $protected
}
function Convert-SecureValue([Security.SecureString]$Value) {
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Value)
    try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
}

try {
    $accessKeyId = Read-ProtectedValue 'AccessKeyId'
    $accessKeySecret = Read-ProtectedValue 'AccessKeySecret'
    $appKey = Read-ProtectedValue 'AppKey'
    $deepSeekApiKey = Read-ProtectedValue 'DeepSeekApiKey'
    if ($null -eq $accessKeyId -or $accessKeyId.Length -eq 0 -or $null -eq $accessKeySecret -or $accessKeySecret.Length -eq 0 -or $null -eq $appKey -or $appKey.Length -eq 0) {
        throw 'Protected speech credential validation failed.'
    }
    $hasDeepSeek = $null -ne $deepSeekApiKey -and $deepSeekApiKey.Length -gt 0
    $env:TRAINING_SPEECH_PROVIDER = 'isi'
    $env:TRAINING_ISI_ACCESS_KEY_ID = Convert-SecureValue $accessKeyId
    $env:TRAINING_ISI_ACCESS_KEY_SECRET = Convert-SecureValue $accessKeySecret
    $env:TRAINING_ISI_APP_KEY = Convert-SecureValue $appKey
    $env:TRAINING_ISI_REGION = 'cn-shanghai'
    if ($hasDeepSeek) {
        $deepSeekKey = Convert-SecureValue $deepSeekApiKey
        $env:INTERVIEW_AI_KEY = $deepSeekKey
        $env:INTERVIEW_AI_URL = 'https://api.deepseek.com/chat/completions'
        $env:INTERVIEW_AI_MODEL = 'deepseek-chat'
        $env:APP_EVALUATION_AI_ENABLED = 'true'
        $env:APP_EVALUATION_AI_API_KEY = $deepSeekKey
        $env:APP_EVALUATION_AI_BASE_URL = 'https://api.deepseek.com'
        $env:APP_EVALUATION_AI_MODEL = 'deepseek-chat'
    }
    Write-Output 'Alibaba speech credentials loaded for this launch. ASR and TTS are configured when the service starts.'
    Write-Output ('DeepSeek project questions and AI report evaluation configured: ' + $hasDeepSeek + '.')
    if ($CheckOnly) {
        Write-Output 'Check passed: provider=isi; credential fields=present; region=cn-shanghai.'
        return
    }
    if ($VerifyScoring) {
        $originalVerify = $env:VERIFY_FORMAL_BLIND
        try {
            $env:VERIFY_FORMAL_BLIND = 'true'
            & mvn.cmd -o -f (Join-Path $projectRoot 'backend/pom.xml') '-Dtest=FormalRubricTest' test
            if ($LASTEXITCODE -ne 0) { throw 'Formal review verification failed.' }
        } finally {
            $env:VERIFY_FORMAL_BLIND = $originalVerify
        }
        return
    }
    $java = (Get-Command java -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
    Write-Output "Starting isolated local H2 speech mode on http://127.0.0.1:$Port/"
    Push-Location $projectRoot
    & $java -jar $jar '--spring.profiles.active=local-speech' "--server.port=$Port" '--server.address=127.0.0.1'
    if ($LASTEXITCODE -ne 0) { throw "Backend exited with code $LASTEXITCODE." }
} finally {
    if ((Get-Location).Path -eq $projectRoot) {
        Pop-Location
    }
    foreach ($name in $speechVariables) {
        [Environment]::SetEnvironmentVariable($name, $previousValues[$name], 'Process')
    }
    $credential = $null
    $accessKeyId = $null
    $accessKeySecret = $null
    $appKey = $null
    $deepSeekApiKey = $null
}
