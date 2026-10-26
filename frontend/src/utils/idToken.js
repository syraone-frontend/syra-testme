// Mirrors the backend `_looks_like_id_token`: alphanumerics only, 6-24 long, at least 4 digits.
export function isValidIdToken(value) {
  const token = String(value ?? '').replace(/[^A-Za-z0-9]/g, '')
  if (token.length < 6 || token.length > 24) return false
  return (token.match(/[0-9]/g) || []).length >= 4
}
