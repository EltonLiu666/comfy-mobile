# comfy-mobile

在手机上用 ComfyUI 出图。它是一个 ComfyUI 扩展，会多开一个 `/m` 页面，原来的界面不受影响。

按 4 GB 显存的 NVIDIA 显卡、Windows 便携版 ComfyUI、SDXL（Illustrious 系）底模和 iPhone 来做的。

**不懂电脑？直接看[懒人教程](#懒人教程)，跟着点就行。**

## 能做什么

第一次打开是**精简模式**，只有正面词、负面词、LoRA 和画幅。其他功能在右上角的“设置”里按需开启：

- **提示词**：快捷编辑、提示词库（只存在手机里）、智能润色（用 [TIPO-500M-ft](https://huggingface.co/KBlueLeaf/TIPO-500M-ft) 补光线、构图这类标签，只用 CPU，不占显存）
- **角色**：LoRA 换装、内置角色、双人同框（左右分开，特征不容易串）
- **生成**：画幅选择、批量出图、高清重绘、锁定种子、高级参数，锁屏或断线后能接回进度
- **图片**：图片修复（框选局部精修，或整张重绘）、左右滑动切换、复用参数、批量管理、存进相册；删除时可以选择电脑上也删（进回收站）
- **隐私与通知**：快速隐藏（右上角一点，或双击大图，屏幕马上变模糊）、离线相册、完成通知、应用锁（面容 ID 或 4 位密码，只挡随手点开的人，不是加密）。后三样要配好 [https](#https可选) 才会出现
- **电脑**：释放显存、重启 ComfyUI、在线更新

## 懒人教程

把电脑想成画室，手机是遥控器：画是电脑画的，你在手机上说要画什么。所以**用的时候电脑要开着**，手机和电脑要连同一个 Wi-Fi。

### 开始之前，看看电脑行不行

- **Windows 10 或 11**，苹果电脑不行。
- **有 NVIDIA 显卡，显存 4 GB 以上。** 怎么看：同时按 `Ctrl + Shift + Esc`，点“性能”，左边找 GPU，名字里有 NVIDIA、GeForce、RTX 或 GTX 就对了，“专用 GPU 内存”就是显存。
- **硬盘空 20 GB 以上。**

### 第一步：下载

1. 在这个网页最上面，点绿色的 **Code** 按钮，再点 **Download ZIP**。
2. 右键下载好的 ZIP，点“全部解压缩”。**一定要先解压**，不能直接在压缩包里点。

### 第二步：安装

1. 打开解压出来的文件夹，双击 **`Install.bat`**。
2. 如果弹出蓝色的“Windows 已保护你的电脑”，点“更多信息”，再点“仍要运行”。这是因为脚本没有花钱买签名，不放心的话，可以先用记事本打开 `scripts` 里的 `install.ps1` 看看它做了什么。
3. 问你装在哪、要不要下底模，不知道选什么就**直接按回车**。
4. 等它下完。东西很大，可能要半小时到几小时，**窗口别关**。断了也不要紧，再双击一次会接着下。

看到“全部装好了”就行，桌面上会多出两个图标。

### 第三步：出第一张图

1. 双击桌面的 **“手机出图 1 启动”**。会出现一个黑色窗口，这是画室的灯，**用的时候不能关**。
2. 第一次会弹防火墙，**只勾“专用网络”**，点“允许访问”。
3. 等一两分钟，黑色窗口里出现 `To see the GUI go to` 就是好了。电脑上自动打开的那个网页不用管，可以关掉。
4. 双击 **“手机出图 2 看手机地址”**，会显示一行 `http://192.168.…/m`。
5. 手机浏览器输入这个地址，一个字都不能少。
6. 在“画面”里用**英文**写想要什么，用英文逗号隔开，比如 `1girl, smile, school uniform, cherry blossoms`。点“出图”。第一张要加载，会慢很多，之后就快了。

想让它像个 App：iPhone 用 Safari 打开，点分享，再点“添加到主屏幕”；安卓在 Chrome 右上角的菜单里找“添加到主屏幕”。

以后每次用，只要做第 1 步，再打开手机就行。用完把黑色窗口关掉。

### 模型放在哪

模型文件都以 `.safetensors` 结尾。压缩包要先解压。

| 是什么 | 多大 | 放到哪 |
|---|---|---|
| **底模**，决定整体画风，至少要有一个 | 6 GB 左右 | `ComfyUI_windows_portable\ComfyUI\models\checkpoints` |
| **LoRA**，让它会画某个角色 | 几百 MB | `ComfyUI_windows_portable\ComfyUI\models\loras` |

LoRA 旁边同名的 `.txt` 也一起放，选中它时会自动填好提示词。放好后，在手机页的“设置”里点**刷新页面**，就能选到了。

分不清的话，把文件都丢进解压出来的 `models` 文件夹，再双击一次 `Install.bat`，它会按大小自动放好。

### 更新到新版本

不用重新下载安装包。有新版本时，手机页右上角的“设置”图标会出现小红点：打开“设置”，拉到最下面的“关于”，点**立即更新**，再照提示重启就行。只会下载这个扩展自己的文件，模型、LoRA、图片和你存的提示词都不会动。

在 1.0.0 之前装的，“设置”里没有“关于”。这次要重新下载 ZIP 解压，再双击一次 `Install.bat`，装在原来的文件夹。已经下过的 ComfyUI 和模型会跳过，很快。

### 出问题了

| 情况 | 怎么办 |
|---|---|
| 手机打不开网页 | 先看黑色窗口还在不在；手机是不是连着同一个 Wi-Fi、没在用流量；再看一次“手机地址”，它可能会变 |
| 还是打不开 | 看“手机地址”那个窗口有没有提示网络是“公用”，有的话照着改成“专用网络” |
| 黑色窗口一闪就没了，或者说 c10.dll 出错 | 装一下[微软的运行库](https://aka.ms/vc14/vc_redist.x64.exe)，重启电脑 |
| 提示驱动太旧 | 去 [NVIDIA 官网](https://www.nvidia.cn/drivers)装最新驱动，重启电脑 |
| 提示显存不够 | 关掉游戏和浏览器里的视频，再关掉“高清重绘” |
| 画出来的手很怪、人很怪 | 正常，AI 就这样。多出几张挑一张 |

还不行，就把黑色窗口截图发给给你这个链接的人。

不想要了：先双击 `Autostart_OFF.bat`，再把安装的文件夹和桌面图标删掉，就干净了。

## 目录

| 位置 | 内容 |
|---|---|
| `comfy_mobile/` | 扩展本体，放进 `custom_nodes` |
| `workflows/sdxl_lora_4GB.json` | 电脑上用的基础工作流，拖进 ComfyUI 就能打开 |
| `Install.bat`、`scripts/` | 一键安装脚本 |
| `models/` | 安装前拿到的底模和 LoRA 可以先放这里，脚本会自动归位 |
| `windows/` | 启动、开机自启、看手机地址的脚本 |

仓库里没有底模和 LoRA，要自己准备。

## 手动安装

已经有 ComfyUI 的话，照这个来。`Install.bat` 做的也是这些事，下载的文件会核对 SHA-256，不需要管理员权限。

1. 把 `comfy_mobile` 文件夹放进 `ComfyUI_windows_portable\ComfyUI\custom_nodes`。
2. 把 `windows` 里的文件放到 `ComfyUI_windows_portable` 文件夹**旁边**（同一层）。
3. 底模放进 `ComfyUI\models\checkpoints`，LoRA 放进 `ComfyUI\models\loras`。
4. 双击 `Start_ComfyUI.bat`。防火墙弹窗只勾“专用网络”。
5. 手机连同一个 Wi-Fi，打开 `http://电脑的IPv4地址:8188/m`。

想开机自动启动，双击 `Autostart_ON.bat`；不要了双击 `Autostart_OFF.bat`。

手机上的“重启 ComfyUI”要用这里的 `Start_ComfyUI.bat` 启动才有效：ComfyUI 以代码 75 退出时，脚本会再启动一次。

### https（可选）

离线看图、通知、面容 ID 和一键存进相册，都要用 https 打开才有。准备好手机信任的证书，放成这样再重启 ComfyUI：

```
comfy_mobile/https/cert.pem   证书
comfy_mobile/https/key.pem    私钥
comfy_mobile/https/ca.crt     给手机安装的根证书（可选，从 /m/ca.crt 下载）
```

之后打开 `https://电脑名.local:8443/m`。用 IP 地址打开时不能用面容 ID。

`https/` 和 `push/` 里是密钥，已经写进 `.gitignore`，不要提交，也不要发给别人。

## LoRA 的 txt

在 LoRA 旁边放一个同名的 `.txt`，选中它时会自动填好。有几套衣服就分几段：

```
[原装]
触发词：角色名, 皮肤名
特征词：1girl, solo, silver hair, yellow eyes, hair ornament, white dress
强度：0.85

[换装 留头饰]
触发词：角色名, 皮肤名
特征词：1girl, solo, silver hair, yellow eyes, hair ornament
强度：0.75
不要：white dress

[彻底换装]
触发词：角色名
特征词：1girl, solo, silver hair, yellow eyes
强度：0.75
不要：hair ornament, white dress
```

- **强度**太低时，脸和发色会跟着走样；太高时，原来的衣服容易跑回来。所以换装时强度保持高一点，用**不要**挡住旧衣服和头饰。
- **不要**的词只在出图时临时接在负面词后面，不会改动页面上写的负面词，换 LoRA 也不会残留。画面或角色词里自己写了的词，就不会挡。
- 只写一段、不分套也行，页面会自动去掉衣服的词，分出两种换装，去掉的词会放进“不要”。
- 在手机上改过角色词或强度的，会优先用改过的。点“恢复成 txt 里写的”可以换回来。

## 双人

选了第二个人之后，可以选他站左边还是右边。每个人的角色词只作用在自己那半边，眼镜、发色这类特征就不容易串到另一个人身上，代价是出图慢一些。两个人贴得很近、会越过中线的画面，可以选“不分”。

## 改代码

- 工作流、默认提示词和参数：`comfy_mobile/web/js/workflow.js`
- 界面操作：`comfy_mobile/web/js/app.js`，颜色在 `web/css/style.css` 最上面
- 功能开关的名字和说明：`comfy_mobile/web/js/features.js`
- 改了 `web/`，在手机上点“刷新页面”；改了 `.py`，要重启 ComfyUI
- 发新版：在 `comfy_mobile/version.json` 的 `history` 最前面加一条，把 `version` 改成一样的，推到 `main`。大家的手机页每天检查一次，也可以手动检查
- 更新会用 `main` 上的文件覆盖 `comfy_mobile`，换下来的旧文件放在 `comfy_mobile/backup`，只留最近一次

## 安全

**这个页面没有登录密码。** 同一个网络里知道地址的人都能出图、看图、删图和重启。不要在路由器上做端口映射，在外面用请走 Tailscale 这类专用网络。

在线更新会从本仓库的 `main` 分支下载代码，由用户点击后才安装。每天一次的检查只读取版本号，不会上传任何内容。

## 来源

`web/data/characters.json` 的角色名单来自 [mirabarukaso/character_select_stand_alone_app](https://github.com/mirabarukaso/character_select_stand_alone_app)，MIT 许可，全文在 `characters.LICENSE.txt`。
