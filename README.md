# Monkey Kaisen

Jeu WebXR dans une ville, pour tester la locomotion de [GorillaLocomotion](https://github.com/Another-Axiom/GorillaLocomotion), en plus rapide, dans le navigateur d'un casque VR.

| | VR | Clavier |
|---|---|---|
| Avancer | pousser le sol avec les mains | ZQSD ou flèches |
| Sauter | frapper fort avec les deux mains | Espace |
| Grimper | appuyer sur le mur et tirer vers le bas | face au mur, regarder en haut et avancer |
| Tourner | stick droit | souris (clic pour la capturer) |
| Retour au départ | plus de bouton (à la mort, ou en tombant de la ville) | plus de touche |
| Plier les doigts | gâchette, grip, B / Y | |
| Taper un joueur | donner un vrai coup avec la main | clic (souris capturée) |
| Ramasser un joueur K.O. | grip près de son corps | E |
| Le lancer | bouger la main et relâcher le grip | E |
| Éclair noir (Yuji) | A (manette droite) pile quand le poing touche | A pile quand le poing touche |
| Télékinésie (Mob) | viser, A ; garder A pour tenir, lâcher pour lancer | viser à la souris, A ; garder A, lâcher pour lancer |
| Attirer au lieu de pousser (Mob) | ramener la main vers soi en appuyant | reculer (S) en appuyant |

## Jouer à plusieurs

Sur la place, à droite du départ, il y a un PC. Tape un code (6 lettres ou chiffres au maximum) puis ENTRÉE : tous ceux qui tapent le même code se retrouvent dans le même serveur (8 joueurs au maximum). DELETE efface, QUIT quitte la salle. En VR on tape avec le bout du doigt ; sur ordinateur on vise la touche et on clique.

## Personnages

Au PC, OPTION 1 ouvre le menu des personnages : les flèches ◀ ▶ pour choisir (Mob, Yuji, Maki, Hakari), ENTRÉE pour l'équiper ou l'enlever. Un seul à la fois.

## Personnage : Hakari

- Les portes (attente 12 s, affichée au-dessus de la main gauche) : claquer des mains devant soi. Deux portes de train sortent du sol de chaque côté de l'adversaire visé et se referment sur lui : 2 coups s'il est encore entre elles. Au clavier : A.
- La boule (attente 4 s, au-dessus de la main droite) : prendre une bille sur la hanche gauche ou droite (grip), puis un coup sec du poignet de cette main la lance, toujours à l'horizontale : 1 coup. Lâcher le grip sans lancer la remet. Au clavier : F.

## Personnage : Maki

Plus rapide que les autres. Cheveux vert foncé en queue de cheval, lunettes.
- Le sabre (attente 10 s, au-dessus de la main droite) : rangé sur une hanche. En VR, grip près de la hanche pour le prendre ; lâcher le grip le range sur la hanche la plus proche. Planter quelqu'un (un coup vers la pointe) : 1 coup, jamais de K.O. ; il reste collé au sabre là où il a été planté, sans pouvoir rien faire, pendant 10 s, jusqu'à ce que quelqu'un le tape (il est propulsé), que Maki range son sabre, ou le jette d'un coup de sabre rapide dans le vide. Au clavier : G pour le sortir ou le ranger, clic pour planter, clic encore pour le jeter.
- La téléportation (attente 5 s, au-dessus de la main gauche) : A, puis un coup de la main droite, poing fermé, dans le vide. On part là où on regarde ; joueurs, voitures et arbres sur le chemin sont frappés et poussés. Au clavier : A.

## Chat vocal

On entend les autres joueurs de la salle depuis leur singe, plus fort de près. Au lancement, si le micro n'est pas encore autorisé, un bouton « Activer le chat vocal » apparaît (et un message en VR). La touche MICRO du PC allume le micro, puis le coupe ou le remet. Un haut-parleur vert s'affiche au-dessus de celui qui parle. On entend les autres même sans micro.

## Bagarre

Au bout de 5 coups, un joueur tombe K.O. pendant 8 secondes : son corps devient tout mou, il ne contrôle plus ses mains et les autres peuvent le ramasser et le lancer. Tout le monde voit les vies au-dessus de chaque joueur ; seul celui qui tape voit aussi la barre de K.O. de sa victime.

Chacun a 5 vies (les cœurs au-dessus de la main gauche) et en perd une à chaque K.O. Être lancé contre un mur, le sol, un plafond ou une voiture en coûte une de plus, mais on se relève au bout d'une seconde. À zéro, on meurt et on revient au départ avec 5 vies.

Sans nouveau coup pendant 30 secondes, le compteur revient à zéro. Réglages en haut de `bagarre.js` (`HITS_TO_KO`, `KO_TIME`…).

## Personnage : Yuji

À choisir dans le menu OPTION 1 du PC. Cheveux roses, uniforme, capuche rouge, et de l'énergie bleue sur les poings en permanence.

L'éclair noir : appuyer sur A pile au moment où le poing touche quelqu'un (0,3 s d'écart au maximum). Il compte pour 2 coups, projette l'adversaire et casse le mur derrière lui. Il faut ensuite attendre 10 s, sauf dans le dos : un coup de poing dans le dos enlève l'attente, et un éclair noir dans le dos n'en donne pas. Le compteur est au-dessus de la main droite. Réglages en haut de `pouvoir.js`.

## Personnage : Mob

À choisir dans le menu OPTION 1 du PC. Cheveux noirs au bol, uniforme noir.

La télékinésie, une seule compétence avec 25 s d'attente, sur A :
- visée sur un joueur, main poussée en avant : il est projeté (et casse le mur qu'il percute) ;
- visée sur un joueur, main ramenée vers soi : il est attiré et tenu en l'air devant soi ; lâcher A le lance ;
- visée sur une voiture ou un arbre : on la soulève ; lâcher A la lance, avec l'élan de la main. Elle casse les murs, puis revient à sa place au bout de 20 s.
Une aura violette entoure la main et ce qui est tenu. Tout le monde voit les mêmes objets bouger.

Se faire écraser par une voiture (qui roule ou qui est lancée) compte pour 2 coups. Réglages en haut de `telekinesie.js`.

## Destruction

Un joueur qui percute un mur assez vite y laisse un vrai trou : lancé, porté et cogné contre le mur, ou tapé alors qu'il est juste devant. Plus le choc est fort, plus le trou est grand, et on peut passer au travers. Les murs, les vitres et les clôtures se coupent en blocs carrés, qui tombent en cubes de la même couleur. Les sols se fissurent mais ne se percent pas ; arbres, poteaux, voitures et PC restent entiers. Toute la salle voit les mêmes trous, même ceux qui arrivent après ; au-delà de 60, les plus vieux se réparent. Changer de salle remet la ville à neuf. Réglages en haut de `destruction.js` (taille, durée des débris) et de `ragdoll.js` (`CRASH_SPEED`).

## Fichiers

- `locomotion.js` : portage de `Player.cs` et collisions. La vitesse se règle dans `SPEEDS.rapide` (`maxJumpSpeed`, `jumpMultiplier`).
- `ville-blocs.js` : la ville « Monkey Kaizen 2 », faite dans Blender, sous forme de blocs ; `ville.js` : son dessin, et la découpe des blocs
- `voitures.js` : les voitures qui roulent, les mêmes pour toute la salle
- `affichage.js` : barre de K.O., vies, message de mort
- `world.js` : charge la ville, ciel, lumière, collisions
- `gorille.js` + `gorille.glb` : le singe, qui suit la tête et les mains
- `pc.js` + `clavier.glb` : le PC de la place et son clavier
- `voix.js` : le chat vocal
- `hakari.js` : le personnage Hakari (portes et boule)
- `maki.js` : le personnage Maki (sabre et téléportation)
- `joueurs.js` + `net.js` : le multijoueur avec [PeerJS](https://peerjs.com)
- `bagarre.js` : coups, K.O., ramassage ; `ragdoll.js` : le corps tout mou
- `telekinesie.js` : la télékinésie, les arbres qui bougent, les dégâts des voitures
- `pouvoir.js` : poings bleus et éclair noir ; `costume.js` : les tenues des personnages
- `destruction.js` : trous carrés dans les murs, cubes qui tombent, poussière, fissures
- `main.js` : VR, clavier, boucle

En local : `py -m http.server 8123`, puis http://localhost:8123. Sur un casque, la VR exige une adresse en https.

Locomotion portée de GorillaLocomotion, © 2021 Another-Axiom, licence MIT. Projet de fan, sans lien avec Another Axiom ni Gorilla Tag.