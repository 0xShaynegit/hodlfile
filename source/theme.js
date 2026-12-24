// Runs before the page draws, so the saved light or dark choice never flashes.
document.documentElement.dataset.theme = localStorage.getItem('portfolio-theme')
  || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
