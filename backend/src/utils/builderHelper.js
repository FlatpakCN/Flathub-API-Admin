/**
 * 应用构建（pkg2flatpak 流水线）助手
 *
 * ⚠️ 配置完全独立于镜像存储的 cos_config / AI 的 deepseek 配置：
 *   优先级：环境变量（BUILDER_*）→ 数据库 system_config（key = 'builder_config'）
 * 字段：
 *   cos_secret_id / cos_secret_key / cos_region   流水线专用 COS 密钥（pkg-store 等三桶所在账号）
 *   bucket_pkgstore                               源包桶（pkg-store-<appid>）
 *   bucket_dl                                     dl.flatpak.cn 源站桶（自建应用图标/截图，公有读；缺省用默认桶）
 *   cnb_repo / cnb_token / cnb_branch             触发流水线的 git 仓库与令牌
 */
const { execSync, exec } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const COS = require('cos-nodejs-sdk-v5');
const pool = require('../config/database');
const { AppError } = require('./errorHandler');

const ENV_KEYS = {
  cos_secret_id: 'BUILDER_COS_SECRET_ID',
  cos_secret_key: 'BUILDER_COS_SECRET_KEY',
  cos_region: 'BUILDER_COS_REGION',
  bucket_pkgstore: 'BUILDER_COS_BUCKET_PKGSTORE',
  bucket_dl: 'BUILDER_COS_BUCKET_DL',
  cnb_repo: 'BUILDER_CNB_REPO',
  cnb_token: 'BUILDER_CNB_TOKEN',
  cnb_branch: 'BUILDER_CNB_BRANCH',
};

async function loadBuilderConfig() {
  const cfg = {};
  for (const [k, envKey] of Object.entries(ENV_KEYS)) {
    if (process.env[envKey]) cfg[k] = process.env[envKey];
  }
  if (Object.keys(cfg).length >= 5) return cfg; // env 齐全则不查库
  try {
    const r = await pool.query(
      `SELECT value FROM system_config WHERE key = 'builder_config'`
    );
    if (r.rows[0]) {
      const db = typeof r.rows[0].value === 'string'
        ? JSON.parse(r.rows[0].value) : r.rows[0].value;
      for (const k of Object.keys(ENV_KEYS)) {
        if (!cfg[k] && db[k]) cfg[k] = db[k];
      }
    }
  } catch (e) { /* 表不存在等：视为无 DB 配置 */ }
  return cfg;
}

function checkConfig(cfg) {
  const need = ['cos_secret_id', 'cos_secret_key', 'cos_region', 'bucket_pkgstore', 'cnb_repo', 'cnb_token'];
  const missing = need.filter((k) => !cfg[k]);
  if (missing.length) {
    // AppError 才能被 globalErrorHandler 按自定义状态码处理；普通 Error 会被兜底成 500
    throw new AppError(`应用构建配置缺失: ${missing.join(', ')}（请在「应用构建 → 构建配置」中填写）`, 400, 400);
  }
  return cfg;
}

function pkgCos(cfg) {
  return new COS({
    SecretId: cfg.cos_secret_id,
    SecretKey: cfg.cos_secret_key,
  });
}

const pkgBucket = (cfg) => ({ Bucket: cfg.bucket_pkgstore, Region: cfg.cos_region });
// dl.flatpak.cn 源站桶（对外公有读）：自建应用图标/截图展示
const dlBucket = (cfg) => ({ Bucket: cfg.bucket_dl || 'flatpak-dl-1255401881', Region: cfg.cos_region });

function cosGetJson(cfg, key) {
  return new Promise((resolve) => {
    pkgCos(cfg).getObject({ ...pkgBucket(cfg), Key: key }, (err, data) => {
      if (err) return resolve(null);
      try { resolve(JSON.parse(data.Body.toString('utf-8'))); } catch { resolve(null); }
    });
  });
}

function cosPutJson(cfg, key, obj) {
  return new Promise((resolve, reject) => {
    pkgCos(cfg).putObject({ ...pkgBucket(cfg), Key: key, Body: JSON.stringify(obj, null, 2) },
      (err) => (err ? reject(err) : resolve()));
  });
}

function cnbAuthUrl(cfg) {
  // CNB 令牌认证：用户名固定 cnb，令牌作密码
  return cfg.cnb_repo.replace('https://', `https://cnb:${cfg.cnb_token}@`);
}

/** 读取仓库内 JSON 文件（git 传输，带令牌）
 * 注：CNB 的 /-/raw/ HTTP 端点不支持 Git 令牌认证（一律 400/404），
 *     故用浅克隆缓存 + git fetch + git show 读取——与 cnbTrigger 同一认证通道
 * 失败时 reject（错误对象带 cnbAuthFailed=true 表示令牌失效），调用方可据此给出明确提示；
 * 不要 resolve(null) 静默吞错——那会让"令牌过期"伪装成"没有数据"。
 */
function cnbReadJson(cfg, file) {
  return new Promise((resolve, reject) => {
    try {
      const branch = cfg.cnb_branch || 'main';
      const h = require('crypto').createHash('md5').update(cfg.cnb_repo).digest('hex').slice(0, 12);
      const dir = path.join(os.tmpdir(), `cnb-read-${h}`);
      const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
      if (fs.existsSync(path.join(dir, '.git'))) {
        try {
          execSync(`git fetch origin ${branch}`, { cwd: dir, stdio: 'pipe', timeout: 30000, env });
        } catch { /* 网络失败时退回本地缓存（上一次 fetch 的 origin/<branch>） */ }
      } else {
        fs.rmSync(dir, { recursive: true, force: true });
        fs.mkdirSync(dir, { recursive: true });
        execSync(`git clone --depth 1 -b ${branch} ${JSON.stringify(cnbAuthUrl(cfg))} .`,
          { cwd: dir, stdio: 'pipe', timeout: 60000, env });
      }
      const out = execSync(`git show origin/${branch}:${JSON.stringify(file)}`,
        { cwd: dir, stdio: 'pipe', timeout: 15000, env });
      resolve(JSON.parse(out.toString('utf-8')));
    } catch (e) {
      // 令牌失效是最高频故障：明确标记，控制器/全局错误处理据此提示
      const msg = String(e.stderr || e.message || '');
      if (/Credentials have Expired|Authentication failed|HTTP 401|access denied/i.test(msg)) {
        e.cnbAuthFailed = true;
      }
      console.error('[builder] cnbReadJson 失败:', String(e.message).slice(0, 200));
      reject(e);
    }
  });
}

/**
 * 触发流水线：向仓库 pending/ 目录 push 触发文件（与 pkgctl 同构）
 * 返回 { ok, message }
 */
async function cnbTrigger(cfg, key, force = false) {
  const branch = cfg.cnb_branch || 'main';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'builder-trigger-'));
  const fname = `${key.replace(/[^A-Za-z0-9@._+-]/g, '_')}.json`;
  try {
    // execSync 阻塞事件循环，必须带超时：git 挂在慢速连接上会拖死整个服务
    execSync(`git clone --depth 1 -b ${branch} ${JSON.stringify(cnbAuthUrl(cfg))} .`,
      { cwd: dir, stdio: 'pipe', timeout: 60000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
    fs.mkdirSync(path.join(dir, 'pending'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'pending', fname), JSON.stringify({
      key, force, triggered_by: 'flathub-admin', triggered_at: new Date().toISOString(),
    }));
    execSync('git add pending', { cwd: dir, stdio: 'pipe', timeout: 15000 });
    execSync(`git -c user.name=flathub-admin -c user.email=admin@local commit -m ${JSON.stringify(`trigger: build ${key}${force ? ' (force)' : ''}`)}`,
      { cwd: dir, stdio: 'pipe', timeout: 15000 });
    execSync(`git push origin HEAD:${branch}`, { cwd: dir, stdio: 'pipe', timeout: 60000 });
    return { ok: true, message: `已触发流水线（pending/${fname}）` };
  } catch (e) {
    return { ok: false, message: `触发失败: ${String(e.stderr || e.message).slice(0, 300)}` };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** 从构建日志（COS logs/<key>.log）读取文本 */
function cosGetText(cfg, key) {
  return new Promise((resolve) => {
    pkgCos(cfg).getObject({ ...pkgBucket(cfg), Key: key }, (err, data) => {
      if (err) return resolve(null);
      resolve(data.Body.toString('utf-8'));
    });
  });
}

/** 后台执行（异步，不阻塞请求） */
function execAsync(cmd, cwd) {
  return new Promise((resolve) => {
    exec(cmd, { cwd }, (err) => resolve(!err));
  });
}

module.exports = {
  loadBuilderConfig, checkConfig, pkgCos, pkgBucket, dlBucket,
  cosGetJson, cosPutJson, cosGetText, cnbReadJson, cnbTrigger, cnbAuthUrl, execAsync,
};
