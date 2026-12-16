# Monkey Kaisen

Jeu WebXR dans une ville, pour tester la locomotion de [GorillaLocomotion](https://github.com/Another-Axiom/GorillaLocomotion), en plus rapide, dans le navigateur d'un casque VR.

| | VR | Clavier |
|---|---|---|
| Avancer | pousser le sol avec les mains | ZQSD ou flèches |
| Sauter | frapper fort avec les deux mains | Espace |
| Grimper | appuyer sur le mur et tirer vers le bas | face au mur, regarder en haut et avancer |
| Tourner | stick droit | souris (clic pour la capturer) |
| Retour au départ | A / X (X seulement avec le personnage) | R |
| Plier les doigts | gâchette, grip, B / Y | |
| Taper un joueur | donner un vrai coup avec la main | clic (souris capturée) |
| Ramasser un joueur K.O. | grip près de son corps | E |
| Le lancer | bouger la main et relâcher le grip | E |
| Éclair noir (avec le personnage) | A (manette droite) pile quand le poing touche | A pile quand le poing touche |

## Jouer à plusieurs

Sur la place, à droite du départ, il y a un PC. Tape un code (6 lettres ou chiffres au maximum) puis ENTRÉE : tous ceux qui tapent le même code se retrouvent dans le même serveur (8 joueurs au maximum). DELETE efface, QUIT quitte la salle. En VR on tape avec le bout du doigt ; sur ordinateur on vise la touche et on clique.

## Bagarre

Au bout de 5 coups, un joueur tombe K.O. pendant 8 secondes : son corps devient tout mou, il ne contrôle plus ses mains et les autres peuvent le ramasser et le lancer. Tout le monde voit les vies au-dessus de chaque joueur ; seul celui qui tape voit aussi la barre de K.O. de sa victime.

Chacun a 5 vies (les cœurs au-dessus de la main gauche) et en perd une à chaque K.O. Être lancé contre un mur, le sol, un plafond ou une voiture en coûte une de plus, mais on se relève au bout d'une seconde. À zéro, on meurt et on revient au départ avec 5 vies.

Sans nouveau coup pendant 30 secondes, le compteur revient à zéro. Réglages en haut de `bagarre.js` (`HITS_TO_KO`, `KO_TIME`…).

## Personnage : Yuji

Touche OPTION 1 du PC pour l'équiper, encore une fois pour l'enlever. Cheveux roses, uniforme, capuche rouge, et de l'énergie bleue sur les poings en permanence.

L'éclair noir : appuyer sur A pile au moment où le poing touche quelqu'un (0,3 s d'écart au maximum). Il compte pour 2 coups, projette l'adversaire et casse le mur derrière lui. Il faut ensuite attendre 10 s, sauf dans le dos : un coup de poing dans le dos enlève l'attente, et un éclair noir dans le dos n'en donne pas. Le compteur est au-dessus de la main droite. Réglages en haut de `pouvoir.js`.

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
- `pouvoir.js` : poings bleus et éclair noir ; `costume.js` : la tenue du personnage
- `destruction.js` : trous dans les murs, débris, poussière, fissures
- `main.js` : VR, clavier, boucle

En local : `py -m http.server 8123`, puis http://localhost:8123. Sur un casque, la VR exige une adresse en https.

Locomotion portée de GorillaLocomotion, © 2021 Another-Axiom, licence MIT. Projet de fan, sans lien avec Another Axiom ni Gorilla Tag.