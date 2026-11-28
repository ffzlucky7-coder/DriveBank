Add-Type -AssemblyName System.Drawing

function New-RoundedRect([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
    $gp = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = $r * 2.0
    $gp.AddArc($x, $y, $d, $d, 180, 90)
    $gp.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
    $gp.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
    $gp.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
    $gp.CloseFigure()
    return $gp
}

function Render-DriveIconBitmap([int]$sz) {
    $bmp = New-Object System.Drawing.Bitmap($sz, $sz, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)

    $s = $sz / 256.0

    # 1. Soft Ground Drop Shadow under Windows 11 SSD Drive Chassis
    $shadowBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(55, 15, 23, 42))
    $g.FillEllipse($shadowBrush, 18 * $s, 204 * $s, 220 * $s, 28 * $s)

    # 2. Windows 11 Perspective SSD Top Deck (Brushed Silver-Platinum Gradient)
    $topPts = [System.Drawing.PointF[]]@(
        (New-Object System.Drawing.PointF((46 * $s), (118 * $s))),
        (New-Object System.Drawing.PointF((210 * $s), (118 * $s))),
        (New-Object System.Drawing.PointF((238 * $s), (172 * $s))),
        (New-Object System.Drawing.PointF((18 * $s), (172 * $s)))
    )
    $topDeckPath = New-Object System.Drawing.Drawing2D.GraphicsPath
    $topDeckPath.AddPolygon($topPts)
    $topBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        (New-Object System.Drawing.PointF(0, (115 * $s))),
        (New-Object System.Drawing.PointF(0, (176 * $s))),
        [System.Drawing.Color]::FromArgb(255, 241, 245, 249),
        [System.Drawing.Color]::FromArgb(255, 186, 198, 214)
    )
    $g.FillPath($topBrush, $topDeckPath)
    $rimPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(210, 255, 255, 255), (2.2 * $s))
    $g.DrawPath($rimPen, $topDeckPath)

    # 3. Windows 11 SSD Front Bezel (Deep Slate / Graphite Metallic Body)
    $bezelRect = New-RoundedRect (16 * $s) (164 * $s) (224 * $s) (52 * $s) (13 * $s)
    $bezelBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        (New-Object System.Drawing.PointF(0, (164 * $s))),
        (New-Object System.Drawing.PointF(0, (218 * $s))),
        [System.Drawing.Color]::FromArgb(255, 51, 65, 85),
        [System.Drawing.Color]::FromArgb(255, 15, 23, 42)
    )
    $g.FillPath($bezelBrush, $bezelRect)
    $bezelBorder = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(140, 148, 163, 184), (1.8 * $s))
    $g.DrawPath($bezelBorder, $bezelRect)

    # 4. Glowing Cyan-Azure Status LED Strip & Drive Activity Dot on Front Bezel
    $ledGlow = New-RoundedRect (34 * $s) (184 * $s) (132 * $s) (12 * $s) (6 * $s)
    $ledBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        (New-Object System.Drawing.PointF((34 * $s), 0)),
        (New-Object System.Drawing.PointF((166 * $s), 0)),
        [System.Drawing.Color]::FromArgb(255, 56, 189, 248),
        [System.Drawing.Color]::FromArgb(255, 0, 120, 212)
    )
    $g.FillPath($ledBrush, $ledGlow)

    $dotBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 52, 211, 153))
    $g.FillEllipse($dotBrush, 204 * $s, 183 * $s, 14 * $s, 14 * $s)

    # 5. Soft Shadow Cast by Floating Cloud onto SSD Deck
    $cloudCast = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(45, 2, 132, 199))
    $g.FillEllipse($cloudCast, 58 * $s, 134 * $s, 140 * $s, 22 * $s)

    # 6. Glossy 3D Fluent Multi-Tone Azure Cloud Floating Above SSD
    $cloudPath = New-Object System.Drawing.Drawing2D.GraphicsPath
    $cloudPath.AddArc(50 * $s, 72 * $s, 58 * $s, 58 * $s, 135, 165)
    $cloudPath.AddArc(82 * $s, 32 * $s, 84 * $s, 84 * $s, 195, 155)
    $cloudPath.AddArc(142 * $s, 62 * $s, 64 * $s, 64 * $s, 255, 165)
    $cloudPath.CloseFigure()

    # Fill unified cloud silhouette cleanly
    $cloudBaseRect = New-RoundedRect (50 * $s) (82 * $s) (156 * $s) (52 * $s) (26 * $s)
    $cloudGrad = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        (New-Object System.Drawing.PointF(0, (30 * $s))),
        (New-Object System.Drawing.PointF(0, (136 * $s))),
        [System.Drawing.Color]::FromArgb(255, 56, 189, 248),
        [System.Drawing.Color]::FromArgb(255, 0, 103, 192)
    )
    $g.FillPath($cloudGrad, $cloudBaseRect)
    $g.FillEllipse($cloudGrad, 52 * $s, 68 * $s, 64 * $s, 64 * $s)
    $g.FillEllipse($cloudGrad, 84 * $s, 34 * $s, 88 * $s, 88 * $s)
    $g.FillEllipse($cloudGrad, 140 * $s, 62 * $s, 66 * $s, 66 * $s)

    # Crisp White Vault Bars Inside Cloud Badge (DriveBank Signature)
    $barBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(245, 255, 255, 255))
    $b1 = New-RoundedRect (94 * $s) (74 * $s) (68 * $s) (11 * $s) (5 * $s)
    $b2 = New-RoundedRect (94 * $s) (92 * $s) (68 * $s) (11 * $s) (5 * $s)
    $b3 = New-RoundedRect (94 * $s) (110 * $s) (68 * $s) (11 * $s) (5 * $s)
    $g.FillPath($barBrush, $b1)
    $g.FillPath($barBrush, $b2)
    $g.FillPath($barBrush, $b3)

    $g.Dispose()
    return $bmp
}

function Render-AppIconBitmap([int]$sz) {
    $bmp = New-Object System.Drawing.Bitmap($sz, $sz, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)

    $s = $sz / 256.0
    $bg = New-RoundedRect (14 * $s) (14 * $s) (228 * $s) (228 * $s) (54 * $s)
    $bgGrad = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        (New-Object System.Drawing.PointF((14 * $s), (14 * $s))),
        (New-Object System.Drawing.PointF((242 * $s), (242 * $s))),
        [System.Drawing.Color]::FromArgb(255, 14, 165, 233),
        [System.Drawing.Color]::FromArgb(255, 3, 78, 145)
    )
    $g.FillPath($bgGrad, $bg)
    $borderPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(110, 255, 255, 255), (3 * $s))
    $g.DrawPath($borderPen, $bg)

    $plateBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(248, 255, 255, 255))
    $ledBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 2, 132, 199))
    foreach ($yy in @(64, 114, 164)) {
        $p = New-RoundedRect (54 * $s) ($yy * $s) (148 * $s) (30 * $s) (10 * $s)
        $g.FillPath($plateBrush, $p)
        $g.FillEllipse($ledBrush, 174 * $s, ($yy + 8) * $s, 14 * $s, 14 * $s)
    }

    $g.Dispose()
    return $bmp
}

function Write-MultiSizeIco([string]$outPath, [scriptblock]$renderer) {
    $sizes = @(16, 32, 48, 256)
    $pngArrays = @()
    foreach ($sz in $sizes) {
        $bmp = & $renderer $sz
        $ms = New-Object System.IO.MemoryStream
        $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
        $pngArrays += ,($ms.ToArray())
        $ms.Dispose()
        $bmp.Dispose()
    }

    $fs = [System.IO.File]::Create($outPath)
    $bw = New-Object System.IO.BinaryWriter($fs)
    $bw.Write([uint16]0)
    $bw.Write([uint16]1)
    $bw.Write([uint16]$sizes.Count)

    $offset = 6 + (16 * $sizes.Count)
    for ($i = 0; $i -lt $sizes.Count; $i++) {
        $sz = $sizes[$i]
        $bytes = $pngArrays[$i]
        $bw.Write([byte]$(if ($sz -ge 256) { 0 } else { $sz }))
        $bw.Write([byte]$(if ($sz -ge 256) { 0 } else { $sz }))
        $bw.Write([byte]0)
        $bw.Write([byte]0)
        $bw.Write([uint16]1)
        $bw.Write([uint16]32)
        $bw.Write([uint32]$bytes.Length)
        $bw.Write([uint32]$offset)
        $offset += $bytes.Length
    }
    foreach ($bytes in $pngArrays) {
        $bw.Write($bytes)
    }
    $bw.Flush()
    $bw.Close()
    $fs.Close()
}

$assetsDir = "D:\DriveBank\apps\desktop\assets"
Write-MultiSizeIco "$assetsDir\drive.ico" ${function:Render-DriveIconBitmap}
Write-MultiSizeIco "$assetsDir\icon.ico" ${function:Render-AppIconBitmap}
Copy-Item -Force "$assetsDir\icon.ico" "D:\DriveBank\apps\web\public\favicon.ico"

$d256 = Render-DriveIconBitmap 256
$d256.Save("$assetsDir\drive.png", [System.Drawing.Imaging.ImageFormat]::Png)
$d256.Dispose()

$a256 = Render-AppIconBitmap 256
$a256.Save("$assetsDir\icon.png", [System.Drawing.Imaging.ImageFormat]::Png)
$a256.Dispose()

$t32 = Render-AppIconBitmap 32
$t32.Save("$assetsDir\tray.png", [System.Drawing.Imaging.ImageFormat]::Png)
$t32.Dispose()

Write-Output "FLUENT_ICONS_GENERATED_OK"
