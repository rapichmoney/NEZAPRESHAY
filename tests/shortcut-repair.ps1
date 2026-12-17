$ErrorActionPreference='Stop'
$source=Get-Content (Join-Path $PSScriptRoot '../launcher/Integration.ps1') -Raw -Encoding UTF8
$base=Join-Path ([IO.Path]::GetTempPath()) ('nz-link-'+[guid]::NewGuid().ToString('N'))
$root=Join-Path $base 'installed'
$programs=Join-Path $base 'Start Menu\Programs'
$desktop=Join-Path $base 'Desktop'
foreach($dir in $root,$programs,$desktop){[void][IO.Directory]::CreateDirectory($dir)}
$target=Join-Path $root 'NEZAPRESHAY.exe'
$official=Join-Path $base 'Яндекс Музыка.exe'
foreach($file in $target,$official){[IO.File]::Copy("$env:SystemRoot\System32\where.exe",$file)}
$manifest=Join-Path $root 'integration.json'
$state=[pscustomobject]@{Version=1;Shortcuts=@();Registry=@();Created=@()}
function Section($from,$to){
    $start=$source.IndexOf($from)
    $end=$source.IndexOf($to,$start)
    return $source.Substring($start,$end-$start)
}
. ([scriptblock]::Create((Section 'Add-Type -TypeDefinition' '$integrationLock=$null')))
. ([scriptblock]::Create((Section 'function Save-IntegratedShortcut' '$desktop=')))
$roots=@($programs,$desktop)
$runLinks=[scriptblock]::Create((Section 'foreach($folder in $roots)' "Set-BackedValue `$protocol '(default)'"))
$music=Join-Path $programs 'Яндекс Музыка.lnk'
$other=Join-Path $programs 'Other.lnk'
$createdPath=Join-Path $programs 'НЕЗАПРЕЩАЙ.lnk'
[IO.File]::WriteAllText($music,'broken')
[IO.File]::WriteAllText($other,'untouched')
& $runLinks
if([IO.File]::ReadAllText($other) -ne 'untouched'){throw 'Unrelated link modified'}
if(!(Get-ChildItem $root -Filter '*.lnk.bak')){throw 'Missing backup'}
foreach($path in $music,$createdPath){
    if([MusicShortcut]::Read($path).TargetPath -ne $target){throw 'Initial repair failed'}
    [IO.File]::WriteAllText($path,'broken again')
}
& $runLinks
& $runLinks
foreach($path in $music,$createdPath){
    $link=(New-Object -ComObject WScript.Shell).CreateShortcut($path)
    if($link.TargetPath -ne $target -or $link.Arguments -ne '--launch'){throw 'Repair failed'}
}
if($state.Shortcuts.Count -ne 1 -or $state.Shortcuts[0].Target -ne $official){throw 'Restore information lost'}
[MusicShortcut]::Save($music,"$env:SystemRoot\System32\where.exe",'',$root,$official)
& $runLinks
if([MusicShortcut]::Read($music).TargetPath -ne "$env:SystemRoot\System32\where.exe"){throw 'User change overwritten'}
'PASS: Start menu shortcut repair, backup, repeat installation, unrelated links'
