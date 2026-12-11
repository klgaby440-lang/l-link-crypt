# Chat Ink — déploiement et cycle de vie des fichiers

## Interface

Llink sert l'application web installable Chat Ink sur :

- Production : `https://llink-usz9.onrender.com/chatink/`
- Source UI : dépôt `klgaby440-lang/chat-ink-crypt`, fichier `app/index.html`
- Copie livrée avec Llink : `chatink_web/index.html.part*`, manifeste, Service Worker et icône.

Lorsqu'on modifie l'interface dans le dépôt Chat Ink, il faut synchroniser les morceaux HTML sous `chatink_web/` dans Llink et redéployer Llink. Ne pas modifier manuellement les morceaux dans Llink sans répercuter le changement dans le dépôt source.

## Comptes

- Compte CRYPT : authentifié par CRYPT via la passerelle ManageInk. Le ticket est limité aux routes `/api/chatink/*`.
- Compte Chat Ink indépendant : e-mail, mot de passe haché avec scrypt et jeton signé par `CHATINK_AUTH_SECRET`, également limité à `/api/chatink/*`.
- Les profils et index de noms d'utilisateur sont dans Firestore.

## Messagerie

- Profils : `chatink_profiles`
- Index de recherche : `chatink_usernames`
- Comptes indépendants : `chatink_accounts` et `chatink_email_index`
- Conversations : `chatink_conversations/{conversation_id}`
- Messages : sous-collection `messages`

Le client interroge les nouveaux messages toutes les quatre secondes. Les textes et métadonnées de pièce jointe restent dans Firestore. Aucun contenu de fichier n'est stocké dans PostgreSQL ou sur le disque du service Llink.

## Fichiers temporaires

Le service utilise Cloud Storage for Firebase / Google Cloud Storage. Configurer la variable Render :

`FIREBASE_STORAGE_BUCKET=<nom exact du bucket>`

Pour un bucket créé après septembre 2024, le nom par défaut est généralement `<PROJECT_ID>.firebasestorage.app`. Pour le projet Firebase Llink, vérifier le nom réel dans Firebase Console avant de renseigner la variable.

**Activation nécessaire :** depuis le 3 février 2026, l'accès à Cloud Storage for Firebase nécessite le forfait Blaze associé à un compte de facturation. Des quotas sans frais subsistent, mais tout dépassement peut être facturé. Vérifier les quotas et définir des alertes de budget avant de permettre les transferts.

Le compte de service Firebase/Google Cloud doit pouvoir créer, lire et supprimer des objets et configurer les règles du bucket. À la première session d'upload, le serveur tente de configurer :
- CORS pour l'origine de l'application ;
- une règle de cycle de vie qui supprime les objets sous `chatink-temp/` après un jour.

Le serveur refuse la création d'une session d'upload si le bucket, CORS ou la règle d'expiration ne peuvent pas être confirmés. Cela évite de laisser démarrer un transfert sans garantie de purge automatique.

### Suppression

1. Le navigateur charge le fichier directement depuis le bucket avec une URL signée courte durée.
2. Lorsqu'il a terminé le téléchargement et l'enregistrement local (ou la réception du média), il envoie l'accusé `POST /api/chatink/conversations/{id}/messages/{id}/delivered`.
3. Le serveur supprime immédiatement l'objet dans Cloud Storage et marque la pièce jointe comme supprimée dans le message.
4. Si le destinataire ne reçoit jamais le fichier, la règle Cloud Storage supprime l'objet au plus tard après un jour.

Le message, le nom du fichier, sa taille, son type et son statut de livraison restent dans Firestore ; le contenu binaire ne reste pas dans l'historique.

La limite applicative est de 5 000 000 000 000 octets par fichier. Le stockage Cloud Storage a une limite maximale de 5 TiB par objet : aucune plateforme ne fournit une taille réellement infinie.

## Routes principales

- `GET /api/chatink/health`
- `POST /api/chatink/auth/register`
- `POST /api/chatink/auth/login`
- `GET /api/chatink/profile` et `PUT /api/chatink/profile`
- `GET /api/chatink/users?q=...`
- `POST /api/chatink/conversations`
- `GET /api/chatink/conversations`
- `POST /api/chatink/conversations/{id}/messages`
- `GET /api/chatink/conversations/{id}/messages`
- `POST /api/chatink/attachments/upload-session`
- `POST /api/chatink/conversations/{id}/messages/{message_id}/delivered`
- `POST /api/internal/crypt-dv/notify` (interne, jeton de service requis)
