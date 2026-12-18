<#
.SYNOPSIS
  Renders a 1200x628 LinkedIn post card (PNG) with the post's hook line, using only System.Drawing.
  No external tools. Called by the backend (PostsService) for every post.

.PARAMETER Title     The hook line (first line of the post).
.PARAMETER Subtitle  Small line under the hook (e.g. post type or a one-line takeaway). Optional.
.PARAMETER Footer    Bottom-left text (name and role).
.PARAMETER Brand     Bottom-right text (e.g. veltora.tech). Optional.
.PARAMETER Out       Output PNG path.
.PARAMETER Accent    Accent colour hex (default #7C5CFF).
#>
param(
  [Parameter(Mandatory = $true)][string]$Title,
  [string]$Subtitle = '',
  [string]$Footer = 'Vikram Singh  -  AI Full Stack Engineer',
  [string]$Brand = '',
  [Parameter(Mandatory = $true)][string]$Out,
  [string]$Accent = '#7C5CFF',
  [string]$Background = '#0B1020'
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$W = 1200; $H = 628
$bmp = New-Object System.Drawing.Bitmap $W, $H
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit

function Color([string]$hex) { return [System.Drawing.ColorTranslator]::FromHtml($hex) }

# Background: dark base with a soft diagonal accent glow.
$g.Clear((Color $Background))
$glowRect = New-Object System.Drawing.Rectangle (-200), (-200), 1000, 900
$glowPath = New-Object System.Drawing.Drawing2D.GraphicsPath
$glowPath.AddEllipse($glowRect)
$glow = New-Object System.Drawing.Drawing2D.PathGradientBrush $glowPath
$accentColor = Color $Accent
$glow.CenterColor = [System.Drawing.Color]::FromArgb(90, $accentColor.R, $accentColor.G, $accentColor.B)
$glow.SurroundColors = @([System.Drawing.Color]::FromArgb(0, $accentColor.R, $accentColor.G, $accentColor.B))
$g.FillEllipse($glow, $glowRect)
$glow2Rect = New-Object System.Drawing.Rectangle 700, 250, 900, 900
$glow2Path = New-Object System.Drawing.Drawing2D.GraphicsPath
$glow2Path.AddEllipse($glow2Rect)
$glow2 = New-Object System.Drawing.Drawing2D.PathGradientBrush $glow2Path
$glow2.CenterColor = [System.Drawing.Color]::FromArgb(60, 46, 196, 182)
$glow2.SurroundColors = @([System.Drawing.Color]::FromArgb(0, 46, 196, 182))
$g.FillEllipse($glow2, $glow2Rect)

# Accent bar on the left of the title block.
$bar = New-Object System.Drawing.SolidBrush $accentColor
$g.FillRectangle($bar, 72, 150, 8, 300)

# Title: shrink the font until it fits in the box.
$white = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::White)
$muted = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(200, 203, 213, 225))
$titleBox = New-Object System.Drawing.RectangleF 108, 150, 1020, 300
$fmt = New-Object System.Drawing.StringFormat
$fmt.Trimming = [System.Drawing.StringTrimming]::Word
$size = 58
$font = $null
while ($size -ge 30) {
  $font = New-Object System.Drawing.Font ('Segoe UI Semibold', $size, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
  $measured = $g.MeasureString($Title, $font, [int]$titleBox.Width, $fmt)
  if ($measured.Height -le $titleBox.Height) { break }
  $size -= 4
}
$g.DrawString($Title, $font, $white, $titleBox, $fmt)

if ($Subtitle) {
  $subFont = New-Object System.Drawing.Font ('Segoe UI', 26, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
  $subBox = New-Object System.Drawing.RectangleF 108, 470, 1020, 70
  $g.DrawString($Subtitle, $subFont, $muted, $subBox, $fmt)
}

# Footer line.
$line = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(70, 255, 255, 255)), 1
$g.DrawLine($line, 72, 556, 1128, 556)
$footFont = New-Object System.Drawing.Font ('Segoe UI', 22, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
$g.DrawString($Footer, $footFont, $muted, 72, 574)
if ($Brand) {
  $brandFont = New-Object System.Drawing.Font ('Segoe UI Semibold', 22, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
  $bw = $g.MeasureString($Brand, $brandFont).Width
  $g.DrawString($Brand, $brandFont, (New-Object System.Drawing.SolidBrush $accentColor), (1128 - $bw), 574)
}

$dir = Split-Path -Parent $Out
if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
Write-Output $Out
