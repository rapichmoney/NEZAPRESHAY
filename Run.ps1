param(
    [ValidateSet('install','restore','status','refresh','check','start','test','install-file','native','remove-shortcut')]
    [string]$Action = 'status',
    [string]$AppDirectory = "$env:LOCALAPPDATA\Programs\YandexMusic",
    [switch]$NoPause,
    [switch]$UseClientRuntime,
    [switch]$Gui
)
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false) } catch {}
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$exitCode = 0
try {
    $appExe = Join-Path $AppDirectory 'Яндекс Музыка.exe'
    if ($Action -in @('start','native','install') -and -not (Test-Path -LiteralPath $appExe)) { throw 'Не найдена установленная Яндекс Музыка. Проверь папку приложения.' }
    if ($Action -eq 'install' -or $Action -eq 'remove-shortcut') {
        $shortcutPath = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Яндекс Музыка (подмена).lnk'
        $targetPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
        $launchArguments = '-NoProfile -ExecutionPolicy Bypass -STA -WindowStyle Hidden -File "' + (Join-Path $PSScriptRoot 'Run.ps1') + '" -Action start -NoPause -Gui'
        $shortcutShell = New-Object -ComObject WScript.Shell
        $shortcut = $shortcutShell.CreateShortcut($shortcutPath)
        if ((Test-Path -LiteralPath $shortcutPath) -and $shortcut.TargetPath -ne (Join-Path $PSScriptRoot 'Start.cmd') -and ($shortcut.TargetPath -ne $targetPath -or $shortcut.Arguments -ne $launchArguments)) { throw 'Этот ярлык уже занят другим проектом. Используй Start.cmd из папки проекта.' }
        if ($Action -eq 'remove-shortcut') {
            if (Test-Path -LiteralPath $shortcutPath) { Remove-Item -LiteralPath $shortcutPath }
            Write-Host 'Ярлык удалён. Файлы клиента не менялись.'
        } else {
            $shortcut.TargetPath = $targetPath
            $shortcut.Arguments = $launchArguments
            $shortcut.WorkingDirectory = $PSScriptRoot
            $shortcut.IconLocation = $appExe + ',0'
            $shortcut.Description = 'Яндекс Музыка с подменой песен'
            $shortcut.Save()
            Write-Host ('Ярлык создан: ' + $shortcutPath)
            Write-Host 'Запускай Музыку этим ярлыком. Файлы клиента не менялись.'
        }
    } elseif ($Action -eq 'native') {
        $previousElectronMode = $env:ELECTRON_RUN_AS_NODE
        Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
        try { Start-Process -FilePath $appExe -WindowStyle Hidden }
        finally { if ($null -ne $previousElectronMode) { $env:ELECTRON_RUN_AS_NODE = $previousElectronMode } }
    } else {
        $nodeCommand = if (-not $UseClientRuntime) { Get-Command node.exe -ErrorAction SilentlyContinue } else { $null }
        if ($nodeCommand) {
            try {
                $nodeVersion = & $nodeCommand.Source --version
                if ([Version]($nodeVersion.Trim().TrimStart('v')) -lt [Version]'22.0.0') { $nodeCommand = $null }
            } catch { $nodeCommand = $null }
        }
        $runner = if ($nodeCommand) { $nodeCommand.Source } else { $appExe }
        if (-not (Test-Path -LiteralPath $runner)) { throw 'Не найден клиент Яндекс Музыки или Node.js.' }
        $previousElectronMode = $env:ELECTRON_RUN_AS_NODE
        $temporaryRunner = $null
        try {
            if (-not $nodeCommand) {
                $temporaryRunner = Join-Path $AppDirectory ('.songpatch-runtime-' + [guid]::NewGuid().ToString('N') + '.exe')
                Copy-Item -LiteralPath $appExe -Destination $temporaryRunner
                $runner = $temporaryRunner
                $env:ELECTRON_RUN_AS_NODE = '1'
            }
            if ($Action -eq 'start') {
                $previousErrorPreference = $ErrorActionPreference
                try {
                    $ErrorActionPreference = 'Continue'
                    $startOutput = @(& $runner (Join-Path $PSScriptRoot 'tools\connect.cjs') $AppDirectory 2>&1 | ForEach-Object { $_.ToString() })
                    $startExitCode = $LASTEXITCODE
                } finally { $ErrorActionPreference = $previousErrorPreference }
                if ($startExitCode -ne 0) { throw ($startOutput -join [Environment]::NewLine) }
                if (-not $Gui) { $startOutput | Out-Host }
            } elseif ($Action -eq 'test') {
                $testFiles = @(Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot 'tests') -Filter '*.test.cjs' | ForEach-Object FullName)
                & $runner --test @testFiles | Out-Host
            } else {
                $toolAction = if ($Action -eq 'install-file') { 'install' } else { $Action }
                & $runner (Join-Path $PSScriptRoot 'tools\patch.cjs') $toolAction $AppDirectory | Out-Host
            }
            if ($LASTEXITCODE -ne 0) { $exitCode = $LASTEXITCODE }
        } finally {
            if ($null -ne $previousElectronMode) { $env:ELECTRON_RUN_AS_NODE = $previousElectronMode }
            else { Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue }
            if ($temporaryRunner -and (Test-Path -LiteralPath $temporaryRunner)) { Remove-Item -LiteralPath $temporaryRunner }
        }
    }
} catch {
    $exitCode = 1
    if ($Gui) {
        Add-Type -AssemblyName System.Windows.Forms
        [void][System.Windows.Forms.MessageBox]::Show($_.Exception.Message, 'Яндекс Музыка — подмена', [System.Windows.Forms.MessageBoxButtons]::OK, [System.Windows.Forms.MessageBoxIcon]::Error)
    } else { Write-Host $_.Exception.Message }
}
if (-not $Gui -and (-not $NoPause -or $exitCode -ne 0)) { [void](Read-Host 'Нажми Enter, чтобы закрыть окно') }
exit $exitCode
