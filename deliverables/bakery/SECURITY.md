# Security notes

- Strict Content-Security-Policy (no inline scripts or styles, no third-party hosts), clickjacking protection, MIME sniffing protection, HSTS and a restrictive Permissions-Policy are sent by `server.js`.
- Only `index.html`, `robots.txt`, `sitemap.xml`, `site.config.js` and files under `assets/` are served. Path traversal is rejected.
- No cookies, no tracking, no third-party requests. Fonts are self-hosted.
- The contact form validates input in the browser and has a honeypot field. Always validate again on whatever backend receives it.
- Keep Node.js updated and serve only over HTTPS.
