import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sw = readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8');

describe('service worker privacy policy', () => {
  it('versiona o cache do 3.6.1 sem incluir dados clínicos', () => {
    expect(sw).toContain("const VERSION = '3.6.1'");
    expect(sw).toContain("['script', 'style', 'font']");
    expect(sw).not.toContain("'image'");
    expect(sw).not.toContain('supabase.co');
  });

  it('mantém a identidade instalada e inicia em Minha rotina', () => {
    const manifest = JSON.parse(readFileSync(new URL('../../public/manifest.webmanifest', import.meta.url), 'utf8'));
    expect(manifest.id).toBe('/dashboard');
    expect(manifest.start_url).toBe('/hoje');
  });

  it('mantém fotos e respostas autenticadas network-only por omissão', () => {
    expect(sw).toContain('images/photos, PDFs, API routes and all authenticated/private data');
    expect(sw).not.toContain('CacheFirst');
  });

  it('possui purge explícito para logout e rollback', () => {
    expect(sw).toContain('PURGE_HUB_CACHES');
    expect(sw).toContain("key.startsWith('hub-giulia-')");
  });
});
