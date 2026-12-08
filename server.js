const path = require('path');
const express = require('express');
const config = require('./lib/config');
const excel = require('./lib/excel');
const {
  resolveEffectiveVoiceMode,
  checkSameOriginCsrf,
  dispatchApiRequest,
} = require('./lib/api-router');

let identityHelperPromise = null;
function loadIdentityHelper() {
  if (!identityHelperPromise) {
    identityHelperPromise = import('./cursor/identity.js');
  }
  return identityHelperPromise;
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '32kb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.locals.getVoiceMode = resolveEffectiveVoiceMode;
app.locals.setVoiceModeOverride = (val) => excel.setVoiceModeOverride(val);

app.all('/api/*', async (req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'private, no-store');

    const { getIdentity } = await loadIdentityHelper();
    const viewer = await getIdentity(req);
    if (!viewer.verified) {
      res.status(401).json({ error: 'unauthorized', reason: viewer.reason });
      return;
    }

    checkSameOriginCsrf({
      method: req.method,
      originHeader: req.headers.origin,
      hostHeader: [req.headers['x-forwarded-host'], req.headers.host],
      secFetchSite: req.headers['sec-fetch-site'],
    });

    const stage = viewer.stage === 'preview' ? 'preview' : 'production';
    const result = await excel.withRequestScope(stage, () =>
      dispatchApiRequest({
        method: req.method,
        pathname: req.path,
        query: req.query || {},
        body: req.body || {},
      })
    );

    res.status(result.status || 200).json(result.body);
  } catch (err) {
    next(err);
  }
});

app.use((err, _req, res, _next) => {
  const status = err.statusCode || (err.type === 'entity.too.large' ? 413 : 500);
  const message = status >= 500 ? 'Internal server error' : err.message || 'Request failed';
  res.status(status).json({ error: message });
});

async function startServer() {
  await excel.init();
  const port = config.port;
  return new Promise((resolve) => {
    const srv = app.listen(port, () => {
      const meta = excel.getMetaMap();
      const v = resolveEffectiveVoiceMode();
      console.log(
        `Schedule Oracle running at http://localhost:${port} | voice=${v.mode} | storage=${excel.getStorageBackend()} | demo_today=${meta.demo_today} | data_as_of="${meta.data_as_of}"`
      );
      resolve(srv);
    });
  });
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error('Failed to start Schedule Oracle:', err?.message || err);
    process.exit(1);
  });
}

module.exports = { app, startServer };
