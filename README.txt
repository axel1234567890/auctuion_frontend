Site Enchères — Assets graphiques
==================================

Contenu :

templates/
  auctions.html           → Page active servie à /auctions
  auctions_preprod.html   → Variante preprod (référencée par auctions.html)
  auctions_backup.html    → Ancienne version conservée en backup

static/css/
  auctions.css            → Ancien CSS (non utilisé par la page active)
  auctions_preprod.css    → CSS actuel de la page enchères

static/js/
  auctions_page.js        → Ancien JS
  auctions_preprod.js     → JS actuel de la page enchères

static/
  auction_manifest.json   → Manifest PWA
  auction_sw.js           → Service worker (offline / cache)

Chemins d'origine dans le repo : /opt/banabot/dashboard/{templates,static}/
