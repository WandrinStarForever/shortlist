// link-info: given a video link, returns a suggested title, a thumbnail and the
// resolved link (share links like facebook.com/share/r/... are followed).
// Thumbnails are copied into the public "thumbs" bucket because Facebook and
// Instagram image links expire after a few days.
import { createClient } from 'jsr:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

function decode(s: string) {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

function metaFrom(html: string) {
  return (prop: string) => {
    const tag = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*>`, 'i'));
    if (!tag) return null;
    const c = tag[0].match(/content=["']([^"']*)["']/i);
    return c ? decode(c[1]).trim() : null;
  };
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    // Only signed-in Shortlist users may use this.
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, req.headers.get('apikey') ?? '', {
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
      auth: { persistSession: false },
    });
    const { data: who, error: authErr } = await sb.auth.getUser();
    if (authErr || !who?.user) return json({ error: 'Sign in first' }, 401);

    const { url } = await req.json();
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) return json({ error: 'Not a web link' }, 400);

    let title: string | null = null, description: string | null = null;
    let image: string | null = null, finalUrl = url;

    if (/(^|\.)youtube\.com$|(^|\.)youtu\.be$/.test(u.hostname)) {
      const r = await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(url));
      if (r.ok) { const j = await r.json(); title = j.title ?? null; image = j.thumbnail_url ?? null; }
    } else {
      const r = await fetch(url, {
        redirect: 'follow',
        headers: {
          'User-Agent': 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      });
      finalUrl = r.url || url;
      const html = (await r.text()).slice(0, 600_000);
      const meta = metaFrom(html);
      title = meta('og:title') || meta('twitter:title');
      description = meta('og:description') || meta('description');
      image = meta('og:image') || meta('twitter:image');
      const ogUrl = meta('og:url');
      if (ogUrl && /^https?:/.test(ogUrl)) finalUrl = ogUrl;
    }

    let stored: string | null = null;
    if (image && !/i\.ytimg\.com/.test(image)) {
      try {
        const ir = await fetch(image);
        if (ir.ok) {
          const buf = new Uint8Array(await ir.arrayBuffer());
          const type = ir.headers.get('content-type') || 'image/jpeg';
          if (buf.length < 4_000_000 && type.startsWith('image/')) {
            const ext = type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : 'jpg';
            const path = `${crypto.randomUUID()}.${ext}`;
            const { error } = await sb.storage.from('thumbs').upload(path, buf, { contentType: type });
            if (!error) stored = sb.storage.from('thumbs').getPublicUrl(path).data.publicUrl;
          }
        }
      } catch (_) { /* thumbnail is optional */ }
    }

    return json({ title, description, image: stored || image, finalUrl });
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 400);
  }
});
