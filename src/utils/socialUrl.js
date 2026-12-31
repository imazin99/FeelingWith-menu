'use strict';

const SOCIAL_LINK_FIELDS = ['instagram', 'facebook', 'tiktok', 'website'];
const MAX_SOCIAL_URL_LENGTH = 500;

function validateSocialLinks(value) {
  if (value === undefined) return { valid: true };
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { valid: false, field: 'socialLinks', message: 'Social links must be an object.' };
  }

  const unknown = Object.keys(value).filter((key) => !SOCIAL_LINK_FIELDS.includes(key));
  if (unknown.length) {
    return { valid: false, field: 'socialLinks', message: `Unsupported social link field: ${unknown[0]}.` };
  }

  for (const field of SOCIAL_LINK_FIELDS) {
    if (value[field] === undefined || value[field] === null || value[field] === '') continue;
    if (typeof value[field] !== 'string' || value[field].length > MAX_SOCIAL_URL_LENGTH) {
      return { valid: false, field: `socialLinks.${field}`, message: 'Enter a valid HTTP or HTTPS URL (maximum 500 characters).' };
    }
    let parsed;
    try {
      parsed = new URL(value[field].trim());
    } catch {
      return { valid: false, field: `socialLinks.${field}`, message: 'Enter a full URL beginning with https:// or http://.' };
    }
    if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password) {
      return { valid: false, field: `socialLinks.${field}`, message: 'Only safe HTTP or HTTPS links are allowed.' };
    }
  }
  return { valid: true };
}

function sanitizeSocialLinks(value) {
  const safe = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return safe;
  for (const field of SOCIAL_LINK_FIELDS) {
    const candidate = value[field];
    if (typeof candidate === 'string' && candidate.trim() && validateSocialLinks({ [field]: candidate }).valid) {
      safe[field] = candidate.trim();
    }
  }
  return safe;
}

module.exports = { validateSocialLinks, sanitizeSocialLinks, SOCIAL_LINK_FIELDS };
