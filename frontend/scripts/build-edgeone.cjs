const { readFile, writeFile, mkdir, copyFile } = require('node:fs/promises');
const path = require('node:path');
const esbuild = require('esbuild');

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
  // The root function takes precedence over EdgeOne's SPA fallback.
  const indexHtml = await readFile(path.join(output, 'index.html'), 'utf8');
  const entry = [
    "import express from 'express';",
    "import api from './_app.cjs';",
    'const app = express();',
    'app.disable("x-powered-by");',
    'const serverPath = /^\\/(?:api|health|uploads|assets)(?:\\/|$)/;',
    'app.get("*", (req, res, next) => {',
    '  if (serverPath.test(req.path) || !req.accepts("html")) return next();',
    '  res.set("Cache-Control", "no-cache").type("html").send(' + JSON.stringify(indexHtml) + ');',
    '});',
    'app.use(api);',
    'export default app;',
    '',
  ].join('\n');
  await writeFile(path.join(functions, '[[default]].js'), entry);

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
