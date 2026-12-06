# 场景出图 · 电商文生图工作台 · 容器镜像
FROM node:20-alpine

WORKDIR /app
COPY package.json ./
COPY server.mjs ./
COPY src ./src
COPY public ./public

# 密钥通过环境变量注入，不打进镜像
ENV HOST=0.0.0.0
ENV PORT=3000
EXPOSE 3000

CMD ["node", "server.mjs"]
