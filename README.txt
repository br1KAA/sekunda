SEKUNDA — YouTube verzija

Sadržaj:
- index.html
- api/youtube-search.js

Muzička baza je proširena i razvrstana po žanrovima:
Hitovi, Narodna, Starogradske, Pop-folk, Pop, Rok, Rep/trep.
Kategorije su uređivački izbori; izvođači koji rade više stilova mogu se pojaviti u više kategorija.

Klasični režim nasumično pretražuje 8 izvođača po učitavanju.
Ovo je namerno ograničenje zbog YouTube Data API kvote (search.list troši 100 jedinica po upitu).

Vercel:
1. Otpremi oba fajla u isti projekat (api folder mora biti u root-u, pored index.html).
2. U Vercel Environment Variables proveri YOUTUBE_API_KEY za Production.
3. Redeploy.

API ključ se koristi samo na serveru i ne nalazi se u HTML-u.
YouTube reprodukcija koristi zvanični YouTube IFrame Player API.
