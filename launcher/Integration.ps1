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
Add-Type -TypeDefinition @'
using System;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;

public static class MusicShortcut
{
    // WScript.Shell can pass shortcut filenames through the system ANSI code page.
    [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
    private class ShellLink { }

    [ComImport, Guid("000214F9-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellLinkW
    {
        // Keep the Windows interface's vtable order, including unused methods.
        void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder value, int capacity, IntPtr findData, int flags);
        void GetIDList(out IntPtr idList);
        void SetIDList(IntPtr idList);
        void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder value, int capacity);
        void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string value);
        void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder value, int capacity);
        void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string value);
        void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder value, int capacity);
        void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string value);
        void GetHotkey(out short key);
        void SetHotkey(short key);
        void GetShowCmd(out int command);
        void SetShowCmd(int command);
        void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder value, int capacity, out int index);
        void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string value, int index);
        void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string value, int reserved);
        void Resolve(IntPtr window, int flags);
        void SetPath([MarshalAs(UnmanagedType.LPWStr)] string value);
    }

    public sealed class Settings
    {
        public string TargetPath;
        public string Arguments;
        public string WorkingDirectory;
        public string IconLocation;
    }

    public static Settings Read(string path)
    {
        var link = (IShellLinkW)new ShellLink();
        try
        {
            ((IPersistFile)link).Load(path, 0);
            var target = new StringBuilder(32768);
            var arguments = new StringBuilder(32768);
            var directory = new StringBuilder(32768);
            var icon = new StringBuilder(32768);
            int iconIndex;
            link.GetPath(target, target.Capacity, IntPtr.Zero, 0);
            link.GetArguments(arguments, arguments.Capacity);
            link.GetWorkingDirectory(directory, directory.Capacity);
            link.GetIconLocation(icon, icon.Capacity, out iconIndex);
            return new Settings { TargetPath = target.ToString(), Arguments = arguments.ToString(),
                WorkingDirectory = directory.ToString(), IconLocation = icon + "," + iconIndex.ToString(CultureInfo.InvariantCulture) };
        }
        finally { Marshal.ReleaseComObject(link); }
    }

    public static void Save(string path, string target, string arguments, string directory, string icon)
    {
        var link = (IShellLinkW)new ShellLink();
        try
        {
            var file = (IPersistFile)link;
            if (File.Exists(path)) file.Load(path, 0);
            link.SetPath(target);
            link.SetArguments(arguments);
            link.SetWorkingDirectory(directory);
            int index;
            int comma = icon.LastIndexOf(',');
            if (comma >= 0 && int.TryParse(icon.Substring(comma + 1), NumberStyles.Integer, CultureInfo.InvariantCulture, out index))
                link.SetIconLocation(icon.Substring(0, comma), index);
            else
                link.SetIconLocation(icon, 0);
            file.Save(path, true);
        }
        finally { Marshal.ReleaseComObject(link); }
    }
}
'@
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
        $link=[MusicShortcut]::Read($entry.Path)
        if($link.TargetPath -ne $target){continue}
        [MusicShortcut]::Save($entry.Path,$entry.Target,$entry.Arguments,$entry.Directory,$entry.Icon)
    }
    foreach($entry in $state.Registry){
        $current=Get-ItemPropertyValue -LiteralPath $entry.Path -Name $entry.Name -ErrorAction SilentlyContinue
        if($current -ne $entry.Applied){continue}
        if($entry.Existed){New-ItemProperty -LiteralPath $entry.Path -Name $entry.Name -Value $entry.Value -PropertyType String -Force|Out-Null}
        else{Remove-ItemProperty -LiteralPath $entry.Path -Name $entry.Name -ErrorAction SilentlyContinue}
    }
    foreach($file in $state.Created){if(Test-Path -LiteralPath $file){$link=[MusicShortcut]::Read($file);if($link.TargetPath -eq $target -or $link.TargetPath -eq (Join-Path $root 'YandexMusic-UNCENSORED.exe')){Remove-Item -LiteralPath $file}}}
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
function Save-IntegratedShortcut($path,$arguments){
    $tmp=Join-Path ([IO.Path]::GetDirectoryName($path)) ('.nz-'+[guid]::NewGuid().ToString('N')+'.lnk')
    try{
        # Start from an empty link so old shell IDs and advertised targets cannot survive.
        [MusicShortcut]::Save($tmp,$target,$arguments,$root,($official+',0'))
        $check=[MusicShortcut]::Read($tmp)
        if($check.TargetPath -ne $target -or $check.Arguments -ne $arguments -or $check.WorkingDirectory -ne $root){
            throw [IO.IOException]::new('Shortcut verification failed')
        }
        if([IO.File]::Exists($path)){
            [IO.File]::Replace($tmp,$path,$tmp+'.previous')
            [IO.File]::Delete($tmp+'.previous')
        }else{[IO.File]::Move($tmp,$path)}
    }
    catch [IO.IOException],[UnauthorizedAccessException],[Runtime.InteropServices.COMException]{
        Write-Warning ('Could not save shortcut {0}: {1}' -f $path,$_.Exception.Message)
    }finally{if([IO.File]::Exists($tmp)){[IO.File]::Delete($tmp)}}
}
$desktop=[Environment]::GetFolderPath('DesktopDirectory','DoNotVerify')
$programs=[Environment]::GetFolderPath('Programs','DoNotVerify')
$roots=@($desktop,$programs,[Environment]::GetFolderPath('Startup'),(Join-Path $env:APPDATA 'Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar'))
foreach($folder in $roots){
    if(![IO.Directory]::Exists($folder)){continue}
    foreach($file in Get-ChildItem -LiteralPath $folder -Filter '*.lnk' -File -Recurse -ErrorAction SilentlyContinue){
        if($file.Extension -ne '.lnk'){continue}
        $known=$state.Shortcuts|Where-Object Path -eq $file.FullName|Select-Object -First 1
        $created=$state.Created -contains $file.FullName
        $legacy=Join-Path $root 'YandexMusic-UNCENSORED.exe'
        $link=$null
        try{$link=[MusicShortcut]::Read($file.FullName)}
        catch{
            if(!$known -and !$created -and !($file.DirectoryName -eq $programs -and $file.Name -eq 'Яндекс Музыка.lnk')){continue}
            if($file.Attributes -band [IO.FileAttributes]::ReparsePoint){continue}
            if(!$known -and !$created){
                # Preserve the unreadable file before repairing the standard Start menu entry.
                $backup=Join-Path $root ('broken-'+[guid]::NewGuid().ToString('N')+'.lnk.bak')
                try{[IO.File]::Copy($file.FullName,$backup)}catch{continue}
            }
        }
        if($link -and $link.TargetPath -ne $official -and $link.TargetPath -ne $target -and $link.TargetPath -ne $legacy){
            if($link.TargetPath -or (!$known -and !$created)){continue}
        }
        if($created){continue}
        if(!$known){
            if(!$link -or $link.TargetPath -ne $official){
                $link=[pscustomobject]@{TargetPath=$official;Arguments='';WorkingDirectory=[IO.Path]::GetDirectoryName($official);IconLocation=$official+',0'}
            }
            $state.Shortcuts+=@([pscustomobject]@{Path=$file.FullName;Target=$link.TargetPath;Arguments=$link.Arguments;Directory=$link.WorkingDirectory;Icon=$link.IconLocation})
            Save-State $state
        }
        $previous=$state.Shortcuts|Where-Object Path -eq $file.FullName|Select-Object -First 1
        $port=[regex]::Match($previous.Arguments,'--remote-debugging-port[= ](\d+)').Groups[1].Value
        $arguments='--launch'+$(if($port){' --qa-port='+$port}else{''})
        Save-IntegratedShortcut $file.FullName $arguments
    }
}
$knownPorts=@($state.Shortcuts|ForEach-Object {[regex]::Match($_.Arguments,'--remote-debugging-port[= ](\d+)').Groups[1].Value}|Where-Object {$_}|Select-Object -Unique)
$launchArguments='--launch'+$(if($knownPorts.Count -eq 1){' --qa-port='+$knownPorts[0]}else{''})
$shortcutNames=@{Desktop='Яндекс Музыка.lnk';Programs='НЕЗАПРЕЩАЙ.lnk'}
$shortcutFolders=@{Desktop=$desktop;Programs=$programs}
foreach($location in 'Desktop','Programs'){
    $folder=$shortcutFolders[$location]
    if(![IO.Directory]::Exists($folder)){
        Write-Warning ('Shortcut folder unavailable ({0}): {1}' -f $location,$folder)
        continue
    }
    $path=Join-Path $folder $shortcutNames[$location]
    if(Test-Path -LiteralPath $path){
        if($state.Created -notcontains $path){continue}
        try{
            $currentLink=[MusicShortcut]::Read($path)
            if($currentLink.TargetPath -and $currentLink.TargetPath -notin @($target,$official,(Join-Path $root 'YandexMusic-UNCENSORED.exe'))){continue}
        }catch{if((Get-Item -LiteralPath $path).Attributes -band [IO.FileAttributes]::ReparsePoint){continue}}
    }
    else{$state.Created+=@($path);Save-State $state}
    Save-IntegratedShortcut $path $launchArguments
}
Set-BackedValue $protocol '(default)' ('"'+$target+'" '+$launchArguments+' "%1"')
if(Test-Path -LiteralPath $run){foreach($property in (Get-ItemProperty -LiteralPath $run).PSObject.Properties){if($property.Name -like 'PS*' -or $property.Value -isnot [string]){continue};if($property.Value.IndexOf($official,[StringComparison]::OrdinalIgnoreCase) -ge 0){Set-BackedValue $run $property.Name ('"'+$target+'" --launch')}}}
New-Item -Path $uninstall -Force|Out-Null
@{DisplayName='НЕЗАПРЕЩАЙ / NEZAPRESHAY / Yandex Music client';DisplayVersion=$env:YMSP_VERSION;Publisher='rapichmoney';InstallLocation=$root;DisplayIcon=$official+',0';UninstallString='"'+$target+'" --uninstall';NoModify=1;NoRepair=1}.GetEnumerator()|ForEach-Object{New-ItemProperty -LiteralPath $uninstall -Name $_.Key -Value $_.Value -Force|Out-Null}
Save-State $state
Write-Output ('Installed. Shortcuts: '+$state.Shortcuts.Count+'; registry entries: '+$state.Registry.Count)

}finally{if($integrationLock){$integrationLock.Dispose()}}
