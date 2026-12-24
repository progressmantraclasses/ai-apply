import { LIVE_WEB_ORIGIN, allowedWebOrigins } from '../src/common/cors-origins';

describe('allowedWebOrigins', () => {
  it('allows the live web app even when CORS_ORIGIN still lists an old domain', () => {
    expect(allowedWebOrigins('https://old.example.com')).toEqual(['https://old.example.com', LIVE_WEB_ORIGIN]);
  });

  it('trims spaces and trailing slashes and removes duplicates', () => {
    expect(allowedWebOrigins(` ${LIVE_WEB_ORIGIN}/ , https://admin.example.com/`)).toEqual([LIVE_WEB_ORIGIN, 'https://admin.example.com']);
  });

  it('adds local ports only when CORS_ORIGIN is not set', () => {
    expect(allowedWebOrigins('')).toContain('http://localhost:3000');
    expect(allowedWebOrigins('https://old.example.com')).not.toContain('http://localhost:3000');
  });
});
