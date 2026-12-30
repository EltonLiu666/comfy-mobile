# 显示手机该打开哪个地址，顺便看看网络设置对不对
$net = Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' } | Select-Object -First 1
if (-not $net) { Write-Host '电脑没连上网，先连 Wi-Fi 或者插网线。' -ForegroundColor Yellow; return }

Write-Host ''
Write-Host '手机连同一个 Wi-Fi，用浏览器打开：'
Write-Host ''
Write-Host "    http://$(@($net.IPv4Address)[0].IPAddress):8188/m" -ForegroundColor Green
Write-Host ''
Write-Host '打不开的话，先确认黑色窗口还开着，手机没在用流量。'

$kind = (Get-NetConnectionProfile -InterfaceIndex $net.InterfaceIndex -ErrorAction SilentlyContinue).NetworkCategory
if ("$kind" -eq 'Public') {
    Write-Host ''
    Write-Host '注意：这个网络现在是“公用”，Windows 会拦住手机。' -ForegroundColor Yellow
    Write-Host '在家里的话，去 设置 - 网络和 Internet - 点正在用的网络 - 选“专用网络”。'
    Write-Host '在学校、咖啡店这类公共网络就别改，别人也会连得上。'
}
