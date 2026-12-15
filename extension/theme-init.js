// Apply the saved theme before the popup paints, to avoid a dark/light flash.
(function () {
  var root = document.documentElement;
  var mq = window.matchMedia('(prefers-color-scheme: light)');
  function apply(pref) {
    pref = pref === 'light' || pref === 'dark' ? pref : 'auto';
    root.setAttribute('data-ss-theme-pref', pref);
    root.setAttribute('data-ss-theme', pref === 'auto' ? (mq.matches ? 'light' : 'dark') : pref);
  }
  apply('auto');
  try {
    chrome.storage.sync.get({ theme: 'auto' }, function (s) { apply(s && s.theme); });
    chrome.storage.sync.get({ theme: 'auto' }, function (s) {
      mq.addEventListener('change', function () { apply(root.getAttribute('data-ss-theme-pref')); });
    });
  } catch (e) { /* ignore */ }
})();
