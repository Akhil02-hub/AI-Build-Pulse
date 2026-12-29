/* Apply the saved/system theme before first paint to prevent a flash of the wrong theme.
   External file (not inline) so a strict Content-Security-Policy can drop 'unsafe-inline'. */
(function () {
    try {
        var raw = localStorage.getItem('theme');
        var t = (raw === 'dark' || raw === 'light')
            ? raw
            : (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
        document.documentElement.dataset.theme = t;
    } catch (e) {
        document.documentElement.dataset.theme = 'light';
    }
})();
