(function () {
  try {
    var theme = window.localStorage.getItem('orvynd-color-scheme');
    if (theme === 'dark' || theme === 'light') {
      document.documentElement.setAttribute('data-theme', theme);
    }
  } catch (error) {
    // Storage can be unavailable in hardened/privacy contexts; dark remains the default.
    void error;
  }
})();
