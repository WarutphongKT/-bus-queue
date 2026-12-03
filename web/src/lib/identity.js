const TOKEN_KEY = 'bq_token';
const NAME_KEY = 'bq_name';

function fallbackId() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function getToken() {
  let token = localStorage.getItem(TOKEN_KEY);
  if (!token) {
    token = typeof crypto?.randomUUID === 'function' ? crypto.randomUUID() : fallbackId();
    localStorage.setItem(TOKEN_KEY, token);
  }
  return token;
}

export function getName() {
  return localStorage.getItem(NAME_KEY) || '';
}

export function setName(name) {
  localStorage.setItem(NAME_KEY, name);
}

export function clearName() {
  localStorage.removeItem(NAME_KEY);
}

export const token = getToken();
