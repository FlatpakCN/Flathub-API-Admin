const { readFile, writeFile, mkdir, copyFile, rm, readdir } = require('node:fs/promises');
const path = require('node:path');
const esbuild = require('esbuild');

// Hosts that serve the API only: the admin page is never returned on them.
// More hosts can be added at runtime through the API_ONLY_HOSTS env var (comma separated).
const API_ONLY_HOSTS = ['api.flatpak.cn'];

async function main() {
  const frontend = path.resolve(__dirname, '..');
  const backend = path.resolve(frontend, '../backend');
  const output = path.join(frontend, 'dist');
  const functions = path.join(output, 'cloud-functions');
  await mkdir(functions, { recursive: true });
  await esbuild.build({
    entryPoints: [path.join(backend, 'src/app.js')],
    outfile: path.join(functions, '_app.cjs'),
    platform: 'node',
    target: 'node20',
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    format: 'cjs',
    bundle: true,
    packages: 'external',
  });

  // EdgeOne 优先匹配静态文件，再落到云函数。把 Swagger UI 资源按文档页请求的 URL
  // 复制到部署产物的静态目录，避免生产环境依赖云函数工作目录中存在 backend/public。
  const docsSource = path.join(backend, 'public/flathub-docs');
  const docsTarget = path.join(output, 'api/v2/flathub/assets');
  await mkdir(docsTarget, { recursive: true });
  for (const name of await readdir(docsSource)) {
    await copyFile(path.join(docsSource, name), path.join(docsTarget, name));
  }

  // EdgeOne routes static files before functions, so the admin page is only returned from the
  // function and index.html is dropped from the output. Left in place, the API host would get
  // the admin page for "/" without the function being invoked.
  const indexHtml = await readFile(path.join(output, 'index.html'), 'utf8');
  const entry = [
    "import express from 'express';",
    "import api from './_app.cjs';",
    'const app = express();',
    'app.disable("x-powered-by");',
    'const serverPath = /^\\/(?:api|health|ready|uploads|assets)(?:\\/|$)/;',
    'const apiOnlyHosts = new Set(' + JSON.stringify(API_ONLY_HOSTS) + ');',
    'for (const host of (process.env.API_ONLY_HOSTS || "").split(",")) {',
    '  if (host.trim()) apiOnlyHosts.add(host.trim().toLowerCase());',
    '}',
    '// The EdgeOne edge passes the requested domain in eo-pages-host; Host and X-Forwarded-Host',
    '// are only fallbacks, because the platform rewrites Host before forwarding the request',
    'function isApiOnlyHost(req) {',
    '  for (const name of ["eo-pages-host", "x-forwarded-host", "host"]) {',
    '    const value = req.headers[name];',
    '    if (value && apiOnlyHosts.has(String(value).split(",")[0].trim().toLowerCase().replace(/:\\d+$/, ""))) {',
    '      return true;',
    '    }',
    '  }',
    '  return false;',
    '}',
    'app.get("*", (req, res, next) => {',
    '  if (serverPath.test(req.path) || !req.accepts("html")) return next();',
    '  // API-only hosts skip the page and fall through to the backend, which answers 404',
    '  if (isApiOnlyHost(req)) return next();',
    '  res.set("Cache-Control", "no-cache").type("html").send(' + JSON.stringify(indexHtml) + ');',
    '});',
    'app.use(api);',
    'export default app;',
    '',
  ].join('\n');
  // The catch-all [[default]].js covers "/" as well. Framework entries must use the [[name]]
  // format: an index.js exporting an Express instance is skipped by the EdgeOne builder.
  await writeFile(path.join(functions, '[[default]].js'), entry);
  await rm(path.join(output, 'index.html'));

  const backendPackage = JSON.parse(await readFile(path.join(backend, 'package.json'), 'utf8'));
  const dependencies = {
    name: backendPackage.name,
    version: backendPackage.version,
    private: true,
    type: 'module',
    dependencies: backendPackage.dependencies,
  };
  await writeFile(path.join(output, 'package.json'), JSON.stringify(dependencies, null, 2) + '\n');
  await copyFile(path.join(backend, 'package-lock.json'), path.join(output, 'package-lock.json'));
  await copyFile(path.join(frontend, 'edgeone.json'), path.join(output, 'edgeone.json'));
}

main().catch((error) => {
  console.error('EdgeOne artifact build failed:', error);
  process.exitCode = 1;
});
