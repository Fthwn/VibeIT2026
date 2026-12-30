(function () {
  const isLocal =
    location.hostname === 'localhost' ||
    location.hostname === '127.0.0.1' ||
    location.protocol === 'file:';
  window.SOFTSMITH_API_URL =
    window.SOFTSMITH_API_URL ||
    (isLocal ? 'http://localhost:3000' : 'https://vibeitbackendagaincek.vercel.app/');
})();
