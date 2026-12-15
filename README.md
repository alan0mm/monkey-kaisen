# Turbo Gorille

Jeu WebXR jouable dans le navigateur d'un casque VR (Meta Quest, Pico, casques PC). On se déplace uniquement avec les bras, avec la locomotion de [GorillaLocomotion](https://github.com/Another-Axiom/GorillaLocomotion), en plus rapide. But : ramasser les 16 bananes le plus vite possible.

## Commandes

| | VR | Clavier |
|---|---|---|
| Avancer | pousser le sol avec les mains | ZQSD ou flèches |
| Sauter | frapper fort avec les deux mains | Espace |
| Grimper | agripper et tirer vers le bas | face au mur, regarder en haut et avancer |
| Tourner | stick droit | souris |
| Recommencer | A / X | R |
| Changer de vitesse | B / Y | V |

## Vitesses

Réglages dans `SPEEDS`, au milieu de `locomotion.js`.

| | `maxJumpSpeed` | `jumpMultiplier` |
|---|---|---|
| Original | 6.5 | 1.1 |
| Rapide (par défaut) | 10 | 1.5 |
| Turbo | 14 | 1.9 |

## Fichiers

- `locomotion.js` : portage de `Player.cs` et collisions
- `world.js` : la map (`box`, `cylinder`, `boulder`, `tree`, `bridge`) et la position des bananes
- `main.js` : VR, clavier, son, partie
- `index.html` : menu

Aucune compilation. En local : `py -m http.server 8123`, puis http://localhost:8123. Sur un casque, la VR exige une adresse en https, par exemple GitHub Pages.

## Crédits

Locomotion portée de GorillaLocomotion, © 2021 Another-Axiom, licence MIT. Rendu : [Three.js](https://threejs.org). Projet de fan, sans lien avec Another Axiom ni Gorilla Tag.