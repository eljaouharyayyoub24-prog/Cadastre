# Cadastre mobile : prototype

Application web installable sur iPhone (PWA) pour naviguer sur les titres fonciers, réquisitions et DA, sur imagerie satellite, avec le GPS et les coordonnées Lambert Maroc.

## Contenu

| Fichier | Rôle |
|---|---|
| index.html | Interface (carte, recherche, fiches, réglages) |
| app.js | Logique : import GeoJSON, recherche, GPS, mesure, calculs |
| lambert.js | Conversion WGS84 ↔ Merchich / Lambert Nord (26191) et Sud (26192) |
| sw.js | Fonctionnement hors connexion et cache des tuiles déjà consultées |
| manifest.webmanifest, icon-*.png | Installation sur l'écran d'accueil |

## Fonctions

- Fond satellite (Esri World Imagery), satellite avec noms, plan OSM, ou URL XYZ personnalisée (orthophoto, serveur interne).
- Import d'un ou plusieurs fichiers GeoJSON exportés de QGIS, en EPSG:4326, 26191 ou 26192 (détection automatique).
- Reconnaissance des champs nature / numéro / indice / complément. À défaut, l'application cherche un libellé du type « T58456/10 » dans les attributs.
- Recherche : `58456`, `58456/10`, `T58456/10`, `R 1234`, filtres Titres / Réquisitions / DA.
- Fiche parcelle : contenance graphique (ha a ca), périmètre, sommets en X/Y Lambert avec longueurs des côtés, attributs, itinéraire vers Plans ou Google Maps, copie des sommets.
- Toucher la carte : coordonnées Lambert et WGS84 du point et parcelle qui le contient.
- GPS : position, précision, parcelle dans laquelle on se trouve, mode suivi.
- Mesure de distances et de surfaces (planes, en Lambert).
- Calage ΔX / ΔY pour aligner les parcelles sur l'image localement.
- Données conservées sur le téléphone (IndexedDB). Rien n'est envoyé sur un serveur.

## Mise en ligne (HTTPS obligatoire pour le GPS)

Le GPS et l'installation sur iPhone exigent une adresse en **https**. Options :

1. **Serveur interne de l'Agence** en HTTPS : copier les 8 fichiers dans un dossier publié. C'est la solution à privilégier.
2. **GitHub Pages** (gratuit) : créer un dépôt, déposer les fichiers, puis Settings → Pages → branche `main`. L'adresse sera `https://<compte>.github.io/<depot>/`. Le dépôt ne contient que le code, aucune donnée cadastrale.
3. Netlify Drop, Cloudflare Pages ou un équivalent : glisser le dossier.

## Installation sur l'iPhone

1. Ouvrir l'adresse dans **Safari**.
2. Bouton Partager → **Sur l'écran d'accueil**.
3. Lancer l'application depuis l'icône. Au premier appui sur le bouton GPS, autoriser la localisation.

## Préparer les données dans QGIS

1. Clic droit sur la couche `titre` → Exporter → Sauvegarder les entités sous…
2. Format **GeoJSON**, SCR **EPSG:4326** (ou garder EPSG:26191).
3. Garder les champs utiles (nature, numéro, indice, complément). Supprimer les données personnelles inutiles.
4. Limiter à la zone de travail (« Exporter uniquement les entités sélectionnées ») pour garder un fichier léger.
5. Envoyer le fichier sur l'iPhone (AirDrop, Fichiers), puis Menu ☰ → Choisir un fichier.

Si vous exportez une couche par nature (T.geojson, R.geojson, DA.geojson), le nom du fichier sert à reconnaître la nature lorsque le champ manque. Cochez « Ajouter aux parcelles déjà chargées » pour importer les fichiers les uns après les autres.

## Limites à connaître

- **Datum** : Merchich → WGS84 par translation (31, 146, 47 m), ce qui laisse un écart de quelques mètres. Le calage ΔX/ΔY corrige l'affichage localement.
- **Contenances et coordonnées** : elles sont calculées sur les polygones et restent indicatives. Elles ne remplacent ni la contenance du titre ni les coordonnées des PV de bornage.
- **Numérotation des sommets** (S1…Sn) : c'est l'ordre géométrique du polygone, pas la désignation des bornes.
- **GPS du téléphone** : précision de 3 à 10 m environ. Ce n'est pas un levé GNSS.
- **Hors connexion** : l'application et les tuiles **déjà affichées** restent disponibles (jusqu'à environ 6 000 tuiles). Parcourez la zone en ligne avant de partir sur le terrain.
- **Imagerie Esri** : à utiliser dans le respect des conditions d'Esri. Pour un usage officiel, préférez l'orthophoto de l'Agence avec une URL XYZ personnalisée.
- **Confidentialité** : faites valider par votre hiérarchie l'usage des données cadastrales sur appareil mobile.

## Évolutions possibles

- Lecture directe d'un GeoPackage ou d'un shapefile.
- Préchargement d'une zone de tuiles pour le hors-connexion, si la licence le permet.
- Saisie de notes et photos de terrain par parcelle, avec export.
- Version native iOS (Swift / MapKit) une fois le besoin validé.
