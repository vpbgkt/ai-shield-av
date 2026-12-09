# scripts/generate-icons.ps1 - Build the AI Shield AV .ico files from the logo
#
# Source: assets/icons/logo.png (square PNG with transparency, 512x512 or larger)
# Output (assets/icons/):
#   icon.ico        app window, taskbar, installer, Apps & Features
#   tray-green.ico  tray: protected       (logo as is)
#   tray-red.ico    tray: threat found    (logo recolored green -> red)
#   tray-gray.ico   tray: protection off  (logo in grayscale)
# and the installer wizard images in installer/images/ (wizard-*.bmp).
#
# Each .ico holds 16, 24, 32, 48, 64, 128 (32-bit BMP) and 256 (PNG) images,
# the set electron-builder, rcedit and Inno Setup expect.
#
# Usage:  npm run icons
#    or:  powershell -ExecutionPolicy Bypass -File scripts\generate-icons.ps1
# To change the logo, replace assets/icons/logo.png and run this again.

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$iconDir = Join-Path $PSScriptRoot '..\assets\icons'
$logo    = Join-Path $iconDir 'logo.png'
$sizes   = @(16, 24, 32, 48, 64, 128, 256)

if (-not (Test-Path $logo)) { throw "Logo not found: $logo" }
$source = [System.Drawing.Image]::FromFile((Resolve-Path $logo).Path)

# Color matrices (row-vector form: [R G B A 1] x M)
function New-Matrix([float[][]]$rows) { [System.Drawing.Imaging.ColorMatrix]::new($rows) }

$identity = $null
# Swap red and green: the green shield and accents turn red; black, white
# and gray parts (R = G) are unchanged. Blue is reduced by 0.25 * (G - R),
# which only affects colored pixels, so the red doesn't drift toward pink.
$redShift = New-Matrix @(
    [float[]]@(0, 1, 0.25, 0, 0),
    [float[]]@(1, 0, -0.25, 0, 0),
    [float[]]@(0, 0, 1, 0, 0),
    [float[]]@(0, 0, 0, 1, 0),
    [float[]]@(0, 0, 0, 0, 1))
# Luminance grayscale, slightly dimmed so "off" reads as inactive.
$l = [float[]]@((0.2126 * 0.85), (0.7152 * 0.85), (0.0722 * 0.85))
$grayscale = New-Matrix @(
    [float[]]@($l[0], $l[0], $l[0], 0, 0),
    [float[]]@($l[1], $l[1], $l[1], 0, 0),
    [float[]]@($l[2], $l[2], $l[2], 0, 0),
    [float[]]@(0, 0, 0, 1, 0),
    [float[]]@(0, 0, 0, 0, 1))

function New-ScaledBitmap([int]$s, $matrix) {
    $bmp = [System.Drawing.Bitmap]::new($s, $s, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.InterpolationMode  = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.SmoothingMode      = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.PixelOffsetMode    = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)

    $attrs = [System.Drawing.Imaging.ImageAttributes]::new()
    $attrs.SetWrapMode([System.Drawing.Drawing2D.WrapMode]::TileFlipXY)  # no edge halo
    if ($null -ne $matrix) { $attrs.SetColorMatrix($matrix) }
    $dest = [System.Drawing.Rectangle]::new(0, 0, $s, $s)
    $g.DrawImage($source, $dest, 0, 0, $source.Width, $source.Height, [System.Drawing.GraphicsUnit]::Pixel, $attrs)
    $g.Dispose()
    return $bmp
}

function Get-DibBytes([System.Drawing.Bitmap]$bmp) {
    # 32-bit BGRA DIB, bottom-up, followed by the 1-bit AND mask (all zeros).
    $s = $bmp.Width
    $ms = [System.IO.MemoryStream]::new()
    $bw = [System.IO.BinaryWriter]::new($ms)
    $bw.Write([int]40); $bw.Write([int]$s); $bw.Write([int]($s * 2))
    $bw.Write([int16]1); $bw.Write([int16]32); $bw.Write([int]0)
    $bw.Write([int]0); $bw.Write([int]0); $bw.Write([int]0); $bw.Write([int]0); $bw.Write([int]0)
    for ($y = $s - 1; $y -ge 0; $y--) {
        for ($x = 0; $x -lt $s; $x++) {
            $c = $bmp.GetPixel($x, $y)
            $bw.Write([byte]$c.B); $bw.Write([byte]$c.G); $bw.Write([byte]$c.R); $bw.Write([byte]$c.A)
        }
    }
    $maskRow = [int]([Math]::Ceiling($s / 32.0) * 4)
    $bw.Write([byte[]]::new($maskRow * $s))
    $bw.Flush()
    return $ms.ToArray()
}

function Write-Ico([string]$name, $matrix) {
    $images = @()
    foreach ($s in $sizes) {
        $bmp = New-ScaledBitmap $s $matrix
        if ($s -eq 256) {
            $ms = [System.IO.MemoryStream]::new()
            $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
            $images += , @($s, $ms.ToArray())
        } else {
            $images += , @($s, (Get-DibBytes $bmp))
        }
        $bmp.Dispose()
    }

    $file = Join-Path $iconDir $name
    $fs = [System.IO.File]::Create($file)
    $bw = [System.IO.BinaryWriter]::new($fs)
    $bw.Write([int16]0); $bw.Write([int16]1); $bw.Write([int16]$images.Count)
    $offset = 6 + 16 * $images.Count
    foreach ($img in $images) {
        $s = $img[0]; $data = $img[1]
        $dim = if ($s -ge 256) { 0 } else { $s }
        $bw.Write([byte]$dim); $bw.Write([byte]$dim); $bw.Write([byte]0); $bw.Write([byte]0)
        $bw.Write([int16]1); $bw.Write([int16]32)
        $bw.Write([int]$data.Length); $bw.Write([int]$offset)
        $offset += $data.Length
    }
    foreach ($img in $images) { $bw.Write([byte[]]$img[1]) }
    $bw.Close()
    Write-Host ("  {0,-16} {1,9} bytes" -f $name, (Get-Item $file).Length)
}

# Installer wizard images (24-bit BMP; Inno Setup picks the best size for the
# screen DPI from the comma-separated list in installer/setup.iss).
#   large: left panel of the Welcome/Finish pages, 164x314 at 100% DPI
#   small: top-right corner of the other pages,     55x55  at 100% DPI
$wizardDir = Join-Path $PSScriptRoot '..\installer\images'

function Write-WizardBmp([string]$name, [int]$w, [int]$h, [string]$bg, [bool]$withTitle) {
    $bmp = [System.Drawing.Bitmap]::new($w, $h, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode   = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.SmoothingMode     = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
    $g.Clear([System.Drawing.ColorTranslator]::FromHtml($bg))

    if ($withTitle) {
        $size = [int]($w * 0.78)
        $x = [int](($w - $size) / 2); $y = [int]($h * 0.26)
    } else {
        $size = [int]($w * 0.92)
        $x = [int](($w - $size) / 2); $y = [int](($h - $size) / 2)
    }
    $g.DrawImage($source, [System.Drawing.Rectangle]::new($x, $y, $size, $size))

    if ($withTitle) {
        $font = [System.Drawing.Font]::new('Segoe UI Semibold', [float]($w * 0.105), [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
        $fmt = [System.Drawing.StringFormat]::new()
        $fmt.Alignment = [System.Drawing.StringAlignment]::Center
        $textTop = [float]($y + $size + $h * 0.04)
        $g.DrawString('AI Shield AV', $font, [System.Drawing.Brushes]::White,
            [System.Drawing.RectangleF]::new([float]0, $textTop, [float]$w, [float]($h * 0.12)), $fmt)
        $font.Dispose()
    }
    $g.Dispose()

    $file = Join-Path $wizardDir $name
    $bmp.Save($file, [System.Drawing.Imaging.ImageFormat]::Bmp)
    $bmp.Dispose()
    Write-Host ("  {0,-24} {1,9} bytes" -f "images/$name", (Get-Item $file).Length)
}

Write-Host "Building icons from $((Resolve-Path $logo).Path) ($($source.Width)x$($source.Height))"
try {
    Write-Ico 'icon.ico'       $identity
    Write-Ico 'tray-green.ico' $identity
    Write-Ico 'tray-red.ico'   $redShift
    Write-Ico 'tray-gray.ico'  $grayscale

    if (-not (Test-Path $wizardDir)) { New-Item -ItemType Directory -Path $wizardDir | Out-Null }
    Write-Host "Building installer wizard images in $((Resolve-Path $wizardDir).Path)"
    Write-WizardBmp 'wizard-large-100.bmp' 164 314 '#0F172A' $true   # slate-900, matches the app
    Write-WizardBmp 'wizard-large-200.bmp' 328 628 '#0F172A' $true
    Write-WizardBmp 'wizard-small-100.bmp'  55  55 '#FFFFFF' $false  # wizard header is white
    Write-WizardBmp 'wizard-small-200.bmp' 110 110 '#FFFFFF' $false
} finally {
    $source.Dispose()
}
