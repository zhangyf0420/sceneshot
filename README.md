# 场景出图 · SceneShot

电商商品图的文生图工作台：选场景 → 自动抽风格/质量词 → 大模型扩写提示词 → 出 4 张候选图 → 多轮收敛。

零依赖 Node 服务（只用内置模块），Node >= 18。

## 本地运行

    cp .env.example .env      # 填两个 key
    node server.mjs
    # http://127.0.0.1:3000

没填 key 也能启动，会进入 Mock 模式（占位图）。

## 部署

见 [部署指南.md](部署指南.md)。已提供 `render.yaml`（Render 一键蓝图）和 `Dockerfile`。

## 需要的两个 key

| 用途 | 供应商 | 模型 |
|---|---|---|
| 提示词扩写 | DeepSeek | deepseek-chat |
| 出图 | 智谱 BigModel | cogview-3-flash |

## 说明

- 不自动提交任何数据；生成历史只存在本机/本实例。
- `DAILY_GENERATE_LIMIT` 用于限制公开演示的每日生成次数。
