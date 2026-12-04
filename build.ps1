[CmdletBinding()]
param(
  [string]$OutputPath
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath $PSScriptRoot).Path
$manifestPath = Join-Path $root 'manifest.json'
$manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding utf8 | ConvertFrom-Json
$version = [string]$manifest.version

if (-not $version) {
  throw 'manifest.json does not contain a version.'
}

$readme = Get-Content -LiteralPath (Join-Path $root 'README.md') -Raw -Encoding utf8
if (-not $readme.Contains("Extension version: $version.")) {
  throw "README.md version does not match manifest.json ($version)."
}

if (Get-Command node -ErrorAction SilentlyContinue) {
  & node (Join-Path $root 'tests\metadata.test.js')
  if ($LASTEXITCODE -ne 0) {
    throw 'tests/metadata.test.js failed.'
  }
}

if (-not $OutputPath) {
  $OutputPath = Join-Path (Split-Path $root -Parent) "ELM-Math-Fixer-v$version.zip"
} elseif (-not [IO.Path]::IsPathRooted($OutputPath)) {
  $OutputPath = Join-Path (Get-Location) $OutputPath
}

$OutputPath = [IO.Path]::GetFullPath($OutputPath)
$outputDirectory = Split-Path $OutputPath -Parent
[IO.Directory]::CreateDirectory($outputDirectory) | Out-Null

if (Test-Path -LiteralPath $OutputPath) {
  Remove-Item -LiteralPath $OutputPath -Force
}

$relativeSet = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
$relativeList = [System.Collections.Generic.List[string]]::new()
$addRelative = {
  param([string]$rel)
  if (-not $rel) { return }
  $norm = $rel.Replace('\', '/').TrimStart('/')
  if ($relativeSet.Add($norm)) {
    $relativeList.Add($norm)
  }
}

foreach ($doc in @('manifest.json', 'README.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md')) {
  & $addRelative $doc
}

foreach ($cs in @($manifest.content_scripts)) {
  foreach ($jsPath in @($cs.js)) { & $addRelative ([string]$jsPath) }
  foreach ($cssPath in @($cs.css)) { & $addRelative ([string]$cssPath) }
}

if ($manifest.icons) {
  foreach ($prop in $manifest.icons.PSObject.Properties) {
    & $addRelative ([string]$prop.Value)
  }
}

$woff2Files = Get-ChildItem -LiteralPath (Join-Path $root 'katex\fonts') -File |
  Where-Object { $_.Extension -eq '.woff2' } |
  Sort-Object Name
if ($woff2Files.Count -lt 20) {
  throw "Expected at least 20 .woff2 fonts in katex/fonts, found $($woff2Files.Count)."
}
foreach ($fontFile in $woff2Files) {
  & $addRelative ("katex/fonts/$($fontFile.Name)")
}

$files = [System.Collections.Generic.List[IO.FileInfo]]::new()
foreach ($relativePath in $relativeList) {
  $fullPath = Join-Path $root ($relativePath.Replace('/', '\'))
  if (-not (Test-Path -LiteralPath $fullPath -PathType Leaf)) {
    throw "Required package file not found: $relativePath"
  }
  $files.Add((Get-Item -LiteralPath $fullPath))
}

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$stream = [IO.File]::Open($OutputPath, [IO.FileMode]::CreateNew)
$archive = [IO.Compression.ZipArchive]::new($stream, [IO.Compression.ZipArchiveMode]::Create)
try {
  foreach ($file in $files) {
    $entryName = $file.FullName.Substring($root.Length).TrimStart([char[]]'\/').Replace('\', '/')
    $entry = $archive.CreateEntry($entryName, [IO.Compression.CompressionLevel]::Optimal)
    $entryStream = $entry.Open()
    $inputStream = $file.OpenRead()
    try {
      $inputStream.CopyTo($entryStream)
    } finally {
      $inputStream.Dispose()
      $entryStream.Dispose()
    }
  }
} finally {
  $archive.Dispose()
  $stream.Dispose()
}

$check = [IO.Compression.ZipFile]::OpenRead($OutputPath)
try {
  $entryNames = @($check.Entries | ForEach-Object FullName)
  if ($entryNames.Count -ne ($entryNames | Select-Object -Unique).Count) {
    throw 'Package contains duplicate ZIP entries.'
  }
  foreach ($required in $relativeList) {
    if ($required -notin $entryNames) {
      throw "Package is missing $required."
    }
  }
  $unexpected = $entryNames | Where-Object { $_ -notin $relativeSet }
  if ($unexpected) {
    throw "Package contains unexpected entries not in allowlist: $($unexpected -join ', ')"
  }
  $forbidden = $entryNames | Where-Object {
    $_ -like '.git/*' -or
    $_ -like 'tests/*' -or
    $_ -eq 'package.json' -or
    $_ -eq 'package-lock.json' -or
    $_ -like '*.woff' -or
    $_ -like '*.ttf' -or
    $_ -like '*.mjs' -or
    $_ -eq 'katex/katex.js' -or
    $_ -eq 'katex/katex.css' -or
    $_ -like 'katex/katex-swap*' -or
    $_ -eq 'katex/README.md' -or
    $_ -like 'katex/contrib/mhchem*' -or
    $_ -like 'katex/contrib/copy-tex*' -or
    $_ -like 'katex/contrib/render-a11y-string*' -or
    $_ -like 'katex/contrib/mathtex-script-type*' -or
    $_ -eq 'katex/contrib/auto-render.js'
  }
  if ($forbidden) {
    throw "Package contains excluded/development-only files: $($forbidden -join ', ')"
  }
} finally {
  $check.Dispose()
}

[pscustomobject]@{
  Path = $OutputPath
  Version = $version
  Entries = $files.Count
  Size = (Get-Item -LiteralPath $OutputPath).Length
}
