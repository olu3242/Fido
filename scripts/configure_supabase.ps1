#Requires -Version 7.2
<#
.SYNOPSIS
Validate Fido's selected Supabase Auth project and save its public configuration.
.DESCRIPTION
Prompts locally for a publishable/legacy anon key, verifies Auth settings, then updates
only Fido's three public Auth entries in .env.local. Existing unrelated entries remain.
The optional Vercel upload targets only fido-staging's named preview branch, using the
installed CLI's normal login. This script never deploys, links projects, reads CLI
credentials, sends account email, or changes Supabase or production settings.
.PARAMETER CheckOnly
Validate the supplied public key and provider settings without saving or uploading.
.PARAMETER ConfigureVercelPreview
Save the Fido provider URL/key and disable public demo sign-in on the named preview branch.
.PARAMETER PreviewBranch
Exact published branch to configure. Required with ConfigureVercelPreview; no implicit branch is selected.
.PARAMETER UseSavedKey
Read only a saved public key from .env.local, without evaluating or printing file content.
.EXAMPLE
pwsh -File .\scripts\configure_supabase.ps1
.EXAMPLE
pwsh -File .\scripts\configure_supabase.ps1 -ConfigureVercelPreview -PreviewBranch 'feat/b16-b20-certification'
#>
[CmdletBinding()]
param(
  [string]$ProjectUrl = 'https://liuysrdrxiksfgneprhs.supabase.co',
  [switch]$CheckOnly,
  [switch]$ConfigureVercelPreview,
  [string]$PreviewBranch,
  [switch]$UseSavedKey
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$expectedUrl = 'https://liuysrdrxiksfgneprhs.supabase.co'
$stagingProjectId = 'prj_XS4jNpIEFEVS5OwAR7MB23onAyxi'
$stagingProjectName = 'fido-staging'
$stagingTeamId = 'team_zNHlJbJHa4YZFwN4p9lcHzEH'
$stagingScope = 'eduradiusllc'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$envPath = Join-Path $projectRoot '.env.local'
$utf8 = [Text.UTF8Encoding]::new($false)

function Test-PublicAuthKey([string]$Value) {
  if ($Value.Length -gt 8192) { return $false }
  if ($Value -cmatch '^sb_publishable_[A-Za-z0-9_-]{12,}$') { return $true }
  try {
    $parts = $Value.Split('.')
    if ($parts.Length -ne 3 -or @($parts | Where-Object { $_ -cnotmatch '^[A-Za-z0-9_-]+$' }).Count -ne 0) { return $false }
    $payload = $parts[1].Replace('-', '+').Replace('_', '/')
    $payload += '=' * ((4 - $payload.Length % 4) % 4)
    $claims = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($payload)) | ConvertFrom-Json
    return $claims.PSObject.Properties.Name -contains 'role' -and $claims.role -ceq 'anon'
  } catch { return $false }
}

function Read-SavedPublicAuthKey {
  if (-not (Test-Path -LiteralPath $envPath -PathType Leaf)) { throw 'No .env.local public key was found. Rerun without UseSavedKey to enter it locally.' }
  $saved = @{}
  $content = [IO.File]::ReadAllText($envPath)
  $pattern = '(?m)^[ \t]*(?:export[ \t]+)?(?<name>FIDO_SUPABASE_PUBLISHABLE_KEY|SUPABASE_ANON_KEY)[ \t]*=[ \t]*(?<value>[^\r\n]*)'
  foreach ($match in [Regex]::Matches($content, $pattern)) {
    $value = $match.Groups['value'].Value.Trim()
    if ($value.Length -eq 0) { continue }
    if ($value.Substring(0, 1) -in @('"', "'")) {
      $quote = $value.Substring(0, 1)
      $end = $value.IndexOf($quote, 1)
      if ($end -lt 1) { continue }
      $suffix = $value.Substring($end + 1).Trim()
      if ($suffix -and -not $suffix.StartsWith('#')) { continue }
      $value = $value.Substring(1, $end - 1)
    } else { $value = ($value -split '#', 2)[0].Trim() }
    $saved[$match.Groups['name'].Value] = $value
  }
  foreach ($name in @('FIDO_SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_ANON_KEY')) {
    if ($saved.ContainsKey($name) -and (Test-PublicAuthKey $saved[$name])) { return [string]$saved[$name] }
  }
  throw 'No valid publishable or legacy anon key was found in .env.local. Rerun without UseSavedKey to enter it locally.'
}

function Save-PublicAuthEntries([Collections.IDictionary]$Entries) {
  if (Test-Path -LiteralPath $envPath) {
    $item = Get-Item -LiteralPath $envPath -Force
    if ($item.PSIsContainer -or $item.LinkType) { throw '.env.local must be an ordinary local file.' }
  }
  $content = if (Test-Path -LiteralPath $envPath) { [IO.File]::ReadAllText($envPath) } else { '' }
  $newline = if ($content.Contains("`r`n")) { "`r`n" } else { "`n" }
  foreach ($entry in $Entries.GetEnumerator()) {
    $pattern = '(?m)^[ \t]*(?:export[ \t]+)?' + [Regex]::Escape([string]$entry.Key) + '[ \t]*=[^\r\n]*'
    $replacement = [string]$entry.Key + '=' + [string]$entry.Value
    if ([Regex]::IsMatch($content, $pattern)) {
      $content = [Regex]::Replace($content, $pattern, [Text.RegularExpressions.MatchEvaluator]{ param($match) $replacement })
    } else {
      if ($content.Length -gt 0 -and -not $content.EndsWith("`n")) { $content += $newline }
      $content += $replacement + $newline
    }
  }
  $temporaryEnv = Join-Path $projectRoot ('.env.local.tmp.' + [Guid]::NewGuid().ToString('N'))
  try {
    [IO.File]::WriteAllText($temporaryEnv, $content, $utf8)
    Move-Item -LiteralPath $temporaryEnv -Destination $envPath -Force
  } finally {
    if (Test-Path -LiteralPath $temporaryEnv) { Remove-Item -LiteralPath $temporaryEnv -Force }
  }
}

function Assert-PreviewBranchPublished {
  $git = Get-Command git -ErrorAction SilentlyContinue
  if (-not $git) { throw 'Install Git, push the prepared branch to origin, then retry preview configuration.' }
  $savedGitPrompt = $env:GIT_TERMINAL_PROMPT
  $savedGcmInteractive = $env:GCM_INTERACTIVE
  try {
    $env:GIT_TERMINAL_PROMPT = '0'
    $env:GCM_INTERACTIVE = 'never'
    $remoteRefs = & $git.Source ls-remote --exit-code --heads origin "refs/heads/$previewBranch" 2>$null
    $branchExit = $LASTEXITCODE
  } finally {
    $env:GIT_TERMINAL_PROMPT = $savedGitPrompt
    $env:GCM_INTERACTIVE = $savedGcmInteractive
  }
  if ($branchExit -eq 2) {
    throw "Preview branch $previewBranch is not published to origin. Push the completed branch first, then rerun this script. No Vercel values were uploaded."
  }
  if ($branchExit -ne 0) {
    throw 'Could not check origin for the preview branch. Verify Git access with git fetch, then retry. No Vercel values were uploaded.'
  }
  $expectedRef = '(?m)^[0-9a-f]{40,64}\s+' + [Regex]::Escape("refs/heads/$previewBranch") + '\s*$'
  if (($remoteRefs -join "`n") -cnotmatch $expectedRef) {
    throw "Origin did not report the expected preview branch $previewBranch. Push the completed branch first, then retry. No Vercel values were uploaded."
  }
}

function Get-SafePreviewFailure([object[]]$Output) {
  $fallback = "Vercel rejected fido-staging / preview / $previewBranch. Local settings are saved; no deployment was made."
  try {
    $result = ($Output -join "`n") | ConvertFrom-Json
    if ($null -eq $result) { return $fallback }
    $errorDetail = if ($result.PSObject.Properties.Name -contains 'error') { $result.error }
      elseif ($result.PSObject.Properties.Name -contains 'failed' -and @($result.failed).Count -gt 0) { $result.failed[0].error }
      else { $null }
    if ($null -eq $errorDetail) { return $fallback }
    if ($errorDetail.PSObject.Properties.Name -contains 'message' -and $errorDetail.message -is [string] -and
      $errorDetail.message -match '(?i)\bbranch\b[^\r\n]*\bnot found\b') {
      return "Vercel cannot find preview branch $previewBranch in its connected repository. Push that branch and verify the staging Git connection, then retry. Local settings are saved; no deployment was made."
    }
    # Only these fixed provider machine codes may be displayed. Never echo a raw
    # diagnostic: Vercel can include rejected variable values in error responses.
    if ($errorDetail.PSObject.Properties.Name -contains 'code' -and $errorDetail.code -is [string]) {
      $code = $errorDetail.code.ToLowerInvariant()
      if ($code -in @('bad_request', 'not_found', 'forbidden', 'unauthorized', 'invalid_env_var', 'env_conflict', 'git_branch_not_found', 'branch_not_found')) {
        return "$fallback Vercel code: $code."
      }
    }
  } catch { }
  return $fallback
}

function Set-StagingPreviewEntries([Collections.IDictionary]$Entries) {
  $vercel = Get-Command vercel -ErrorAction SilentlyContinue
  if (-not $vercel) { throw 'Install the Vercel CLI and run vercel login, then rerun this script.' }
  Push-Location -LiteralPath $projectRoot
  $payloadPath = Join-Path $projectRoot ('.env.vercel-supabase-upload.' + [Guid]::NewGuid().ToString('N') + '.json')
  try {
    # The first-class inspect command checks access to the explicitly named staging
    # project. JSON API metadata then confirms its exact ID/team; no local link changes.
    $null = & $vercel.Source project inspect $stagingProjectName --scope $stagingScope --non-interactive --no-color 2>$null
    if ($LASTEXITCODE -ne 0) { throw 'Cannot inspect fido-staging. Complete vercel login for Eduradius LLC and retry.' }
    $projectJson = & $vercel.Source api "/v9/projects/${stagingProjectId}?teamId=${stagingTeamId}" --raw --non-interactive --scope $stagingScope 2>$null
    if ($LASTEXITCODE -ne 0) { throw 'Cannot verify the exact fido-staging project. No values were uploaded.' }
    try { $targetProject = ($projectJson -join "`n") | ConvertFrom-Json } catch { throw 'Vercel project verification returned invalid metadata. No values were uploaded.' }
    if ($targetProject.id -cne $stagingProjectId -or $targetProject.name -cne $stagingProjectName -or $targetProject.accountId -cne $stagingTeamId) {
      throw 'The Vercel project or team does not match fido-staging. No values were uploaded.'
    }
    Assert-PreviewBranchPublished
    # Apply safe staging modes before provider configuration, including if a later
    # request fails. The legacy anon alias is needed locally only, not by Fido's app.
    $previewEntries = [ordered]@{
      FIDO_DEMO_SIGNIN = 'off'
      FIDO_EMAIL_MODE = 'mock'
      FIDO_AI_MODE = 'off'
      FIDO_SUPABASE_URL = [string]$Entries['FIDO_SUPABASE_URL']
      FIDO_SUPABASE_PUBLISHABLE_KEY = [string]$Entries['FIDO_SUPABASE_PUBLISHABLE_KEY']
    }
    foreach ($entry in $previewEntries.GetEnumerator()) {
      # CLI 54.2 parses --input arrays but serializes only plain objects as JSON.
      # Send one object per idempotent upsert so the body stays valid on that CLI.
      $payload = [ordered]@{ key = [string]$entry.Key; value = [string]$entry.Value; type = 'encrypted'; target = @('preview'); gitBranch = $previewBranch }
      [IO.File]::WriteAllText($payloadPath, ($payload | ConvertTo-Json -Depth 5), $utf8)
      # CLI handles its normal credential internally. Capture all API output because
      # responses can echo values. Neither a token nor key is passed in process arguments.
      $uploadJson = & $vercel.Source api "/v10/projects/${stagingProjectId}/env?teamId=${stagingTeamId}&upsert=true" --method POST --input $payloadPath --raw --non-interactive --scope $stagingScope 2>$null
      if ($LASTEXITCODE -ne 0) { throw (Get-SafePreviewFailure @($uploadJson)) }
      try { $upload = ($uploadJson -join "`n") | ConvertFrom-Json } catch { throw 'Could not verify Vercel configuration results. Review preview settings before deployment.' }
      if ($null -eq $upload -or -not ($upload.PSObject.Properties.Name -contains 'created')) {
        throw 'Could not verify the saved preview settings. Review fido-staging preview settings before deployment.'
      }
      if ($upload.PSObject.Properties.Name -contains 'failed' -and @($upload.failed).Count -gt 0) {
        throw (Get-SafePreviewFailure @($uploadJson))
      }
      $created = @($upload.created)
      if ($created.Count -ne 1 -or $created[0].key -cne [string]$entry.Key -or $created[0].gitBranch -cne $previewBranch -or
        @($created[0].target).Count -ne 1 -or $created[0].target[0] -cne 'preview') {
        throw 'Vercel did not confirm the exact requested preview entry. Review fido-staging preview settings before deployment.'
      }
    }
    Write-Host "Saved Fido Auth configuration and disabled public demo sign-in for fido-staging / preview / $previewBranch."
  } finally {
    if (Test-Path -LiteralPath $payloadPath) { Remove-Item -LiteralPath $payloadPath -Force }
    Pop-Location
  }
}

if ($CheckOnly -and $ConfigureVercelPreview) { throw 'Choose CheckOnly or ConfigureVercelPreview, not both.' }
if ($ConfigureVercelPreview -and [string]::IsNullOrWhiteSpace($PreviewBranch)) {
  throw 'ConfigureVercelPreview requires -PreviewBranch with the exact published staging branch. No implicit or legacy branch is selected.'
}
if ($PreviewBranch -and ($PreviewBranch.Length -gt 200 -or $PreviewBranch -cnotmatch '^[A-Za-z0-9][A-Za-z0-9._/-]*$' -or
  $PreviewBranch -match '\.\.|//|(?:^|/)\.|\.lock(?:/|$)|[./]$')) {
  throw 'PreviewBranch must be an exact short Git branch name without ref prefixes, traversal, spaces or special characters.'
}
if ($PreviewBranch -and $PreviewBranch.StartsWith('refs/')) { throw 'Use a short branch name for PreviewBranch, without refs/heads/.' }
try {
  $parsed = [Uri]::new($ProjectUrl)
  if ($parsed.Scheme -cne 'https' -or $parsed.UserInfo -or $parsed.AbsolutePath -cne '/' -or $parsed.Query -or $parsed.Fragment -or
    $parsed.GetLeftPart([UriPartial]::Authority) -cne $expectedUrl) { throw 'invalid target' }
} catch { throw 'The project URL must be exactly https://liuysrdrxiksfgneprhs.supabase.co (HTTPS, without a path, credentials or query).' }

Write-Host "Selected Supabase Auth project: $expectedUrl"
$secureKey = $null
$keyPointer = [IntPtr]::Zero
$publishableKey = $null
try {
  if ($UseSavedKey) { $publishableKey = Read-SavedPublicAuthKey }
  else {
    Write-Host 'Copy its publishable key (sb_publishable_...) or legacy anon key from Supabase Settings > API Keys.'
    $secureKey = Read-Host 'Paste the public key locally (input hidden)' -AsSecureString
    $keyPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureKey)
    $publishableKey = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($keyPointer).Trim()
  }
  if (-not (Test-PublicAuthKey $publishableKey)) { throw 'This is not a publishable or legacy anon key. Secret and service-role keys are refused.' }
  $handler = [Net.Http.HttpClientHandler]::new()
  $handler.AllowAutoRedirect = $false
  $client = [Net.Http.HttpClient]::new($handler)
  $client.Timeout = [TimeSpan]::FromSeconds(15)
  $request = [Net.Http.HttpRequestMessage]::new([Net.Http.HttpMethod]::Get, "$expectedUrl/auth/v1/settings")
  $null = $request.Headers.TryAddWithoutValidation('apikey', $publishableKey)
  try {
    try { $response = $client.SendAsync($request).GetAwaiter().GetResult() } catch { throw 'Supabase Auth could not be reached. Check that the selected project is running and its HTTPS certificate is valid, then retry.' }
    try {
      if (-not $response.IsSuccessStatusCode) {
        $status = [int]$response.StatusCode
        throw "Supabase Auth settings returned HTTP $status. Check project availability and the public key. No settings were saved or uploaded."
      }
      try {
        $settingsText = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
        if ($settingsText.Length -gt 131072) { throw 'too large' }
        $settings = $settingsText | ConvertFrom-Json
        if ($null -eq $settings -or $settings -isnot [pscustomobject]) { throw 'invalid settings' }
      } catch { throw 'Supabase Auth settings were not valid. No settings were saved or uploaded.' }
      if (-not ($settings.PSObject.Properties.Name -contains 'external') -or $null -eq $settings.external -or -not ($settings.external.PSObject.Properties.Name -contains 'email') -or $settings.external.email -ne $true) {
        throw 'Email sign-in is disabled for this Supabase project. Enable the Email provider in its dashboard, then rerun this script.'
      }
      if (-not ($settings.PSObject.Properties.Name -contains 'mailer_autoconfirm') -or $settings.mailer_autoconfirm -ne $false) {
        throw 'Enable email confirmation for this Supabase project before granting Fido access, then rerun this script.'
      }
      if ($settings.PSObject.Properties.Name -contains 'disable_signup' -and $settings.disable_signup -eq $true) {
        throw 'Supabase account creation is disabled. Enable invited account setup or create the invited account in Supabase, then rerun this script.'
      }
    } finally { $response.Dispose() }
  } finally { $request.Dispose(); $client.Dispose(); $handler.Dispose() }
  Write-Host 'Supabase Auth is reachable and Email sign-in is enabled.'
  if ($CheckOnly) { Write-Host 'Validation finished. No files or hosted settings were changed.'; return }
  $entries = [ordered]@{ FIDO_SUPABASE_URL = $expectedUrl; FIDO_SUPABASE_PUBLISHABLE_KEY = $publishableKey; SUPABASE_ANON_KEY = $publishableKey }
  Save-PublicAuthEntries $entries
  Write-Host 'Saved the three public Auth entries to .env.local; unrelated settings were preserved.'
  if ($ConfigureVercelPreview) { Set-StagingPreviewEntries $entries }
  Write-Host 'Next: configure the staging callback URL in Supabase, then deploy and complete account setup from the Fido sign-in page.'
} finally {
  if ($keyPointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($keyPointer) }
  $publishableKey = $null
  if ($null -ne $secureKey) { $secureKey.Dispose() }
}
