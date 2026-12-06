// Playwright serializes this function into the browser. The JWT is an unsigned test fixture.
function setOperatorSession() {
  const user = { id: '00000000-0000-4000-8000-000000000001', email: 'operator@example.invalid' };
  const expires = Math.floor(Date.now() / 1000) + 3600;
  const encode = value => btoa(JSON.stringify(value)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
  const token = [encode({ alg: 'HS256', typ: 'JWT' }), encode({ sub: user.id, role: 'authenticated', exp: expires }), 'fixture'].join('.');
  localStorage.setItem('sb-bydbweyercozwdxcbase-auth-token', JSON.stringify({
    access_token: token, refresh_token: 'fixture', token_type: 'bearer', expires_at: expires, user,
  }));
}
module.exports = { setOperatorSession };
