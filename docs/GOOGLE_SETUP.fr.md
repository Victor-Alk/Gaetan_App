# Connecter le Gmail et le Google Drive de Gaetan (environ 15 minutes, gratuit)

TradeDesk reste sur GitHub Pages : il n'y a pas de serveur. Pour que l'application puisse lire les
e-mails commerciaux de Gaetan et ranger les documents dans **son** Google Drive, Google demande un
« identifiant client OAuth ». On le crée une fois, gratuitement, avec **le compte Gmail de Gaetan**.
Aucune carte bancaire n'est nécessaire.

> Ce que TradeDesk pourra faire : lire les e-mails (sans jamais en modifier ni en supprimer), envoyer
> les **demandes de remboursement de frais** à l'adresse du responsable enregistrée dans **Frais →
> Réglages** (et rien d'autre ; cela se désactive), créer et modifier **uniquement** les fichiers qu'il crée lui-même dans le Drive (le dossier
> `TradeDesk/` et le classeur « TradeDesk — Commercial Operations »). Il ne voit pas le reste du Drive.

## 1. Créer le projet

1. Ouvrir <https://console.cloud.google.com> et se connecter avec le Gmail de Gaetan.
2. En haut : **Sélectionner un projet → Nouveau projet**. Nom : `TradeDesk`. Créer.
   Ne pas activer la facturation : elle n'est pas nécessaire.

## 2. Activer les trois API

Menu **API et services → Bibliothèque**, puis rechercher et **Activer** :

- Gmail API
- Google Drive API
- Google Sheets API

## 3. Écran de consentement

Menu **Google Auth Platform** (anciennement « Écran de consentement OAuth ») :

1. **Branding / Informations sur l'application** : nom `TradeDesk`, e-mail d'assistance = le Gmail de
   Gaetan. Enregistrer.
2. **Audience** : type d'utilisateur **Externe**, statut **Test**. Dans **Utilisateurs test**, ajouter
   l'adresse Gmail de Gaetan.
3. **Accès aux données** (champs d'application) : ajouter
   - `.../auth/drive.file`
   - `.../auth/gmail.readonly`
   - `.../auth/gmail.send` (pour l'envoi automatique des demandes de remboursement ; à ne pas ajouter
     si Gaetan préfère les envoyer lui-même)
   - et `openid`, `email`, `profile` s'ils sont proposés.

## 4. Créer l'identifiant client

**Google Auth Platform → Clients → Créer un client** :

- Type : **Application Web**
- Nom : `TradeDesk`
- **Origines JavaScript autorisées** : `https://victor-alk.github.io` (exactement, sans `/Gaetan_App`)
- Laisser « URI de redirection » vide. Créer.

Copier l'**ID client** (il se termine par `.apps.googleusercontent.com`). Le « code secret du client »
n'est **pas** utilisé : ne le copiez nulle part.

## 5. Connecter TradeDesk

1. Ouvrir TradeDesk → **Paramètres → Connexions → Google**.
2. Coller l'ID client, puis **Connecter Google** et choisir le compte de Gaetan.
3. Google affiche « Google n'a pas validé cette application » : c'est normal pour une application
   personnelle en mode test. Cliquer **Paramètres avancés → Accéder à TradeDesk**, puis autoriser
   l'accès à Drive et à Gmail. Cocher **toutes** les cases, y compris l'envoi d'e-mails en son nom.
4. TradeDesk crée le dossier `TradeDesk/` et le classeur dans le Drive, puis y enregistre les affaires.

## 6. Autoriser l'envoi des demandes de remboursement

1. **Frais → Réglages → Modifier** : le nom et l'adresse e-mail du responsable. Vérifier l'adresse :
   c'est la seule à laquelle TradeDesk écrit.
2. Cliquer **Envoyer depuis cet appareil**, sur l'appareil où TradeDesk est le plus souvent ouvert
   (l'ordinateur, en général).
3. Premier essai conseillé : mettre sa **propre** adresse comme responsable, enregistrer une petite
   dépense, cliquer **Envoyer maintenant**, et vérifier l'e-mail reçu, le tableau Excel et le
   justificatif. Puis mettre la vraie adresse.
4. Sur le **téléphone** : ouvrir TradeDesk → **Paramètres → Connexions**, coller le **même** ID client,
   puis **Connecter Google** avec le même compte. Les réglages arrivent tout seuls. **Ne pas** cliquer
   « Envoyer plutôt depuis celui-ci » : un seul appareil envoie.
5. Essai du téléphone : y photographier un reçu dans **Frais** et l'enregistrer. La photo apparaît dans
   le Drive (`TradeDesk/07 - Expense Receipts`), puis sur l'ordinateur en 3 minutes environ, et elle est
   jointe à la demande.

## Au quotidien

- Une demande de remboursement part seulement quand TradeDesk est ouvert et Google connecté. Sinon elle
  attend, et l'écran **Frais** le dit.
- Une photo prise sur le téléphone est jointe une fois copiée dans le Drive : garder TradeDesk ouvert
  sur le téléphone, Google connecté, quelques secondes après l'enregistrement. Sinon la dépense attend
  son justificatif.
- Google limite l'autorisation à environ une heure dans le navigateur : quand le bouton
  **Reconnecter Google** apparaît, un clic suffit.
- **Documents → À traiter → Importer mes e-mails** récupère les messages commerciaux (selon les
  filtres de **Paramètres → E-mail**) et les fait passer dans la même vérification que les fichiers
  déposés à la main.
- Le classeur dans Drive est la base de données : il peut être ouvert et modifié dans Google Sheets.
  TradeDesk reprend les modifications et signale les conflits.

## Retirer l'accès

À tout moment : <https://myaccount.google.com/permissions> → TradeDesk → Supprimer l'accès.
Les fichiers créés dans le Drive restent la propriété de Gaetan.

## Facultatif : le résumé du matin par e-mail (Google Apps Script)

Une fois Google connecté (le classeur « TradeDesk — Commercial Operations » existe dans votre Drive) :

1. Dans TradeDesk, *Paramètres → Connexions → Résumé du matin par e-mail* : **Copier le script**
   (le même texte est dans `apps-script/TradeDesk.gs`).
2. Ouvrez le classeur, menu **Extensions > Apps Script**, remplacez le contenu par le script,
   enregistrez.
3. Choisissez la fonction `installDailyTrigger`, cliquez **Exécuter**, puis autorisez (Google demande
   l'accès au classeur et l'envoi d'e-mails en votre nom : le script n'écrit qu'à vous).

Chaque matin à 7 h (heure d'Abidjan), vous recevez les relances du jour, les notes de frais à vérifier
et les cotations qui expirent. Pour arrêter : exécutez `removeDailyTrigger`. Ce script n'a pas encore
été essayé dans un vrai compte Google : faites un premier essai avec la fonction `sendMorningSummary`.
