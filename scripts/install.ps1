# 一键安装：装好 ComfyUI 便携版 + 手机页。双击上一层的 Install.bat 来运行。
# 只往选定的文件夹里装，再在桌面放两个快捷方式。不改系统设置，不需要管理员权限。
# 中途断了没关系，再运行一次会接着来。
param([string]$To, [switch]$Yes)   # -Yes：全部用默认选项，不提问

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$Root = Split-Path -Parent $PSScriptRoot
$Inbox = Join-Path $Root 'models'   # 好友发来的底模和 LoRA 放这里

$Release = 'https://github.com/comfyanonymous/ComfyUI/releases/download/v0.50.0'
$Packages = @{
    New = @{ Name = 'ComfyUI_windows_portable_nvidia.7z'; Hash = 'ee186ed7678eba4ce4afde6c1d4c0ff8eff708043fa7bf926c2bdb28e7b59f1d'; GB = 2.0 }
    Old = @{ Name = 'ComfyUI_windows_portable_nvidia_cu126.7z'; Hash = '13708eed38230bd4da56f689d46dea0e9308dcf487381baff997553f46b5d309'; GB = 1.9 }
}
$SevenZip = @{ Url = 'https://github.com/ip7z/7zip/releases/download/25.01/7zr.exe'; Hash = '27cbe3d5804ad09e90bbcaa916da0d5c3b0be9462d0e0fb6cb54be5ed9030875' }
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
    $answer = (Read-Host "$question（直接按回车就是 $default）").Trim()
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
            catch { if ($try -lt 3) { Start-Sleep -Seconds 3 } else { Say "$path 暂时删不掉，不影响使用，以后可以自己删。" 'Yellow' } }
        }
    }
}

# 下载，断了接着下；下完核对，保证文件没坏、没被换过
function Get-Download($url, $path, $hash) {
    if (Test-Hash $path $hash) { Say '已经下好了，跳过。'; return }
    $part = "$path.part"
    foreach ($try in 1..5) {
        $status = & curl.exe -L --fail --connect-timeout 30 -C - -o $part -w '%{http_code}' $url
        $whole = $LASTEXITCODE -eq 0 -or "$status" -eq '416'   # 416：上次其实已经下全了
        if ($whole) {
            Say '正在核对文件'
            if (Test-Hash $part $hash) { Move-Patiently $part $path; return }
            Say '文件不对，重新下。' 'Yellow'
            Remove-Item -LiteralPath $part -Force -ErrorAction SilentlyContinue
        }
        if ($try -lt 5) { Say "没下成，5 秒后再试（第 $try 次）" 'Yellow'; Start-Sleep -Seconds 5 }
    }
    Stop-Here "下载失败：$url`n检查一下网络，再双击 Install.bat，会接着上次的下。"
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
    Say '这个脚本会装好 ComfyUI 和手机出图页。大约要 20 GB 空间，看网速，可能要半小时到几小时。'
    if (-not (Test-Path (Join-Path $Root 'comfy_mobile'))) { Stop-Here '找不到 comfy_mobile 文件夹。要先把整个 ZIP 解压出来，再双击里面的 Install.bat。' }

    Step '1/6 检查显卡'
    $card = Get-Card
    if (-not $card) { Stop-Here "没找到能用的 NVIDIA 显卡。`n这个脚本只支持 NVIDIA 显卡。确定有的话，去 https://www.nvidia.cn/drivers 装好最新驱动，再来一次。" }
    Say "$($card.Name)，显存 $([math]::Round($card.MB / 1024)) GB，驱动 $($card.Driver)"
    $old = $card.Name -match 'GTX\s*(9|10)\d\d|GT\s*10\d\d|MX\s*\d|TITAN X|Quadro [PM]'
    $need = if ($old) { 560 } else { 580 }
    if ($card.Driver -lt $need) { Stop-Here "显卡驱动太旧了，要 $need 或更新的。`n去 https://www.nvidia.cn/drivers 装最新驱动，重启电脑，再双击 Install.bat。" }
    if ($card.MB -lt 3900) { Say '显存不到 4 GB，可能出不了图，或者非常慢。' 'Yellow' }

    Step '2/6 选择装在哪'
    if (-not $script:To) { $script:To = Ask '装到哪个文件夹？' (Get-DefaultFolder) }
    $dest = $script:To.Trim('"').TrimEnd('\')
    if (-not $env:COMFY_TEST -and $dest -notmatch '^[A-Za-z]:\\[A-Za-z0-9_.\\-]+$') { Stop-Here "路径里只能有英文、数字、- 和 _，不能有中文和空格。比如 D:\ComfyUI-Phone" }
    New-Item -ItemType Directory -Force $dest | Out-Null
    $portable = Join-Path $dest 'ComfyUI_windows_portable'
    $comfy = Join-Path $portable 'ComfyUI'
    Say "装到 $dest"

    Step '3/6 ComfyUI'
    $temp = Join-Path $dest '_extract'
    $exe = Join-Path $dest '7zr.exe'
    if (Test-Path (Join-Path $comfy 'main.py')) { Say '已经装过了，跳过。' }
    else {
        $free = (Get-Item $dest).PSDrive.Free
        if ($free -lt 20GB) { Stop-Here "这个盘只剩 $([math]::Round($free / 1GB)) GB，至少要 20 GB。换个盘，或者清一清。" }
        $package = if ($old) { $Packages.Old } else { $Packages.New }
        $zip = Join-Path $dest $package.Name
        $sent = Join-Path $Inbox $package.Name
        if ((Test-Path $sent) -and -not (Test-Path $zip)) { Say '用 models 文件夹里的安装包。'; Move-Item -LiteralPath $sent -Destination $zip }
        Say "下载 ComfyUI，约 $($package.GB) GB"
        Get-Download "$Release/$($package.Name)" $zip $package.Hash
        Get-Download $SevenZip.Url $exe $SevenZip.Hash
        Say '正在解压，要几分钟'
        # 先解到临时文件夹，解完再挪过来，免得中途断了留下半套
        if (Test-Path $temp) { Remove-Item -LiteralPath $temp -Recurse -Force }
        & $exe x $zip "-o$temp" -y -bso0 -bsp1
        if ($LASTEXITCODE -ne 0) { Stop-Here '解压失败。看看硬盘是不是满了，或者杀毒软件拦住了，再来一次。' }
        Move-Patiently (Join-Path $temp 'ComfyUI_windows_portable') $portable
    }
    Remove-Leftovers @($temp, $exe, (Join-Path $dest $Packages.New.Name), (Join-Path $dest $Packages.Old.Name))

    Step '4/6 手机出图页'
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
    Say '好了。'

    Step '5/6 底模和 LoRA'
    $bases = Join-Path $comfy 'models/checkpoints'
    $loras = Join-Path $comfy 'models/loras'
    foreach ($file in @(Get-ChildItem -LiteralPath $Inbox -Filter *.safetensors -File -ErrorAction SilentlyContinue)) {
        # 底模有好几个 GB，LoRA 一般只有几百 MB
        $isBase = $file.Length -gt 1.5GB
        $folder = if ($isBase) { $bases } else { $loras }
        $kind = if ($isBase) { '底模' } else { 'LoRA' }
        Say "${kind}：$($file.Name)"
        $note = [IO.Path]::ChangeExtension($file.FullName, '.txt')
        Move-Item -LiteralPath $file.FullName -Destination $folder -Force
        if (Test-Path -LiteralPath $note) { Move-Item -LiteralPath $note -Destination $folder -Force }
    }
    if (Get-ChildItem -LiteralPath $bases -Filter *.safetensors -File) { Say '底模有了。' }
    elseif ((Ask '还没有底模，要下载官方的 Illustrious XL 吗？约 7 GB。好友会发给你就输入 n' 'y') -match '^[yY]') {
        Get-Download $Model.Url (Join-Path $bases $Model.Name) $Model.Hash
    }
    else { Say "先不下。拿到底模后放进 models 文件夹，再双击一次 Install.bat 就行。" 'Yellow' }

    Step '6/6 桌面快捷方式'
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
        Say '放好了。'
    }
    catch { Say "快捷方式没放成，不要紧，直接去 $dest 双击 Start_ComfyUI.bat。" 'Yellow' }

    Write-Host ''
    Say '全部装好了！' 'Green'
    Say '1. 双击桌面的“手机出图 1 启动”，等黑色窗口里出现 To see the GUI go to。'
    Say '   防火墙弹窗只勾“专用网络”，点允许。黑色窗口不要关。'
    Say '2. 双击“手机出图 2 看手机地址”，手机连同一个 Wi-Fi，打开里面的地址。'
}

try { Install-All }
catch {
    Write-Host ''
    $text = "$($_.Exception.Message)"
    if ($text.StartsWith('STOP:')) { Say $text.Substring(5) 'Yellow' }
    else {
        Say "出错了：$text" 'Red'
        Say "第 $($_.InvocationInfo.ScriptLineNumber) 行。把这个窗口截图发给帮你的人，或者再双击一次 Install.bat 试试。"
    }
    exit 1
}
