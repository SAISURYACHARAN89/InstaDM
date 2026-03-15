const getEnv = (key, fallback = '') => {
  const v = process.env[key];
  return (v === undefined || v === null) ? fallback : String(v);
};

module.exports = async (req, res) => {
  if (req.method !== 'GET') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify({ error: 'Method Not Allowed' }));
    return;
  }

  const upstreamUrl = getEnv('EC2_LEADS_URL');
  if (!upstreamUrl) {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify({
      error: 'Missing EC2_LEADS_URL',
      hint: 'Set EC2_LEADS_URL to https://<your-ec2-domain>/api/leads in Vercel environment variables.'
    }));
    return;
  }

  const apiKey = getEnv('EC2_LEADS_API_KEY');

  try {
    const upstream = await fetch(upstreamUrl, {
      method: 'GET',
      headers: {
        ...(apiKey ? { 'X-API-Key': apiKey } : {}),
        'Accept': 'application/json',
      },
    });

    const text = await upstream.text();

    if (!upstream.ok) {
      res.statusCode = 502;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify({
        error: 'Upstream error',
        upstreamStatus: upstream.status,
        upstreamBody: text.slice(0, 2000),
      }));
      return;
    }

    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(text);
  } catch (e) {
    res.statusCode = 502;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify({
      error: 'Failed to reach upstream',
      message: e && e.message ? e.message : String(e),
    }));
  }
};
