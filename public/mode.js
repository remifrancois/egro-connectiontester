// Applies the saved Simple / Enhanced mode before first paint (external file: the CSP forbids inline scripts).
try { document.documentElement.dataset.mode = localStorage.getItem('mode') === 'simple' ? 'simple' : 'enhanced'; } catch (e) { /* storage blocked */ }
