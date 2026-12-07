/**
 * 角色权限校验中间件
 *
 * 依赖 authMiddleware 先行挂载 req.user（isSuperAdmin / roleId）。
 * 规则：
 *   - 超级管理员（is_super_admin）直接放行
 *   - 未分配角色（roleId 为空，如 Jumbotron 社区用户）一律拒绝
 *   - 其余按 role_permissions × permissions 精确匹配权限码
 *
 * 用法：router.get('/users', requirePermission('user:list'), userCtrl.listUsers)
 */
const pool = require('../config/database');

function requirePermission(code) {
  return async (req, res, next) => {
    try {
      if (req.user && req.user.isSuperAdmin) return next();

      const roleId = req.user ? req.user.roleId : null;
      if (!roleId) {
        return res.status(403).json({ code: 403, message: '无权限：当前账号未分配管理角色' });
      }

      const { rows } = await pool.query(
        `SELECT 1 FROM role_permissions rp
         JOIN permissions p ON p.id = rp.permission_id
         WHERE rp.role_id = $1 AND p.code = $2
         LIMIT 1`,
        [roleId, code]
      );
      if (rows.length === 0) {
        return res.status(403).json({ code: 403, message: `无权限：需要「${code}」权限，请联系管理员分配` });
      }
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

/**
 * 查询用户全部权限码（登录//me 响应里带上，供前端按权限过滤菜单与路由）
 * 超管返回 ['*']；未分配角色返回 []。
 * @param {{ isSuperAdmin?: boolean, roleId?: number|null }} user
 * @returns {Promise<string[]>}
 */
async function getUserPermissionCodes(user) {
  if (!user) return [];
  if (user.isSuperAdmin) return ['*'];
  if (!user.roleId) return [];
  const { rows } = await pool.query(
    `SELECT p.code FROM role_permissions rp
     JOIN permissions p ON p.id = rp.permission_id
     WHERE rp.role_id = $1`,
    [user.roleId]
  );
  return rows.map((r) => r.code);
}

module.exports = { requirePermission, getUserPermissionCodes };
