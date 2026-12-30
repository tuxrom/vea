// Chargé avant l'affichage pour éviter un éclair clair au démarrage.
try { const t = localStorage.getItem('vea.theme'); if (t) document.documentElement.dataset.theme = t; } catch { /* stockage désactivé */ }
