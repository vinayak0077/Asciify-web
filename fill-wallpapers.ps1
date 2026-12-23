# Fills .\wallpapers from a desktop library and writes manifest.json. Outputs are skipped.
param([string]$Library = "$env:APPDATA\awm\library")
$ErrorActionPreference = 'Stop'
if (-not (Test-Path -LiteralPath $Library)) { throw "Library not found: $Library" }
$dest = Join-Path $PSScriptRoot 'wallpapers'
New-Item -ItemType Directory -Force $dest | Out-Null
# Remove earlier generated item folders so deleted items are not deployed.
Get-ChildItem -LiteralPath $dest -Directory | Where-Object Name -match '^\d+$' | Remove-Item -Recurse -Force
$max = 25MB
$items = @()
foreach ($dir in Get-ChildItem -LiteralPath $Library -Directory | Where-Object Name -match '^\d+$') {
    try { $m = Get-Content -LiteralPath (Join-Path $dir.FullName 'meta.json') -Raw -Encoding UTF8 | ConvertFrom-Json }
    catch { Write-Warning "Skipped $($dir.Name): unreadable meta.json"; continue }
    $files = @{}
    foreach ($key in 'source_file', 'thumb_file') {
        $f = $m.$key
        if (-not $f -or $f -match '[\\/]' -or $f -in '.', '..') { continue }
        $path = Join-Path $dir.FullName $f
        if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { continue }
        $size = (Get-Item -LiteralPath $path).Length
        if ($size -gt $max) { Write-Warning ("Over 25 MiB, not copied: {0}\{1} ({2:N1} MiB, '{3}')" -f $dir.Name, $f, ($size / 1MB), $m.name); continue }
        $files[$key] = $path
    }
    if (-not $files.source_file) { Write-Warning "Skipped $($dir.Name): no usable source file"; continue }
    $out = New-Item -ItemType Directory -Force (Join-Path $dest $dir.Name)
    $files.Values | ForEach-Object { Copy-Item -LiteralPath $_ -Destination $out.FullName }
    $m.id = $dir.Name
    $m.output_file = $null
    if (-not $files.thumb_file) { $m.thumb_file = $null }
    $items += $m
}
$items = @($items | Sort-Object created -Descending)
$json = ConvertTo-Json -InputObject $items -Depth 8
[IO.File]::WriteAllText((Join-Path $dest 'manifest.json'), $json)
Write-Host "$($items.Count) wallpaper(s) written to $dest"
