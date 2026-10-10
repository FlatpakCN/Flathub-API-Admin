/**
 * 统一错误处理中间件
 * 捕获所有未处理的错误，返回统一格式
 */

const { fail } = require('./response');

// 自定义业务错误类
class AppError extends Error {
  constructor(message, status = 500, code = -1) {
    super(message);
    this.status = status;
    this.code = code;
    this.name = 'AppError';
  }
}

// 404 处理中间件
function notFoundHandler(req, res) {
  return fail(res, `接口 ${req.method} ${req.path} 不存在`, 404, 404);
}

// 全局错误处理中间件
function globalErrorHandler(err, req, res, _next) {
  console.error(`[ERROR] ${req.method} ${req.path}:`, err.message);

  if (err instanceof AppError) {
    return fail(res, err.message, err.status, err.code);
  }

  // CNB 令牌失效（builderHelper 标记）：给出可操作的提示而非笼统 500
  if (err.cnbAuthFailed) {
    return fail(res, 'CNB 访问令牌已过期/失效，请到「应用构建 → 构建配置」更新令牌', 502, 502);
  }

  // PostgreSQL 错误（err.code 可能是非字符串，某些库用数字码）
  if (typeof err.code === 'string' && err.code.startsWith('23')) {
    return fail(res, '数据约束冲突', 400, 400);
  }

  // JSON 解析错误
  if (err.type === 'entity.parse.failed') {
    return fail(res, '请求体 JSON 格式错误', 400, 400);
  }

  // 未知错误：详情只写日志，不回传客户端（避免泄露内部实现细节）
  return fail(res, '服务器内部错误', 500, -1);
}

module.exports = { AppError, notFoundHandler, globalErrorHandler };
