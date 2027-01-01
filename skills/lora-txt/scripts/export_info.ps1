# 把 LoRA 开头的训练信息存成几 KB 的 _info.json，方便发给 AI 写 txt。一般不用直接打开，把 LoRA 拖到 export_info.bat 上就行。
# 只读文件开头，不改 LoRA，也不联网。结果和 read_lora.py --export 一样。
param([Parameter(Mandatory)][string]$Path)
$ErrorActionPreference = 'Stop'

$keep = 'ss_output_name', 'ss_sd_model_name', 'ss_base_model_version', 'ss_v2', 'ss_training_comment',
  'modelspec.architecture', 'modelspec.title', 'modelspec.description', 'modelspec.trigger_phrase', 'modelspec.usage_hint'

# 标签里有只差大小写的词，Windows 自带的 ConvertFrom-Json 会报错，所以换一个来读
function Read-Json([string]$Text) {
  if ($PSVersionTable.PSVersion.Major -ge 6) { return ConvertFrom-Json $Text -AsHashtable }
  Add-Type -AssemblyName System.Web.Extensions
  $reader = New-Object System.Web.Script.Serialization.JavaScriptSerializer
  $reader.MaxJsonLength = [int]::MaxValue
  return $reader.DeserializeObject($Text)
}

try {
  $file = Get-Item -LiteralPath $Path
  $stream = [IO.File]::OpenRead($file.FullName)
  try {
    $reader = New-Object IO.BinaryReader $stream
    $size = if ($stream.Length -gt 8) { $reader.ReadUInt64() } else { 0 }
    if ($size -lt 2 -or $size -gt 64MB) { throw '这不是 safetensors 文件，或者没下载完整' }
    $raw = $reader.ReadBytes([int]$size)
    if ($raw.Length -lt $size) { throw '文件不完整，开头的信息没有读全' }
  } finally { $stream.Dispose() }

  $all = Read-Json ([Text.Encoding]::UTF8.GetString($raw))
  $meta = if ($all.ContainsKey('__metadata__')) { $all['__metadata__'] } else { @{} }
  $small = [ordered]@{}
  foreach ($k in $keep) { if ($meta.ContainsKey($k)) { $small[$k] = $meta[$k] } }
  # 标签原样留着，是一段 JSON 文字，不用拆开
  if ($meta.ContainsKey('ss_tag_frequency')) { $small['ss_tag_frequency'] = $meta['ss_tag_frequency'] }
  $names = @($all.Keys | Where-Object { $_ -ne '__metadata__' })
  $keys = @($names | Select-Object -First 1) + @($names | Where-Object { $_ -like 'lora_te2_*' } | Select-Object -First 1)

  $out = Join-Path $file.DirectoryName ($file.BaseName + '_info.json')
  $json = ConvertTo-Json ([ordered]@{ file = $file.Name; metadata = $small; keys = $keys }) -Depth 5
  [IO.File]::WriteAllText($out, $json, (New-Object Text.UTF8Encoding $false))
  Write-Host "已生成：$out"
  if (-not $small.Contains('ss_tag_frequency')) { Write-Host '这个 LoRA 没有留下标签，发给 AI 时请把下载页的链接或说明也发过去。' }
} catch {
  Write-Host "没成：$($_.Exception.Message)"
  exit 1
}
