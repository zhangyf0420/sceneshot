# 场景出图 · SceneShot

**在线演示**：https://zhangyf0420.github.io/sceneshot/

电商商品图的文生图工作台：**选场景 → 系统抽风格词/质量词 → 大模型扩写提示词 → 出 4 张候选图 → 多轮收敛**。

面向没有美工、也不会写提示词的中小电商商家。

---

## 两种形态

| 形态 | 位置 | 说明 |
|---|---|---|
| **静态演示版** | `docs/` | 部署在 GitHub Pages，打开网页就能点。图片与提示词是**预先生成的真实结果**，交互逻辑完整 |
| **完整服务版** | 根目录 | Node 服务，实时调用 DeepSeek + 智谱，真正出图。下面任选一种方式部署 |

---

## 一、本地跑完整版

    cp .env.example .env     # 填两个 key
    node server.mjs
    # 打开 http://127.0.0.1:3000

没填 key 也能启动，会进入 Mock 模式（占位图），界面和流程照样能走。

### 需要的两个 key

| 用途 | 供应商 | 模型 | 成本 |
|---|---|---|---|
| 提示词扩写 | [DeepSeek](https://platform.deepseek.com/api_keys) | `deepseek-chat` | 约 ¥1 / 百万 input token |
| 出图 | [智谱 BigModel](https://bigmodel.cn/usercenter/apikeys) | `cogview-3-flash` | 0 元（官方定价免费） |

---

## 二、部署成公网链接（三种方式）

### 方式 A：Render（最省事，需要一张国际信用卡）

1. https://render.com → 用 GitHub 登录
2. **New → Blueprint** → 选本仓库 → Render 自动读取 `render.yaml`
3. 填两个环境变量：`DEEPSEEK_API_KEY`、`ZHIPU_API_KEY`
4. 点 Apply，2–4 分钟后拿到 `https://xxx.onrender.com`

> 注意：Render 对新账号要求绑定支付方式（免费计划 $0，仅作身份验证）。
> 免费实例 15 分钟无人访问会休眠，首次打开需等 40–60 秒。介意的话可以升级 Starter（$7/月）。

### 方式 B：Vercel（免费，无需绑卡）

本仓库已内置 Serverless 适配，无需改代码：

1. https://vercel.com → 用 GitHub 登录
2. **Add New → Project** → 导入本仓库 → Framework 选 **Other**
3. 在 Environment Variables 里加：
   - `DEEPSEEK_API_KEY`
   - `ZHIPU_API_KEY`
   - `IMAGE_CONCURRENCY` = `1`
4. Deploy，得到 `https://xxx.vercel.app`

> 相关文件：`api/index.js`（入口）、`vercel.json`（路由与 300 秒超时）。
> Vercel 无持久磁盘，服务会自动进入**无状态模式**：图片以 data URL 内联返回，历史记录只存在浏览器里。

### 方式 C：任意 Node 服务器 / Docker

    # 直接跑
    git clone https://github.com/zhangyf0420/sceneshot.git
    cd sceneshot
    cp .env.example .env    # 填 key
    node server.mjs

    # 或用 Docker
    docker build -t sceneshot .
    docker run -p 3000:3000 --env-file .env sceneshot

用 pm2 守护：

    npm i -g pm2
    pm2 start server.mjs --name sceneshot
    pm2 save

> 云服务器记得在安全组放行 3000 端口（或你改的 PORT）。

---

## 三、环境变量

| Key | 说明 | 默认 |
|---|---|---|
| `DEEPSEEK_API_KEY` | 扩写模型 key | — |
| `ZHIPU_API_KEY` | 出图模型 key | — |
| `MOCK` | `auto` 有 key 就真调，没 key 自动 Mock | `auto` |
| `IMAGE_PROVIDER` | `auto` / `zhipu` / `pollinations` / `mock` | `auto` |
| `IMAGE_CONCURRENCY` | 出图并发数，智谱免费档建议 1 | `1` |
| `DAILY_GENERATE_LIMIT` | 每日生成上限，0 = 不限 | `0` |
| `PORT` / `HOST` | 监听端口与地址 | `3000` / 自动 |

---

## 四、技术说明

- **零依赖**：只用 Node 内置模块（Node ≥ 18）
- **扩写**：一次 LLM 调用生成 4 条提示词（比调 4 次省约 60% token），带 JSON 模式与解析兜底
- **出图**：智谱 CogView，串行 + 429 退避重试（免费档限流严格）
- **算法**：KNN 偏好召回（场景 0.55 + 主体字符相似度 0.45）、结构化会话记忆、表格 Q-learning（ε=0.25 探索）
- **无状态模式**：检测到 Vercel 环境时自动切换，图片走 data URL，状态存内存

---

## 五、已知限制

- 生成图右下角带「AI生成」水印，是智谱 CogView 的强制标识，接口参数关不掉
- 纯白背景还原度一般，有时会自动添加花纹
- 静态演示版只有预置主体（白色陶瓷马克杯 / 蓝牙耳机 / 帆布托特包），输入其他词会落到最接近的预置组合
