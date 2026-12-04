param([string]$OutputDirectory = (Join-Path $PSScriptRoot '..\artifacts\exe'))
$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$destination = [IO.Path]::GetFullPath($OutputDirectory)
[void][IO.Directory]::CreateDirectory($destination)
Add-Type -AssemblyName System.IO.Compression.FileSystem
Add-Type -AssemblyName System.IO.Compression
$payloadPath = Join-Path $PSScriptRoot 'payload.zip'
if (Test-Path -LiteralPath $payloadPath) { Remove-Item -LiteralPath $payloadPath }
$zip = [IO.Compression.ZipFile]::Open($payloadPath, [IO.Compression.ZipArchiveMode]::Create)
try {
    $files = @(Get-Item -LiteralPath (Join-Path $projectRoot 'package.json'))
    foreach ($directory in @('tools','src','data')) { $files += Get-ChildItem -LiteralPath (Join-Path $projectRoot $directory) -File -Recurse }
    foreach ($file in $files) {
        $relative = $file.FullName.Substring($projectRoot.Length + 1).Replace([IO.Path]::DirectorySeparatorChar,'/')
        [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $file.FullName, $relative, [IO.Compression.CompressionLevel]::Optimal)
    }
} finally { $zip.Dispose() }
$compiler = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$executable = Join-Path $destination 'YandexMusic-UNCENSORED.exe'
$version = (Get-Content -Raw -LiteralPath (Join-Path $projectRoot 'package.json') | ConvertFrom-Json).version
$assemblyInfo = Join-Path $destination 'AssemblyInfo.cs'
[IO.File]::WriteAllText($assemblyInfo, '[assembly:System.Reflection.AssemblyVersion("' + $version + '.0")][assembly:System.Reflection.AssemblyFileVersion("' + $version + '.0")]', [Text.Encoding]::UTF8)
& $compiler /nologo /target:winexe /platform:anycpu /optimize+ /utf8output "/out:$executable" "/resource:$payloadPath,SongPatch.Payload" "/resource:$(Join-Path $PSScriptRoot 'Integration.ps1'),SongPatch.Integration" /reference:System.Windows.Forms.dll /reference:System.IO.Compression.dll /reference:System.IO.Compression.FileSystem.dll /reference:System.Web.Extensions.dll (Join-Path $PSScriptRoot 'Program.cs') (Join-Path $PSScriptRoot 'Integration.cs') (Join-Path $PSScriptRoot 'Updater.cs') $assemblyInfo
if ($LASTEXITCODE -ne 0) { throw 'Launcher compilation failed' }
Get-FileHash -LiteralPath $executable -Algorithm SHA256
