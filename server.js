// server.js
require('dotenv').config();
const express = require('express');
const path = require('path');
const bodyParser = require('body-parser');
const pool = require('./lib/db');
const cors = require('cors');
const morgan = require('morgan');
const { customAlphabet } = require('nanoid');

const app = express();
const PORT = process.env.PORT || 3000;
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;

app.use(morgan('dev'));
app.use(cors());
app.use(bodyParser.json());
app.use(express.static(path.join(__dirname, 'public')));

const CODE_RE = /^[A-Za-z0-9]{6,8}$/;
const nano = customAlphabet('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789', 6);

// Healthcheck
app.get('/healthz', (req, res) => {
  res.json({ ok: true, version: '1.0', uptime_seconds: process.uptime() });
});

// Create link
app.post('/api/links', async (req, res) => {
  try {
    const { url, code } = req.body || {};
    if (!url || typeof url !== 'string') return res.status(400).json({ error: 'Invalid URL' });
    try { new URL(url); } catch (e) { return res.status(400).json({ error: 'Invalid URL format' }); }

    let finalCode = (code && String(code).trim()) || '';
    if (finalCode) {
      if (!CODE_RE.test(finalCode)) return res.status(400).json({ error: 'Code must match [A-Za-z0-9]{6,8}' });
      const exists = await pool.query('SELECT 1 FROM links WHERE code=$1', [finalCode]);
      if (exists.rowCount > 0) return res.status(409).json({ error: 'Code already exists' });
    } else {
      let attempts = 0;
      while (attempts < 6) {
        const c = nano();
        const r = await pool.query('SELECT 1 FROM links WHERE code=$1', [c]);
        if (r.rowCount === 0) { finalCode = c; break; }
        attempts++;
      }
      if (!finalCode) {
        finalCode = require('crypto').randomBytes(6).toString('base64').replace(/[^A-Za-z0-9]/g,'').slice(0,8);
      }
    }

    await pool.query('INSERT INTO links(code, url) VALUES ($1, $2)', [finalCode, url]);
    return res.status(201).json({ code: finalCode, url });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Server error' });
  }
});

// List links
app.get('/api/links', async (req, res) => {
  try {
    const { q } = req.query;
    if (q) {
      const results = await pool.query(
        `SELECT code, url, clicks, last_clicked, created_at FROM links WHERE lower(url) LIKE $1 OR lower(code) LIKE $1 ORDER BY created_at DESC`,
        [`%${q.toLowerCase()}%`]
      );
      return res.json(results.rows);
    }
    const results = await pool.query('SELECT code, url, clicks, last_clicked, created_at FROM links ORDER BY created_at DESC');
    return res.json(results.rows);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Server error' });
  }
});

// Get single link stats
app.get('/api/links/:code', async (req, res) => {
  try {
    const { code } = req.params;
    const r = await pool.query('SELECT code, url, clicks, last_clicked, created_at FROM links WHERE code=$1', [code]);
    if (r.rowCount === 0) return res.status(404).json({ error: 'Not found' });
    return res.json(r.rows[0]);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Server error' });
  }
});

// Delete link
app.delete('/api/links/:code', async (req, res) => {
  try {
    const { code } = req.params;
    const r = await pool.query('DELETE FROM links WHERE code=$1 RETURNING code', [code]);
    if (r.rowCount === 0) return res.status(404).json({ error: 'Not found' });
    return res.status(204).end();
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Server error' });
  }
});

// Serve stats page UI
app.get('/code/:code', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'code.html'));
});

// Redirect route (/:code) - 302 and update clicks
app.get('/:code', async (req, res, next) => {
  const code = req.params.code;
  if (!CODE_RE.test(code)) return next();
  try {
    const r = await pool.query('SELECT url FROM links WHERE code=$1', [code]);
    if (r.rowCount === 0) return res.status(404).send('<h1>404 Not Found</h1>');
    const url = r.rows[0].url;
    await pool.query('UPDATE links SET clicks = clicks + 1, last_clicked = now() WHERE code=$1', [code]);
    return res.redirect(302, url);
  } catch (err) {
    console.error(err);
    return res.status(500).send('Server error');
  }
});

// Fallback 404
app.use((req, res) => {
  res.status(404).send('Not found');
});

app.listen(PORT, () => {
  console.log(`Server listening on http://localhost:${PORT} (BASE_URL=${BASE_URL})`);
});
