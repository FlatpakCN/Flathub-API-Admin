/**
 * 认证控制器
 * 处理登录、登出、获取当前用户信息
 */
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const pool = require('../config/database');
const config = require('../config');

const authController = {
  /** 登录 */
  async login(req, res, next) {
    try {
      const { username, password } = req.body;
      if (!username || !password) {
        return res.status(400).json({ code: 400, message: '用户名和密码不能为空' });
      }

      // 查询用户
      const { rows } = await pool.query(
        'SELECT id, username, password_hash, display_name, role_id, is_super_admin, status FROM users WHERE username = $1',
        [username]
      );

      if (rows.length === 0) {
        return res.status(401).json({ code: 401, message: '用户名或密码错误' });
      }

      const user = rows[0];

      // 检查账号状态
      if (user.status !== 'active') {
        return res.status(403).json({ code: 403, message: '账号已被禁用，请联系管理员' });
      }

      // 验证密码
      const valid = await bcrypt.compare(password, user.password_hash);
      if (!valid) {
        return res.status(401).json({ code: 401, message: '用户名或密码错误' });
      }

      // 生成 JWT
      const token = jwt.sign(
        {
          id: user.id,
          username: user.username,
          roleId: user.role_id,
          isSuperAdmin: user.is_super_admin,
        },
        config.JWT_SECRET,
        { expiresIn: config.JWT_EXPIRES_IN }
      );

      // 更新最后登录时间
      const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown';
      await pool.query(
        'UPDATE users SET last_login_at = NOW(), last_login_ip = $1 WHERE id = $2',
        [ip, user.id]
      );

      // 记录操作日志
      await pool.query(
        `INSERT INTO operation_logs (user_id, username, action, target_type, target_id, detail, ip)
         VALUES ($1, $2, 'login', 'user', $3, '用户登录', $4)`,
        [user.id, user.username, user.id.toString(), ip]
      );

      res.json({
        code: 0,
        message: '登录成功',
        data: {
          token,
          user: {
            id: user.id,
            username: user.username,
            displayName: user.display_name,
            isSuperAdmin: user.is_super_admin,
            roleId: user.role_id,
          },
        },
      });
    } catch (err) {
      next(err);
    }
  },

  /** 获取当前登录用户信息 */
  async me(req, res, next) {
    try {
      const { rows } = await pool.query(
        `SELECT u.id, u.username, u.display_name, u.email, u.is_super_admin, u.status,
                u.role_id, r.name AS role_name, u.last_login_at, u.last_login_ip, u.created_at
         FROM users u
         LEFT JOIN roles r ON r.id = u.role_id
         WHERE u.id = $1`,
        [req.user.id]
      );

      if (rows.length === 0) {
        return res.status(404).json({ code: 404, message: '用户不存在' });
      }

      res.json({ code: 0, data: rows[0] });
    } catch (err) {
      next(err);
    }
  },

  /** 修改密码 */
  async changePassword(req, res, next) {
    try {
      const { oldPassword, newPassword } = req.body;
      if (!oldPassword || !newPassword) {
        return res.status(400).json({ code: 400, message: '旧密码和新密码不能为空' });
      }
      if (newPassword.length < 6) {
        return res.status(400).json({ code: 400, message: '新密码长度不能少于6位' });
      }

      const { rows } = await pool.query(
        'SELECT password_hash FROM users WHERE id = $1',
        [req.user.id]
      );
      if (rows.length === 0) {
        return res.status(404).json({ code: 404, message: '用户不存在' });
      }

      const valid = await bcrypt.compare(oldPassword, rows[0].password_hash);
      if (!valid) {
        return res.status(400).json({ code: 400, message: '旧密码错误' });
      }

      const hash = await bcrypt.hash(newPassword, 10);
      await pool.query('UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2', [
        hash,
        req.user.id,
      ]);

      res.json({ code: 0, message: '密码修改成功' });
    } catch (err) {
      next(err);
    }
  },
};

module.exports = authController;
