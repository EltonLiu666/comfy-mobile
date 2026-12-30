# comfy-mobile

在手机上用 ComfyUI 出图。它是一个 ComfyUI 扩展，会多开一个 `/m` 页面，原来的界面不受影响。

按 4 GB 显存的 NVIDIA 显卡、Windows 便携版 ComfyUI、SDXL（Illustrious 系）底模和 iPhone 来做的。

## 能做什么

- **出图**：画面和角色词分开写，LoRA 换装、双人、放大重绘、固定种子，锁屏或断线后能接回进度
- **提示词库**：自己存标题和提示词，只留在手机里
- **优化**：用 [TIPO-500M-ft](https://huggingface.co/KBlueLeaf/TIPO-500M-ft) 给画面补光线、构图这类标签，只用 CPU，不占显存
- **图片**：多选、存进相册、收藏、离线看图，删除时可以选择电脑上也删（进回收站）
- **控制电脑**：释放显存、重启 ComfyUI、出完图发通知
- **隐私**：遮住画面，面容 ID 或 4 位密码（只挡随手点开的人，不是加密）

## 目录

| 位置 | 内容 |
|---|---|
| `comfy_mobile/` | 扩展本体，放进 `custom_nodes` |
| `workflows/sdxl_lora_4GB.json` | 电脑上用的基础工作流，拖进 ComfyUI 就能打开 |
| `windows/` | 启动脚本和开机自启脚本 |

仓库里没有底模和 LoRA，要自己准备。

## 安装

1. 把 `comfy_mobile` 文件夹放进 `ComfyUI_windows_portable\ComfyUI\custom_nodes`。
2. 把 `windows` 里的三个 `.bat` 放到 `ComfyUI_windows_portable` 文件夹**旁边**（同一层）。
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

## 改代码

- 工作流、默认提示词和参数：`comfy_mobile/web/js/workflow.js`
- 界面操作：`comfy_mobile/web/js/app.js`，颜色在 `web/css/style.css` 最上面
- 改了 `web/`，在手机上点“刷新页面”；改了 `.py`，要重启 ComfyUI

## 安全

**这个页面没有登录密码。** 同一个网络里知道地址的人都能出图、看图、删图和重启。不要在路由器上做端口映射，在外面用请走 Tailscale 这类专用网络。

## 来源

`web/data/characters.json` 的角色名单来自 [mirabarukaso/character_select_stand_alone_app](https://github.com/mirabarukaso/character_select_stand_alone_app)，MIT 许可，全文在 `characters.LICENSE.txt`。
