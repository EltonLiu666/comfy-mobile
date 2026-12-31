# 显示手机该打开哪个地址，顺便看看网络设置对不对
$net = Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' } | Select-Object -First 1
if (-not $net) { Write-Host '电脑未连接网络，请先连接 Wi-Fi 或网线。' -ForegroundColor Yellow; return }

Write-Host ''
Write-Host '将手机连接到同一个 Wi-Fi，用浏览器打开：'
Write-Host ''
Write-Host "    http://$(@($net.IPv4Address)[0].IPAddress):8188/m" -ForegroundColor Green
Write-Host ''
if (Test-Path (Join-Path (Split-Path -Parent $PSScriptRoot) 'ComfyUI_windows_portable/ComfyUI/custom_nodes/comfy_mobile/https/cert.pem')) {
    Write-Host '已安装 https 证书的手机，请打开：'
    Write-Host ''
    Write-Host "    https://$([Net.Dns]::GetHostName().ToLower()).local:8443/m" -ForegroundColor Green
    Write-Host "    如果无法打开，请改用 https://$(@($net.IPv4Address)[0].IPAddress):8443/m"
    Write-Host ''
}
Write-Host '如果无法打开，请确认 ComfyUI 窗口仍在运行，且手机未使用移动数据。'

$kind = (Get-NetConnectionProfile -InterfaceIndex $net.InterfaceIndex -ErrorAction SilentlyContinue).NetworkCategory
if ("$kind" -eq 'Public') {
    Write-Host ''
    Write-Host '注意：当前网络类型为“公用”，Windows 会阻止手机连接。' -ForegroundColor Yellow
    Write-Host '在家中使用时，请打开 设置 - 网络和 Internet - 当前网络，选择“专用网络”。'
    Write-Host '在学校、咖啡店等公共网络中请勿更改，否则其他人也能连接。'
}
