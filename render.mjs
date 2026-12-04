import puppeteer from 'puppeteer';
import { createServer } from 'http';
import { readFile, copyFile } from 'fs/promises';
import { extname, join, normalize } from 'path';

const ROOT = process.cwd();
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css':  'text/css; charset=utf-8',
  '.js':   'text/javascript; charset=utf-8',
  '.ttf':  'font/ttf',
  '.otf':  'font/otf',
  '.woff': 'font/woff',
  '.woff2':'font/woff2',
  '.jpg':  'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png':  'image/png',
  '.svg':  'image/svg+xml',
};

// Minimal static file server rooted at the repo, so Puppeteer can resolve the
// relative font/photo paths in cv.html the same way a browser would.
const server = createServer(async (req, res) => {
  // Strip query string and prevent path traversal outside ROOT.
  const urlPath = decodeURIComponent(req.url.split('?')[0]);
  const filePath = normalize(join(ROOT, urlPath === '/' ? '/cv.html' : urlPath));
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  try {
    const body = await readFile(filePath);
    res.writeHead(200, { 'Content-Type': MIME[extname(filePath)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404).end('Not found');
  }
});

// Listen on an ephemeral port to avoid clashing with anything already running.
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();

const browser = await puppeteer.launch({
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  headless: true,
});

try {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${port}/cv.html`, { waitUntil: 'networkidle0', timeout: 30000 });
  await page.evaluateHandle('document.fonts.ready');
  await new Promise(r => setTimeout(r, 2000));

  // Paint decorative text (.deco: prompts, hashes, icons) as images, so the PDF
  // text layer holds only real content and resume parsers read it cleanly.
  await page.evaluate(() => {
    const SCALE = 6;
    const pad = 6; // icon glyphs overflow their advance width
    for (const el of document.querySelectorAll('.deco')) {
      const text = el.textContent;
      const { width, height } = el.getBoundingClientRect();
      if (!text.trim() || !width) continue;
      const cs = getComputedStyle(el);
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      canvas.width = Math.ceil((width + pad) * SCALE);
      canvas.height = Math.ceil((height + pad) * SCALE);
      ctx.scale(SCALE, SCALE);
      ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      ctx.fillStyle = cs.color;
      const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down } = ctx.measureText(text);
      ctx.fillText(text, 0, pad / 2 + (height - up - down) / 2 + up);
      canvas.style.cssText = `position:absolute;left:0;top:${-pad / 2}px;width:${width + pad}px;height:${height + pad}px;max-width:none;visibility:visible`;
      el.style.position = 'relative';
      el.style.visibility = 'hidden';
      el.append(canvas);
    }
  });

  await page.pdf({
    path: './cv.pdf',
    format: 'A4',
    printBackground: true,
    margin: { top: 0, bottom: 0, left: 0, right: 0 },
    preferCSSPageSize: true,
  });
} finally {
  await browser.close();
  server.close();
}

// Update .raw as a copy of cv.html
await copyFile('./cv.html', './cv.raw');

console.log('PDF rendered and cv.raw updated successfully');
