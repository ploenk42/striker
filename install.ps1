# Windows: junction each mod into Herdr's mods/, copy the layouts, build Striker and start it at logon.
$ErrorActionPreference = 'Stop'
$repo = $PSScriptRoot
$herdr = if ($env:HERDR_APP_HOME) { $env:HERDR_APP_HOME } else { Join-Path $env:USERPROFILE '.config\herdr-app' }

# Prerequisites, checked before anything changes. A shell opened before a tool was installed has a stale PATH,
# and the scheduled task gets the PATH as stored: so check against the stored machine and user PATH, not this
# shell's.
$env:Path = @(
    [Environment]::GetEnvironmentVariable('Path', 'Machine'),
    [Environment]::GetEnvironmentVariable('Path', 'User'),
    $env:Path
) -join ';'
$prereqs = [ordered]@{
    'git'      = 'winget install Git.Git'
    'go'       = 'winget install GoLang.Go'
    'hc'       = 'powershell -c "irm https://releases.herdr.dev/app/install.ps1 | iex"  (Herdr with herdr-core), then start herdr-app once'
    'claude'   = 'winget install Anthropic.ClaudeCode, then run claude once to log in'
    'node'     = 'winget install OpenJS.NodeJS.LTS'
    'openspec' = 'npm install --global @fission-ai/openspec'
}
$missing = @($prereqs.Keys | Where-Object { -not (Get-Command $_ -ErrorAction SilentlyContinue) })
if ($missing) {
    foreach ($tool in $missing) { Write-Host "missing: $tool  ->  $($prereqs[$tool])" -ForegroundColor Red }
    throw "prerequisites missing: $($missing -join ', '). Install them (see README, 'Before you install'), open a new shell and rerun."
}
Write-Host "prerequisites found: $($prereqs.Keys -join ', ')"

# a fresh Herdr has neither folder yet
New-Item -ItemType Directory -Force (Join-Path $herdr 'mods'), (Join-Path $herdr 'layouts') | Out-Null

foreach ($mod in 'lcars', 'blueprint') {
    $target = Join-Path $herdr "mods\$mod"
    $source = Join-Path $repo $mod
    $item = Get-Item $target -Force -ErrorAction SilentlyContinue
    if ($item -and -not $item.LinkType) {
        Write-Warning "skip ${mod}: $target exists and is not a link"
        continue
    }
    if ($item) { $item.Delete() }
    New-Item -ItemType Junction -Path $target -Target $source | Out-Null
    Write-Host "linked $target -> $source"
}
# every layout of the repo: the LCARS one, and one per further theme (lcars/themes, written by lcars/theme-layout.mjs)
foreach ($layout in Get-ChildItem (Join-Path $repo 'layouts') -Filter '*.json') {
    Copy-Item $layout.FullName (Join-Path $herdr "layouts\$($layout.Name)") -Force
    Write-Host "copied layouts\$($layout.Name)"
}

$exe = Join-Path $repo 'striker\bin\striker.exe'
# a running striker.exe cannot be overwritten: stop it before building
Stop-ScheduledTask -TaskName 'Striker' -ErrorAction SilentlyContinue
Stop-Process -Name striker -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force (Split-Path $exe) | Out-Null
Push-Location (Join-Path $repo 'striker')
try { go build -o $exe .\cmd\striker; if ($LASTEXITCODE) { throw 'go build failed' } } finally { Pop-Location }
Write-Host "built $exe"

# fleet.json is the person's own and untracked: start from the demo fleet when there is none
$fleet = Join-Path $repo 'striker\fleet.json'
if (-not (Test-Path $fleet)) {
    Copy-Item (Join-Path $repo 'striker\fleet.example.json') $fleet
    Write-Host "copied striker\fleet.example.json to $fleet; enter your repos there"
}

# striker on the user PATH, and STRIKER_HOME so the task and the CLI find fleet.json and briefs.
# The PATH is read and written as it is stored: entries like %USERPROFILE%\go\bin or %PNPM_HOME% stay
# references. [Environment]::GetEnvironmentVariable would hand them over expanded, and writing that back would
# freeze today's values into the PATH.
$bin = Split-Path $exe
$envKey = Get-Item 'HKCU:\Environment'
$userPath = [string]$envKey.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
$entries = @($userPath -split ';' | Where-Object { $_ })
$expanded = @($entries | ForEach-Object { [Environment]::ExpandEnvironmentVariables($_).TrimEnd('\') })
if (-not ($expanded -contains $bin.TrimEnd('\'))) {
    $entries += $bin
    Set-ItemProperty -Path 'HKCU:\Environment' -Name 'Path' -Value ($entries -join ';') -Type ExpandString
    Write-Host "added $bin to the user PATH (new shells pick it up)"
}
# setting a variable this way also tells running programs that the environment changed (the PATH above included)
[Environment]::SetEnvironmentVariable('STRIKER_HOME', (Join-Path $repo 'striker'), 'User')
Write-Host "set user environment variable STRIKER_HOME"

# Claude's status line stores model and tokens per terminal for Striker's crew (only if none is set yet)
& $exe install-statusline
if ($LASTEXITCODE) { Write-Warning 'striker install-statusline failed: the crew shows no model and tokens for local agents' }

# conhost --headless: a console without a window (closing a visible one would kill striker serve); hc children inherit it
$action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\conhost.exe" -Argument "--headless `"$exe`" serve" `
    -WorkingDirectory (Join-Path $repo 'striker')
$trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$settings = New-ScheduledTaskSettingsSet -Hidden -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName 'Striker' -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
Stop-ScheduledTask -TaskName 'Striker' -ErrorAction SilentlyContinue
Start-ScheduledTask -TaskName 'Striker'
Write-Host 'registered and started scheduled task Striker'
