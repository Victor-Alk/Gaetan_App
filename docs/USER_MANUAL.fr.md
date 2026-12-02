# TradeDesk — guide d'utilisation

## En un coup d'œil

Ouvrez TradeDesk : la **Vue d'ensemble** vous dit combien d'affaires sont actives, lesquelles demandent
votre attention, qui contacter aujourd'hui et pourquoi. Chaque indicateur est un lien vers la liste
correspondante. Le **Briefing du jour** résume la même chose en une page à copier ou imprimer.

Chaque affaire a sept pastilles indépendantes : **Contrat, Réservation, Expédition, Docs provisoires,
Approbation, Docs définitifs, Paiement**.
Vert = terminé · bleu = en cours · orange = en attente · rouge = à traiter · gris = sans objet.

## Le travail quotidien

1. **Priorités du jour** (Vue d'ensemble ou *Tâches et relances*) : pour chaque relance, cliquez
   **Message** pour obtenir un e-mail prêt (en français ou en anglais selon le contact), puis **Copier**
   ou **Ouvrir dans ma messagerie**. TradeDesk n'envoie jamais rien lui-même. Cliquez **Fait** quand
   c'est réglé, ou **Reporter**.
2. Les relances se créent et se ferment **toutes seules** : quand la réservation est confirmée, la relance
   au transitaire disparaît (elle reste visible dans « Terminées », avec la raison).
3. **Ajouter un document** (*Boîte de réception*) : glissez un PDF, une photo, un fichier Word ou Excel,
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
