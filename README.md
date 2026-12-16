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
| Taper un joueur | donner un vrai coup avec la main | clic (souris capturée) |
| Ramasser un joueur K.O. | grip près de son corps | E |
| Le lancer | bouger la main et relâcher le grip | E |

## Jouer à plusieurs

Sur la place, à droite du départ, il y a un PC. Tape un code (6 lettres ou chiffres au maximum) puis ENTRÉE : tous ceux qui tapent le même code se retrouvent dans le même serveur (8 joueurs au maximum). DELETE efface, QUIT quitte la salle. En VR on tape avec le bout du doigt ; sur ordinateur on vise la touche et on clique.

## Bagarre

Au bout de 5 coups, un joueur tombe K.O. pendant 8 secondes : son corps devient tout mou, il ne contrôle plus ses mains et les autres peuvent le ramasser et le lancer. Tout le monde voit les vies au-dessus de chaque joueur ; seul celui qui tape voit aussi la barre de K.O. de sa victime.

Chacun a 5 vies (les cœurs au-dessus de la main gauche) et en perd une à chaque K.O. Être lancé contre un mur, le sol, un plafond ou une voiture en coûte une de plus, mais on se relève au bout d'une seconde. À zéro, on meurt et on revient au départ avec 5 vies.

Sans nouveau coup pendant 30 secondes, le compteur revient à zéro. Réglages en haut de `bagarre.js` (`HITS_TO_KO`, `KO_TIME`…).

## Destruction

Un joueur qui percute un mur assez vite y laisse un vrai trou : lancé, porté et cogné contre le mur, ou tapé alors qu'il est juste devant. Plus le choc est fort, plus le trou est grand, et on peut passer au travers des murs fins. Les sols se fissurent mais ne se percent pas ; arbres, poteaux, voitures et PC restent entiers. Toute la salle voit les mêmes trous, même ceux qui arrivent après ; au-delà de 60, les plus vieux se réparent. Changer de salle remet la ville à neuf. Réglages en haut de `destruction.js` (taille, durée des débris) et de `ragdoll.js` (`CRASH_SPEED`).

## Fichiers

- `locomotion.js` : portage de `Player.cs` et collisions. La vitesse se règle dans `SPEEDS.rapide` (`maxJumpSpeed`, `jumpMultiplier`).
- `ville.glb` : la ville, faite dans Blender ; `ville-collisions.js` : ses collisions
- `voitures.js` : les voitures qui roulent, les mêmes pour toute la salle
- `affichage.js` : barre de K.O., vies, message de mort
- `world.js` : charge la ville, ciel, lumière, collisions
- `gorille.js` + `gorille.glb` : le singe, qui suit la tête et les mains
- `pc.js` + `clavier.glb` : le PC de la place et son clavier
- `joueurs.js` + `net.js` : le multijoueur avec [PeerJS](https://peerjs.com)
- `bagarre.js` : coups, K.O., ramassage ; `ragdoll.js` : le corps tout mou
- `destruction.js` : trous dans les murs, débris, poussière, fissures
- `main.js` : VR, clavier, boucle

En local : `py -m http.server 8123`, puis http://localhost:8123. Sur un casque, la VR exige une adresse en https.

Locomotion portée de GorillaLocomotion, © 2021 Another-Axiom, licence MIT. Projet de fan, sans lien avec Another Axiom ni Gorilla Tag.