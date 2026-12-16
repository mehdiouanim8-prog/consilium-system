# DentaCare Studio — website

Production-ready one-page website. No build step, no third-party scripts, fonts included.

## Make it yours
1. Replace the text in `index.html` (search for "yourdomain.com", the address, phone and hours).
2. Replace `assets/hero.jpg` and `assets/about.jpg` with your own photography (1600x1280 and 1000x1000 recommended).
3. Edit `site.config.js` — set your email and, optionally, a `formEndpoint` that receives the contact form as JSON.
4. Update `robots.txt` and `sitemap.xml` with your domain.

## Deploy (Railway or any Node host)
- Start command: `node server.js` (no install step needed). Set the `PORT` variable if your host does not.
- If your form endpoint is on another origin, set `FORM_ENDPOINT_ORIGIN` to it (for example `https://api.example.com`).
- Point your domain at the service and enable HTTPS (Railway does this automatically).

See `SECURITY.md` for what is already hardened.
