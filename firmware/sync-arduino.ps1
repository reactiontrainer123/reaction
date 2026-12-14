# ===========================================================================
#  src/ доторх firmware-г Arduino IDE-ийн хавтас руу хуулна.
#
#  Ажиллуулах:
#      powershell -ExecutionPolicy Bypass -File firmware\sync-arduino.ps1
#
#  main.cpp нь ReactionTrainer.ino болж хуулагдана, бусад нь нэрээрээ.
#  Firmware засах бүрт ЭНИЙГ ажиллуулна — эс тэгвээс Arduino IDE-ээр
#  шарсан хувилбар хуучин хэвээр үлдэнэ.
# ===========================================================================

$ErrorActionPreference = 'Stop'

$src = Join-Path $PSScriptRoot 'src'
$dst = Join-Path $PSScriptRoot 'arduino\ReactionTrainer'

if (-not (Test-Path $src)) { throw "src хавтас олдсонгүй: $src" }
if (-not (Test-Path $dst)) { New-Item -ItemType Directory -Force $dst | Out-Null }

# Хуучин хуулбарыг цэвэрлэнэ (устсан файл үлдэхээс сэргийлнэ)
Get-ChildItem $dst -File | Where-Object { $_.Extension -in '.h', '.cpp', '.ino' } |
    Remove-Item -Force

$n = 0
foreach ($f in Get-ChildItem $src -File) {
    if ($f.Name -eq 'main.cpp') {
        Copy-Item $f.FullName (Join-Path $dst 'ReactionTrainer.ino') -Force
        Write-Host "  main.cpp  ->  ReactionTrainer.ino"
    }
    elseif ($f.Extension -in '.h', '.cpp') {
        Copy-Item $f.FullName (Join-Path $dst $f.Name) -Force
        Write-Host "  $($f.Name)"
    }
    else { continue }
    $n++
}

Write-Host ""
Write-Host "$n файл синхрондлоо -> $dst" -ForegroundColor Green
Write-Host "Arduino IDE-д шаардлагатай сан: WebSockets (Markus Sattler), ArduinoJson"
