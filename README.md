# Monkey Kaisen

Jeu WebXR dans une ville, pour tester la locomotion de [GorillaLocomotion](https://github.com/Another-Axiom/GorillaLocomotion), en plus rapide, dans le navigateur d'un casque VR.

| | VR | Clavier |
|---|---|---|
| Avancer | pousser le sol avec les mains | ZQSD ou flèches |
| Sauter | frapper fort avec les deux mains | Espace |
| Grimper | appuyer sur le mur et tirer vers le bas | face au mur, regarder en haut et avancer |
| Tourner | stick droit | souris (clic pour la capturer) |
| Retour au départ | A / X | R |
| Plier les doigts | gâchette, grip, B / Y | |

- `locomotion.js` : portage de `Player.cs` et collisions. La vitesse se règle dans `SPEEDS.rapide` (`maxJumpSpeed`, `jumpMultiplier`).
- `ville.glb` : la ville, faite dans Blender ; `ville-collisions.js` : ses collisions
- `world.js` : charge la ville, ciel, lumière, collisions
- `gorille.js` + `gorille.glb` : le singe, qui suit la tête et les mains
- `main.js` : VR, clavier, boucle

En local : `py -m http.server 8123`, puis http://localhost:8123. Sur un casque, la VR exige une adresse en https.

Locomotion portée de GorillaLocomotion, © 2021 Another-Axiom, licence MIT. Projet de fan, sans lien avec Another Axiom ni Gorilla Tag.