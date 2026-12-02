# TradeDesk — guide d'utilisation

## En un coup d'œil

Ouvrez TradeDesk : l'écran **Ce qui manque** donne une ligne par contrat (ou par lot) : ce qui manque, chez
qui, depuis quand, et un bouton. Par exemple : « BL pas envoyé, Fournisseur, 5 jours, **Relancer** ».

- En rouge : le délai est dépassé. En orange : une date limite dans les deux jours ouvrés.
- Les filtres **Moi, Fournisseur, Client, Transitaire, Banque** montrent ce que chacun doit faire.
- **Relancer** ouvre le message déjà écrit (e-mail ou WhatsApp) : c'est vous qui l'envoyez. La ligne reste, avec
  « relancé aujourd'hui », jusqu'à ce que ça arrive.
- **Vérifier** ouvre un document reçu. **Préparer** : c'est à vous de faire quelque chose.
- Le menu **…** : *Reçu autrement* (par WhatsApp, en main propre : cochez ce que vous avez reçu),
  *Me le rappeler le…*, *Plus nécessaire*.
- Cliquez sur la ligne pour ouvrir le contrat au bon endroit.

Le menu de gauche : **Ce qui manque, Contrats, Documents reçus, Navires, Partenaires**. Tout le reste est dans
**Plus** (Argent, Prix, Stock, Frais, Relances). Un écran qui n'est plus dans le menu se trouve avec la recherche
(tapez « réservations », « expéditions »…).

Chaque contrat a sept étapes indépendantes : **Contrat, Réservation, Expédition, Docs provisoires,
Approbation, Docs définitifs, Paiement**.
Vert = terminé · bleu = en cours · orange = en attente · rouge = à traiter · gris = sans objet.

## Le travail quotidien

1. Commencez par **Ce qui manque**, de haut en bas : le plus pressé est en premier. Les messages sont écrits en
   français ou en anglais selon le contact. TradeDesk n'envoie pas ces messages lui-même.
2. Les lignes se ferment **toutes seules** : quand le booking est confirmé ou le document enregistré, la ligne
   passe à l'étape suivante (« Documents reçus, à envoyer au client »).
3. **Ajouter un document** (*Documents reçus*) : glissez un PDF, une photo, un fichier Word ou Excel,
   ou un e-mail enregistré (.eml). Vous pouvez aussi coller le texte d'un e-mail ou d'un message WhatsApp.
   TradeDesk reconnaît le document, retrouve l'affaire et vous propose les mises à jour.
4. **Vérifier** : à gauche le document, à droite ce qui a été lu, avec l'extrait du document pour chaque
   valeur. Les lignes rouges contredisent ce qui est déjà enregistré. Cochez ce qui est juste et cliquez
   **Approuver la sélection**. Rien n'est enregistré avant votre approbation.
   Si le document pourrait appartenir à deux affaires, TradeDesk vous demande de choisir : il ne devine pas.

## Une affaire

*Toutes les affaires* → cliquez sur la référence. Onglets : Vue d'ensemble (à faire, argent),
Contrats (versions, signatures, générateur de contrat), Réservation, Expéditions (conteneurs, carte),
Documents (liste des documents requis, versions, approbations, contrôle de cohérence entre documents),
Paiements, Échanges, Tâches, Historique (qui a changé quoi, et quand).

Un document déjà envoyé n'est jamais écrasé : une version corrigée devient la version 2. Une
approbation du client s'enregistre seulement quand elle est explicite, et sur la version approuvée.

## Suivi des navires

*Suivi des navires* montre où se trouvent vos marchandises, d'après le calendrier (route estimée, ETA,
retards). Pour voir la position réelle d'un navire, saisissez son numéro IMO (sur la confirmation de
réservation ou le connaissement) puis **Afficher la position AIS en direct** (carte VesselFinder).

## Argent

Les montants restent dans leur devise. Pour un total dans une autre devise, enregistrez le taux dans
*Paramètres → Taux de change*, avec sa source. Un coût inconnu n'est jamais compté comme zéro : il est
signalé.

## Intelligence artificielle (facultatif)

*Paramètres → IA et consommation* : collez votre clé Anthropic et cochez l'autorisation d'envoi.
La clé n'est gardée que tant que l'onglet reste ouvert. Un budget mensuel limite les dépenses.
Sans clé, TradeDesk lit déjà le texte des PDF et des e-mails ; la clé sert surtout aux documents scannés.

## Démonstration et données réelles

Le site s'ouvre en **mode démonstration** (sociétés et montants fictifs). Pour vos vraies affaires :
*Paramètres → Espace et données → Démarrer mon propre espace*. La démo reste à part.
Vos données restent dans ce navigateur : **téléchargez une sauvegarde régulièrement** (même écran).

## Nouveautés (version 0.5)

- **Ce qui manque** remplace l'écran d'accueil. Les prix, la carte, les lignes bancaires et les frais sont dans leurs
  rubriques.
- **Menu court** : cinq entrées, puis **Plus** et **Paramètres**. Un seul chiffre rouge : le nombre de lignes de
  l'écran « Ce qui manque ».
- « Affaires » s'appelle maintenant **Contrats**.
- Cliquer **Fait** sur une relance veut dire « j'ai relancé » : elle revient tant que le document, l'accord ou le
  paiement n'est pas arrivé.

## Nouveautés (version 0.2)

- **Sept rubriques** dans la barre de gauche : Aujourd'hui, Affaires, Documents, Navires, Partenaires,
  Rapports, Paramètres. Les anciens écrans (contrats, réservations, relances, calendrier…) sont des
  onglets en haut de chaque rubrique.
- **Le rail du voyage** : chaque affaire est une route de sept escales (contrat → paiement). Une escale
  rouge demande votre attention ; cliquez-la sur la page de l'affaire pour ouvrir le bon onglet.
- **Gmail et Google Drive de Gaetan** : *Paramètres → Connexions → Google* (guide :
  `docs/GOOGLE_SETUP.fr.md`). Ensuite *Documents → Importer mes e-mails* ; les documents approuvés sont
  rangés dans le dossier de l'affaire sur Drive, et les affaires sont enregistrées dans un classeur
  Google Sheets que vous pouvez ouvrir.
- **Affaire depuis un message** : *Affaires → Depuis un message*, collez le récapitulatif WhatsApp.
- **Importer un tableur** : *Affaires → Importer un tableur* (votre fichier n'est jamais modifié).
- **Sur le téléphone** : menu *Plus → Installer TradeDesk* ; glissez une relance vers la gauche pour la
  marquer faite ; *Documents → Photographier un document*.

## Nouveautés (version 0.3)

- **Nouveau look** : fond clair et texte bien lisible ; thème sombre, si vous le préférez, avec le bouton lune en haut à droite.
- **Photos des partenaires** : sur la page d'un client ou d'un fournisseur, touchez l'appareil photo
  sur son logo (ou sur un contact) et choisissez une image. Elle apparaît partout dans l'application.
- **WhatsApp** : toucher un numéro ouvre WhatsApp. Dans « Préparer une relance », le bouton
  **Envoyer par WhatsApp** ouvre la conversation avec le message prêt : c'est vous qui l'envoyez.
- **Marché → Cotations** : enregistrez chaque prix reçu (offre d'un fournisseur, prix d'un client,
  taux de fret). **Depuis un message** : collez le message WhatsApp, TradeDesk remplit la fiche (il
  comprend « 15e le kilo »). Le graphique montre l'évolution par partenaire ; « Acceptée : créer
  l'affaire » crée l'affaire en un geste.
- **Marché → Prix de référence** : les taux de change du jour (mis à jour chaque jour), les prix de
  référence que vous suivez, et les prix planchers officiels 2026 à ajouter en un clic.
- **Marché → Positions** : ce que vous avez acheté et vendu par mois d'embarquement, et sa valeur au
  dernier prix de référence (indicatif).
- **Stock** : vos lots en entrepôt (sacs, poids, KOR, grainage, humidité), le rapport du magasinier
  comparé à vos poids, découper, regrouper, affecter un lot à une expédition.
- **Finance** : la trésorerie des 12 prochaines semaines et vos lignes bancaires, avec une alerte à
  80 % d'utilisation.
- **Frais** : ajoutez une facture (photo ou PDF) ; TradeDesk lit le total, la TVA et la date, et
  Claude peut compléter si vous le demandez. La demande part ensuite **toute seule** à votre
  responsable, depuis votre Gmail, avec le tableau Excel et les justificatifs. TradeDesk vous demande
  ensuite **« Avez-vous été remboursé ? »** jusqu'à ce que ce soit fait.
  - *Première fois* : dans **Réglages** (sur la page Frais), saisissez l'adresse de votre responsable,
    puis cliquez **Envoyer depuis cet appareil**. C'est la seule adresse à laquelle TradeDesk écrit.
  - *Quand* : 10 minutes après la dernière dépense enregistrée, le temps de corriger. Vous pouvez
    choisir une fois par semaine ou le 1er du mois, ou **Envoyer maintenant**.
  - *Conditions* : TradeDesk ouvert et Google connecté. Sinon la demande attend, et l'écran vous le dit.
  - *Reçus photographiés avec le téléphone* : connectez aussi Google sur le téléphone (même compte).
    Chaque justificatif est copié dans votre Drive, et l'ordinateur le joint. Si une photo n'est pas
    encore arrivée, la dépense l'attend, ou vous cliquez **Envoyer sans justificatif**.
  - *Vous préférez envoyer vous-même ?* Réglages → **Par moi-même** : TradeDesk prépare l'e-mail et les
    pièces jointes, vous les envoyez.
  - *Relancer votre responsable* : le message vous est montré, il part seulement quand vous cliquez.
- **Navires** : avec votre accès à l'API du transporteur (Hapag-Lloyd, CMA CGM, Maersk), le numéro du
  conteneur suffit pour obtenir navire, IMO et ETA ; vous validez les mises à jour.
- **Résumé du matin par e-mail** : *Paramètres → Connexions*, copiez le script dans votre classeur
  Google (3 étapes). Chaque matin à 7 h, vous recevez vos relances du jour, même TradeDesk fermé.
