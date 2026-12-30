# 一键安装：装好 ComfyUI 便携版 + 手机页。双击上一层的 Install.bat 来运行。
# 只往选定的文件夹里装，再在桌面放两个快捷方式。不改系统设置，不需要管理员权限。
# 中途断了没关系，再运行一次会接着来。
param([string]$To, [switch]$Yes)   # -Yes：全部用默认选项，不提问

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$Root = Split-Path -Parent $PSScriptRoot
$Inbox = Join-Path $Root 'models'   # 已经有的底模和 LoRA 可以先放这里

$Release = 'https://github.com/comfyanonymous/ComfyUI/releases/download/v0.50.0'
$Packages = @{
    New = @{ Name = 'ComfyUI_windows_portable_nvidia.7z'; Hash = 'ee186ed7678eba4ce4afde6c1d4c0ff8eff708043fa7bf926c2bdb28e7b59f1d'; GB = 2.0 }
    Old = @{ Name = 'ComfyUI_windows_portable_nvidia_cu126.7z'; Hash = '13708eed38230bd4da56f689d46dea0e9308dcf487381baff997553f46b5d309'; GB = 1.9 }
}
$SevenZip = @{ Url = 'https://github.com/ip7z/7zip/releases/download/25.01/7zr.exe'; Hash = '27cbe3d5804ad09e90bbcaa916da0d5c3b0be9462d0e0fb6cb54be5ed9030875' }
$BaseSize = 1.5GB   # 比这个大的当底模，小的当 LoRA
$Model = @{
    Name = 'Illustrious-XL-v0.1.safetensors'
    Url  = 'https://huggingface.co/OnomaAIResearch/Illustrious-xl-early-release-v0/resolve/main/Illustrious-XL-v0.1.safetensors'
    Hash = '3e15ba00387db678ab4a099f75771c4f5ac67fda9e7100a01d263eaf30145aa9'
}

function Say($text, $color = 'Gray') { Write-Host $text -ForegroundColor $color }
function Step($text) { Write-Host ''; Write-Host "== $text" -ForegroundColor Cyan }
function Stop-Here($text) { throw "STOP:$text" }

function Ask($question, $default) {
    if ($Yes) { return $default }
    $answer = (Read-Host "$question（按回车使用默认值：$default）").Trim()
    if ($answer) { $answer } else { $default }
}

function Test-Hash($path, $hash) {
    (Test-Path -LiteralPath $path) -and (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -eq $hash
}

# 杀毒软件常会把刚写好的文件占住几秒，移动时多试几次
function Move-Patiently($from, $to) {
    foreach ($try in 1..10) {
        try { Move-Item -LiteralPath $from -Destination $to -Force -ErrorAction Stop; return }
        catch { if ($try -eq 10) { throw }; Start-Sleep -Seconds 3 }
    }
}

# 清理用完的文件。删不掉不影响使用，不能因为这个停下来
function Remove-Leftovers($paths) {
    foreach ($path in $paths) {
        foreach ($try in 1..3) {
            if (-not (Test-Path -LiteralPath $path)) { break }
            try { Remove-Item -LiteralPath $path -Recurse -Force -ErrorAction Stop }
            catch { if ($try -lt 3) { Start-Sleep -Seconds 3 } else { Say "临时文件 $path 未能删除，不影响使用，可稍后手动删除。" 'Yellow' } }
        }
    }
}

# 下载，断了接着下；下完核对，保证文件没坏、没被换过
function Get-Download($url, $path, $hash) {
    if (Test-Hash $path $hash) { Say '文件已存在，跳过下载。'; return }
    $part = "$path.part"
    foreach ($try in 1..5) {
        $status = & curl.exe -L --fail --connect-timeout 30 -C - -o $part -w '%{http_code}' $url
        $whole = $LASTEXITCODE -eq 0 -or "$status" -eq '416'   # 416：上次其实已经下全了
        if ($whole) {
            Say '正在校验文件'
            if (Test-Hash $part $hash) { Move-Patiently $part $path; return }
            Say '文件校验未通过，重新下载。' 'Yellow'
            Remove-Item -LiteralPath $part -Force -ErrorAction SilentlyContinue
        }
        if ($try -lt 5) { Say "下载中断，5 秒后重试（第 $try 次）" 'Yellow'; Start-Sleep -Seconds 5 }
    }
    Stop-Here "下载失败：$url`n请检查网络连接，然后再次运行 Install.bat，将从中断处继续下载。"
}

# 按用户贴的 Hugging Face 链接下载。链接有问题就说明原因再返回，由外面重新问
function Get-FromLink($link, $bases, $loras) {
    if ($link -notmatch '^https://(huggingface\.co|hf-mirror\.com)/([\w.-]+/[\w.-]+)/(?:resolve|blob)/([^/?#]+)/([^?#]+\.safetensors)(?:[?#].*)?$') {
        Say '无法识别这个链接。请在 Hugging Face 的 Files and versions 页面打开要下载的文件，再复制地址。' 'Yellow'
        Say '格式示例：https://huggingface.co/作者/模型名/blob/main/文件名.safetensors' 'Yellow'
        return
    }
    $url = "https://$($Matches[1])/$($Matches[2])/resolve/$($Matches[3])/$($Matches[4])"
    $name = [Uri]::UnescapeDataString($Matches[4].Split('/')[-1])
    if ($name -match '[\\/:*?"<>|]') { Say '文件名包含不支持的字符，请手动下载。' 'Yellow'; return }

    # 不跟着跳转，先问清楚大小和校验值
    $head = (@(& curl.exe -sS -I --connect-timeout 30 $url) -join "`n")
    if ($head -notmatch '(?i)^HTTP/\S+ (\d+)') { Say '无法连接，请检查网络后重试。' 'Yellow'; return }
    $status = [int]$Matches[1]
    if ($status -eq 401 -or $status -eq 403) { Say '该模型需要登录或申请权限，请在浏览器中下载。' 'Yellow'; return }
    if ($status -ge 400) { Say "未找到该文件（$status），请检查链接。" 'Yellow'; return }
    if ($head -notmatch '(?im)^x-linked-etag:\s*"?([0-9a-f]{64})"?\s*$') { Say '未能取得文件的校验值，请在浏览器中下载。' 'Yellow'; return }
    $hash = $Matches[1]
    $size = if ($head -match '(?im)^x-linked-size:\s*(\d+)') { [long]$Matches[1] } else { 0 }

    $isBase = $size -eq 0 -or $size -gt $BaseSize
    $folder = if ($isBase) { $bases } else { $loras }
    if ((Get-Item -LiteralPath $folder).PSDrive.Free -lt $size + 1GB) { Stop-Here '磁盘空间不足，请清理后再次运行 Install.bat。' }
    Say "正在下载$(if ($isBase) { '底模' } else { ' LoRA' })：$name，$(if ($size -ge 1GB) { "$([math]::Round($size / 1GB, 1)) GB" } else { "$([math]::Ceiling($size / 1MB)) MB" })"
    Get-Download $url (Join-Path $folder $name) $hash
    if (-not $isBase) { Say '这个文件较小，已作为 LoRA 保存。' }
}

function Get-Card {
    # 显卡的名字、显存（MB）、驱动版本
    $exe = Get-Command nvidia-smi.exe -ErrorAction SilentlyContinue
    if (-not $exe) { return $null }
    $lines = @(& $exe.Source --query-gpu=name,memory.total,driver_version --format=csv,noheader,nounits)
    if ($LASTEXITCODE -ne 0 -or -not $lines) { return $null }
    $part = "$($lines[0])".Split(',') | ForEach-Object { $_.Trim() }
    @{ Name = $part[0]; MB = [int]$part[1]; Driver = [int]$part[2].Split('.')[0] }
}

function Get-DefaultFolder {
    # 优先放在不是 C 盘、空间够的盘
    $drives = Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | Where-Object { $_.FreeSpace -gt 25GB }
    $best = $drives | Where-Object { $_.DeviceID -ne 'C:' } | Sort-Object FreeSpace -Descending | Select-Object -First 1
    if ($best) { "$($best.DeviceID)\ComfyUI-Phone" } else { 'C:\ComfyUI-Phone' }
}

function Install-All {
    Say '本程序将安装 ComfyUI 和手机出图页，约需 20 GB 空间。视网速而定，用时约半小时到几小时。'
    Say '安装过程中请勿关闭此窗口。如果中断，再次运行 Install.bat 即可继续。'
    if (-not (Test-Path (Join-Path $Root 'comfy_mobile'))) { Stop-Here '未找到 comfy_mobile 文件夹。请先完整解压 ZIP，再运行其中的 Install.bat。' }

    Step '1/6 检查显卡'
    $card = Get-Card
    if (-not $card) { Stop-Here "未检测到可用的 NVIDIA 显卡，本程序仅支持 NVIDIA 显卡。`n如果已安装 NVIDIA 显卡，请从 https://www.nvidia.cn/drivers 安装最新驱动后重试。" }
    Say "$($card.Name)，显存 $([math]::Round($card.MB / 1024)) GB，驱动 $($card.Driver)"
    $old = $card.Name -match 'GTX\s*(9|10)\d\d|GT\s*10\d\d|MX\s*\d|TITAN X|Quadro [PM]'
    $need = if ($old) { 560 } else { 580 }
    if ($card.Driver -lt $need) { Stop-Here "显卡驱动版本过低，需要 $need 或更高版本。`n请从 https://www.nvidia.cn/drivers 安装最新驱动，重启电脑后再次运行 Install.bat。" }
    if ($card.MB -lt 3900) { Say '显存低于 4 GB，可能无法出图，或速度很慢。' 'Yellow' }

    Step '2/6 选择安装位置'
    if (-not $script:To) { $script:To = Ask '安装到哪个文件夹？' (Get-DefaultFolder) }
    $dest = $script:To.Trim('"').TrimEnd('\')
    if (-not $env:COMFY_TEST -and $dest -notmatch '^[A-Za-z]:\\[A-Za-z0-9_.\\-]+$') { Stop-Here "安装路径只能包含英文字母、数字、- 和 _，不能包含中文或空格。例如 D:\ComfyUI-Phone" }
    New-Item -ItemType Directory -Force $dest | Out-Null
    $portable = Join-Path $dest 'ComfyUI_windows_portable'
    $comfy = Join-Path $portable 'ComfyUI'
    Say "安装位置：$dest"

    Step '3/6 安装 ComfyUI'
    $temp = Join-Path $dest '_extract'
    $exe = Join-Path $dest '7zr.exe'
    if (Test-Path (Join-Path $comfy 'main.py')) { Say 'ComfyUI 已安装，跳过。' }
    else {
        $free = (Get-Item $dest).PSDrive.Free
        if ($free -lt 20GB) { Stop-Here "磁盘空间不足：剩余 $([math]::Round($free / 1GB)) GB，至少需要 20 GB。请更换磁盘或清理空间。" }
        $package = if ($old) { $Packages.Old } else { $Packages.New }
        $zip = Join-Path $dest $package.Name
        $sent = Join-Path $Inbox $package.Name
        if ((Test-Path $sent) -and -not (Test-Path $zip)) { Say '使用 models 文件夹中的安装包。'; Move-Item -LiteralPath $sent -Destination $zip }
        Say "正在下载 ComfyUI，约 $($package.GB) GB"
        Get-Download "$Release/$($package.Name)" $zip $package.Hash
        Get-Download $SevenZip.Url $exe $SevenZip.Hash
        Say '正在解压，需要几分钟'
        # 先解到临时文件夹，解完再挪过来，免得中途断了留下半套
        if (Test-Path $temp) { Remove-Item -LiteralPath $temp -Recurse -Force }
        & $exe x $zip "-o$temp" -y -bso0 -bsp1
        if ($LASTEXITCODE -ne 0) { Stop-Here '解压失败。请检查磁盘空间，以及文件是否被杀毒软件拦截，然后重试。' }
        Move-Patiently (Join-Path $temp 'ComfyUI_windows_portable') $portable
    }
    Remove-Leftovers @($temp, $exe, (Join-Path $dest $Packages.New.Name), (Join-Path $dest $Packages.Old.Name))

    Step '4/6 安装手机出图页'
    Copy-Item (Join-Path $Root 'comfy_mobile') (Join-Path $comfy 'custom_nodes') -Recurse -Force
    $flows = New-Item -ItemType Directory -Force (Join-Path $comfy 'user/default/workflows')
    Copy-Item (Join-Path $Root 'workflows/*.json') $flows.FullName -Force
    foreach ($name in 'Start_ComfyUI.bat', 'Autostart_ON.bat', 'Autostart_OFF.bat', 'Phone_Address.bat', 'Setup_HTTPS.bat') {
        $text = [IO.File]::ReadAllText((Join-Path $Root "windows/$name"))
        if ($name -eq 'Start_ComfyUI.bat' -and $card.MB -ge 7900) { $text = $text.Replace(' --lowvram', '').Replace(' (4GB VRAM)', '') }   # 显存够就不用省着用
        [IO.File]::WriteAllText((Join-Path $dest $name), ($text -replace "`r?`n", "`r`n"), [Text.Encoding]::ASCII)
    }
    Copy-Item (Join-Path $Root 'windows/Phone_Address.ps1') $dest -Force
    Copy-Item (Join-Path $Root 'windows/make_https.py') $dest -Force
    Say '已安装。'

    Step '5/6 准备模型'
    $bases = Join-Path $comfy 'models/checkpoints'
    $loras = Join-Path $comfy 'models/loras'
    foreach ($file in @(Get-ChildItem -LiteralPath $Inbox -Filter *.safetensors -File -ErrorAction SilentlyContinue)) {
        $isBase = $file.Length -gt $BaseSize
        $folder = if ($isBase) { $bases } else { $loras }
        $kind = if ($isBase) { '底模' } else { 'LoRA' }
        Say "正在移动${kind}：$($file.Name)"
        $note = [IO.Path]::ChangeExtension($file.FullName, '.txt')
        Move-Item -LiteralPath $file.FullName -Destination $folder -Force
        if (Test-Path -LiteralPath $note) { Move-Item -LiteralPath $note -Destination $folder -Force }
    }
    while (-not (Get-ChildItem -LiteralPath $bases -Filter *.safetensors -File)) {
        Say '尚未安装底模。底模决定画面风格，至少需要一个才能出图。'
        if ((Ask '是否现在下载底模？[y/n]' 'y') -notmatch '^[yY]') {
            Say '已跳过。请将 .safetensors 文件放到以下位置：' 'Yellow'
            Say "    底模：$bases" 'Yellow'
            Say "    LoRA：$loras" 'Yellow'
            Say '放好后，在手机页的“设置”中点击“刷新页面”。' 'Yellow'
            break
        }
        $link = ''
        if (-not $Yes) {
            Say '请粘贴 Hugging Face 上 .safetensors 文件的链接（在窗口中点击右键即可粘贴）。'
            $link = (Read-Host '链接（直接按回车，则下载默认底模 Illustrious XL，约 7 GB）').Trim().Trim('"')
        }
        if ($link) { Get-FromLink $link $bases $loras }
        else { Say "正在下载默认底模：$($Model.Name)"; Get-Download $Model.Url (Join-Path $bases $Model.Name) $Model.Hash }
    }
    if (Get-ChildItem -LiteralPath $bases -Filter *.safetensors -File) { Say '底模已就绪。' }

    Step '6/6 创建桌面快捷方式'
    try {
        $shell = New-Object -ComObject WScript.Shell
        $desktop = [Environment]::GetFolderPath('Desktop')
        foreach ($item in @(@('Start_ComfyUI', '手机出图 1 启动'), @('Phone_Address', '手机出图 2 看手机地址'))) {
            # 先用英文名建，再改成中文，不然有的系统会变成问号
            $made = Join-Path $desktop "$($item[0]).lnk"
            $link = $shell.CreateShortcut($made)
            $link.TargetPath = Join-Path $dest "$($item[0]).bat"
            $link.WorkingDirectory = $dest
            $link.Save()
            Move-Item -LiteralPath $made -Destination (Join-Path $desktop "$($item[1]).lnk") -Force
        }
        Say '已创建。'
    }
    catch { Say "快捷方式创建失败，不影响使用。请打开 $dest，双击 Start_ComfyUI.bat 启动。" 'Yellow' }

    Write-Host ''
    Say '安装完成！' 'Green'
    Say '1. 双击桌面的“手机出图 1 启动”，等待窗口中出现 To see the GUI go to。'
    Say '   如果弹出防火墙提示，请只勾选“专用网络”，然后点击“允许访问”。使用期间请勿关闭该窗口。'
    Say '2. 双击“手机出图 2 看手机地址”，将手机连接到同一个 Wi-Fi，打开显示的地址。'
}

try { Install-All }
catch {
    Write-Host ''
    $text = "$($_.Exception.Message)"
    if ($text.StartsWith('STOP:')) { Say $text.Substring(5) 'Yellow' }
    else {
        Say "安装未完成：$text" 'Red'
        Say "错误位置：第 $($_.InvocationInfo.ScriptLineNumber) 行。请再次运行 Install.bat；如果问题仍然存在，请保留此窗口的截图以便排查。"
    }
    exit 1
}
