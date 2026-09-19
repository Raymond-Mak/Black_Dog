// Express Request 类型扩展：注入 userId（由 requireAuth / dev 占位中间件设置）
declare global {
  namespace Express {
    interface Request {
      userId: string;
    }
  }
}

export {};
