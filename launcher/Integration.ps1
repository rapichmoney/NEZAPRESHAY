param([switch]$Remove)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$target=$env:YMSP_INSTALLED_EXE
$official=$env:YMSP_OFFICIAL_EXE
if($official -match '(?i)WindowsApps|A025C540\.Yandex\.Music'){throw 'Microsoft Store client is excluded from integration'}
$root=[IO.Path]::GetDirectoryName($target)
$manifest=Join-Path $root 'integration.json'
$protocol='HKCU:\Software\Classes\yandexmusic\shell\open\command'
$run='HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$uninstall='HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\YandexMusicUNCENSORED'
$shell=New-Object -ComObject WScript.Shell
function Save-State($state){
    $tmp=$manifest+'.'+[guid]::NewGuid().ToString('N')+'.tmp'
    try{
        [IO.File]::WriteAllText($tmp,($state|ConvertTo-Json -Depth 8),[Text.UTF8Encoding]::new($true))
        if([IO.File]::Exists($manifest)){[IO.File]::Replace($tmp,$manifest,$tmp+'.previous');[IO.File]::Delete($tmp+'.previous')}
        else{[IO.File]::Move($tmp,$manifest)}
    }finally{if([IO.File]::Exists($tmp)){[IO.File]::Delete($tmp)}}
}
$integrationLock=$null
$deadline=[DateTime]::UtcNow.AddSeconds(120)
while($null -eq $integrationLock){
    try{$integrationLock=[IO.File]::Open((Join-Path $root 'integration.lock'),[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)}
    catch [IO.IOException]{if([DateTime]::UtcNow -ge $deadline){throw};Start-Sleep -Milliseconds 100}
}
try{
if(Test-Path -LiteralPath $manifest){$state=Get-Content -Raw -LiteralPath $manifest|ConvertFrom-Json}
else{$state=[pscustomobject]@{Version=1;Shortcuts=@();Registry=@();Created=@()}}
if($Remove){
    foreach($entry in $state.Shortcuts){
        if(!(Test-Path -LiteralPath $entry.Path)){continue}
        $link=$shell.CreateShortcut($entry.Path)
        if($link.TargetPath -ne $target){continue}
        $link.TargetPath=$entry.Target;$link.Arguments=$entry.Arguments;$link.WorkingDirectory=$entry.Directory;$link.IconLocation=$entry.Icon;$link.Save()
    }
    foreach($entry in $state.Registry){
        $current=Get-ItemPropertyValue -LiteralPath $entry.Path -Name $entry.Name -ErrorAction SilentlyContinue
        if($current -ne $entry.Applied){continue}
        if($entry.Existed){New-ItemProperty -LiteralPath $entry.Path -Name $entry.Name -Value $entry.Value -PropertyType String -Force|Out-Null}
        else{Remove-ItemProperty -LiteralPath $entry.Path -Name $entry.Name -ErrorAction SilentlyContinue}
    }
    foreach($file in $state.Created){if(Test-Path -LiteralPath $file){$link=$shell.CreateShortcut($file);if($link.TargetPath -eq $target -or $link.TargetPath -eq (Join-Path $root 'YandexMusic-UNCENSORED.exe')){Remove-Item -LiteralPath $file}}}
    if(Test-Path -LiteralPath $uninstall){Remove-Item -LiteralPath $uninstall -Recurse}
    if(Test-Path -LiteralPath $manifest){Move-Item -LiteralPath $manifest -Destination ($manifest+'.removed') -Force}
    Write-Output 'Integration removed; original launch settings restored.';exit 0
}
function Set-BackedValue($path,$name,$value){
    $current=Get-ItemPropertyValue -LiteralPath $path -Name $name -ErrorAction SilentlyContinue
    $saved=$state.Registry|Where-Object {$_.Path -eq $path -and $_.Name -eq $name}|Select-Object -First 1
    if(!$saved){$state.Registry+=@([pscustomobject]@{Path=$path;Name=$name;Existed=($null -ne $current);Value=$current;Applied=$value})}
    else{$saved.Applied=$value}
    Save-State $state
    if(!(Test-Path -LiteralPath $path)){New-Item -Path $path -Force|Out-Null}
    New-ItemProperty -LiteralPath $path -Name $name -Value $value -PropertyType String -Force|Out-Null
}
$roots=@([Environment]::GetFolderPath('Desktop'),[Environment]::GetFolderPath('Programs'),[Environment]::GetFolderPath('Startup'),(Join-Path $env:APPDATA 'Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar'))
foreach($folder in $roots){
    if(!(Test-Path -LiteralPath $folder)){continue}
    foreach($file in Get-ChildItem -LiteralPath $folder -Filter '*.lnk' -File -Recurse -ErrorAction SilentlyContinue){
        if($file.Extension -ne '.lnk'){continue}
        $link=$shell.CreateShortcut($file.FullName)
        if($link.TargetPath -ne $official -and !($link.TargetPath -eq $target -or $link.TargetPath -eq (Join-Path $root 'YandexMusic-UNCENSORED.exe') -and ($state.Shortcuts|Where-Object Path -eq $file.FullName))){continue}
        if(!($state.Shortcuts|Where-Object Path -eq $file.FullName)){$state.Shortcuts+=@([pscustomobject]@{Path=$file.FullName;Target=$link.TargetPath;Arguments=$link.Arguments;Directory=$link.WorkingDirectory;Icon=$link.IconLocation});Save-State $state}
        $previous=$state.Shortcuts|Where-Object Path -eq $file.FullName|Select-Object -First 1
        $port=[regex]::Match($previous.Arguments,'--remote-debugging-port[= ](\d+)').Groups[1].Value
        $link.TargetPath=$target;$link.Arguments='--launch'+$(if($port){' --qa-port='+$port}else{''});$link.WorkingDirectory=$root;$link.IconLocation=$official+',0';$link.Save()
    }
}
$knownPorts=@($state.Shortcuts|ForEach-Object {[regex]::Match($_.Arguments,'--remote-debugging-port[= ](\d+)').Groups[1].Value}|Where-Object {$_}|Select-Object -Unique)
$launchArguments='--launch'+$(if($knownPorts.Count -eq 1){' --qa-port='+$knownPorts[0]}else{''})
foreach($path in @((Join-Path ([Environment]::GetFolderPath('Desktop')) 'Яндекс Музыка.lnk'),(Join-Path ([Environment]::GetFolderPath('Programs')) 'НЕЗАПРЕЩАЙ.lnk'))){
    if(Test-Path -LiteralPath $path){if($state.Created -notcontains $path){continue}}
    else{$state.Created+=@($path);Save-State $state}
    $link=$shell.CreateShortcut($path);$link.TargetPath=$target;$link.Arguments=$launchArguments;$link.WorkingDirectory=$root;$link.IconLocation=$official+',0';$link.Save()
}
Set-BackedValue $protocol '(default)' ('"'+$target+'" '+$launchArguments+' "%1"')
if(Test-Path -LiteralPath $run){foreach($property in (Get-ItemProperty -LiteralPath $run).PSObject.Properties){if($property.Name -like 'PS*' -or $property.Value -isnot [string]){continue};if($property.Value.IndexOf($official,[StringComparison]::OrdinalIgnoreCase) -ge 0){Set-BackedValue $run $property.Name ('"'+$target+'" --launch')}}}
New-Item -Path $uninstall -Force|Out-Null
@{DisplayName='НЕЗАПРЕЩАЙ / NEZAPRESHAY / Yandex Music client';DisplayVersion=$env:YMSP_VERSION;Publisher='rapichmoney';InstallLocation=$root;DisplayIcon=$official+',0';UninstallString='"'+$target+'" --uninstall';NoModify=1;NoRepair=1}.GetEnumerator()|ForEach-Object{New-ItemProperty -LiteralPath $uninstall -Name $_.Key -Value $_.Value -Force|Out-Null}
Save-State $state
Write-Output ('Installed. Shortcuts: '+$state.Shortcuts.Count+'; registry entries: '+$state.Registry.Count)

}finally{if($integrationLock){$integrationLock.Dispose()}}
