// Vercel Serverless 入口：把所有 /api/* 请求交给统一的 handle 处理
import { handle } from '../server.mjs';

export default async function handler(req, res) {
  return handle(req, res);
}
