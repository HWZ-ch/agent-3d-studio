# 产品展示造型配方与审美清单

本参考用于「产品/物品展示」这一首要场景：护肤品/香水瓶、消费电子、包装盒、潮玩摆件、机械分层拆解、已有模型转台。目标：用少量命令搭出干净、高级、像商业产品广告的构图。

## 一、通用摄影棚公式（最出效果的底子）

任何产品先建这三样再摆主体：
1. **圆形展台（pedestal）**：`cylinder`，`radius` 比产品底宽大约 30%~50%，`depth` `0.18~0.28`，`location: [0,0,0.1]`（底面贴地 `z=0`），`bevel: { width: 0.03, segments: 3 }`，`smooth: true`，深色哑光材质 `#1D2128` `roughness: 0.38`（或浅色暖灰 `#E6E1D8` 做明亮小清新风）。
2. **三点布光**（模板已内置，可直接微调）：
   - 主光 `key_light`：`AREA`，`location: [4.5, -4.5, 6.5]`，`target: [0,0,1]`，`energy: 1100`，暖白 `#FFF4E6`，`size: 4.5`。
   - 补光 `fill_light`：`AREA`，`location: [-4.5, -2.5, 4]`，`energy: 650`，冷白 `#E4EEFF`，`size: 5`。
   - 轮廓光 `rim_light`：`AREA`（放主体后上方，勾勒金属/玻璃边缘高光），`location: [1.5, 4.5, 5.5]`，`target: [0,0,1.2]`，`energy: 1300`，`size: 3.5`。
3. **背景与世界环境**：`world` `{ color: "#20242B", strength: 0.35 }` + `ground` `{ color: "#2B3038", roughness: 0.6 }` 是稳妥深色高级风；明亮电商风改成 `world: { color: "#D9D5CE", strength: 0.55 }`、`ground: { color: "#DDD7CD", roughness: 0.8 }`。

**构图检查**：主体中心高度 `H_center`（比如展台顶 `z=0.24` + 瓶身高 `2.2` 的一半 = `1.34`），相机 `target` 设在 `[0, 0, H_center]` 附近（可略高 `+0.1` 给顶部留呼吸空间），相机 `location` 距离主体约 `主体总高 × 2.8~3.4` 倍，`lens` `50~65`（50mm 以上透视变形小，产品更挺括，避免广角把瓶子拍歪）。

## 二、经典配方：香水 / 护肤品瓶（磨砂琥珀瓶 + 金盖 + 标签）

瓶身用 `lathe` 一次成型（局部 z 从 0 开始，`location.z` 设为展台顶面高度）：

```json
[
  {
    "op": "object.add",
    "object": {
      "id": "pedestal", "type": "cylinder", "location": [0, 0, 0.12],
      "params": { "radius": 2.0, "depth": 0.24, "vertices": 96 },
      "bevel": { "width": 0.04, "segments": 3 }, "smooth": true,
      "material": { "color": "#1E2229", "metallic": 0.15, "roughness": 0.35 }
    }
  },
  {
    "op": "object.add",
    "object": {
      "id": "bottle_body", "name": "琥珀瓶身", "type": "lathe", "group": "hero",
      "location": [0, 0, 0.24],
      "params": {
        "profile": [[0, 0], [0.74, 0], [0.78, 0.05], [0.78, 1.85], [0.72, 2.05], [0.38, 2.2], [0.34, 2.28]],
        "segments": 96
      },
      "smooth": true,
      "material": { "color": "#8C3F14", "roughness": 0.18, "metallic": 0.05, "transmission": 0.35, "ior": 1.48 }
    }
  },
  {
    "op": "object.add",
    "object": {
      "id": "bottle_neck", "type": "cylinder", "group": "cap_parts",
      "location": [0, 0, 2.55], "params": { "radius": 0.33, "depth": 0.12, "vertices": 64 },
      "material": { "color": "#C9A46A", "metallic": 1, "roughness": 0.22 }
    }
  },
  {
    "op": "object.add",
    "object": {
      "id": "cap", "name": "金属瓶盖", "type": "cylinder", "group": "cap_parts",
      "location": [0, 0, 2.98], "params": { "radius": 0.48, "depth": 0.78, "vertices": 96 },
      "bevel": { "width": 0.035, "segments": 4 }, "smooth": true,
      "material": { "color": "#D7B57A", "metallic": 1, "roughness": 0.2 }
    }
  },
  {
    "op": "object.add",
    "object": {
      "id": "cap_top_disc", "type": "cylinder", "group": "cap_parts",
      "location": [0, 0, 3.38], "params": { "radius": 0.38, "depth": 0.02, "vertices": 96 },
      "material": { "color": "#2A2622", "metallic": 0.2, "roughness": 0.3 }
    }
  },
  {
    "op": "object.add",
    "object": {
      "id": "label_band", "name": "瓶身标签圈", "type": "lathe", "group": "label",
      "location": [0, 0, 0.24],
      "params": { "profile": [[0.786, 0.42], [0.788, 1.18]], "segments": 96, "capEnds": false },
      "smooth": true,
      "material": { "color": "#F4EFE6", "roughness": 0.65 }
    }
  },
  {
    "op": "object.add",
    "object": {
      "id": "label_title", "name": "标签文字", "type": "text", "group": "label",
      "location": [0, -0.795, 1.04], "rotation": [90, 0, 0],
      "params": { "text": "MAISON", "size": 0.19, "extrude": 0.004, "bevelDepth": 0.001 },
      "material": { "color": "#2B2520", "roughness": 0.5 }
    }
  },
  {
    "op": "object.add",
    "object": {
      "id": "label_sub", "name": "标签副标", "type": "text", "group": "label",
      "location": [0, -0.795, 0.78], "rotation": [90, 0, 0],
      "params": { "text": "PARFUM · 50 ML", "size": 0.095, "extrude": 0.003, "bevelDepth": 0.0008 },
      "material": { "color": "#6B5B4C", "roughness": 0.55 }
    }
  },
  {
    "op": "scene.update",
    "patch": {
      "camera": { "location": [-3.1, -10.4, 4.3], "target": [0, 0, 1.66], "lens": 50 },
      "ground": { "color": "#252A33", "roughness": 0.55 }
    }
  },
  {
    "op": "animate.preset",
    "preset": "camera.orbit",
    "params": { "degrees": 50, "start": 1, "end": 36, "easing": "linear" }
  }
]
```

要点解释（含实测踩坑修正）：
- 标签圈 `label_band` 半径比瓶身半径 `0.78` 大 `0.006~0.008`（略浮在表面防 z-fighting 闪面），`profile` 只写两个 `[r, z]` 点且 `capEnds: false`，就是一个薄圆柱环带。
- **圆柱面贴平面文字必须正对镜头起始方向**：文字放在 `(0, -0.796, z)` 朝向 `-Y`。相机起始方位角务必在正前方 `-90°` 附近（例如 `x=-3.1, y=-10.4`，方位角约 `-107°`），再配 `camera.orbit` 小角度（`35~50°`）扫过正面。**不要把起始相机放在 `x=+4.8, y=-6.6` 这种偏右 35° 的位置再转 70°——那样文字全程偏向画面左侧并绕到圆柱背面看不见。**
- **留足上下边距**：瓶顶 `z≈3.38` 时，镜头距离要在 `10~11m` 左右（如 `[-3.1, -10.4, 4.3]`，`lens: 50`，`target: [0, 0, 1.66]`），主体约占画面高度 70%~75%，瓶盖顶和展台底都不裁切。
- 圆柱面贴平面文字时，文字宽度不能超过瓶身弦宽：半径 `R=0.78` 时字号 `0.21`（宽约 0.8m）合适；字太长就拆两行或减小 `size`。
- 想加玻璃厚重感可把 `bottle_body` 内再塞一个小一圈的液体 `lathe`（颜色更深、半径 `0.70`、高度到 `1.75`），效果很高级但渲染略慢，确认后再加。

## 三、其他常见产品快速配方

### 1. 方形护肤品 / 礼盒套装
- 外盒：`box` `size:[1.4, 0.9, 2.4]`，`location:[0, 0, 1.44]`（展台顶 0.24），`bevel:{width:0.06, segments:4}`，哑光纸感 `roughness:0.65, metallic:0`。
- 正面烫金竖条/色块：薄 `box` `size:[0.28, 0.02, 1.9]` 放在 `y = -0.455`（盒前面 `-0.45` 外侧 5mm），金属色 `metallic:1, roughness:0.25`。
- 旁侧搭配小圆柱精华瓶（`cylinder` + `torus` 颈圈 + 滴管盖）形成高低错落组合；镜头略俯拍 `[5.5, -7.5, 4.6]` 看 `target [0,0,1.3]`。

### 2. 数码小音箱 / 智能硬件
直接用 `product_studio` 模板（含圆角机身 + 网罩圆柱 + 金属圆环 + 发光灯带 + 底座），改 `speaker_body` 的 `material.color` 与尺寸即可换配色；顶部加 `cylinder` 旋钮（薄圆片 + 金属倒角）更精致。

### 3. 结构爆炸拆解展示
- 适用：设备分层（底壳/电池/主板/中框/面盖）、香水拆解（底座/瓶身/液体/泵头/外盖/装饰环）。
- 直接用模板 `exploded_demo` 再改零件造型，或自建零件（都放在同一 `group: "layers"`，按 z 从低到高摆，**不要给参与 explode 的零件设 parent**，把装饰小件 parent 到主零件上随它一起动，例如芯片 `parent: "board"`）。
- 动画参数建议（假设 `duration: 5, fps: 12` → `frameEnd: 60`）：
  - `explode`：`group:"layers"`, `axis:"Z"`, `anchor:"bottom"`, `spacing` 按“拉开后相邻层中心间距”理解，建议取 `最厚零件厚度 × 1.8~2.2`（例如 5 个薄层间距用 `1.0~1.1` 而不是盲目 `2.0`），`start: 8`, `end: 30`, `returnAt: 44`, `returnEnd: 60`。注意 `anchor:"bottom"` 是**最底层不动、其余逐层往上抬**，层数多时整体高度增长很快。
  - 相机同步：手写 4 个 `keyframes.set`（`target: "camera"`，同时给 `location` 和 `target`）最稳：在最大展开帧把 `target.z` 设到**展开后总高的中点**（含底层，不只是原焦点上方），相机水平距离比初始拉远 `30%~35%`、高度同步抬高。改完务必渲染最大展开帧预览图确认底层和最顶层都没出画。
- 爆炸帧关键检查帧：第 1 帧（合拢完整态）、`end` 帧（最大展开态，**重点检查有没有飞出画面或互相穿插**）、中间过渡帧。

### 4. 导入用户模型做转台 / 详情展示
1. `studio_import_model`（或 `object.add` `type:"import"`）：`fitSize: 2.2`（把模型归一化到最大边 2.2m），`grounded: true`，放在展台上方时 `location:[0,0,0.24]`。
2. 如果用户模型自带材质很素或全白，可用 `object.material` 整体赋统一高级材质（金属灰/哑光陶瓷白），或按部件导入分别赋色。
3. 转台两种方式（二选一，别叠加）：
   - **镜头环绕**（推荐，光影随镜头移动更有立体感）：`animate.preset` `camera.orbit` `degrees: 360`（或 `120` 小角度往返更沉稳），`easing: "linear"`。
   - **产品自转**（背景光斑不动，影棚灯箱感）：给产品（及展台一起放在同一 `group`）加 `object.spin` `axis:"Z"`, `degrees:360`, `easing:"linear"`。注意模型必须有正确的局部中心（import 已把中心移到几何中心，直接 spin 即可）。

## 四、高级配色方案（直接抄 hex）

| 风格名 | 主色 | 辅色/金属 | 点缀 | 背景/地面 | 适用 |
| --- | --- | --- | --- | --- | --- |
| 暖橙现代（默认） | `#D97745` | `#D7B57A` 金 | `#5EEAD4` 灯 | `#20242B` / `#2B3038` | 音箱、数码、潮酷包装 |
| 琥珀奢华 | `#7A3413` 琥珀 | `#D4AF6A` 香槟金 | `#F4EFE6` 米白标签 | `#1B1D22` / `#262932` | 香水、精华、酒类 |
| 陶瓷奶白 | `#EFECE6` 哑光 | `#C4B49A` 浅金 | `#7D8C7A` 鼠尾草绿 | `#D8D2C7`（world strength 0.55） | 护肤品、香薰、小家电 |
| 克莱因蓝科技 | `#1F4ED8` | `#C7D0DC` 铝银 | `#38BDF8` 冰蓝发光 | `#12161F` / `#1C2330` | 耳机、键盘、充电器 |
| 墨绿复古 | `#1F473B` 深绿 | `#C29B54` 黄铜 | `#E8DCC4` 米金 | `#191E1B` / `#242B26` | 腕表、复古相机、礼盒 |

## 五、渲染前 10 秒自检清单（看图时逐项过一遍）

1. **完整入画**：最高/最宽部件（包括爆炸最大态和镜头环绕侧面角度）有没有被画面边缘裁掉？裁了就把相机拉远 15% 或焦距从 65 降到 50。
2. **不悬空、不穿模**：物体底面是否贴在展台顶（`z = ground.z + pedestalDepth`）？正面装饰件是否陷进机身里（应放在机身外表面外 `0.005~0.02` 处）？
3. **文字方向与可读性**：文字是不是背对镜头（镜像）或平躺了？`rotation:[90,0,0]` 朝 `-Y`；相机绕到背后时文字看不见是正常的，但首帧主视图必须正对可读。
4. **材质区分度**：金属有没有反光（周围要有环境光和浅色/亮色面反射，纯黑环境金属会发黑）；塑料不要 `metallic > 0.2`；玻璃旁边要有深色背景衬托轮廓。
5. **曝光与对比**：主体不能黑成一团或白成一片。太暗提 `world.strength` 或主光 `energy`，太亮降 `render.exposure`（如 `-0.5`）。
6. **画面干净**：`helper` 布尔切割体、多余辅助体有没有误露出来？（`helper:true` 或 `visible:false` 保证隐藏）。
