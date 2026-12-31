const { validateSocialLinks, sanitizeSocialLinks } = require('../../src/utils/socialUrl');

describe('social link URL validation', () => {
  test('accepts absolute HTTP and HTTPS URLs for known fields', () => {
    expect(validateSocialLinks({
      instagram: 'https://instagram.com/feelingwith',
      facebook: 'https://facebook.com/feelingwith',
      tiktok: 'https://www.tiktok.com/@feelingwith',
      website: 'http://feelingwith.example',
    }).valid).toBe(true);
  });
  test('allows blank fields so an owner can clear a link', () => {
    expect(validateSocialLinks({ instagram: '', facebook: undefined }).valid).toBe(true);
  });
  test.each(['javascript:alert(1)', 'data:text/html,hello', '//evil.example', 'ftp://example.com', 'https://user:pass@example.com'])('rejects unsafe or malformed URL: %s', (url) => {
    expect(validateSocialLinks({ website: url }).valid).toBe(false);
  });
  test('rejects unknown social fields and non-object values', () => {
    expect(validateSocialLinks({ instagram: 'https://instagram.com/a', admin: 'x' }).valid).toBe(false);
    expect(validateSocialLinks([]).valid).toBe(false);
  });
  test('public sanitizer omits invalid legacy values while retaining valid links', () => {
    expect(sanitizeSocialLinks({ instagram: 'javascript:alert(1)', facebook: 'https://facebook.com/feelingwith' })).toEqual({ facebook: 'https://facebook.com/feelingwith' });
  });
  test('rejects overly long values', () => {
    expect(validateSocialLinks({ website: `https://example.com/${'a'.repeat(600)}` }).valid).toBe(false);
  });
});
