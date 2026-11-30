# Builds RotorLab.exe: a tray launcher with every file in dist/ embedded as a resource.
# Uses the C# compiler that ships with Windows (.NET Framework 4.x); no downloads needed.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$dist = Join-Path $root 'dist'
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
if (-not (Test-Path $csc)) { throw '.NET Framework 4.x C# compiler (csc.exe) not found.' }
if (-not (Test-Path (Join-Path $dist 'vendor\three\build\three.module.js'))) { throw 'Run "npm run build" first (Three.js is copied into dist/vendor).' }

$build = Join-Path $root 'tools\build'
New-Item -ItemType Directory -Force $build | Out-Null
$rsp = Join-Path $build 'resources.rsp'
$lines = @()
Get-ChildItem $dist -Recurse -File | ForEach-Object {
  # Paths relative to dist/ (ASCII) so the response file is safe in non-ASCII project folders.
  $rel = $_.FullName.Substring($dist.Length + 1).Replace('\', '/')
  if ($rel -match '[^\x20-\x7E]') { throw "Non-ASCII file name in dist: $rel" }
  $lines += ('/resource:"{0}",web/{1}' -f $rel, $rel)
}
Set-Content -Path $rsp -Value $lines -Encoding Ascii

$out = Join-Path $build 'RotorLab.exe'
$src = Join-Path $root 'tools\launcher\RotorLab.cs'
Push-Location $dist
try {
  & $csc /nologo /target:winexe /optimize+ /codepage:65001 "/out:$out" `
    /reference:System.Windows.Forms.dll /reference:System.Drawing.dll `
    "@$rsp" $src
  if ($LASTEXITCODE -ne 0) { throw "csc failed ($LASTEXITCODE)" }
} finally { Pop-Location }

$target = Join-Path $root 'RotorLab.exe'
$old = Join-Path $root 'RotorLab.old.exe'
if ((Test-Path $target) -and -not (Test-Path $old)) { Move-Item $target $old }
Copy-Item $out $target -Force
"Built $target ({0:N1} MB, {1} files embedded)" -f ((Get-Item $target).Length / 1MB), $lines.Count
