/**
 * 统一响应格式工具
 * 封装成功 / 失败 / 分页等多种响应格式
 */

/**
 * 成功响应
 * @param {object} res - Express Response 对象
 * @param {*} data - 响应数据
 * @param {string} [message='ok'] - 提示信息
 * @param {number} [status=200] - HTTP 状态码
 */
function success(res, data, message = 'ok', status = 200) {
  return res.status(status).json({
    code: 0,
    message,
    data,
  });
}

/**
 * 分页成功响应
 * @param {object} res - Express Response 对象
 * @param {Array} list - 数据列表
 * @param {number} total - 总记录数
 * @param {number} page - 当前页码
 * @param {number} pageSize - 每页大小
 */
function paginate(res, list, total, page, pageSize) {
  return res.status(200).json({
    code: 0,
    message: 'ok',
    data: {
      list,
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    },
  });
}

/**
 * 错误响应
 * @param {object} res - Express Response 对象
 * @param {string} message - 错误信息
 * @param {number} [status=500] - HTTP 状态码
 * @param {number} [code=-1] - 业务错误码
 */
function fail(res, message = '服务器内部错误', status = 500, code = -1) {
  return res.status(status).json({
    code,
    message,
    data: null,
  });
}

module.exports = { success, paginate, fail };
